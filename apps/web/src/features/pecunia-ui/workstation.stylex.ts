import * as stylex from "@stylexjs/stylex";

import { pecunia } from "../pecunia/tokens.stylex.js";

export const workstation = stylex.defineVars({
  navActive: "#ffffff",
  navHover: "#ededeb",
  panel: "#ffffff",
  warning: "#b45309",
});

export const workstationDark = stylex.createTheme(workstation, {
  navActive: "#1e1e24",
  navHover: "#1a1a1f",
  panel: "#131317",
  warning: "#fbbf24",
});

export const mercuryLight = stylex.createTheme(pecunia, {
  accent: "#ff1493",
  accentText: "#c8006e",
  background: "#f7f7f6",
  chartBar: "#3f3f46",
  chartTrack: "#ededeb",
  ink: "#18181b",
  inkMuted: "#6b6b74",
  negative: "#b42318",
  positive: "#047857",
  rule: "#e6e6e3",
  surface: "#ffffff",
});

export const mercuryDark = stylex.createTheme(pecunia, {
  accent: "#ff5fae",
  accentText: "#ff9fca",
  background: "#141418",
  chartBar: "#d4d4d8",
  chartTrack: "#24242a",
  ink: "#ededf0",
  inkMuted: "#9d9da6",
  negative: "#f87171",
  positive: "#34d399",
  rule: "#27272d",
  surface: "#0e0e11",
});
