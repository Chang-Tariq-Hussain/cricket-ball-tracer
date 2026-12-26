package expo.modules.balldetector

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import org.tensorflow.lite.DataType
import org.tensorflow.lite.Interpreter
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** All values are 0..1 of the frame. `keypoints` holds x, y, score for the 17 COCO body points. */
data class Person(val score: Float, val box: List<Float>, val keypoints: List<Float>)

/** MoveNet MultiPose Lightning: up to six people per frame. Not thread safe. */
class PoseEngine(model: ByteBuffer) : AutoCloseable {
  // Larger than the usual 256 so a bowler far from the camera keeps more pixels.
  private val size = 384
  private val interpreter = Interpreter(model, Interpreter.Options().setNumThreads(Runtime.getRuntime().availableProcessors().coerceIn(1, 4)))
  private val inputType: DataType
  private val input: ByteBuffer
  private val output = Array(1) { Array(6) { FloatArray(56) } }
  private val canvasBitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
  private val argb = IntArray(size * size)

  init {
    interpreter.resizeInput(0, intArrayOf(1, size, size, 3))
    interpreter.allocateTensors()
    inputType = interpreter.getInputTensor(0).dataType()
    input = ByteBuffer.allocateDirect(interpreter.getInputTensor(0).numBytes()).order(ByteOrder.nativeOrder())
  }

  fun detect(bitmap: Bitmap): List<Person> {
    val scale = minOf(size.toFloat() / bitmap.width, size.toFloat() / bitmap.height)
    val width = bitmap.width * scale
    val height = bitmap.height * scale
    val canvas = Canvas(canvasBitmap)
    canvas.drawColor(Color.BLACK)
    canvas.drawBitmap(bitmap, null, RectF(0f, 0f, width, height), Paint(Paint.FILTER_BITMAP_FLAG))
    canvasBitmap.getPixels(argb, 0, size, 0, 0, size, size)
    input.rewind()
    for (pixel in argb) {
      for (shift in intArrayOf(16, 8, 0)) {
        val value = (pixel shr shift) and 0xFF
        when (inputType) {
          DataType.UINT8 -> input.put(value.toByte())
          DataType.INT32 -> input.putInt(value)
          else -> input.putFloat(value.toFloat())
        }
      }
    }
    input.rewind()
    interpreter.run(input, output)
    return decode(output[0], width / size, height / size)
  }

  override fun close() {
    interpreter.close()
    canvasBitmap.recycle()
  }

  companion object {
    private const val MIN_PERSON = 0.15f

    /** Rows are 17 x (y, x, score), then ymin, xmin, ymax, xmax, score, relative to the padded square. */
    fun decode(rows: Array<FloatArray>, usedWidth: Float, usedHeight: Float): List<Person> =
      rows.filter { it[55] >= MIN_PERSON }.map { row ->
        fun x(v: Float) = (v / usedWidth).coerceIn(0f, 1f)
        fun y(v: Float) = (v / usedHeight).coerceIn(0f, 1f)
        val points = (0 until 17).flatMap { listOf(x(row[it * 3 + 1]), y(row[it * 3]), row[it * 3 + 2]) }
        Person(row[55], listOf(x(row[52]), y(row[51]), x(row[54]) - x(row[52]), y(row[53]) - y(row[51])), points)
      }
  }
}
