package dev.tavernworks.rosin

import android.app.Activity
import android.os.Bundle

/**
 * A see-through screen that's open for a blink, so Android lets Rosin's service use the microphone with the app
 * closed (Android only allows that while one of Rosin's screens is showing, or from its notification). The small
 * orb opens it on its first tap when the service hasn't got the microphone yet; it asks the service to add the
 * microphone and start listening, then closes. It shows nothing and never appears in recent apps.
 */
class MicArm : Activity() {
    override fun onResume() {
        super.onResume()
        RosinService.arm(this, talk = true)
        finish()
        @Suppress("DEPRECATION") overridePendingTransition(0, 0)
    }
}
