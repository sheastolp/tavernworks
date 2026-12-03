package dev.tavernworks.rosin

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.view.View
import android.view.animation.LinearInterpolator
import kotlin.math.PI
import kotlin.math.max
import kotlin.math.sin

/**
 * The thought bubble over floating Rosin's right antenna: a small "..." cloud with two puffs trailing down toward the
 * orb, shown while Rosin is thinking or loading, as in the main app (rosin.css #think). The three dots light in turn.
 * It's drawn here rather than from a picture so it stays sharp at any size. The shape is the page's own cloud, on its
 * 320 x 330 grid. show() fades it in or out; it takes no touches.
 */
class ThinkBubble(context: Context) : View(context) {

    private val cloud = Path().apply {
        // The page's SVG path: M90 150 then seven arcs round the cloud, clockwise. Approximated with cubic curves
        // between the same points, bulging outward like the arcs.
        val pts = floatArrayOf(90f, 150f, 100f, 75f, 190f, 45f, 270f, 70f, 290f, 145f, 240f, 190f, 160f, 195f, 90f, 150f)
        // Each bump's centre is inside the cloud; push the control points away from the cloud's middle.
        val mx = 190f; val my = 125f
        moveTo(pts[0], pts[1])
        var i = 2
        while (i < pts.size) {
            val x0 = pts[i - 2]; val y0 = pts[i - 1]; val x1 = pts[i]; val y1 = pts[i + 1]
            val cx = (x0 + x1) / 2; val cy = (y0 + y1) / 2
            var dx = cx - mx; var dy = cy - my
            val d = max(1f, kotlin.math.hypot(dx, dy)); dx /= d; dy /= d
            val chord = kotlin.math.hypot(x1 - x0, y1 - y0)
            val bulge = chord * 0.55f
            cubicTo(x0 + dx * bulge, y0 + dy * bulge, x1 + dx * bulge, y1 + dy * bulge, x1, y1)
            i += 2
        }
        close()
    }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFF3DCC0.toInt(); style = Paint.Style.FILL }
    private val edge = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF8C2C14.toInt(); style = Paint.Style.STROKE; strokeWidth = 7f }
    private val shade = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x73000000; style = Paint.Style.FILL }
    private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF2A1308.toInt(); style = Paint.Style.FILL }
    private var phase = 0f
    private val spin = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 1200; repeatCount = ValueAnimator.INFINITE; interpolator = LinearInterpolator()
        addUpdateListener { phase = it.animatedValue as Float; invalidate() }
    }
    var shown = false; private set

    init { alpha = 0f; visibility = GONE; isClickable = false; isFocusable = false; importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }

    fun show(on: Boolean) {
        if (on == shown) return
        shown = on
        animate().cancel()
        if (on) {
            visibility = VISIBLE; scaleX = 0.55f; scaleY = 0.55f
            pivotX = width * 0.16f; pivotY = height * 0.92f
            animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(220).start()
            spin.start()
        } else {
            animate().alpha(0f).setDuration(220).withEndAction { if (!shown) { visibility = GONE; spin.cancel() } }.start()
        }
    }

    override fun onDetachedFromWindow() { spin.cancel(); super.onDetachedFromWindow() }

    override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) { pivotX = w * 0.16f; pivotY = h * 0.92f }

    override fun onDraw(canvas: Canvas) {
        val k = minOf(width / 320f, height / 330f)
        if (k <= 0f) return
        canvas.save()
        canvas.translate((width - 320f * k) / 2, (height - 330f * k) / 2)
        canvas.scale(k, k)
        // A soft shadow under it, so it reads on any wallpaper.
        canvas.save(); canvas.translate(0f, 5f)
        canvas.drawCircle(52f, 298f, 13f, shade); canvas.drawCircle(92f, 246f, 21f, shade); canvas.drawPath(cloud, shade)
        canvas.restore()
        for ((x, y, r) in listOf(Triple(52f, 298f, 13f), Triple(92f, 246f, 21f))) { canvas.drawCircle(x, y, r, fill); canvas.drawCircle(x, y, r, edge) }
        canvas.drawPath(cloud, fill); canvas.drawPath(cloud, edge)
        // Three dots, lighting in turn (0.2 s apart in a 1.2 s round, like the page).
        for (i in 0 until 3) {
            val t = ((phase - i * 0.2f / 1.2f) % 1f + 1f) % 1f
            val lit = if (t < 0.6f) sin(t / 0.6f * PI).toFloat() else 0f
            dot.alpha = (255 * (0.25f + 0.75f * lit)).toInt()
            canvas.drawCircle(142f + 50f * i, 124f - 5f * lit, 15f, dot)
        }
        canvas.restore()
    }
}
