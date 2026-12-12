package expo.modules.calllog

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.telephony.TelephonyManager
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Live status: tells the server whether this phone is idle, ringing or on a call,
 * while the user is logged in to the app.
 *
 * It runs as a foreground service with a permanent notification, so Android keeps it
 * going with the app in the background. It sends only the state, when it started and,
 * when the other number is one of the user's leads, that lead's id. Any other number
 * never leaves this class. It never records or listens to anything.
 *
 * Every report also counts as a heartbeat; one is sent every minute even when nothing
 * changes, so the board can show "not reporting" when the phone goes quiet.
 */
class LiveStatusService : Service() {
  companion object {
    private const val CHANNEL = "precon_live_status"
    private const val NOTIFICATION_ID = 4107

    @Volatile var running = false
      private set

    /** Starts it (or nudges it to report now). Never throws: false if Android refused. */
    fun start(context: Context): Boolean = try {
      val intent = Intent(context, LiveStatusService::class.java)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
      true
    } catch (e: Exception) {
      LivePrefs.get(context).edit().putString(LivePrefs.LAST_ERROR, "Android didn't let live status start (${e.javaClass.simpleName}). Open the app to try again.").apply()
      false
    }

    fun stop(context: Context) {
      try {
        context.stopService(Intent(context, LiveStatusService::class.java))
      } catch (_: Exception) {
      }
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private var executor: ExecutorService = Executors.newSingleThreadExecutor()
  private var receiver: BroadcastReceiver? = null

  private val heartbeat = object : Runnable {
    override fun run() {
      report()
      val every = LivePrefs.get(this@LiveStatusService).getInt(LivePrefs.EVERY_SECONDS, 60).coerceIn(30, 300)
      handler.postDelayed(this, every * 1000L)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val prefs = LivePrefs.get(this)
    if (!prefs.getBoolean(LivePrefs.ENABLED, false) || prefs.getString(LivePrefs.TOKEN, null) == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    try {
      showNotification()
    } catch (e: Exception) {
      prefs.edit().putString(LivePrefs.LAST_ERROR, "Android didn't let live status start (${e.javaClass.simpleName}). Open the app to try again.").apply()
      stopSelf()
      return START_NOT_STICKY
    }
    running = true
    if (receiver == null) listen()
    if (!prefs.contains(LivePrefs.STATE)) setState("IDLE", null, System.currentTimeMillis())
    handler.removeCallbacks(heartbeat)
    handler.post(heartbeat)
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    handler.removeCallbacks(heartbeat)
    receiver?.let {
      try {
        unregisterReceiver(it)
      } catch (_: Exception) {
      }
    }
    receiver = null
    executor.shutdown()
    super.onDestroy()
  }

  private fun showNotification() {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL, "Live status", NotificationManager.IMPORTANCE_LOW)
      channel.description = "Shows while Precon Sump shares your call status (idle, ringing, on a call) with your team."
      channel.setShowBadge(false)
      manager.createNotificationChannel(channel)
    }
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    val notification = builder
      .setSmallIcon(android.R.drawable.sym_action_call)
      .setContentTitle("Live status is on")
      .setContentText("Sharing your call status with Precon while you're logged in. Numbers are never shared.")
      .setOngoing(true)
      .setContentIntent(open)
      .build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun listen() {
    val r = object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        val state = when (intent.getStringExtra(TelephonyManager.EXTRA_STATE)) {
          TelephonyManager.EXTRA_STATE_IDLE -> "IDLE"
          TelephonyManager.EXTRA_STATE_RINGING -> "RINGING"
          TelephonyManager.EXTRA_STATE_OFFHOOK -> "ON_CALL"
          else -> return
        }
        // Present only with the call-log permission; Android sends the change once without it and once with it.
        @Suppress("DEPRECATION")
        val number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)
        changed(state, number)
      }
    }
    val filter = IntentFilter(TelephonyManager.ACTION_PHONE_STATE_CHANGED)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) registerReceiver(r, filter, Context.RECEIVER_EXPORTED) else registerReceiver(r, filter)
      receiver = r
    } catch (_: Exception) {
      // Without the phone-state permission there's nothing to hear; the heartbeat still shows the app is running.
    }
  }

  private fun changed(state: String, number: String?) {
    val prefs = LivePrefs.get(this)
    val previous = prefs.getString(LivePrefs.STATE, "IDLE")
    val previousLead = prefs.getString(LivePrefs.LEAD, null)
    val now = System.currentTimeMillis()
    val matched = LivePrefs.leadFor(this, number)

    if (state == previous) {
      // The second broadcast for the same change, now with the number: add the lead if it's one.
      if (state != "IDLE" && previousLead == null && matched != null) {
        prefs.edit().putString(LivePrefs.LEAD, matched).apply()
        report()
      }
      return
    }

    var lead: String? = null
    if (state != "IDLE") {
      lead = matched
        ?: (if (previous == "RINGING") previousLead else null) // answered the lead who was ringing
        ?: pendingLead(now) // a call placed from the app's Call button
    }
    if (state == "IDLE") prefs.edit().remove(LivePrefs.PENDING_LEAD).apply()
    setState(state, lead, now)
    report()
  }

  private fun pendingLead(now: Long): String? {
    val prefs = LivePrefs.get(this)
    val lead = prefs.getString(LivePrefs.PENDING_LEAD, null) ?: return null
    return if (now - prefs.getLong(LivePrefs.PENDING_AT, 0) <= LivePrefs.PENDING_MS) lead else null
  }

  private fun setState(state: String, lead: String?, since: Long) {
    val editor = LivePrefs.get(this).edit().putString(LivePrefs.STATE, state).putLong(LivePrefs.SINCE, since)
    if (lead == null) editor.remove(LivePrefs.LEAD) else editor.putString(LivePrefs.LEAD, lead)
    editor.apply()
  }

  /** Sends the current state, off the main thread. */
  private fun report() {
    val prefs = LivePrefs.get(this)
    val url = prefs.getString(LivePrefs.URL, null) ?: return
    val token = prefs.getString(LivePrefs.TOKEN, null) ?: return
    val body = JSONObject()
      .put("state", prefs.getString(LivePrefs.STATE, "IDLE"))
      .put("since", LivePrefs.isoTime(prefs.getLong(LivePrefs.SINCE, System.currentTimeMillis())))
    prefs.getString(LivePrefs.LEAD, null)?.let { body.put("leadId", it) }
    if (executor.isShutdown) return
    executor.execute { post(url, token, body.toString()) }
  }

  private fun post(url: String, token: String, body: String) {
    val prefs = LivePrefs.get(this)
    var connection: HttpURLConnection? = null
    try {
      connection = (URL(url).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 15_000
        readTimeout = 15_000
        doOutput = true
        setRequestProperty("Content-Type", "application/json")
        setRequestProperty("Accept", "application/json")
        setRequestProperty("X-Live-Token", token)
      }
      connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
      val code = connection.responseCode
      when {
        code in 200..299 -> prefs.edit().putLong(LivePrefs.LAST_OK_AT, System.currentTimeMillis()).remove(LivePrefs.LAST_ERROR).apply()
        code == 401 -> {
          // The server switched this token off (logged out elsewhere, or the account was disabled).
          // Only if it's still the saved one: the app may have just started again with a new token.
          synchronized(LivePrefs) {
            if (prefs.getString(LivePrefs.TOKEN, null) == token) {
              prefs.edit().putBoolean(LivePrefs.ENABLED, false).remove(LivePrefs.TOKEN)
                .putString(LivePrefs.LAST_ERROR, "The server turned live status off for this phone. Open the app to turn it back on.").commit()
              handler.post { stopSelf() }
            }
          }
        }
        else -> prefs.edit().putString(LivePrefs.LAST_ERROR, "The server answered $code. Will try again.").apply()
      }
    } catch (_: IOException) {
      prefs.edit().putString(LivePrefs.LAST_ERROR, "No internet connection. Will try again.").apply()
    } catch (e: Exception) {
      prefs.edit().putString(LivePrefs.LAST_ERROR, "Could not send (${e.javaClass.simpleName}). Will try again.").apply()
    } finally {
      connection?.disconnect()
    }
  }
}

/** Is a permission granted? Never throws. */
internal fun granted(context: Context, permission: String) =
  try {
    context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
  } catch (_: Exception) {
    false
  }

internal val PHONE_STATE = Manifest.permission.READ_PHONE_STATE
