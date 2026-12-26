package expo.modules.balldetector

/** A small grayscale copy of a frame. */
class Gray(val width: Int, val height: Int, val values: IntArray)

/** Camera movement between frames, and how much each candidate's pixels changed. */
object Motion {
  private const val REACH = 10

  /**
   * The whole-picture shift (current = previous moved by dx, dy), found by trying every
   * offset. It handles hand shake and panning, not rotation or zoom.
   */
  fun shift(previous: Gray, current: Gray): Pair<Int, Int> {
    var best = Pair(0, 0)
    var bestError = error(previous, current, 0, 0)
    for (dy in -REACH..REACH) {
      for (dx in -REACH..REACH) {
        val error = error(previous, current, dx, dy)
        // A clear improvement is needed, so flat pictures do not appear to move.
        if (error < bestError * 0.98) {
          bestError = error
          best = Pair(dx, dy)
        }
      }
    }
    return best
  }

  private fun error(previous: Gray, current: Gray, dx: Int, dy: Int): Double {
    var sum = 0L
    var count = 0
    var y = REACH
    while (y < current.height - REACH) {
      var x = REACH
      while (x < current.width - REACH) {
        sum += Math.abs(current.values[y * current.width + x] - previous.values[(y - dy) * previous.width + x - dx])
        count++
        x += 3
      }
      y += 3
    }
    return if (count == 0) 0.0 else sum.toDouble() / count
  }

  /**
   * 0..1: how different the box is from the same spot of the background in the previous
   * frame. A logo stays near 0; something that has just arrived there is higher.
   */
  fun change(previous: Gray, current: Gray, shift: Pair<Int, Int>, box: List<Double>): Double {
    val left = (box[0] * current.width).toInt().coerceIn(0, current.width - 1)
    val top = (box[1] * current.height).toInt().coerceIn(0, current.height - 1)
    val right = Math.ceil((box[0] + box[2]) * current.width).toInt().coerceIn(left + 1, current.width)
    val bottom = Math.ceil((box[1] + box[3]) * current.height).toInt().coerceIn(top + 1, current.height)
    var sum = 0L
    var count = 0
    for (y in top until bottom) {
      for (x in left until right) {
        val px = x - shift.first
        val py = y - shift.second
        if (px !in 0 until previous.width || py !in 0 until previous.height) continue
        sum += Math.abs(current.values[y * current.width + x] - previous.values[py * previous.width + px])
        count++
      }
    }
    // A mean difference of 40 grey levels or more counts as fully changed.
    return if (count == 0) 0.0 else (sum.toDouble() / count / 40.0).coerceAtMost(1.0)
  }
}
