package expo.modules.calllog

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** After the phone restarts or the app is updated: live status carries on if the user is still logged in. */
class LiveBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val prefs = LivePrefs.get(context)
    if (!prefs.getBoolean(LivePrefs.ENABLED, false)) return
    // Whatever call was going on before the restart is over.
    prefs.edit().putString(LivePrefs.STATE, "IDLE").putLong(LivePrefs.SINCE, System.currentTimeMillis()).remove(LivePrefs.LEAD).apply()
    LiveStatusService.start(context)
  }
}
