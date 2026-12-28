package com.example.ui.screens

import android.content.Intent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.local.AlertRecordEntity
import com.example.data.local.AuditRecordFactory
import com.example.model.FloodRiskLevel
import com.example.ui.theme.JetBrainsMonoFamily
import java.util.Locale

@Composable
fun InsuranceLedgerScreen(
  records: List<AlertRecordEntity>,
  canCaptureNow: Boolean,
  onCaptureCertifiedSnapshot: () -> Unit,
  onDeleteRecord: (Long) -> Unit,
  modifier: Modifier = Modifier,
) {
  val context = LocalContext.current
  var showMethodology by remember { mutableStateOf(false) }

  LazyColumn(
    modifier = modifier.fillMaxSize(),
    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
    verticalArrangement = Arrangement.spacedBy(12.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    // 1. Insurance Documentation Header Card
    item {
      Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)),
        modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
      ) {
        Column(modifier = Modifier.padding(16.dp)) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
              Icons.Default.Verified,
              contentDescription = null,
              tint = MaterialTheme.colorScheme.primary,
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
              text = "Insurance & Hydrologic Audit Ledger",
              style = MaterialTheme.typography.titleLarge,
            )
          }
          Spacer(modifier = Modifier.height(6.dp))
          Text(
            text = "Every flood alert and certified snapshot is sealed with UTC timestamp, GPS coordinates, USGS HUC-12 boundary ID, gauge telemetry, NRCS TR-55 parameters, and a SHA-256 verification digest for insurer claim or mitigation review.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
          Spacer(modifier = Modifier.height(12.dp))
          Button(
            onClick = onCaptureCertifiedSnapshot,
            enabled = canCaptureNow,
            modifier =
              Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .testTag("ledger_capture_button"),
          ) {
            Icon(Icons.Default.Verified, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(modifier = Modifier.width(8.dp))
            Text("Create Certified Snapshot Now")
          }
        }
      }
    }

    // 2. Underwriting & Small-Watershed Methodology Expandable Card
    item {
      Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f)),
        modifier =
          Modifier
            .widthIn(max = 720.dp)
            .fillMaxWidth()
            .clickable { showMethodology = !showMethodology }
            .testTag("methodology_card"),
      ) {
        Column(modifier = Modifier.padding(14.dp)) {
          Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
          ) {
            Text(
              text = "Small-Watershed & Underwriting Methodology",
              style = MaterialTheme.typography.titleMedium,
            )
            Icon(
              imageVector = if (showMethodology) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
              contentDescription = "Toggle methodology details",
            )
          }
          AnimatedVisibility(visible = showMethodology) {
            Column(modifier = Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
              Text(
                text = "• Spatial Granularity: Resolves exact 12-digit USGS Watershed Boundary Dataset (HUC-12, typically 10–40 sq mi) rather than county-wide generalizations.",
                style = MaterialTheme.typography.bodyMedium,
              )
              Text(
                text = "• Small-Basin Runoff Physics: Applies USDA/NRCS TR-55 Curve Number infiltration loss and Kirpich Time-of-Concentration unit hydrograph convolution over NOAA NWS Quantitative Precipitation Forecasts (QPF).",
                style = MaterialTheme.typography.bodyMedium,
              )
              Text(
                text = "• Un-rated Creek Coverage: When an adjacent small-watershed USGS gauge lacks official NOAA NWPS flood categories, BasinWatch computes a transparent Hydraulic Bankfull Reference alongside raw observed stage/cfs.",
                style = MaterialTheme.typography.bodyMedium,
              )
              Text(
                text = "• Record Integrity: Each dossier computes a deterministic SHA-256 digest over sensor values and timestamps to support claims adjusters and flood mitigation verification.",
                style = MaterialTheme.typography.bodyMedium,
              )
            }
          }
        }
      }
    }

    // 3. Saved Audit Records
    if (records.isEmpty()) {
      item {
        Card(
          colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
          border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.45f)),
          modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
        ) {
          Column(
            modifier = Modifier.padding(28.dp).fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
          ) {
            Icon(
              Icons.Outlined.Description,
              contentDescription = null,
              modifier = Modifier.size(40.dp),
              tint = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(modifier = Modifier.height(10.dp))
            Text("No Certified Records Yet", style = MaterialTheme.typography.titleMedium)
            Spacer(modifier = Modifier.height(4.dp))
            Text(
              text = "Tap 'Create Certified Snapshot Now' above or whenever a flood threshold is triggered to archive an insurance-ready dossier.",
              style = MaterialTheme.typography.bodyMedium,
              color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
          }
        }
      }
    } else {
      items(records, key = { it.id }) { record ->
        AuditRecordCard(
          record = record,
          onShare = {
            val text = AuditRecordFactory.formatInsuranceDossier(record)
            val intent =
              Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, "BasinWatch Flood Verification ${record.verificationCode}")
                putExtra(Intent.EXTRA_TEXT, text)
              }
            context.startActivity(Intent.createChooser(intent, "Export Insurance Verification Dossier"))
          },
          onDelete = { onDeleteRecord(record.id) },
        )
      }
    }
  }
}

