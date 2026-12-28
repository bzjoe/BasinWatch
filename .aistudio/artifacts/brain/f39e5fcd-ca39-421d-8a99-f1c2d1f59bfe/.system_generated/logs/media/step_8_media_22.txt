package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.Science
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Water
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.model.FloodRiskLevel
import com.example.model.WatershedSnapshot
import com.example.ui.theme.HydroCyanBright
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NavyDeep
import java.util.Locale

@Composable
fun HelpScreen(
  activeSnapshot: WatershedSnapshot?,
  onGoToAlerts: () -> Unit,
  modifier: Modifier = Modifier,
) {
  LazyColumn(
    modifier = modifier.fillMaxSize().testTag("help_screen_list"),
    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    // 1. Overview Header Card
    item {
      Surface(
        shape = RoundedCornerShape(16.dp),
        color = NavyDeep,
        modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
      ) {
        Column(modifier = Modifier.padding(18.dp)) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
              imageVector = Icons.AutoMirrored.Filled.HelpOutline,
              contentDescription = null,
              tint = HydroCyanBright,
              modifier = Modifier.size(24.dp),
            )
            Spacer(modifier = Modifier.width(10.dp))
            Text(
              text = "BasinWatch Operations & Warning Guide",
              style = MaterialTheme.typography.titleLarge,
              color = Color.White,
            )
          }
          Spacer(modifier = Modifier.height(8.dp))
          Text(
            text = "How to navigate BasinWatch, interpret hydrograph and map telemetry, and understand how flood warnings are calculated for your selected watershed—including small HUC-12 creeks.",
            style = MaterialTheme.typography.bodyMedium,
            color = Color(0xFFD6E4F0),
          )
        }
      }
    }

    // 2. Live Context Card for Currently Selected Watershed
    if (activeSnapshot != null) {
      item {
        val calc = activeSnapshot.calculation
        val gauge = activeSnapshot.selectedGauge
        val thresholds = gauge?.thresholds
        Card(
          colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.28f)),
          border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.45f)),
          modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth().testTag("help_active_watershed_card"),
        ) {
          Column(modifier = Modifier.padding(16.dp)) {
            Text(
              text = "CURRENTLY SELECTED WATERSHED",
              style = MaterialTheme.typography.labelSmall,
              color = MaterialTheme.colorScheme.primary,
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
              text = "${activeSnapshot.watershed.name} (HUC-12 ${activeSnapshot.watershed.huc12})",
              style = MaterialTheme.typography.titleMedium,
            )
            Spacer(modifier = Modifier.height(6.dp))
            Text(
              text = buildString {
                append("Area: ${String.format(Locale.US, "%.1f", activeSnapshot.watershed.areaSqMi)} sq mi • ")
                append("Land-Cover CN: ${calc.curveNumber} • ")
                append("Concentration Time Tc: ${String.format(Locale.US, "%.1f", calc.timeOfConcentrationHrs)} hrs")
              },
              fontFamily = JetBrainsMonoFamily,
              fontSize = 11.sp,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(modifier = Modifier.height(6.dp))
            Text(
              text =
                if (gauge != null) {
                  "Warnings for this basin currently route predicted runoff onto USGS ${gauge.siteCode} (${gauge.name}, ${String.format(Locale.US, "%.1f", gauge.distanceKm)} km away) using ${thresholds?.source ?: "stage thresholds"}."
                } else {
                  "No active USGS stream gauge is within 100 km of this coordinate, so warnings use local HUC-12 QPF runoff modeling and hydraulic depth estimates."
                },
              style = MaterialTheme.typography.bodyMedium,
            )
            if (thresholds != null) {
              Spacer(modifier = Modifier.height(8.dp))
              Text(
                text =
                  "Triggers — Action: ${fmtFt(thresholds.actionFt)} | Minor: ${fmtFt(thresholds.minorFt)} | Moderate: ${fmtFt(thresholds.moderateFt)} | Major: ${fmtFt(thresholds.majorFt)}",
                fontFamily = JetBrainsMonoFamily,
                fontSize = 11.sp,
                color = MaterialTheme.colorScheme.onSurface,
              )
            }
          }
        }
      }
    }

    // 3. How Flood Warnings Are Calculated for Your Watershed
    item {
      HelpSectionCard(
        icon = Icons.Default.Science,
        title = "How Flood Warnings Work for Your Watershed",
      ) {
        StepBlock(
          step = "1. HUC-12 Small-Watershed Resolution",
          body = "From your device GPS (or any point you tap on the map), BasinWatch queries the USGS Watershed Boundary Dataset to isolate your exact 12-digit Hydrologic Unit (HUC-12, typically 10–40 sq mi) rather than broad county-wide averages.",
        )
        HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
        StepBlock(
          step = "2. Real-Time River Gauge & Rain Fusion",
          body = "The app pulls 15-minute observed stage (ft), streamflow (cfs), and 3-hour rate of rise (dH/dt) from nearby USGS NWIS stations, official flood categories from NOAA NWPS, active NOAA NWS weather bulletins, and 48-hour Quantitative Precipitation Forecasts (QPF).",
        )
        HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
        StepBlock(
          step = "3. NRCS TR-55 Small-Basin Runoff Calculation",
          body = "Using your selected land-cover Curve Number (CN 62 Forested to CN 88 Urban), BasinWatch calculates soil retention S = (1000 / CN) - 10, excess rainfall runoff, and watershed Time of Concentration (Tc). Smaller HUC-12 basins produce shorter Tc values so flash-flood surges are detected earlier.",
        )
        HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
        StepBlock(
          step = "4. Stage Routing & Un-Rated Creek Protection",
          body = "Hourly excess runoff is convolved through a triangular unit hydrograph and routed onto your selected gauge using a Q^0.40 stage-discharge relation plus current momentum (dH/dt). If a small creek gauge lacks official NOAA flood categories, BasinWatch derives a Hydraulic Bankfull Reference from observed flow variance so small watersheds still trigger timely warnings.",
        )
        HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
        StepBlock(
          step = "5. Threshold Crossing & NWS Bulletin Escalation",
          body = "Your projected 48-hour peak stage is checked against Action, Minor, Moderate, and Major thresholds. If an active NOAA NWS Flood Watch, Flood Warning, or Flash Flood Warning covers your point, BasinWatch automatically elevates the risk level to match or exceed the official bulletin.",
        )
      }
    }

    // 4. Flood Warning Severity Tiers
    item {
      HelpSectionCard(
        icon = Icons.Default.NotificationsActive,
        title = "Warning Tiers & Push Notification Behavior",
      ) {
        FloodRiskLevel.entries.forEachIndexed { idx, level ->
          if (idx > 0) Spacer(modifier = Modifier.height(8.dp))
          Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Top,
          ) {
            Box(
              modifier =
                Modifier
                  .padding(top = 4.dp)
                  .size(12.dp)
                  .background(level.color(), CircleShape),
            )
            Spacer(modifier = Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
              Text(
                text = "${level.shortBadge} — ${level.displayName}",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
              )
              Text(
                text = level.guidance,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
          }
        }
        Spacer(modifier = Modifier.height(10.dp))
        Surface(
          shape = RoundedCornerShape(10.dp),
          color = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.55f),
          modifier = Modifier.fillMaxWidth(),
        ) {
          Text(
            text = "Background Watch runs every 15 minutes when enabled. Urgent push notifications fire immediately whenever risk reaches your chosen trigger stage or escalates to a higher tier (with a 2-hour repeat cooldown at the same tier), and each alert is automatically logged to the Insurance Ledger.",
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier.padding(12.dp),
          )
        }
      }
    }

    // 5. Using Each Tab in the App
    item {
      HelpSectionCard(
        icon = Icons.Default.Water,
        title = "Using BasinWatch Tabs & Controls",
      ) {
        StepBlock(
          step = "Watershed Tab (Dashboard)",
          body = "Review your HUC-12 basin status, observed vs. projected peak stage, and 24h/48h QPF. Drag or tap across the 72-hour Hydrograph to inspect any hour, tap Curve Number chips (Urban / Suburban / Ag / Forested) to match local imperviousness, or tap any nearby USGS gauge card to re-route projections onto that station.",
        )
        HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
        StepBlock(
          step = "Map Tab (Interactive Basin Visualization)",
          body = "Switch between USGS Topo contours and Street tiles, view the shaded HUC-12 watershed polygon, and tap colored gauge markers to inspect stage and flood thresholds. Enable 'Inspect Any Basin' (or long-press anywhere on the map) to evaluate another creek or property, or tap 'My GPS' to return to your location.",
        )
        HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
        StepBlock(
          step = "Insurance Tab (Audit Ledger & Dossiers)",
          body = "Tap 'Create Certified Snapshot Now' at any time to seal current GPS coordinates, HUC-12 ID, USGS gauge values, NOAA QPF, and runoff parameters with a UTC timestamp and SHA-256 digest. Tap 'Export / Share Verification Dossier' on any record to send a formatted underwriting/claims report.",
        )
        HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
        StepBlock(
          step = "Alerts Tab (Thresholds & Coordinate Inspector)",
          body = "Configure your minimum alert tier (Action through Major), toggle 15-minute background monitoring, send a test urgent alert to verify notification sound/banner delivery, or type decimal Latitude/Longitude coordinates to check another location.",
        )
        Spacer(modifier = Modifier.height(12.dp))
        Button(
          onClick = onGoToAlerts,
          modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("help_open_alerts_button"),
        ) {
          Icon(Icons.Default.NotificationsActive, contentDescription = null, modifier = Modifier.size(18.dp))
          Spacer(modifier = Modifier.width(8.dp))
          Text("Configure Alert Thresholds & Test Push")
        }
      }
    }

    // 6. Data Attribution & Independence Notice
    item {
      Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.4f)),
        modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
      ) {
        Row(
          modifier = Modifier.padding(14.dp),
          verticalAlignment = Alignment.Top,
        ) {
          Icon(
            Icons.Default.Shield,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(18.dp),
          )
          Spacer(modifier = Modifier.width(10.dp))
          Text(
            text = "Data Provenance: BasinWatch consumes public telemetry from USGS NWIS, USGS National Map WBD, NOAA NWPS, and NOAA NWS APIs. BasinWatch is an independent hydrologic monitoring application and is not affiliated with or endorsed by NOAA or USGS. Always heed official local emergency evacuation orders.",
            style = MaterialTheme.typography.bodyMedium,
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
      }
    }
  }
}

@Composable
private fun HelpSectionCard(
  icon: ImageVector,
  title: String,
  content: @Composable () -> Unit,
) {
  Card(
    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)),
    modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
  ) {
    Column(modifier = Modifier.padding(16.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(
          imageVector = icon,
          contentDescription = null,
          tint = MaterialTheme.colorScheme.primary,
          modifier = Modifier.size(20.dp),
        )
        Spacer(modifier = Modifier.width(8.dp))
        Text(
          text = title,
          style = MaterialTheme.typography.titleLarge,
        )
      }
      Spacer(modifier = Modifier.height(12.dp))
      content()
    }
  }
}

@Composable
private fun StepBlock(step: String, body: String) {
  Column {
    Text(
      text = step,
      style = MaterialTheme.typography.titleMedium,
      color = MaterialTheme.colorScheme.onSurface,
    )
    Spacer(modifier = Modifier.height(3.dp))
    Text(
      text = body,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
  }
}

private fun fmtFt(v: Double?): String =
  v?.let { String.format(Locale.US, "%.1f ft", it) } ?: "--"
