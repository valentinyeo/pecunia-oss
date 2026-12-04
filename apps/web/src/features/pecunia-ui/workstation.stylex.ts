import * as stylex from "@stylexjs/stylex";

import { pecunia } from "../pecunia/tokens.stylex.js";

export const workstation = stylex.defineVars({
  borderStrong: "#d4d4d0",
  navActive: "#ebebea",
  navHover: "#f0f0ee",
  panel: "#ffffff",
  panelShadow: "0 1px 2px rgba(16, 24, 40, 0.04)",
  warning: "#b45309",
  warningBg: "rgba(180, 83, 9, 0.10)",
});

export const workstationDark = stylex.createTheme(workstation, {
  borderStrong: "#363642",
  navActive: "#23232a",
  navHover: "#1c1c22",
  panel: "#15151a",
  panelShadow: "0 1px 2px rgba(0, 0, 0, 0.35)",
  warning: "#fbbf24",
  warningBg: "rgba(251, 191, 36, 0.13)",
});

export const stripeLight = stylex.createTheme(pecunia, {
  accent: "#635bff",
  accentText: "#5447f5",
  background: "#f5f6f8",
  chartBar: "#18181b",
  chartTrack: "#ececea",
  ink: "#111113",
  inkMuted: "#52525b",
  negative: "#b91c1c",
  positive: "#0f766e",
  rule: "#e5e5e3",
  surface: "#ffffff",
});

export const stripeDark = stylex.createTheme(pecunia, {
  accent: "#818cf8",
  accentText: "#4f46e5",
  background: "#0b0c0f",
  chartBar: "#e4e4e7",
  chartTrack: "#22222a",
  ink: "#f4f4f6",
  inkMuted: "#a1a1aa",
  negative: "#f87171",
  positive: "#34d399",
  rule: "#26262e",
  surface: "#15151a",
});
