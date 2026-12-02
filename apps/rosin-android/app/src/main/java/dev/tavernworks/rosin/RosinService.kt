package dev.tavernworks.rosin

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import org.json.JSONObject

/**
 * Keeps Rosin on: the brain page (RosinHost) and the floating Rosin (RosinOverlay) live here, so Rosin keeps
 * chatting, talking and showing speech bubbles with the app closed. A quiet notification says Rosin is on;
 * its buttons minimize Rosin to the small orb (or bring it back to full size), hide or show the floating Rosin, or
 * switch Rosin off.
 *
 * Hearing you with the app closed (the small orb's tap to talk, "Listen for Rosin"): Android only lets a service use
 * the microphone in the background if it was set up for the microphone while the app was on screen, or from a tap on
 * its notification. So the service adds the microphone when the app is open (MainActivity), from the notification's
 * buttons, and from MicArm's see-through blink, and keeps it while Rosin stays on.
 */
class RosinService : Service() {

    companion object {
        private const val ACTION_STOP = "dev.tavernworks.rosin.STOP"
        private const val ACTION_TOGGLE = "dev.tavernworks.rosin.TOGGLE_OVERLAY"
        private const val ACTION_MINI = "dev.tavernworks.rosin.TOGGLE_MINI"
        /** From the open app or MicArm: set up the microphone; ARM_TALK also starts listening. */
        const val ACTION_ARM = "dev.tavernworks.rosin.ARM_MIC"
        const val ACTION_ARM_TALK = "dev.tavernworks.rosin.ARM_MIC_TALK"
        const val ACTION_REFRESH = "dev.tavernworks.rosin.REFRESH"
        const val EXTRA_TEST_SAY = "rosin.test_say"
        const val EXTRA_TEST_MUSIC = "rosin.test_music"
        const val EXTRA_TEST_THINK = "rosin.test_think"
        var overlay: RosinOverlay? = null; private set
        /** Whether this run of the service may use the microphone with the app closed (see above). */
        @Volatile var micArmed = Build.VERSION.SDK_INT < 30; private set
        fun hasMic(context: Context) = context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) ==
            android.content.pm.PackageManager.PERMISSION_GRANTED

        /** Called while the app (or MicArm) is on screen, so Android allows the microphone for the service. */
        fun arm(context: Context, talk: Boolean = false) {
            if (micArmed && !talk) return
            if (!hasMic(context)) return
            start(context) { action = if (talk) ACTION_ARM_TALK else ACTION_ARM }
        }

