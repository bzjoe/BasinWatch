package com.example.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.example.data.local.UserSettings
import com.example.model.FloodRiskLevel
import com.example.notifications.FloodNotificationHelper
import java.util.Locale

@Composable
fun AlertsSettingsScreen(
  settings: UserSettings,
  onToggleBackgroundMonitoring: (Boolean) -> Unit,
  onSelectMinAlertLevel: (FloodRiskLevel) -> Unit,
  onRequestNotificationPermission: () -> Unit,
  onSendTestAlert: () -> Unit,
  onInspectCoordinates: (Double, Double, String) -> Unit,
  modifier: Modifier = Modifier,
) {
  val context = LocalContext.current
  val hasNotifPerm = FloodNotificationHelper.hasNotificationPermission(context)

  var latInput by remember(settings.lastLat) {
    mutableStateOf(settings.lastLat?.let { String.format(Locale.US, "%.4f", it) } ?: "")
  }
  var lonInput by remember(settings.lastLon) {
    mutableStateOf(settings.lastLon?.let { String.format(Locale.US, "%.4f", it) } ?: "")
  }
  var coordError by remember { mutableStateOf<String?>(null) }

  LazyColumn(
    modifier = modifier.fillMaxSize(),
    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    // 1. Push Notification Controls
    item {
      Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)),
        modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
      ) {
        Column(modifier = Modifier.padding(16.dp)) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.NotificationsActive, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
            Spacer(modifier = Modifier.width(8.dp))
            Text("Urgent Push Notifications", style = MaterialTheme.typography.titleLarge)
          }
          Spacer(modifier = Modifier.height(8.dp))
          if (!hasNotifPerm) {
            Text(
              text = "Notification permission is currently disabled. Grant permission to receive urgent real-time flood alerts.",
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.error,
            )
            Spacer(modifier = Modifier.height(8.dp))
            Button(
              onClick = onRequestNotificationPermission,
              modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("grant_notification_button"),
            ) {
              Text("Enable Urgent Alert Notifications")
            }
            Spacer(modifier = Modifier.height(10.dp))
          }

          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Column(modifier = Modifier.weight(1f)) {
              Text("15-Minute Background Watch", style = MaterialTheme.typography.titleMedium)
              Text(
                text = "Monitors saved watershed for NWS warnings & rising USGS stage",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
            Switch(
              checked = settings.backgroundMonitoringEnabled,
              onCheckedChange = onToggleBackgroundMonitoring,
              modifier = Modifier.testTag("background_watch_switch"),
            )
          }

          Spacer(modifier = Modifier.height(12.dp))
          Text("Minimum Alert Trigger Stage", style = MaterialTheme.typography.titleMedium)
          Spacer(modifier = Modifier.height(6.dp))
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            listOf(
              FloodRiskLevel.ACTION,
              FloodRiskLevel.MINOR,
              FloodRiskLevel.MODERATE,
              FloodRiskLevel.MAJOR,
            ).forEach { level ->
              FilterChip(
                selected = settings.minAlertLevel == level,
                onClick = { onSelectMinAlertLevel(level) },
                label = { Text(level.shortBadge) },
                modifier = Modifier.testTag("threshold_chip_${level.name.lowercase(Locale.US)}"),
              )
            }
          }

          Spacer(modifier = Modifier.height(12.dp))
          OutlinedButton(
            onClick = {
              if (!hasNotifPerm) {
                onRequestNotificationPermission()
              } else {
                onSendTestAlert()
              }
            },
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("send_test_alert_button"),
          ) {
            Icon(Icons.Default.NotificationsActive, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(modifier = Modifier.width(8.dp))
            Text("Send Test Urgent Flood Alert")
          }
        }
      }
    }

    // 2. Manual Coordinate Inspector (Live USGS/NOAA query for any basin)
    item {
      Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)),
        modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
      ) {
        Column(modifier = Modifier.padding(16.dp)) {
          Text("Watershed Coordinate Inspector", style = MaterialTheme.typography.titleLarge)
          Spacer(modifier = Modifier.height(4.dp))
          Text(
            text = "Query live USGS HUC-12 boundaries, stream gauges, and NOAA QPF for any property coordinate.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
          Spacer(modifier = Modifier.height(10.dp))
          Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedTextField(
              value = latInput,
              onValueChange = {
                latInput = it
                coordError = null
              },
              label = { Text("Latitude") },
              singleLine = true,
              keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
              modifier = Modifier.weight(1f).testTag("coord_lat_input"),
            )
            OutlinedTextField(
              value = lonInput,
              onValueChange = {
                lonInput = it
                coordError = null
              },
              label = { Text("Longitude") },
              singleLine = true,
              keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
              modifier = Modifier.weight(1f).testTag("coord_lon_input"),
            )
          }
          if (coordError != null) {
            Spacer(modifier = Modifier.height(6.dp))
            Text(
              text = coordError ?: "",
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.error,
            )
          }
          Spacer(modifier = Modifier.height(12.dp))
          Button(
            onClick = {
              val lat = latInput.trim().toDoubleOrNull()
              val lon = lonInput.trim().toDoubleOrNull()
              if (lat == null || lon == null || lat !in -85.0..85.0 || lon !in -180.0..180.0) {
                coordError = "Enter valid decimal coordinates (Lat -85..85, Lon -180..180)."
              } else {
                onInspectCoordinates(lat, lon, "Manual Coordinate Query")
              }
            },
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("inspect_coord_button"),
          ) {
            Icon(Icons.Default.Search, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(modifier = Modifier.width(8.dp))
            Text("Inspect Watershed")
          }
        }
      }
    }
  }
}