@Composable
private fun AuditRecordCard(
  record: AlertRecordEntity,
  onShare: () -> Unit,
  onDelete: () -> Unit,
) {
  val risk =
    runCatching { FloodRiskLevel.valueOf(record.riskLevel) }.getOrDefault(FloodRiskLevel.NORMAL)

  Card(
    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
    border = androidx.compose.foundation.BorderStroke(1.dp, MaterialTheme.colorScheme.outline.copy(alpha = 0.5f)),
    modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
  ) {
    Column(modifier = Modifier.padding(14.dp)) {
      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Surface(
          color = risk.color().copy(alpha = 0.16f),
          shape = RoundedCornerShape(6.dp),
        ) {
          Text(
            text = "${risk.shortBadge} • ${record.verificationCode}",
            fontFamily = JetBrainsMonoFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 11.sp,
            color = risk.color(),
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
          )
        }
        IconButton(
          onClick = onDelete,
          modifier = Modifier.size(48.dp).testTag("delete_record_${record.id}"),
        ) {
          Icon(
            Icons.Default.DeleteOutline,
            contentDescription = "Delete audit record",
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
      }

      Text(
        text = "${record.watershedName} (HUC-12 ${record.huc12})",
        style = MaterialTheme.typography.titleMedium,
      )
      Text(
        text = "UTC ${record.capturedAtIso} • Trigger: ${record.triggerSource}",
        fontFamily = JetBrainsMonoFamily,
        fontSize = 11.sp,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
      )
      Spacer(modifier = Modifier.height(8.dp))

      Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
      ) {
        Text(
          text = "Obs: ${record.observedStageFt?.let { String.format(Locale.US, "%.2f ft", it) } ?: "N/A"}",
          fontFamily = JetBrainsMonoFamily,
          fontSize = 12.sp,
        )
        Text(
          text = "Peak: ${String.format(Locale.US, "%.2f ft", record.projectedPeakStageFt)}",
          fontFamily = JetBrainsMonoFamily,
          fontWeight = FontWeight.Bold,
          fontSize = 12.sp,
        )
        Text(
          text = "24h QPF: ${String.format(Locale.US, "%.2f in", record.forecastPrecip24hIn)}",
          fontFamily = JetBrainsMonoFamily,
          fontSize = 12.sp,
        )
      }

      Spacer(modifier = Modifier.height(6.dp))
      Box(
        modifier =
          Modifier
            .fillMaxWidth()
            .background(
              MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.5f),
              RoundedCornerShape(6.dp),
            )
            .padding(horizontal = 8.dp, vertical = 6.dp),
      ) {
        Text(
          text = "SHA-256: ${record.sha256Digest.take(32)}...",
          fontFamily = JetBrainsMonoFamily,
          fontSize = 10.sp,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }

      Spacer(modifier = Modifier.height(10.dp))
      OutlinedButton(
        onClick = onShare,
        modifier =
          Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .testTag("share_dossier_${record.id}"),
      ) {
        Icon(Icons.Default.Share, contentDescription = null, modifier = Modifier.size(16.dp))
        Spacer(modifier = Modifier.width(6.dp))
        Text("Export / Share Verification Dossier")
      }
    }
  }
}
