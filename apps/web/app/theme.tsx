// The app's theme: @squonkstack/ui with the Vine Context brand, in the
// system's colour mode, and the page colours vine-context.org uses, so the
// two read as one place: a near-white page with white surfaces, and greens
// for what is set apart, in place of the component library's own warm cream.
// vine's views have a theme of their own (apps/src/theme.tsx) that takes its
// page colours from an agent's chat; this page has no such host.
// index.html names the two page colours too, for the moment before this loads.
import "@squonkstack/ui/styles.css";
import "../../src/base.css";
import "../../src/fonts.css";
import { SquonkThemeProvider } from "@squonkstack/ui/theme-provider";
import type { ReactNode } from "react";
import { useMedia } from "./Shell.js";

const COLOURS = {
  light: {
    primary: "#1f7a46",
    primaryGradientStart: "#2f9a5c",
    backgroundDefault: "#f5f9f5",
    backgroundSurface: "#ffffff",
    backgroundSubtle: "#e9f2eb",
    textPrimary: "#10231a",
    textSecondary: "#3b5146",
    textMuted: "#586d62",
    borderDefault: "#d2e1d6",
    borderStrong: "#a3bdad",
  },
  dark: {
    primary: "#7fd39d",
    primaryGradientStart: "#5fbf86",
    backgroundDefault: "#0a120e",
    backgroundSurface: "#101b15",
    backgroundSubtle: "#17261d",
    textPrimary: "#e9f4ed",
    textSecondary: "#b5c9bc",
    textMuted: "#8fa698",
    borderDefault: "#22362a",
    borderStrong: "#3a5544",
  },
};

/** Corners, the same as vine-context.org's: 16px on a card or a dialog, 8px on a button or a field, 4px on a row or a tag. */
const CORNERS = { borderRadiusPx: 8, controlRadiusPx: 8, pillControls: false };

export function AppTheme({ children }: { children: ReactNode }) {
  const dark = useMedia("(prefers-color-scheme: dark)");
  return (
    <SquonkThemeProvider mode={dark ? "dark" : "light"} withGlobalStyles primitives={{ colors: COLOURS.light, darkColors: COLOURS.dark, deriveFromPrimary: true, neutralTint: 0.15, indicatorStyle: "underline", ...CORNERS }}>
      {children}
    </SquonkThemeProvider>
  );
}