        /** Turns Rosin on (or just re-checks the floating Rosin if it's already on). */
        fun start(context: Context, extra: Intent.() -> Unit = {}) {
            try {
                context.startForegroundService(Intent(context, RosinService::class.java).setAction(ACTION_REFRESH).apply(extra))
            } catch (_: Exception) {
                // Android won't start it from the background right now; it starts next time the app opens.
            }
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private var greeted = false
    private val stateFn: (JSONObject) -> Unit = { s -> maybeGreet(s) }

    override fun onBind(intent: Intent?): IBinder? = null

    private var promoted = false

    override fun onCreate() {
        super.onCreate()
        goForeground(arm = RosinHost.appOnScreen)
        RosinHost.ensure(this)
        overlay = RosinOverlay(this).also { it.start() }
        RosinHost.listen(stateFn)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val act = intent?.action
        // A notification button, MicArm or the open app: the moments Android allows the microphone to be added.
        goForeground(arm = act == ACTION_TOGGLE || act == ACTION_MINI || act == ACTION_ARM || act == ACTION_ARM_TALK || RosinHost.appOnScreen)
        when (act) {
            ACTION_STOP -> { stopSelf(); return START_NOT_STICKY }
            ACTION_MINI -> {
                RosinOverlay.setMinimized(this, !RosinOverlay.minimized(this))
                if (!RosinOverlay.enabled(this)) RosinOverlay.setEnabled(this, true)   // minimizing a hidden Rosin shows the orb
                overlay?.followMini()
                RosinHost.js("window.dispatchEvent(new Event('rosin-mini'))")
                goForeground(arm = false)
            }
            ACTION_ARM_TALK -> main.postDelayed({ RosinHost.js("window.RosinBrain && window.RosinBrain.micStart()") }, 250)
            ACTION_TOGGLE -> {
                if (!RosinOverlay.allowed(this)) {
                    try {
                        startActivity(Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            android.net.Uri.parse("package:$packageName")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    } catch (_: Exception) {}
                } else RosinOverlay.setEnabled(this, !RosinOverlay.enabled(this))
                goForeground()
            }
        }
        RosinHost.ensure(this)
        overlay?.refresh()
        // For automatic tests on emulators only (never on a real phone): show a line in the bubble.
        intent?.getStringExtra(EXTRA_TEST_SAY)?.takeIf { Build.TYPE != "user" }?.let { line ->
            RosinHost.onState(JSONObject().put("face", "happy").put("subs", line).put("talking", true), pinMs = 20_000)
            main.postDelayed({ RosinHost.onState(JSONObject().put("face", "normal")) }, 20_500)
        }
        // Also for emulator tests only: a liked song playing, for the music bar and the gold antennae.
        intent?.getStringExtra(EXTRA_TEST_MUSIC)?.takeIf { Build.TYPE != "user" }?.let { title ->
            val m = JSONObject().put("title", title).put("by", "Rosin's Test Band").put("playing", true).put("liked", true)
                .put("canLike", true).put("color", "#ffbf3f")
            RosinHost.onState(JSONObject().put("face", "normal").put("music", m), pinMs = 15_000)
        }
        // Also for emulator tests only: Rosin thinking ("yes"), for the "..." thought bubble, then answering ("no") or just done ("off").
        intent?.getStringExtra(EXTRA_TEST_THINK)?.takeIf { Build.TYPE != "user" }?.let { v ->
            val st = when (v) {
                "no" -> JSONObject().put("face", "happy").put("talking", true).put("subs", "Got it.")
                "off" -> JSONObject().put("face", "normal")
                else -> JSONObject().put("face", "normal").put("thinking", true)
            }
            RosinHost.onState(st, pinMs = if (v == "yes") 15_000 else 3_000)
        }
        return START_STICKY
    }

    /** Once the laptop answers after Rosin switches on, Rosin speaks up by itself instead of waiting minutes. */
    private fun maybeGreet(s: JSONObject) {
        if (greeted || !s.optString("status").startsWith("Ready")) return
        greeted = true
        main.postDelayed({
            RosinHost.js("window.RosinBrain && window.RosinBrain.settings.chatter && window.RosinBrain.chatterNow()")
        }, 12_000)
    }

    /** Shows (or updates) the notification. With arm, also adds the microphone to the service, which Android allows only
     *  at the moments named above; otherwise the service keeps what it has and only the notification changes. */
    private fun goForeground(arm: Boolean = false) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("rosin", getString(R.string.notif_channel), NotificationManager.IMPORTANCE_MIN))
        fun pi(code: Int, i: Intent, activity: Boolean = false) =
            if (activity) PendingIntent.getActivity(this, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            else PendingIntent.getService(this, code, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val open = pi(0, Intent(this, MainActivity::class.java).setAction(MainActivity.ACTION_OPEN), activity = true)
        val toggle = pi(1, Intent(this, RosinService::class.java).setAction(ACTION_TOGGLE))
        val stop = pi(2, Intent(this, RosinService::class.java).setAction(ACTION_STOP))
        val shrink = pi(3, Intent(this, RosinService::class.java).setAction(ACTION_MINI))
        val floating = RosinOverlay.allowed(this) && RosinOverlay.enabled(this)
        val mini = RosinOverlay.minimized(this)
        val b = Notification.Builder(this, "rosin")
            .setSmallIcon(R.drawable.ic_notif)
            .setContentTitle("Rosin is on")
            .setContentText(getString(if (!floating) R.string.notif_text_hidden else if (mini) R.string.notif_text_mini else R.string.notif_text))
            .setContentIntent(open)
            .setOngoing(true)
        if (RosinOverlay.allowed(this)) b.addAction(Notification.Action.Builder(null, if (floating && mini) "Maximize" else "Minimize", shrink).build())
        b.addAction(Notification.Action.Builder(null, if (floating) "Hide from screen" else "Show on screen", toggle).build())
        b.addAction(Notification.Action.Builder(null, "Switch off", stop).build())
        val n = b.build()
        val wantMic = arm && !micArmed && hasMic(this)
        if (promoted && !wantMic) { try { nm.notify(1, n) } catch (_: Exception) {}; return }
        val base = when {
            Build.VERSION.SDK_INT >= 34 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
            Build.VERSION.SDK_INT >= 29 -> ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            else -> 0
        }
        val withMic = Build.VERSION.SDK_INT >= 30 && (wantMic || micArmed)
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, if (withMic) base or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else base)
            else startForeground(1, n)
            promoted = true
            if (withMic) micArmed = true
        } catch (_: Exception) {
            // Android said no to the microphone right now: carry on without it (the orb's next tap tries again).
            try { if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, base) else startForeground(1, n); promoted = true } catch (_: Exception) {}
        }
    }

    override fun onDestroy() {
        micArmed = Build.VERSION.SDK_INT < 30
        main.removeCallbacksAndMessages(null)
        RosinHost.unlisten(stateFn)
        overlay?.stop(); overlay = null
        RosinHost.destroy()
        super.onDestroy()
    }
}
