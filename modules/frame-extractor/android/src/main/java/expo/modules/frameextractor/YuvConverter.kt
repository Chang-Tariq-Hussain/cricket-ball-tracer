package expo.modules.frameextractor

/** One 8-bit plane of a YUV 4:2:0 image, copied out of the decoder. */
class Plane(val data: ByteArray, val rowStride: Int, val pixelStride: Int)

class YuvImage(
  val y: Plane,
  val u: Plane,
  val v: Plane,
  /** Visible region inside the decoded buffer. */
  val cropLeft: Int,
  val cropTop: Int,
  val width: Int,
  val height: Int
)

enum class ColorStandard { BT601, BT709 }

data class Size(val width: Int, val height: Int)

object YuvConverter {
  /** Size after rotation, with the longer side limited to maxDimension (0 keeps the original). */
  fun outputSize(width: Int, height: Int, rotation: Int, maxDimension: Int): Size {
    val turned = rotation == 90 || rotation == 270
    val w = if (turned) height else width
    val h = if (turned) width else height
    val longest = maxOf(w, h)
    if (maxDimension <= 0 || longest <= maxDimension) return Size(w, h)
    val scale = maxDimension.toDouble() / longest
    return Size(maxOf(1, Math.round(w * scale).toInt()), maxOf(1, Math.round(h * scale).toInt()))
  }

  /**
   * Converts to ARGB while rotating clockwise by `rotation` and scaling to `out`.
   * Luma is averaged over four points when shrinking, so a small ball does not alias away.
   */
  fun toArgb(image: YuvImage, rotation: Int, out: Size, standard: ColorStandard, fullRange: Boolean): IntArray {
    val pixels = IntArray(out.width * out.height)
    val turned = rotation == 90 || rotation == 270
    val rotatedWidth = if (turned) image.height else image.width
    val rotatedHeight = if (turned) image.width else image.height
    val stepX = rotatedWidth.toDouble() / out.width
    val stepY = rotatedHeight.toDouble() / out.height
    val average = stepX > 1.01 || stepY > 1.01

    // Fixed-point (x1024) conversion factors.
    val bt709 = standard == ColorStandard.BT709
    val yScale = if (fullRange) 1024 else 1192
    val yOffset = if (fullRange) 0 else 16
    val rv = if (bt709) (if (fullRange) 1613 else 1836) else (if (fullRange) 1436 else 1634)
    val gu = if (bt709) (if (fullRange) 192 else 218) else (if (fullRange) 352 else 401)
    val gv = if (bt709) (if (fullRange) 479 else 546) else (if (fullRange) 731 else 832)
    val bu = if (bt709) (if (fullRange) 1900 else 2163) else (if (fullRange) 1815 else 2066)

    fun luma(rx: Int, ry: Int): Int {
      val sx = sourceX(rx, ry, rotation, image.width) + image.cropLeft
      val sy = sourceY(rx, ry, rotation, image.height) + image.cropTop
      return image.y.data[sy * image.y.rowStride + sx * image.y.pixelStride].toInt() and 0xFF
    }

    fun sample(position: Double, limit: Int): Int = position.toInt().coerceIn(0, limit - 1)

    var index = 0
    for (dy in 0 until out.height) {
      val cy = sample((dy + 0.5) * stepY, rotatedHeight)
      val top = sample((dy + 0.25) * stepY, rotatedHeight)
      val bottom = sample((dy + 0.75) * stepY, rotatedHeight)
      for (dx in 0 until out.width) {
        val cx = sample((dx + 0.5) * stepX, rotatedWidth)
        val value = if (average) {
          val left = sample((dx + 0.25) * stepX, rotatedWidth)
          val right = sample((dx + 0.75) * stepX, rotatedWidth)
          (luma(left, top) + luma(right, top) + luma(left, bottom) + luma(right, bottom) + 2) / 4
        } else {
          luma(cx, cy)
        }
        val sx = sourceX(cx, cy, rotation, image.width) + image.cropLeft
        val sy = sourceY(cx, cy, rotation, image.height) + image.cropTop
        val uIndex = (sy / 2) * image.u.rowStride + (sx / 2) * image.u.pixelStride
        val vIndex = (sy / 2) * image.v.rowStride + (sx / 2) * image.v.pixelStride
        val u = (image.u.data[uIndex].toInt() and 0xFF) - 128
        val v = (image.v.data[vIndex].toInt() and 0xFF) - 128
        val base = (value - yOffset) * yScale + 512
        val r = ((base + rv * v) shr 10).coerceIn(0, 255)
        val g = ((base - gu * u - gv * v) shr 10).coerceIn(0, 255)
        val b = ((base + bu * u) shr 10).coerceIn(0, 255)
        pixels[index++] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
      }
    }
    return pixels
  }

  // Inverse of a clockwise rotation: rotated (rx, ry) back to the decoded image.
  private fun sourceX(rx: Int, ry: Int, rotation: Int, width: Int): Int = when (rotation) {
    90 -> ry
    180 -> width - 1 - rx
    270 -> width - 1 - ry
    else -> rx
  }

  private fun sourceY(rx: Int, ry: Int, rotation: Int, height: Int): Int = when (rotation) {
    90 -> height - 1 - rx
    180 -> height - 1 - ry
    270 -> rx
    else -> ry
  }
}
