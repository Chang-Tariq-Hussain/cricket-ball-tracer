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

  /**
   * True when a box from a tile or crop runs into an edge that is inside the
   * image: the object is probably cut off, and another pass sees it whole.
   */
  fun cut(d: Detection, region: Region, width: Int, height: Int): Boolean =
    (region.left > 0 && d.left <= region.left + 1) ||
      (region.top > 0 && d.top <= region.top + 1) ||
      (region.left + region.width < width && d.right >= region.left + region.width - 1) ||
      (region.top + region.height < height && d.bottom >= region.top + region.height - 1)

  /**
   * Two boxes for one object. IoU alone misses tiny boxes that are a pixel or two
   * apart, so near-equal centres and one box mostly inside a similar one count too.
   */
  fun same(a: Detection, b: Detection): Boolean {
    if (iou(a, b) >= NMS_IOU) return true
    val areaA = (a.right - a.left) * (a.bottom - a.top)
    val areaB = (b.right - b.left) * (b.bottom - b.top)
    val width = maxOf(0f, minOf(a.right, b.right) - maxOf(a.left, b.left))
    val height = maxOf(0f, minOf(a.bottom, b.bottom) - maxOf(a.top, b.top))
    val similar = minOf(areaA, areaB) >= 0.3f * maxOf(areaA, areaB)
    if (similar && width * height >= 0.7f * minOf(areaA, areaB)) return true
    val side = minOf(a.right - a.left, a.bottom - a.top, minOf(b.right - b.left, b.bottom - b.top))
    val dx = (a.left + a.right - b.left - b.right) / 2
    val dy = (a.top + a.bottom - b.top - b.bottom) / 2
    return similar && dx * dx + dy * dy < (0.35f * side) * (0.35f * side)
  }

  /** Non-maximum suppression across classes: one ball is one object. */
  fun suppress(detections: List<Detection>): List<Detection> {
    val kept = ArrayList<Detection>()
    for (candidate in detections.sortedByDescending { it.score }) {
      if (kept.size >= LIMIT) break
      if (kept.none { same(it, candidate) }) kept.add(candidate)
    }
    return kept
  }
}
