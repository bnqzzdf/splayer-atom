export type ThemeMode = "light" | "dark" | "system";

export type ThemeSource = "default" | "custom" | "cover" | "solid";

export type AppearanceStyle = "solid" | "image";

export interface ImageBackgroundConfig {
  src: string;
  blur: number;
  dim: number;
  scale: number;
}

export interface ThemePalette {
  primary: string;
  primaryContainer: string;
  onPrimary: string;
  onPrimaryContainer: string;
  secondary: string;
  secondaryContainer: string;
  surface: string;
  surfaceAlt: string;
  surfacePanel: string;
  surfaceBright: string;
  onSurface: string;
  onSurfaceVariant: string;
  outline: string;
  outlineVariant: string;
}
