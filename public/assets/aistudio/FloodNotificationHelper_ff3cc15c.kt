package com.example.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.example.MainActivity
import com.example.R
import com.example.model.FloodRiskLevel
import java.util.Locale

object FloodNotificationHelper {

  const val CHANNEL_URGENT_ALERTS = "flood_urgent_alerts"
  const val CHANNEL_MONITOR_STATUS = "watershed_monitoring"
  private const val NOTIFICATION_ID_URGENT = 4001

  fun ensureChannels(context: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    val alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
    val audioAttrs =
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    val urgentChannel =
      NotificationChannel(
        CHANNEL_URGENT_ALERTS,
        "Urgent Flood & Flash-Runoff Alerts",
        NotificationManager.IMPORTANCE_HIGH,
      ).apply {
        description = "Real-time watershed flood stage and NWS flash flood alerts."
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 350, 180, 350, 180, 500)
        setSound(alarmSound, audioAttrs)
      }

    val monitorChannel =
      NotificationChannel(
        CHANNEL_MONITOR_STATUS,
        "Watershed Telemetry Updates",
        NotificationManager.IMPORTANCE_DEFAULT,
      ).apply {
        description = "Routine periodic HUC-12 watershed verification updates."
      }

    manager.createNotificationChannel(urgentChannel)
    manager.createNotificationChannel(monitorChannel)
  }

  fun hasNotificationPermission(context: Context): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
        PackageManager.PERMISSION_GRANTED
    } else {
      true
    }
  }

  fun sendFloodAlertNotification(
    context: Context,
    riskLevel: FloodRiskLevel,
    watershedName: String,
    huc12: String,
    projectedPeakStageFt: Double,
    precip24hIn: Double,
    verificationCode: String?,
  ): Boolean {
    ensureChannels(context)
    if (!hasNotificationPermission(context)) return false

    val launchIntent =
      Intent(context, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
    val pendingIntent =
      PendingIntent.getActivity(
        context,
        0,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    val title = "${riskLevel.shortBadge}: $watershedName (HUC $huc12)"
    val summary =
      String.format(
        Locale.US,
        "Projected peak stage %.2f ft • 24h QPF %.2f in. %s",
        projectedPeakStageFt,
        precip24hIn,
        riskLevel.guidance,
      )
    val bigText =
      buildString {
        append(summary)
        if (!verificationCode.isNullOrBlank()) {
          append("\nAudit ID: $verificationCode")
        }
      }

    val notification =
      NotificationCompat.Builder(context, CHANNEL_URGENT_ALERTS)
        .setSmallIcon(R.drawable.ic_launcher_foreground)
        .setContentTitle(title)
        .setContentText(summary)
        .setStyle(NotificationCompat.BigTextStyle().bigText(bigText))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_ALARM)
        .setColor(riskLevel.colorHex.toInt())
        .setAutoCancel(true)
        .setContentIntent(pendingIntent)
        .build()

    NotificationManagerCompat.from(context).notify(NOTIFICATION_ID_URGENT, notification)
    return true
  }
}
