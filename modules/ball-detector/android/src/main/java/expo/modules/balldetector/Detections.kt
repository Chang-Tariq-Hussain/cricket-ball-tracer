package expo.modules.balldetector

/** Box in pixels of the original image. */
data class Detection(
  val classIndex: Int,
  val score: Float,
  val left: Float,
  val top: Float,
  val right: Float,
  val bottom: Float
)

/** A part of the image that is run through the model on its own. */
data class Region(val left: Int, val top: Int, val width: Int, val height: Int)

/** Post-processing for the model contract in ml/contract.py. */
object Detections {
  private const val NMS_IOU = 0.45f
  private const val LIMIT = 20
  private const val TILE_OVERLAP = 0.2

  /**
   * The whole image, plus a grid x grid set of overlapping tiles when grid > 1.
   * Tiles give a small, distant ball more pixels at the cost of more model runs.
   */
  fun regions(width: Int, height: Int, grid: Int): List<Region> {
    val whole = Region(0, 0, width, height)
    if (grid <= 1) return listOf(whole)
    fun spans(length: Int): List<Pair<Int, Int>> {
      val size = Math.ceil(length / (grid - (grid - 1) * TILE_OVERLAP)).toInt().coerceAtMost(length)
      return (0 until grid).map { Math.round(it * (length - size) / (grid - 1.0)).toInt() to size }
    }
    return listOf(whole) + spans(height).flatMap { (top, h) ->
      spans(width).map { (left, w) -> Region(left, top, w, h) }
    }
  }

  /**
   * `output` holds rows of [cx, cy, w, h, objectness, class scores...] in model
   * input pixels, for a region scaled by `scale` and placed at the top-left.
   */
  fun decode(output: FloatArray, stride: Int, scale: Float, region: Region, minScore: Float): List<Detection> {
    val found = ArrayList<Detection>()
    var row = 0
    while (row + stride <= output.size) {
      val objectness = output[row + 4]
      if (objectness >= minScore) {
        var best = 5
        for (i in 6 until stride) if (output[row + i] > output[row + best]) best = i
        val score = objectness * output[row + best]
        if (score >= minScore) {
          val halfWidth = output[row + 2] / scale / 2
          val halfHeight = output[row + 3] / scale / 2
          val cx = output[row] / scale
          val cy = output[row + 1] / scale
          val left = (cx - halfWidth).coerceIn(0f, region.width.toFloat()) + region.left
          val right = (cx + halfWidth).coerceIn(0f, region.width.toFloat()) + region.left
          val top = (cy - halfHeight).coerceIn(0f, region.height.toFloat()) + region.top
          val bottom = (cy + halfHeight).coerceIn(0f, region.height.toFloat()) + region.top
          if (right > left && bottom > top) found.add(Detection(best - 5, score, left, top, right, bottom))
        }
      }
      row += stride
    }
    return found
  }

  fun iou(a: Detection, b: Detection): Float {
    val width = minOf(a.right, b.right) - maxOf(a.left, b.left)
    val height = minOf(a.bottom, b.bottom) - maxOf(a.top, b.top)
    if (width <= 0 || height <= 0) return 0f
    val overlap = width * height
    return overlap / ((a.right - a.left) * (a.bottom - a.top) + (b.right - b.left) * (b.bottom - b.top) - overlap)
  }

  /** Non-maximum suppression across classes: one ball is one object. */
  fun suppress(detections: List<Detection>): List<Detection> {
    val kept = ArrayList<Detection>()
    for (candidate in detections.sortedByDescending { it.score }) {
      if (kept.size >= LIMIT) break
      if (kept.all { iou(it, candidate) < NMS_IOU }) kept.add(candidate)
    }
    return kept
  }
}
