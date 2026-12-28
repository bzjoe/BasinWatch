package com.example.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.TouchApp
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.model.WatershedSnapshot
import com.example.ui.components.MapBaseLayer
import com.example.ui.components.WatershedMapView
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.StageActionAmber
import com.example.ui.theme.StageMajorViolet
import com.example.ui.theme.StageMinorOrange
import com.example.ui.theme.StageModerateRed
import java.util.Locale

@Composable
fun MapScreen(
  snapshot: WatershedSnapshot,
  onSelectGauge: (String) -> Unit,
  onInspectMapPoint: (Double, Double) -> Unit,
  onRefreshGps: () -> Unit,
  modifier: Modifier = Modifier,
) {
  var baseLayer by remember { mutableStateOf(MapBaseLayer.USGS_TOPO) }
  var inspectMode by remember { mutableStateOf(false) }
  var recenterSignal by remember { mutableIntStateOf(0) }
  val selectedGauge = snapshot.selectedGauge

  Box(modifier = modifier.fillMaxSize()) {
    WatershedMapView(
      userLocation = snapshot.location,
      watershed = snapshot.watershed,
      gauges = snapshot.nearbyGauges,
      selectedGaugeId = snapshot.selectedGaugeId,
      baseLayer = baseLayer,
      inspectMode = inspectMode,
      recenterSignal = recenterSignal,
      onSelectGauge = onSelectGauge,
      onInspectMapPoint = { lat, lon ->
        inspectMode = false
        onInspectMapPoint(lat, lon)
      },
      modifier = Modifier.fillMaxSize(),
    )

    // Top Floating Watershed & Layer Controls
    Column(
      modifier = Modifier.align(Alignment.TopCenter).fillMaxWidth().padding(12.dp),
      verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.94f),
        tonalElevation = 4.dp,
        shadowElevation = 4.dp,
      ) {
        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Column(modifier = Modifier.weight(1f)) {
              Text(
                text = snapshot.watershed.name,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
              )
              Text(
                text = "HUC-12 ${snapshot.watershed.huc12} • ${String.format(Locale.US, "%.1f", snapshot.watershed.areaSqMi)} sq mi",
                fontFamily = JetBrainsMonoFamily,
                fontSize = 11.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
            Surface(
              color = snapshot.calculation.projectedRiskLevel.color().copy(alpha = 0.16f),
              shape = RoundedCornerShape(8.dp),
            ) {
              Text(
                text = snapshot.calculation.projectedRiskLevel.shortBadge,
                fontFamily = JetBrainsMonoFamily,
                fontWeight = FontWeight.Bold,
                fontSize = 11.sp,
                color = snapshot.calculation.projectedRiskLevel.color(),
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
              )
            }
          }
          Spacer(modifier = Modifier.height(6.dp))
          Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(
              selected = baseLayer == MapBaseLayer.USGS_TOPO,
              onClick = {
                baseLayer =
                  if (baseLayer == MapBaseLayer.USGS_TOPO) MapBaseLayer.STREET else MapBaseLayer.USGS_TOPO
              },
              leadingIcon = { Icon(Icons.Default.Layers, contentDescription = null, modifier = Modifier.size(16.dp)) },
              label = { Text(baseLayer.label) },
              modifier = Modifier.testTag("map_layer_toggle"),
            )
            FilterChip(
              selected = inspectMode,
              onClick = { inspectMode = !inspectMode },
              leadingIcon = { Icon(Icons.Default.TouchApp, contentDescription = null, modifier = Modifier.size(16.dp)) },
              label = { Text(if (inspectMode) "Tap Map Now..." else "Inspect Any Basin") },
              modifier = Modifier.testTag("map_inspect_toggle"),
            )
          }
        }
      }
    }

    // Bottom Gauge Flood Stage Ladder & GPS Recenter FAB
    Column(
      modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(12.dp),
      verticalArrangement = Arrangement.spacedBy(10.dp),
      horizontalAlignment = Alignment.End,
    ) {
      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        SmallFloatingActionButton(
          onClick = { recenterSignal++ },
          containerColor = MaterialTheme.colorScheme.surface,
          modifier = Modifier.size(48.dp).testTag("map_recenter_fab"),
        ) {
          Icon(Icons.Default.MyLocation, contentDescription = "Center map on monitored point")
        }
        FloatingActionButton(
          onClick = onRefreshGps,
          containerColor = MaterialTheme.colorScheme.primary,
          modifier = Modifier.heightIn(min = 48.dp).testTag("map_gps_refresh_fab"),
        ) {
          Row(
            modifier = Modifier.padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Icon(Icons.Default.MyLocation, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(modifier = Modifier.width(6.dp))
            Text("My GPS", fontWeight = FontWeight.SemiBold)
          }
        }
      }

      Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface.copy(alpha = 0.96f)),
        elevation = CardDefaults.cardElevation(defaultElevation = 6.dp),
        modifier = Modifier.fillMaxWidth(),
      ) {
        Column(modifier = Modifier.padding(14.dp)) {
          if (selectedGauge != null) {
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.SpaceBetween,
              verticalAlignment = Alignment.CenterVertically,
            ) {
              Column(modifier = Modifier.weight(1f)) {
                Text(
                  text = "USGS ${selectedGauge.siteCode} (${String.format(Locale.US, "%.1f", selectedGauge.distanceKm)} km)",
                  fontFamily = JetBrainsMonoFamily,
                  fontSize = 11.sp,
                  color = MaterialTheme.colorScheme.primary,
                )
                Text(
                  text = selectedGauge.name,
                  style = MaterialTheme.typography.titleMedium,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                )
              }
              Text(
                text = selectedGauge.currentStageFt?.let { String.format(Locale.US, "%.2f ft", it) } ?: "--",
                fontFamily = JetBrainsMonoFamily,
                fontWeight = FontWeight.Bold,
                fontSize = 18.sp,
              )
            }
            Spacer(modifier = Modifier.height(8.dp))
            Row(
              modifier = Modifier.fillMaxWidth(),
              horizontalArrangement = Arrangement.SpaceBetween,
            ) {
              ThresholdBadge("ACT", selectedGauge.thresholds.actionFt, StageActionAmber)
              ThresholdBadge("MIN", selectedGauge.thresholds.minorFt, StageMinorOrange)
              ThresholdBadge("MOD", selectedGauge.thresholds.moderateFt, StageModerateRed)
              ThresholdBadge("MAJ", selectedGauge.thresholds.majorFt, StageMajorViolet)
            }
          } else {
            Text(
              text = "No nearby USGS stream gauge — displaying HUC-12 QPF runoff estimate (${String.format(Locale.US, "%.2f", snapshot.calculation.projectedPeakStageFt)} ft peak).",
              style = MaterialTheme.typography.bodyMedium,
            )
          }
        }
      }
    }
  }
}

@Composable
private fun ThresholdBadge(code: String, stageFt: Double?, color: Color) {
  Column(horizontalAlignment = Alignment.CenterHorizontally) {
    Text(
      text = code,
      fontFamily = JetBrainsMonoFamily,
      fontWeight = FontWeight.Bold,
      fontSize = 10.sp,
      color = color,
    )
    Text(
      text = stageFt?.let { String.format(Locale.US, "%.1f'", it) } ?: "--",
      fontFamily = JetBrainsMonoFamily,
      fontSize = 12.sp,
    )
  }
}
