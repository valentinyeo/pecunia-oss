import { describe, expect, it } from "@effect/vitest";
import { DateOnlySchema, FixedCostsWindowSchema } from "@pecunia/reporting";
import { Option } from "effect";
import * as Arbitrary from "effect/Arbitrary";
import { afterEach, vi } from "vitest";

import {
  FIXED_COSTS_PREFS_STORAGE_NAME,
  readStoredFixedCostsPrefs,
  writeStoredFixedCostsPrefs,
} from "../src/client/pecunia-ui/fixed-costs-prefs.js";
import type { FixedCostsPrefs } from "../src/features/pecunia-ui/fixed-costs.js";
import {
  DEFAULT_FIXED_COSTS_PREFS,
  fixedCostsPrefsOf,
  fixedCostsStateFromUrl,
} from "../src/features/pecunia-ui/fixed-costs.js";
import { TimeframeSchema } from "../src/features/pecunia-ui/timeframe.js";

const stubStorage = (entries: Readonly<Record<string, string>>) => {
  const store = new Map(Object.entries(entries));

  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  });

  return store;
};

const businessThreeMonthsFull: FixedCostsPrefs = {
  customFrom: "",
  customTo: "",
  preset: "Months3",
  scale: "Full",
  scope: "Business",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("All expenses remembers its settings", () => {
  it("reopens the last time frame, scope and scale when the sidebar link carries none", () => {
    const state = fixedCostsStateFromUrl(
      new URLSearchParams(),
      businessThreeMonthsFull
    );

    expect(state.preset).toBe("Months3");
    expect(state.window).toEqual(
      FixedCostsWindowSchema.cases.Months.make({ count: 3 })
    );
    expect(state.scope).toBe("Business");
    expect(state.scale).toBe("Full");
  });

  it("opens a shared link exactly as sent, whatever this browser saved", () => {
    const state = fixedCostsStateFromUrl(
      new URLSearchParams("window=6m&scope=recurring&scale=proportional"),
      businessThreeMonthsFull
    );

    expect(state.preset).toBe("Months6");
    expect(state.scope).toBe("Recurring");
    expect(state.scale).toBe("Proportional");
  });

  it("lets a link name one setting and keeps the saved ones for the rest", () => {
    const state = fixedCostsStateFromUrl(
      new URLSearchParams("scope=private"),
      businessThreeMonthsFull
    );

    expect(state.scope).toBe("Private");
    expect(state.preset).toBe("Months3");
    expect(state.scale).toBe("Full");
  });

  it.prop(
    "reopens any saved time frame when the link names no window",
    { preset: Arbitrary.schema(TimeframeSchema) },
    ({ preset }) => {
      const state = fixedCostsStateFromUrl(new URLSearchParams(), {
        ...DEFAULT_FIXED_COSTS_PREFS,
        preset,
      });

      expect(state.preset).toBe(preset);
    }
  );

  it("reopens a saved custom date range", () => {
    const state = fixedCostsStateFromUrl(new URLSearchParams(), {
      ...DEFAULT_FIXED_COSTS_PREFS,
      customFrom: "2025-01-01",
      customTo: "2025-03-31",
      preset: null,
    });

    expect(state.preset).toBeNull();
    expect(state.window).toEqual(
      FixedCostsWindowSchema.cases.Between.make({
        from: DateOnlySchema.make("2025-01-01"),
        to: DateOnlySchema.make("2025-03-31"),
      })
    );
  });

  it("falls back to Last Month when a saved custom range runs backwards", () => {
    const state = fixedCostsStateFromUrl(new URLSearchParams(), {
      ...DEFAULT_FIXED_COSTS_PREFS,
      customFrom: "2025-03-31",
      customTo: "2025-01-01",
      preset: null,
    });

    expect(state.preset).toBe("LastMonth");
  });

  it("reads back what it saved in the next tab", () => {
    stubStorage({});

    writeStoredFixedCostsPrefs(JSON.stringify(businessThreeMonthsFull));

    expect(fixedCostsPrefsOf(readStoredFixedCostsPrefs())).toEqual(
      businessThreeMonthsFull
    );
  });

  it("opens on the defaults when the saved value is corrupt, so a bad entry never breaks the page", () => {
    for (const stored of [
      "{not json",
      "",
      "null",
      '"Months3"',
      '{"preset":"Months3"}',
      '{"customFrom":"","customTo":"","preset":"Fortnight","scale":"Full","scope":"Business"}',
    ]) {
      stubStorage({ [FIXED_COSTS_PREFS_STORAGE_NAME]: stored });

      const state = fixedCostsStateFromUrl(
        new URLSearchParams(),
        fixedCostsPrefsOf(readStoredFixedCostsPrefs())
      );

      expect(state.preset).toBe("LastMonth");
      expect(state.scope).toBe("All");
      expect(state.scale).toBe("Proportional");
    }
  });

  it("opens on the defaults when the browser has no storage or refuses to read it", () => {
    vi.stubGlobal("localStorage", Option.getOrUndefined(Option.none()));

    expect(fixedCostsPrefsOf(readStoredFixedCostsPrefs())).toEqual(
      DEFAULT_FIXED_COSTS_PREFS
    );

    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
    });

    expect(fixedCostsPrefsOf(readStoredFixedCostsPrefs())).toEqual(
      DEFAULT_FIXED_COSTS_PREFS
    );
  });
});
