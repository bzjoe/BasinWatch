package com.example.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material.icons.outlined.WaterDrop
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.R
import com.example.model.RiverGauge
import com.example.model.RunoffProfile
import com.example.model.WatershedSnapshot
import com.example.ui.components.HydrographChart
import com.example.ui.theme.HydroCyanBright
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NavyDeep
import java.util.Locale

@Composable
fun OverviewScreen(
  snapshot: WatershedSnapshot,
  selectedProfile: RunoffProfile,
  onSelectProfile: (RunoffProfile) -> Unit,
  onSelectGauge: (String) -> Unit,
  onRefreshGps: () -> Unit,
  onCertifySnapshot: () -> Unit,
  onOpenMap: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val calc = snapshot.calculation
  val risk = calc.projectedRiskLevel
  val selectedGauge = snapshot.selectedGauge

  LazyColumn(
    modifier = modifier.fillMaxSize(),
    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    // 1. Authoritative Hero Status Banner
    item {
      Box(
        modifier =
          Modifier
            .widthIn(max = 720.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(NavyDeep),
      ) {
        Image(
          painter = painterResource(id = R.drawable.img_watershed_hero),
          contentDescription = null,
          contentScale = ContentScale.Crop,
          modifier = Modifier.matchParentSize().alpha(0.32f),
        )
        Box(
          modifier =
            Modifier
              .matchParentSize()
              .background(
                Brush.verticalGradient(
                  colors = listOf(NavyDeep.copy(alpha = 0.72f), NavyDeep.copy(alpha = 0.94f)),
                ),
              ),
        )
        Column(modifier = Modifier.padding(18.dp)) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Surface(
              color = risk.color().copy(alpha = 0.22f),
              shape = RoundedCornerShape(50),
              border = androidx.compose.foundation.BorderStroke(1.dp, risk.color()),
            ) {
              Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
              ) {
                Box(
                  modifier =
                    Modifier
                      .size(8.dp)
                      .background(risk.color(), CircleShape),
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text(
                  text = risk.shortBadge,
                  fontFamily = JetBrainsMonoFamily,
                  fontWeight = FontWeight.Bold,
                  fontSize = 11.sp,
                  color = Color.White,
                )
              }
            }
            Text(
              text = "CONFIDENCE ${calc.confidenceScorePct}%",
              fontFamily = JetBrainsMonoFamily,
              fontSize = 11.sp,
              color = HydroCyanBright,
            )
          }

          Spacer(modifier = Modifier.height(12.dp))
          Text(
            text = snapshot.watershed.name,
            style = MaterialTheme.typography.headlineSmall,
            color = Color.White,
          )
          Spacer(modifier = Modifier.height(4.dp))
          Text(
            text =
              "HUC-12 ${snapshot.watershed.huc12}  •  ${
                String.format(Locale.US, "%.1f", snapshot.watershed.areaSqMi)
              } sq mi  •  ${snapshot.watershed.huc8Name}",
            fontFamily = JetBrainsMonoFamily,
            fontSize = 11.sp,
            color = Color(0xFFB3CDE0),
          )
          Spacer(modifier = Modifier.height(10.dp))
          Text(
            text = risk.guidance,
            style = MaterialTheme.typography.bodyMedium,
            color = Color(0xFFE2E8F0),
          )

          Spacer(modifier = Modifier.height(14.dp))

          // Primary action bar
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
          ) {
            Button(
              onClick = onCertifySnapshot,
              colors = ButtonDefaults.buttonColors(containerColor = HydroCyanBright, contentColor = NavyDeep),
              modifier =
                Modifier
                  .weight(1f)
                  .heightIn(min = 48.dp)
                  .testTag("certify_snapshot_button"),
            ) {
              Icon(Icons.Default.Verified, contentDescription = null, modifier = Modifier.size(18.dp))
              Spacer(modifier = Modifier.width(6.dp))
              Text("Log Insurance Proof", fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            OutlinedButton(
              onClick = onRefreshGps,
              colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
              border = androidx.compose.foundation.BorderStroke(1.dp, Color.White.copy(alpha = 0.35f)),
              modifier =
                Modifier
                  .heightIn(min = 48.dp)
                  .testTag("refresh_gps_button"),
            ) {
              Icon(Icons.Default.MyLocation, contentDescription = "Refresh GPS location", modifier = Modifier.size(18.dp))
              Spacer(modifier = Modifier.width(4.dp))
              Text("GPS")
            }
          }
        }
      }
    }

    // 2. Active Official NWS Bulletins (if any)
    if (snapshot.activeNwsAlerts.isNotEmpty()) {
      item {
        Card(
          colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.error.copy(alpha = 0.12f)),
          border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.error.copy(alpha = 0.45f)),
          modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
        ) {
          Column(modifier = Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
              Icon(
                Icons.Default.Warning,
                contentDescription = "Active NWS Bulletin",
                tint = MaterialTheme.colorScheme.error,
              )
              Spacer(modifier = Modifier.width(8.dp))
              Text(
                text = "ACTIVE NWS BULLETIN (${snapshot.activeNwsAlerts.size})",
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.error,
              )
            }
            snapshot.activeNwsAlerts.take(2).forEach { alert ->
              Spacer(modifier = Modifier.height(6.dp))
              Text(
                text = alert.headline,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
              )
              Text(
                text = "${alert.senderName} • Severity: ${alert.severity}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
          }
        }
      }
    }

    // 3. Key Hydrologic Telemetry Grid (2x2)
    item {
      Column(
        modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          MetricTile(
            label = "OBSERVED STAGE",
            value = selectedGauge?.currentStageFt?.let { String.format(Locale.US, "%.2f ft", it) } ?: "Ungauged",
            subtitle =
              selectedGauge?.let {
                val sign = if (it.rateOfRiseFtPerHr >= 0) "+" else ""
                "Trend: $sign${String.format(Locale.US, "%.2f", it.rateOfRiseFtPerHr)} ft/hr"
              } ?: "QPF synthetic depth",
            modifier = Modifier.weight(1f),
          )
          MetricTile(
            label = "PROJECTED PEAK",
            value = String.format(Locale.US, "%.2f ft", calc.projectedPeakStageFt),
            subtitle =
              if (calc.timeToPeakHrs > 0.0) {
                "Peak in ~${calc.timeToPeakHrs.toInt()} hrs"
              } else {
                "Steady baseflow"
              },
            accentColor = risk.color(),
            modifier = Modifier.weight(1f),
          )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
          MetricTile(
            label = "24H FORECAST QPF",
            value = String.format(Locale.US, "%.2f in", calc.totalForecastPrecip24hIn),
            subtitle = "48h total: ${String.format(Locale.US, "%.2f", calc.totalForecastPrecip48hIn)} in",
            modifier = Modifier.weight(1f),
          )
          MetricTile(
            label = "SMALL-BASIN RUNOFF",
            value = String.format(Locale.US, "%.0f cfs", calc.peakRunoffCfs),
            subtitle = "Tc ${String.format(Locale.US, "%.1f", calc.timeOfConcentrationHrs)} hr • CN ${calc.curveNumber}",
            modifier = Modifier.weight(1f),
          )
        }
      }
    }

    // 4. Interactive 72h Hydrograph & Land-Cover Curve Number Tuner
    item {
      Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)),
        modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
      ) {
        Column(modifier = Modifier.padding(16.dp)) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Column(modifier = Modifier.weight(1f)) {
              Text("72-Hour Stage & QPF Hydrograph", style = MaterialTheme.typography.titleLarge)
              Text(
                text =
                  selectedGauge?.let {
                    "Ref: USGS ${it.siteCode} (${String.format(Locale.US, "%.1f", it.distanceKm)} km) • ${it.thresholds.source}"
                  } ?: "Small-Watershed Synthetic Stage Profile (${snapshot.precipSourceLabel})",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
            Icon(
              Icons.Outlined.WaterDrop,
              contentDescription = null,
              tint = MaterialTheme.colorScheme.primary,
            )
          }

          Spacer(modifier = Modifier.height(12.dp))
          HydrographChart(
            timeline = calc.timeline,
            thresholds = selectedGauge?.thresholds ?: com.example.hydrology.HydrologyEngine.deriveFallbackThresholds(listOf(calc.baselineStageFt), calc.baselineStageFt),
          )

          Spacer(modifier = Modifier.height(12.dp))
          Text(
            text = "SMALL-WATERSHED LAND COVER (NRCS CURVE NUMBER)",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
          Spacer(modifier = Modifier.height(6.dp))
          Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
          ) {
            RunoffProfile.entries.forEach { profile ->
              FilterChip(
                selected = profile == selectedProfile,
                onClick = { onSelectProfile(profile) },
                label = { Text("${profile.label} (${profile.curveNumber})") },
                modifier = Modifier.testTag("runoff_chip_${profile.name.lowercase(Locale.US)}"),
              )
            }
          }
          Spacer(modifier = Modifier.height(6.dp))
          Text(
            text = calc.methodologySummary,
            style = MaterialTheme.typography.bodyMedium,
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
      }
    }

    // 5. Nearby USGS River Gauges Header
    item {
      Row(
        modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Column {
          Text("Nearby River Gauges (${snapshot.nearbyGauges.size})", style = MaterialTheme.typography.titleLarge)
          Text(
            text = "Tap a station to re-route watershed calculations",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
        OutlinedButton(
          onClick = onOpenMap,
          modifier = Modifier.heightIn(min = 48.dp).testTag("open_map_from_overview"),
        ) {
          Icon(Icons.Default.LocationOn, contentDescription = null, modifier = Modifier.size(16.dp))
          Spacer(modifier = Modifier.width(4.dp))
          Text("Map")
        }
      }
    }

    if (snapshot.nearbyGauges.isEmpty()) {
      item {
        Card(
          colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
          border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)),
          modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
        ) {
          Column(modifier = Modifier.padding(16.dp)) {
            Text("Un-gauged Small Watershed", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(4.dp))
            Text(
              text = "No active USGS stream gauges found within 100 km. BasinWatch is computing runoff and flood risk directly from HUC-12 catchment geometry and ${snapshot.precipSourceLabel}.",
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
          }
        }
      }
    } else {
      items(snapshot.nearbyGauges, key = { it.siteCode }) { gauge ->
        GaugeRowCard(
          gauge = gauge,
          isSelected = gauge.siteCode == selectedGauge?.siteCode,
          onClick = { onSelectGauge(gauge.siteCode) },
        )
      }
    }

    // 6. Provenance Footer
    item {
      Row(
        modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth().padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Icon(
          Icons.Default.Shield,
          contentDescription = null,
          tint = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.size(16.dp),
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text(
          text = "Public telemetry: USGS NWIS, USGS WBD HUC-12, NOAA NWS (${snapshot.nwsGridpoint ?: "N/A"}). Independent monitoring tool; not an official government agency product.",
          style = MaterialTheme.typography.bodyMedium,
          fontSize = 11.sp,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
  }
}

@Composable
private fun MetricTile(
  label: String,
  value: String,
  subtitle: String,
  modifier: Modifier = Modifier,
  accentColor: Color? = null,
) {
  Card(
    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)),
    modifier = modifier,
  ) {
    Column(modifier = Modifier.padding(14.dp)) {
      Text(
        text = label,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      Spacer(modifier = Modifier.height(6.dp))
      Text(
        text = value,
        fontFamily = JetBrainsMonoFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 20.sp,
        color = accentColor ?: MaterialTheme.colorScheme.onSurface,
      )
      Spacer(modifier = Modifier.height(2.dp))
      Text(
        text = subtitle,
        style = MaterialTheme.typography.bodyMedium,
        fontSize = 12.sp,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

@Composable
private fun GaugeRowCard(
  gauge: RiverGauge,
  isSelected: Boolean,
  onClick: () -> Unit,
) {
  val borderColor =
    if (isSelected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline.copy(alpha = 0.45f)
  Card(
    colors =
      CardDefaults.cardColors(
        containerColor =
          if (isSelected) {
            MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.35f)
          } else {
            MaterialTheme.colorScheme.surface
          },
      ),
    border = androidx.compose.foundation.BorderStroke(if (isSelected) 1.6.dp else 1.dp, borderColor),
    modifier =
      Modifier
        .widthIn(max = 720.dp)
        .fillMaxWidth()
        .clickable(onClick = onClick)
        .testTag("gauge_card_${gauge.siteCode}"),
  ) {
    Row(
      modifier = Modifier.padding(14.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.SpaceBetween,
    ) {
      Column(modifier = Modifier.weight(1f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
          Box(
            modifier =
              Modifier
                .size(10.dp)
                .background(gauge.currentRisk.color(), CircleShape),
          )
          Spacer(modifier = Modifier.width(8.dp))
          Text(
            text = "USGS ${gauge.siteCode} • ${String.format(Locale.US, "%.1f", gauge.distanceKm)} km",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.primary,
          )
        }
        Spacer(modifier = Modifier.height(4.dp))
        Text(
          text = gauge.name,
          style = MaterialTheme.typography.titleMedium,
          maxLines = 2,
          overflow = TextOverflow.Ellipsis,
        )
        Text(
          text = gauge.thresholds.source,
          style = MaterialTheme.typography.bodyMedium,
          fontSize = 11.sp,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      Spacer(modifier = Modifier.width(12.dp))
      Column(horizontalAlignment = Alignment.End) {
        Text(
          text = gauge.currentStageFt?.let { String.format(Locale.US, "%.2f ft", it) } ?: "--",
          fontFamily = JetBrainsMonoFamily,
          fontWeight = FontWeight.Bold,
          fontSize = 16.sp,
        )
        Text(
          text = gauge.currentFlowCfs?.let { String.format(Locale.US, "%.0f cfs", it) } ?: "No flow",
          fontFamily = JetBrainsMonoFamily,
          fontSize = 11.sp,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
  }
}
