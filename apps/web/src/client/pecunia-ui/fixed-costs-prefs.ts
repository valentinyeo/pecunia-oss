import { Command } from "@effect/ui";
import { Effect, Schema } from "effect";

import { patchUrlParams } from "./url-state.js";

export const FIXED_COSTS_PREFS_KEY = "pecunia.fixed-costs.prefs.v1"; // gitleaks:allow

export const readStoredFixedCostsPrefs = (): string | null => {
  try {
    if (globalThis.localStorage === undefined) {
      return null;
    }

    return globalThis.localStorage.getItem(FIXED_COSTS_PREFS_KEY);
  } catch {
    return null;
  }
};

export const writeStoredFixedCostsPrefs = (prefs: string): boolean => {
  try {
    if (globalThis.localStorage === undefined) {
      return false;
    }

    globalThis.localStorage.setItem(FIXED_COSTS_PREFS_KEY, prefs);

    return true;
  } catch {
    return false;
  }
};

const SaveFixedCostsSettings = Command.make(
  "SaveFixedCostsSettings",
  {
    args: {
      params: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
      prefs: Schema.String,
    },
  },
  ({ params, prefs }) =>
    Effect.sync(() => {
      writeStoredFixedCostsPrefs(prefs);

      return patchUrlParams(params);
    })
);

export const saveFixedCostsSettings = (
  params: Readonly<Record<string, string | null>>,
  prefs: string
) => SaveFixedCostsSettings.make({ params, prefs }).pipe(Command.asNoop);
