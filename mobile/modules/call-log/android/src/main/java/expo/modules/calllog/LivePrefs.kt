package expo.modules.calllog

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * What live status needs to keep going when the app's JavaScript isn't running
 * (after Android restarts the service, or the phone reboots).
 *
 * The token here is only good for POST /live/report: it can't read anything, and
 * the server forgets it at logout. The lead map holds the last 10 digits of the
 * user's own leads' numbers, already on the phone for call tracking.
 */
object LivePrefs {
  private const val NAME = "precon.liveStatus"

  const val ENABLED = "enabled"
  const val URL = "url"
  const val TOKEN = "token"
  const val EVERY_SECONDS = "everySeconds"
  const val LEADS = "leads"
  const val PENDING_LEAD = "pendingLead"
  const val PENDING_AT = "pendingAt"
  const val STATE = "state"
  const val SINCE = "since"
  const val LEAD = "lead"
  const val LAST_OK_AT = "lastOkAt"
  const val LAST_ERROR = "lastError"

  /** A call placed from the app counts as that lead's call for this long. */
  const val PENDING_MS = 2 * 60 * 1000L

  fun get(context: Context): SharedPreferences = context.getSharedPreferences(NAME, Context.MODE_PRIVATE)

  @Volatile private var leadCache: Map<String, String>? = null

  fun saveLeads(context: Context, leads: Map<String, String>) {
    get(context).edit().putString(LEADS, JSONObject(leads).toString()).apply()
    leadCache = HashMap(leads)
  }

  /** The lead whose number this is, or null. Only the last 10 digits are compared, as in call tracking. */
  fun leadFor(context: Context, number: String?): String? {
    if (number.isNullOrBlank()) return null
    val key = number.filter { it.isDigit() }.takeLast(10)
    if (key.length < 6) return null
    val leads = leadCache ?: load(context).also { leadCache = it }
    return leads[key]
  }

  private fun load(context: Context): Map<String, String> {
    val map = HashMap<String, String>()
    try {
      val json = JSONObject(get(context).getString(LEADS, null) ?: return map)
      for (key in json.keys()) map[key] = json.getString(key)
    } catch (_: Exception) {
      // unreadable: no matches until the next sync sends the list again
    }
    return map
  }

  fun clearAll(context: Context) {
    get(context).edit().clear().apply()
    leadCache = null
  }

  private val iso = ThreadLocal.withInitial {
    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
  }

  fun isoTime(ms: Long): String = iso.get()!!.format(Date(ms))
}
