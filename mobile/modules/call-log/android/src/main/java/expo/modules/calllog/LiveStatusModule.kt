package expo.modules.calllog

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The app's side of live status (see LiveStatusService). Nothing here throws:
 * a refused permission or an Android restriction shows up in status() instead.
 */
class LiveStatusModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PreconLiveStatus")

    /** Turns it on with the server's device token: url is the full /live/report address. */
    AsyncFunction("start") { url: String, token: String, everySeconds: Int ->
      val context = context() ?: return@AsyncFunction false
      val prefs = LivePrefs.get(context)
      val fresh = prefs.getString(LivePrefs.TOKEN, null) != token
      synchronized(LivePrefs) {
        val editor = prefs.edit()
          .putBoolean(LivePrefs.ENABLED, true)
          .putString(LivePrefs.URL, url)
          .putString(LivePrefs.TOKEN, token)
          .putInt(LivePrefs.EVERY_SECONDS, everySeconds)
          .remove(LivePrefs.LAST_ERROR)
        if (fresh) editor.remove(LivePrefs.LAST_OK_AT)
        editor.commit()
      }
      LiveStatusService.start(context)
    }

    /** Logout: stops, and forgets the token, the lead list and everything else. */
    AsyncFunction("stop") {
      val context = context() ?: return@AsyncFunction null
      LivePrefs.clearAll(context)
      LiveStatusService.stop(context)
      null
    }

    /** The user's leads by number key (last 10 digits) -> lead id, from call tracking's list. */
    AsyncFunction("setLeads") { leads: Map<String, String> ->
      context()?.let { LivePrefs.saveLeads(it, leads) }
      null
    }

    /** The app is about to dial this lead: the next call counts as theirs. */
    AsyncFunction("setPendingLead") { leadId: String? ->
      val context = context() ?: return@AsyncFunction null
      val editor = LivePrefs.get(context).edit()
      if (leadId == null) editor.remove(LivePrefs.PENDING_LEAD) else editor.putString(LivePrefs.PENDING_LEAD, leadId).putLong(LivePrefs.PENDING_AT, System.currentTimeMillis())
      editor.apply()
      null
    }

    AsyncFunction("status") {
      val context = context() ?: return@AsyncFunction mapOf<String, Any?>("running" to false)
      val prefs = LivePrefs.get(context)
      mapOf(
        "running" to LiveStatusService.running,
        "enabled" to prefs.getBoolean(LivePrefs.ENABLED, false),
        "state" to prefs.getString(LivePrefs.STATE, "IDLE"),
        "sinceMs" to prefs.getLong(LivePrefs.SINCE, 0).toDouble(),
        "onLead" to (prefs.getString(LivePrefs.LEAD, null) != null),
        "lastOkAtMs" to (if (prefs.contains(LivePrefs.LAST_OK_AT)) prefs.getLong(LivePrefs.LAST_OK_AT, 0).toDouble() else null),
        "lastError" to prefs.getString(LivePrefs.LAST_ERROR, null),
        "phoneState" to granted(context, PHONE_STATE),
        "callLog" to granted(context, Manifest.permission.READ_CALL_LOG),
        "notifications" to (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || granted(context, Manifest.permission.POST_NOTIFICATIONS)),
        "batteryUnrestricted" to batteryUnrestricted(context),
        "brand" to Build.MANUFACTURER,
        "model" to Build.MODEL,
        "sdk" to Build.VERSION.SDK_INT
      )
    }

    /** Asks Android to let the app run in the background; falls back to the battery settings list, then the app's page. */
    AsyncFunction("openBatterySettings") {
      val context = context() ?: return@AsyncFunction false
      val pkg = Uri.parse("package:${context.packageName}")
      open(context, Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkg)) ||
        open(context, Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) ||
        open(context, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg))
    }
  }

  private fun context(): Context? = appContext.reactContext?.applicationContext

  private fun batteryUnrestricted(context: Context) = try {
    (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(context.packageName)
  } catch (_: Exception) {
    false
  }

  private fun open(context: Context, intent: Intent): Boolean = try {
    val activity = appContext.currentActivity
    if (activity != null) activity.startActivity(intent) else context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    true
  } catch (_: Exception) {
    false
  }
}
