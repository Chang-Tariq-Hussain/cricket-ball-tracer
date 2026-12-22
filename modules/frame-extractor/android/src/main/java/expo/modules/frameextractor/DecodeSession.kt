package expo.modules.frameextractor

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageFormat
import android.media.Image
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import android.os.SystemClock
import java.io.File
import java.io.FileOutputStream

data class SavedFrame(
  /** The requested presentation time. */
  val timestampUs: Long,
  val path: String?,
  val width: Int,
  val height: Int,
  val error: String?
)

private const val DEQUEUE_TIMEOUT_US = 10_000L
private const val STALL_TIMEOUT_MS = 15_000L

/**
 * Decodes one video forward, saving only the requested frames. The caller pulls
 * batches, so at most one decoded frame is held at a time and pausing is simply
 * not asking for more. Not thread safe.
 */
class DecodeSession(
  context: Context,
  uri: Uri,
  private val targetsUs: LongArray,
  private val outputDirectory: File,
  private val maxDimension: Int
) : AutoCloseable {
  private val extractor: MediaExtractor
  private val codec: MediaCodec
  private val rotation: Int
  private val bufferInfo = MediaCodec.BufferInfo()
  private var standard: ColorStandard
  private var fullRange: Boolean
  private var next = 0
  private var inputDone = false
  private var outputDone = false
  private var closed = false
  /** An output buffer newer than the current target, kept for the following call. */
  private var heldBuffer = -1

  init {
    if (!outputDirectory.isDirectory && !outputDirectory.mkdirs()) {
      throw FrameExtractionException("ERR_STORAGE", "Could not create the frame folder.")
    }
    rotation = VideoSource.rotationOf(context, uri)
    val (openedExtractor, format) = VideoSource.openTrack(context, uri)
    extractor = openedExtractor
    // Defaults by resolution; replaced if the file or decoder says otherwise.
    standard = if (format.getInteger(MediaFormat.KEY_HEIGHT) >= 720) ColorStandard.BT709 else ColorStandard.BT601
    fullRange = false
    readColour(format)
    var created: MediaCodec? = null
    try {
      format.setInteger(
        MediaFormat.KEY_COLOR_FORMAT,
        MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible
      )
      created = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
      created.configure(format, null, null, 0)
      created.start()
      if (targetsUs.isNotEmpty()) extractor.seekTo(targetsUs[0], MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
    } catch (error: Exception) {
      created?.release()
      extractor.release()
      throw FrameExtractionException("ERR_UNSUPPORTED_CODEC", "This device cannot decode that video format.", error)
    }
    codec = created!!
  }

  val finished: Boolean get() = next >= targetsUs.size

  /** Returns up to `limit` results, one per requested timestamp, in order. */
  fun nextBatch(limit: Int): List<SavedFrame> {
    check(!closed) { "Session is closed" }
    val results = ArrayList<SavedFrame>(limit)
    var lastProgress = SystemClock.elapsedRealtime()
    try {
      while (results.size < limit && !finished) {
        if (heldBuffer >= 0) {
          consume(heldBuffer, results)
          continue
        }
        if (outputDone) {
          results.add(missing(targetsUs[next++]))
          continue
        }
        if (!inputDone) feed()
        val index = codec.dequeueOutputBuffer(bufferInfo, DEQUEUE_TIMEOUT_US)
        when {
          index >= 0 -> {
            lastProgress = SystemClock.elapsedRealtime()
            if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) outputDone = true
            if (bufferInfo.size > 0) consume(index, results) else codec.releaseOutputBuffer(index, false)
          }
          index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> readColour(codec.outputFormat)
          SystemClock.elapsedRealtime() - lastProgress > STALL_TIMEOUT_MS ->
            throw FrameExtractionException("ERR_DECODE", "The video decoder stopped responding.")
        }
      }
    } catch (error: FrameExtractionException) {
      throw error
    } catch (error: Exception) {
      throw FrameExtractionException("ERR_DECODE", "Decoding failed. The video may be damaged.", error)
    }
    return results
  }

  override fun close() {
    if (closed) return
    closed = true
    runCatching { codec.stop() }
    codec.release()
    extractor.release()
  }

  private fun feed() {
    val index = codec.dequeueInputBuffer(DEQUEUE_TIMEOUT_US)
    if (index < 0) return
    val size = extractor.readSampleData(codec.getInputBuffer(index)!!, 0)
    if (size < 0) {
      codec.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
      inputDone = true
    } else {
      codec.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
      extractor.advance()
    }
  }

  /** Matches one decoded frame against the requested times. Releases the buffer unless it is still needed. */
  private fun consume(index: Int, results: MutableList<SavedFrame>) {
    val time = bufferInfo.presentationTimeUs
    val target = targetsUs[next]
    when {
      time < target -> release(index)
      time > target -> {
        // The decoder skipped this target. Keep the buffer: it may match a later one.
        results.add(missing(target))
        next++
        heldBuffer = index
      }
      else -> {
        results.add(save(index, target))
        next++
        release(index)
      }
    }
  }

  private fun release(index: Int) {
    codec.releaseOutputBuffer(index, false)
    heldBuffer = -1
  }

  private fun missing(timestampUs: Long) =
    SavedFrame(timestampUs, null, 0, 0, "The decoder did not produce this frame.")

  private fun save(index: Int, timestampUs: Long): SavedFrame {
    val image = codec.getOutputImage(index)
      ?: throw FrameExtractionException("ERR_UNSUPPORTED_CODEC", "This device cannot read decoded frames from this video.")
    val copy = image.use { copyImage(it) }
    val size = YuvConverter.outputSize(copy.width, copy.height, rotation, maxDimension)
    val pixels = YuvConverter.toArgb(copy, rotation, size, standard, fullRange)
    val file = File(outputDirectory, "frame-$timestampUs.jpg")
    val partial = File(outputDirectory, "frame-$timestampUs.part")
    val bitmap = Bitmap.createBitmap(pixels, size.width, size.height, Bitmap.Config.ARGB_8888)
    try {
      FileOutputStream(partial).use {
        if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 92, it)) throw IllegalStateException("JPEG encoding failed")
      }
      if (!partial.renameTo(file)) throw IllegalStateException("Could not rename frame")
    } catch (error: Exception) {
      partial.delete()
      throw FrameExtractionException("ERR_STORAGE", "Could not save a frame. Check the free space on your device.", error)
    } finally {
      bitmap.recycle()
    }
    return SavedFrame(timestampUs, file.absolutePath, size.width, size.height, null)
  }

  private fun copyImage(image: Image): YuvImage {
    if (image.format != ImageFormat.YUV_420_888) {
      throw FrameExtractionException(
        "ERR_UNSUPPORTED_COLOR",
        "This video uses a colour format that is not supported yet (for example 10-bit HDR)."
      )
    }
    fun copy(plane: Image.Plane): Plane {
      val buffer = plane.buffer
      val bytes = ByteArray(buffer.remaining())
      buffer.get(bytes)
      return Plane(bytes, plane.rowStride, plane.pixelStride)
    }
    val crop = image.cropRect
    return YuvImage(
      copy(image.planes[0]), copy(image.planes[1]), copy(image.planes[2]),
      crop.left, crop.top, crop.width(), crop.height()
    )
  }

  private fun readColour(format: MediaFormat) {
    if (format.containsKey("color-standard")) {
      standard = if (format.getInteger("color-standard") == MediaFormat.COLOR_STANDARD_BT709) {
        ColorStandard.BT709
      } else {
        ColorStandard.BT601
      }
    }
    if (format.containsKey("color-range")) {
      fullRange = format.getInteger("color-range") == MediaFormat.COLOR_RANGE_FULL
    }
  }
}
