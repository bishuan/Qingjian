package io.github.bishuan.qingjian.tts

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import java.util.Locale

/**
 * Keeps 听书 going in the background and on the lock screen (PRD F-TT-07):
 * a media-playback foreground service whose notification carries the book,
 * the chapter and the controls of TtsPlayer's media session.
 */
class TtsService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Show the notification first: a foreground-service start must reach
    // startForeground() within seconds, whatever the intent asks for.
    try {
      val n = build(this)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(NOTIFICATION, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
      } else {
        startForeground(NOTIFICATION, n)
      }
    } catch (t: Throwable) {
      Log.e(TAG, "startForeground", t)
    }
    when (intent?.action) {
      ACTION_TOGGLE -> TtsPlayer.toggle()
      ACTION_NEXT -> TtsPlayer.next()
      ACTION_PREV -> TtsPlayer.prev()
      ACTION_STOP -> TtsPlayer.stop()
    }
    return START_NOT_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // The App was swiped away: nobody is left to follow the book.
    TtsPlayer.stop()
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  companion object {
    private const val TAG = "QingjianTts"
    private const val CHANNEL = "qingjian-tts"
    private const val NOTIFICATION = 20261211
    private const val ACTION_TOGGLE = "io.github.bishuan.qingjian.tts.TOGGLE"
    private const val ACTION_NEXT = "io.github.bishuan.qingjian.tts.NEXT"
    private const val ACTION_PREV = "io.github.bishuan.qingjian.tts.PREV"
    private const val ACTION_STOP = "io.github.bishuan.qingjian.tts.STOP"

    @Volatile private var instance: TtsService? = null

    fun start(context: Context) {
      val i = Intent(context, TtsService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(i) else context.startService(i)
      } catch (t: Throwable) {
        // Not allowed from the background: playback still works while the App is open.
        Log.w(TAG, "cannot start the playback service: $t")
      }
    }

    fun stop(context: Context) {
      val s = instance
      if (s == null) {
        context.stopService(Intent(context, TtsService::class.java))
        return
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        s.stopForeground(Service.STOP_FOREGROUND_REMOVE)
      } else {
        @Suppress("DEPRECATION")
        s.stopForeground(true)
      }
      s.stopSelf()
    }

    /** Redraws the notification (state, chapter, cover changed). */
    fun refresh() {
      val s = instance ?: return
      try {
        val nm = s.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION, build(s))
      } catch (t: Throwable) {
        Log.w(TAG, "notification: $t")
      }
    }

    private fun zh(context: Context): Boolean {
      val l: Locale? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        context.resources.configuration.locales[0]
      } else {
        @Suppress("DEPRECATION")
        context.resources.configuration.locale
      }
      return (l ?: Locale.getDefault()).language == "zh"
    }

    private fun action(context: Context, action: String, code: Int): PendingIntent =
      PendingIntent.getService(
        context,
        code,
        Intent(context, TtsService::class.java).setAction(action),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )

    private fun build(context: Context): Notification {
      val zh = zh(context)
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
        nm.createNotificationChannel(
          NotificationChannel(CHANNEL, if (zh) "听书" else "Listening", NotificationManager.IMPORTANCE_LOW).apply {
            setShowBadge(false)
          },
        )
      }
      val (title, chapter, playing) = TtsPlayer.nowPlaying()
      val session = TtsPlayer.mediaSession()
      val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Notification.Builder(context, CHANNEL)
      } else {
        @Suppress("DEPRECATION")
        Notification.Builder(context)
      }
      @Suppress("DEPRECATION")
      val actions = listOf(
        Notification.Action.Builder(android.R.drawable.ic_media_previous, if (zh) "上一句" else "Previous", action(context, ACTION_PREV, 1)).build(),
        if (playing) {
          Notification.Action.Builder(android.R.drawable.ic_media_pause, if (zh) "暂停" else "Pause", action(context, ACTION_TOGGLE, 2)).build()
        } else {
          Notification.Action.Builder(android.R.drawable.ic_media_play, if (zh) "播放" else "Play", action(context, ACTION_TOGGLE, 2)).build()
        },
        Notification.Action.Builder(android.R.drawable.ic_media_next, if (zh) "下一句" else "Next", action(context, ACTION_NEXT, 3)).build(),
        Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, if (zh) "关闭" else "Close", action(context, ACTION_STOP, 4)).build(),
      )
      for (a in actions) b.addAction(a)
      b.setSmallIcon(R.drawable.qj_tts_notification)
        .setContentTitle(title.ifEmpty { if (zh) "青简" else "Qingjian" })
        .setContentText(chapter)
        .setOngoing(playing)
        .setShowWhen(false)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setDeleteIntent(action(context, ACTION_STOP, 5))
        .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
      TtsPlayer.coverArt()?.let { b.setLargeIcon(it) }
      context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
        b.setContentIntent(PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE))
      }
      return b.build()
    }
  }
}
