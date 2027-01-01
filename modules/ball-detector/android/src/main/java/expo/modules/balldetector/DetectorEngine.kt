package expo.modules.balldetector

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import org.tensorflow.lite.DataType
import org.tensorflow.lite.Interpreter
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

class DetectorException(val reason: String, message: String, cause: Throwable? = null) : Exception(message, cause)

data class ImageResult(val detections: List<Detection>, val width: Int, val height: Int)

/** LiteRT on the CPU. Buffers are allocated once and reused. Not thread safe. */
class DetectorEngine(model: File) : AutoCloseable {
  private val interpreter: Interpreter
  val inputSize: Int
  val classCount: Int
  private val stride: Int
  private val input: ByteBuffer
  private val output: ByteBuffer
  private val outputValues: FloatArray
  private val canvasBitmap: Bitmap
  private val argb: IntArray
  private val floats: FloatArray

  init {
    if (!model.isFile) throw DetectorException("ERR_MODEL", "The model file is missing.")
    interpreter = try {
      Interpreter(model, Interpreter.Options().setNumThreads(Runtime.getRuntime().availableProcessors().coerceIn(1, 4)))
    } catch (error: Exception) {
      throw DetectorException("ERR_MODEL", "This file is not a model this app can run.", error)
    }
    val inShape = interpreter.getInputTensor(0).shape()
    val outShape = interpreter.getOutputTensor(0).shape()
    val suitable = inShape.size == 4 && inShape[0] == 1 && inShape[1] == inShape[2] && inShape[3] == 3 &&
      outShape.size == 3 && outShape[0] == 1 && outShape[2] >= 6 &&
      interpreter.getInputTensor(0).dataType() == DataType.FLOAT32 &&
      interpreter.getOutputTensor(0).dataType() == DataType.FLOAT32
    if (!suitable) {
      interpreter.close()
      throw DetectorException("ERR_MODEL", "This model's inputs or outputs do not match the app's format.")
    }
    inputSize = inShape[1]
    stride = outShape[2]
    classCount = stride - 5
    input = ByteBuffer.allocateDirect(inputSize * inputSize * 3 * 4).order(ByteOrder.nativeOrder())
    output = ByteBuffer.allocateDirect(outShape[1] * stride * 4).order(ByteOrder.nativeOrder())
    outputValues = FloatArray(outShape[1] * stride)
    canvasBitmap = Bitmap.createBitmap(inputSize, inputSize, Bitmap.Config.ARGB_8888)
    argb = IntArray(inputSize * inputSize)
    floats = FloatArray(inputSize * inputSize * 3)
  }

  /**
   * `area` holds [x, y, width, height] groups, 0..1: only those parts are searched,
   * each enlarged to the model's size, from one decode of the image.
   */
  fun detect(image: File, minScore: Float, grid: Int, area: List<Double> = emptyList()): ImageResult {
    val bitmap = BitmapFactory.decodeFile(image.path)
      ?: throw DetectorException("ERR_IMAGE", "This frame image could not be read.")
    try {
      val regions =
        if (area.isNotEmpty() && area.size % 4 == 0) area.chunked(4).map { crop(bitmap, it) }
        else Detections.regions(bitmap.width, bitmap.height, grid)
      val found = regions.flatMap { region ->
        run(bitmap, region, minScore).filterNot { Detections.cut(it, region, bitmap.width, bitmap.height) }
      }
      return ImageResult(Detections.suppress(found), bitmap.width, bitmap.height)
    } finally {
      bitmap.recycle()
    }
  }

  private fun crop(bitmap: Bitmap, area: List<Double>): Region {
    val left = (area[0] * bitmap.width).toInt().coerceIn(0, bitmap.width - 1)
    val top = (area[1] * bitmap.height).toInt().coerceIn(0, bitmap.height - 1)
    return Region(
      left,
      top,
      (area[2] * bitmap.width).toInt().coerceIn(1, bitmap.width - left),
      (area[3] * bitmap.height).toInt().coerceIn(1, bitmap.height - top)
    )
  }

  private fun run(bitmap: Bitmap, region: Region, minScore: Float): List<Detection> {
    val scale = minOf(inputSize.toFloat() / region.width, inputSize.toFloat() / region.height)
    val canvas = Canvas(canvasBitmap)
    canvas.drawColor(Color.rgb(114, 114, 114))
    canvas.drawBitmap(
      bitmap,
      Rect(region.left, region.top, region.left + region.width, region.top + region.height),
      Rect(0, 0, Math.round(region.width * scale), Math.round(region.height * scale)),
      Paint(Paint.FILTER_BITMAP_FLAG)
    )
    canvasBitmap.getPixels(argb, 0, inputSize, 0, 0, inputSize, inputSize)
    var i = 0
    for (pixel in argb) {
      floats[i++] = ((pixel shr 16) and 0xFF).toFloat()
      floats[i++] = ((pixel shr 8) and 0xFF).toFloat()
      floats[i++] = (pixel and 0xFF).toFloat()
    }
    input.rewind()
    input.asFloatBuffer().put(floats)
    output.rewind()
    interpreter.run(input, output)
    output.rewind()
    output.asFloatBuffer().get(outputValues)
    return Detections.decode(outputValues, stride, scale, region, minScore)
  }

  override fun close() {
    interpreter.close()
    canvasBitmap.recycle()
  }
}
