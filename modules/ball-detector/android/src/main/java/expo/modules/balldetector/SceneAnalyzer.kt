package expo.modules.balldetector

import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

data class Scene(
  val people: List<Person>,
  val shiftX: Double,
  val shiftY: Double,
  val motion: List<Double>,
  val poseMs: Double
)

/** Body pose and movement for one frame, to help decide which candidate is the ball. */
class SceneAnalyzer(private val assets: AssetManager) : AutoCloseable {
  private var pose: PoseEngine? = null
  private var lastPath: String? = null
  private var lastGray: Gray? = null

  private fun model(): ByteBuffer {
    val bytes = assets.open(MODEL).use { it.readBytes() }
    val buffer = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder())
    buffer.put(bytes)
    buffer.rewind()
    return buffer
  }

  private fun decode(image: File): Bitmap =
    BitmapFactory.decodeFile(image.path) ?: throw DetectorException("ERR_IMAGE", "This frame image could not be read.")

  private fun gray(bitmap: Bitmap): Gray {
    val width = 320
    val height = (bitmap.height * width / bitmap.width).coerceAtLeast(32)
    val small = Bitmap.createScaledBitmap(bitmap, width, height, true)
    val pixels = IntArray(width * height)
    small.getPixels(pixels, 0, width, 0, 0, width, height)
    if (small !== bitmap) small.recycle()
    for (i in pixels.indices) {
      val p = pixels[i]
      pixels[i] = (((p shr 16) and 0xFF) * 3 + ((p shr 8) and 0xFF) * 6 + (p and 0xFF)) / 10
    }
    return Gray(width, height, pixels)
  }

  /** `boxes` are candidate balls as [x, y, width, height], 0..1. */
  fun analyze(image: File, previous: File?, boxes: List<List<Double>>): Scene {
    val engine = pose ?: PoseEngine(model()).also { pose = it }
    val bitmap = decode(image)
    try {
      val current = gray(bitmap)
      val before = previous?.let { file ->
        lastGray?.takeIf { lastPath == file.path } ?: decode(file).let { b -> gray(b).also { b.recycle() } }
      }?.takeIf { it.width == current.width && it.height == current.height }
      lastPath = image.path
      lastGray = current
      val shift = before?.let { Motion.shift(it, current) } ?: Pair(0, 0)
      val started = System.nanoTime()
      val people = engine.detect(bitmap)
      val poseMs = (System.nanoTime() - started) / 1e6
      return Scene(
        people,
        shift.first.toDouble() / current.width,
        shift.second.toDouble() / current.height,
        boxes.map { box -> before?.let { Motion.change(it, current, shift, box) } ?: -1.0 },
        poseMs
      )
    } finally {
      bitmap.recycle()
    }
  }

  override fun close() {
    pose?.close()
    pose = null
    lastGray = null
    lastPath = null
  }

  companion object {
    const val MODEL = "movenet_multipose.tflite"
  }
}
