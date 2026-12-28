package com.example.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val DarkColorScheme =
  darkColorScheme(
    primary = HydroCyanBright,
    onPrimary = NavyDeep,
    primaryContainer = NavySurface,
    onPrimaryContainer = HydroIce,
    secondary = Color(0xFF64B5F6),
    onSecondary = NavyDeep,
    background = Color(0xFF071524),
    onBackground = IceText,
    surface = NavyCardDark,
    onSurface = IceText,
    surfaceVariant = Color(0xFF183652),
    onSurfaceVariant = Color(0xFFA6C0D6),
    outline = Color(0xFF284D6E),
    error = StageModerateRed,
  )

private val LightColorScheme =
  lightColorScheme(
    primary = HydroCyan,
    onPrimary = Color.White,
    primaryContainer = HydroIce,
    onPrimaryContainer = NavyDeep,
    secondary = NavySurface,
    onSecondary = Color.White,
    background = PaperBg,
    onBackground = InkDark,
    surface = Color.White,
    onSurface = InkDark,
    surfaceVariant = Color(0xFFE6EEF4),
    onSurfaceVariant = SlateMuted,
    outline = SlateBorder,
    error = StageModerateRed,
  )

@Composable
fun BasinWatchTheme(
  darkTheme: Boolean = isSystemInDarkTheme(),
  content: @Composable () -> Unit,
) {
  val colorScheme = if (darkTheme) DarkColorScheme else LightColorScheme
  MaterialTheme(
    colorScheme = colorScheme,
    typography = BasinTypography,
    content = content,
  )
}
