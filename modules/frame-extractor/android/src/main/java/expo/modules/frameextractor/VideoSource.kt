package expo.modules.frameextractor

import android.content.Context
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri

class FrameExtractionException(val reason: String, message: String, cause: Throwable? = null) :
  Exception(message, cause)

data class VideoInfo(
  val width: Int,
  val height: Int,
  val rotation: Int,
  val mimeType: String,
  /** Presentation time of every frame in the file, ascending, as recorded. */
  val timestampsUs: LongArray
)

object VideoSource {
  /** Opens the file and selects its first video track. The caller releases the extractor. */
  fun openTrack(context: Context, uri: Uri): Pair<MediaExtractor, MediaFormat> {
    val extractor = MediaExtractor()
    try {
      extractor.setDataSource(context, uri, null)
      for (index in 0 until extractor.trackCount) {
        val format = extractor.getTrackFormat(index)
        if (format.getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true) {
          extractor.selectTrack(index)
          return extractor to format
        }
      }
      throw FrameExtractionException("ERR_NO_VIDEO", "This file has no video track.")
    } catch (error: FrameExtractionException) {
      extractor.release()
      throw error
    } catch (error: Exception) {
      extractor.release()
      throw FrameExtractionException("ERR_UNREADABLE", "This video could not be opened. It may be missing or damaged.", error)
    }
  }

  fun rotationOf(context: Context, uri: Uri): Int {
    val retriever = MediaMetadataRetriever()
    return try {
      retriever.setDataSource(context, uri)
      val value = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
      ((value % 360) + 360) % 360
    } catch (error: Exception) {
      throw FrameExtractionException("ERR_UNREADABLE", "This video could not be read.", error)
    } finally {
      retriever.release()
    }
  }

  /** Walks the compressed samples without decoding them. */
  fun inspect(context: Context, uri: Uri): VideoInfo {
    val (extractor, format) = openTrack(context, uri)
    try {
      var times = LongArray(1024)
      var count = 0
      while (true) {
        val time = extractor.sampleTime
        if (time < 0) break
        if (count == times.size) times = times.copyOf(count * 2)
        times[count++] = time
        if (!extractor.advance()) break
      }
      if (count == 0) throw FrameExtractionException("ERR_NO_FRAMES", "This video contains no frames.")
      // Samples are stored in decode order; presentation order differs with B-frames.
      val sorted = times.copyOf(count).also { it.sort() }
      return VideoInfo(
        width = format.getInteger(MediaFormat.KEY_WIDTH),
        height = format.getInteger(MediaFormat.KEY_HEIGHT),
        rotation = rotationOf(context, uri),
        mimeType = format.getString(MediaFormat.KEY_MIME) ?: "video/unknown",
        timestampsUs = sorted
      )
    } finally {
      extractor.release()
    }
  }
}
