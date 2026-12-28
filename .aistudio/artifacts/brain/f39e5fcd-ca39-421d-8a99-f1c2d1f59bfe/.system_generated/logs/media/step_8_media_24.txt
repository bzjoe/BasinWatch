package com.example.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.model.FloodThresholds
import com.example.model.HydrologyPoint
import com.example.ui.theme.HydroCyan
import com.example.ui.theme.HydroCyanBright
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.StageActionAmber
import com.example.ui.theme.StageMajorViolet
import com.example.ui.theme.StageMinorOrange
import com.example.ui.theme.StageModerateRed
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

@Composable
fun HydrographChart(
  timeline: List<HydrologyPoint>,
  thresholds: FloodThresholds,
  modifier: Modifier = Modifier,
) {
  if (timeline.isEmpty()) return

  val nowIndex = timeline.indexOfFirst { it.label == "Now" }.coerceAtLeast(0)
  var selectedIndex by remember(timeline) { mutableIntStateOf(nowIndex) }
  val selectedPoint = timeline.getOrElse(selectedIndex) { timeline.first() }

  val textMeasurer = rememberTextMeasurer()
  val gridColor = MaterialTheme.colorScheme.outline.copy(alpha = 0.45f)
  val labelColor = MaterialTheme.colorScheme.onSurfaceVariant
  val surfaceBg = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.35f)

  val stageValues =
    timeline.flatMap { listOfNotNull(it.observedStageFt, it.predictedStageFt) }
  val thresholdCandidates =
    listOfNotNull(thresholds.actionFt, thresholds.minorFt, thresholds.moderateFt)
  val maxObservedOrPred = stageValues.maxOrNull() ?: 5.0
  val maxThreshold =
    thresholdCandidates.filter { it <= maxObservedOrPred * 1.85 }.maxOrNull() ?: 0.0
  val minStage = max(0.0, (stageValues.minOrNull() ?: 0.0) - 0.8)
  val maxStage = max(minStage + 3.0, max(maxObservedOrPred, maxThreshold) + 1.2)
  val maxPrecip = max(0.5, timeline.maxOfOrNull { it.precipInches } ?: 0.5)

  Column(modifier = modifier.fillMaxWidth()) {
    // Interactive telemetry readout pill
    Surface(
      shape = RoundedCornerShape(10.dp),
      color = surfaceBg,
      modifier = Modifier.fillMaxWidth(),
    ) {
      Row(
        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Column {
          Text(
            text = if (selectedPoint.label == "Now") "CURRENT (T=0)" else "TIME ${selectedPoint.label}",
            style = MaterialTheme.typography.labelSmall,
            color = labelColor,
          )
          val stageText =
            when {
              selectedPoint.predictedStageFt != null && selectedIndex > nowIndex ->
                "Forecast ${String.format(Locale.US, "%.2f", selectedPoint.predictedStageFt)} ft"
              selectedPoint.observedStageFt != null ->
                "Observed ${String.format(Locale.US, "%.2f", selectedPoint.observedStageFt)} ft"
              else -> "No stage reading"
            }
          Text(
            text = stageText,
            fontFamily = JetBrainsMonoFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 14.sp,
            color = MaterialTheme.colorScheme.onSurface,
          )
        }
        Column(horizontalAlignment = Alignment.End) {
          Text(
            text = "HOURLY QPF",
            style = MaterialTheme.typography.labelSmall,
            color = labelColor,
          )
          Text(
            text = "${String.format(Locale.US, "%.2f", selectedPoint.precipInches)} in/hr",
            fontFamily = JetBrainsMonoFamily,
            fontWeight = FontWeight.SemiBold,
            fontSize = 14.sp,
            color = HydroCyanBright,
          )
        }
      }
    }

    Spacer(modifier = Modifier.height(10.dp))

    Box(
      modifier =
        Modifier
          .fillMaxWidth()
          .height(220.dp)
          .background(
            color = MaterialTheme.colorScheme.surface,
            shape = RoundedCornerShape(12.dp),
          )
          .pointerInput(timeline) {
            detectTapGestures { offset ->
              val plotLeft = 46.dp.toPx()
              val plotWidth = (size.width - plotLeft - 12.dp.toPx()).coerceAtLeast(1f)
              val fraction = ((offset.x - plotLeft) / plotWidth).coerceIn(0f, 1f)
              selectedIndex = (fraction * (timeline.size - 1)).roundToInt().coerceIn(0, timeline.lastIndex)
            }
          }
          .pointerInput(timeline) {
            detectDragGestures { change, _ ->
              change.consume()
              val plotLeft = 46.dp.toPx()
              val plotWidth = (size.width - plotLeft - 12.dp.toPx()).coerceAtLeast(1f)
              val fraction = ((change.position.x - plotLeft) / plotWidth).coerceIn(0f, 1f)
              selectedIndex = (fraction * (timeline.size - 1)).roundToInt().coerceIn(0, timeline.lastIndex)
            }
          },
    ) {
      Canvas(modifier = Modifier.matchParentSize()) {
        val leftPad = 46.dp.toPx()
        val rightPad = 12.dp.toPx()
        val topPad = 14.dp.toPx()
        val bottomPad = 26.dp.toPx()
        val plotW = (size.width - leftPad - rightPad).coerceAtLeast(1f)
        val plotH = (size.height - topPad - bottomPad).coerceAtLeast(1f)

        fun xForIndex(idx: Int): Float {
          if (timeline.size <= 1) return leftPad
          return leftPad + (idx.toFloat() / (timeline.size - 1)) * plotW
        }

        fun yForStage(stage: Double): Float {
          val norm = ((stage - minStage) / (maxStage - minStage)).coerceIn(0.0, 1.0)
          return topPad + plotH - (norm.toFloat() * plotH)
        }

        // 1. Horizontal stage gridlines & Y-axis labels
        val ticks = 4
        for (t in 0..ticks) {
          val v = minStage + (maxStage - minStage) * (t.toDouble() / ticks)
          val y = yForStage(v)
          drawLine(
            color = gridColor,
            start = Offset(leftPad, y),
            end = Offset(leftPad + plotW, y),
            strokeWidth = 1.dp.toPx(),
          )
          val txt = String.format(Locale.US, "%.1f", v)
          drawText(
            textMeasurer = textMeasurer,
            text = txt,
            topLeft = Offset(4.dp.toPx(), y - 7.dp.toPx()),
            style = TextStyle(fontFamily = JetBrainsMonoFamily, fontSize = 10.sp, color = labelColor),
          )
        }

        // 2. Precipitation hyetograph bars along bottom 28% of plot
        val barWidth = max(2.dp.toPx(), (plotW / timeline.size) * 0.65f)
        val maxBarHeight = plotH * 0.28f
        timeline.forEachIndexed { idx, pt ->
          if (pt.precipInches > 0.005) {
            val x = xForIndex(idx) - barWidth / 2f
            val h = ((pt.precipInches / maxPrecip).toFloat().coerceIn(0f, 1f)) * maxBarHeight
            drawRect(
              color = HydroCyanBright.copy(alpha = 0.30f),
              topLeft = Offset(x, topPad + plotH - h),
              size = Size(barWidth, h),
            )
          }
        }

        // 3. NWS Flood Threshold horizontal dashed lines
        val dash = PathEffect.dashPathEffect(floatArrayOf(10f, 8f), 0f)
        listOf(
          thresholds.actionFt to StageActionAmber,
          thresholds.minorFt to StageMinorOrange,
          thresholds.moderateFt to StageModerateRed,
          thresholds.majorFt to StageMajorViolet,
        ).forEach { (stage, color) ->
          if (stage != null && stage in minStage..maxStage) {
            val y = yForStage(stage)
            drawLine(
              color = color.copy(alpha = 0.8f),
              start = Offset(leftPad, y),
              end = Offset(leftPad + plotW, y),
              strokeWidth = 1.4.dp.toPx(),
              pathEffect = dash,
            )
          }
        }

        // 4. Vertical NOW divider
        val nowX = xForIndex(nowIndex)
        drawLine(
          color = labelColor.copy(alpha = 0.55f),
          start = Offset(nowX, topPad),
          end = Offset(nowX, topPad + plotH),
          strokeWidth = 1.2.dp.toPx(),
          pathEffect = PathEffect.dashPathEffect(floatArrayOf(6f, 6f), 0f),
        )

        // 5. Observed 24h stage curve + area fill
        val obsPath = Path()
        val obsFill = Path()
        var obsStarted = false
        var lastObsX = leftPad
        timeline.forEachIndexed { idx, pt ->
          val st = pt.observedStageFt
          if (st != null) {
            val x = xForIndex(idx)
            val y = yForStage(st)
            if (!obsStarted) {
              obsPath.moveTo(x, y)
              obsFill.moveTo(x, topPad + plotH)
              obsFill.lineTo(x, y)
              obsStarted = true
            } else {
              obsPath.lineTo(x, y)
              obsFill.lineTo(x, y)
            }
            lastObsX = x
          }
        }
        if (obsStarted) {
          obsFill.lineTo(lastObsX, topPad + plotH)
          obsFill.close()
          drawPath(
            path = obsFill,
            brush =
              Brush.verticalGradient(
                colors = listOf(HydroCyan.copy(alpha = 0.24f), Color.Transparent),
                startY = topPad,
                endY = topPad + plotH,
              ),
          )
          drawPath(
            path = obsPath,
            color = HydroCyan,
            style = Stroke(width = 2.6.dp.toPx(), cap = StrokeCap.Round),
          )
        }

        // 6. Predicted 48h stage curve
        val predPath = Path()
        var predStarted = false
        timeline.forEachIndexed { idx, pt ->
          val st = pt.predictedStageFt
          if (st != null) {
            val x = xForIndex(idx)
            val y = yForStage(st)
            if (!predStarted) {
              predPath.moveTo(x, y)
              predStarted = true
            } else {
              predPath.lineTo(x, y)
            }
          }
        }
        if (predStarted) {
          drawPath(
            path = predPath,
            color = StageActionAmber,
            style =
              Stroke(
                width = 2.6.dp.toPx(),
                cap = StrokeCap.Round,
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 7f), 0f),
              ),
          )
        }

        // 7. Scrubber crosshair & active dot
        val selX = xForIndex(selectedIndex)
        drawLine(
          color = labelColor.copy(alpha = 0.75f),
          start = Offset(selX, topPad),
          end = Offset(selX, topPad + plotH),
          strokeWidth = 1.dp.toPx(),
        )
        val selStage = selectedPoint.predictedStageFt ?: selectedPoint.observedStageFt
        if (selStage != null) {
          val selY = yForStage(selStage)
          drawCircle(
            color = Color.White,
            radius = 5.dp.toPx(),
            center = Offset(selX, selY),
          )
          drawCircle(
            color = if (selectedIndex > nowIndex) StageActionAmber else HydroCyan,
            radius = 3.5.dp.toPx(),
            center = Offset(selX, selY),
          )
        }

        // 8. X-axis timeline labels (-24h, Now, +24h, +48h)
        val labelIndices = listOf(0, nowIndex, min(timeline.lastIndex, nowIndex + 24), timeline.lastIndex).distinct()
        labelIndices.forEach { idx ->
          val lbl =
            when {
              idx == nowIndex -> "NOW"
              idx == 0 -> "-24h"
              idx == timeline.lastIndex -> "+48h"
              else -> "+${idx - nowIndex}h"
            }
          val x = (xForIndex(idx) - 12.dp.toPx()).coerceIn(leftPad, size.width - 36.dp.toPx())
          drawText(
            textMeasurer = textMeasurer,
            text = lbl,
            topLeft = Offset(x, topPad + plotH + 6.dp.toPx()),
            style = TextStyle(fontFamily = JetBrainsMonoFamily, fontSize = 10.sp, color = labelColor),
          )
        }
      }
    }

    Spacer(modifier = Modifier.height(8.dp))

    // Compact legend row
    Row(
      modifier = Modifier.fillMaxWidth(),
      horizontalArrangement = Arrangement.spacedBy(12.dp),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      LegendChip(color = HydroCyan, label = "Observed (ft)")
      LegendChip(color = StageActionAmber, label = "Forecast (ft)")
      LegendChip(color = HydroCyanBright.copy(alpha = 0.6f), label = "QPF Rain")
    }
  }
}

@Composable
private fun LegendChip(color: Color, label: String) {
  Row(verticalAlignment = Alignment.CenterVertically) {
    Box(
      modifier =
        Modifier
          .size(8.dp)
          .background(color = color, shape = CircleShape),
    )
    Spacer(modifier = Modifier.width(5.dp))
    Text(
      text = label,
      style = MaterialTheme.typography.bodyMedium,
      fontSize = 11.sp,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
  }
}
