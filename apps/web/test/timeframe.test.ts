import { describe, expect, it } from "@effect/vitest";
import { DateOnlySchema, addDays, dateOf } from "@pecunia/reporting";
import { Schema } from "effect";

import type { DateBounds } from "../src/features/pecunia-ui/timeframe.js";
import {
  dateBoundsOf,
  isWithinBounds,
  statusMonthOf,
  timeframeOfParam,
  timeframeParamOf,
  timeframes,
} from "../src/features/pecunia-ui/timeframe.js";

const date = (text: string) => Schema.decodeSync(DateOnlySchema)(text);

const boundsText = (bounds: DateBounds | null): string | null =>
  bounds === null ? null : `${bounds.from}..${bounds.to}`;

const today = date("2026-12-11");

const dayOrdinal = Schema.Int.check(
  Schema.isBetween({ maximum: 40_000, minimum: 0 })
);

describe("time frame presets", () => {
  it("resolves every preset against today the way All expenses does", () => {
    const resolved = timeframes.map((option) => [
      option.id,
      boundsText(dateBoundsOf(option.id, today)),
    ]);

    expect(resolved).toEqual([
      ["ThisMonth", "2026-12-01..2026-12-31"],
      ["LastMonth", "2026-11-01..2026-11-30"],
      ["Months3", "2026-10-01..2026-12-11"],
      ["Months6", "2026-07-01..2026-12-11"],
      ["UkTaxYear", "2026-04-06..2026-12-11"],
      ["Months12", "2026-01-01..2026-12-11"],
      ["All", null],
    ]);
  });

  it("starts the UK tax year on 6 April, so 5 April belongs to the year before", () => {
    expect(boundsText(dateBoundsOf("UkTaxYear", date("2026-04-05")))).toBe(
      "2025-04-06..2026-04-05"
    );
    expect(boundsText(dateBoundsOf("UkTaxYear", date("2026-04-06")))).toBe(
      "2026-04-06..2026-04-06"
    );
  });

  it("reaches back across New Year when today is in January", () => {
    const january = date("2026-01-15");

    expect(boundsText(dateBoundsOf("LastMonth", january))).toBe(
      "2025-12-01..2025-12-31"
    );
    expect(boundsText(dateBoundsOf("Months3", january))).toBe(
      "2025-11-01..2026-01-15"
    );
  });

  it.prop(
    "every window but Last Month holds today, and Last Month ends the day before this month",
    { ordinal: dayOrdinal },
    ({ ordinal }) => {
      const now = dateOf(ordinal);

      const missing = timeframes.filter(
        (option) =>
          option.id !== "LastMonth" &&
          !isWithinBounds(dateBoundsOf(option.id, now), now)
      );

      expect(missing).toEqual([]);
      expect(dateBoundsOf("LastMonth", now)?.to).toBe(
        addDays(date(`${now.slice(0, 8)}01`), -1)
      );
    }
  );

  it("keeps both edges of a window and every date when the window is All", () => {
    const lastMonth = dateBoundsOf("LastMonth", today);

    expect(isWithinBounds(lastMonth, "2026-11-01")).toBe(true);
    expect(isWithinBounds(lastMonth, "2026-11-30")).toBe(true);
    expect(isWithinBounds(lastMonth, "2026-10-31")).toBe(false);
    expect(isWithinBounds(lastMonth, "2026-12-01")).toBe(false);
    expect(isWithinBounds(null, "1999-01-01")).toBe(true);
  });
});

describe("time frame in the URL", () => {
  it("writes every preset to ?window= and reads the same preset back", () => {
    const ids = timeframes.map((option) => option.id);
    const roundTrip = ids.map((id) => timeframeOfParam(timeframeParamOf(id)));

    expect(roundTrip).toEqual(ids);
  });

  it("reads a hand-typed window in any case and ignores unknown ones so each page keeps its default", () => {
    expect(timeframeOfParam(" UK-Tax-Year ")).toBe("UkTaxYear");
    expect(timeframeOfParam("fortnight")).toBeNull();
    expect(timeframeOfParam(null)).toBeNull();
  });
});

describe("invoice status month", () => {
  it("scopes the status download to one month only when the time frame is one calendar month, so the default view stays small", () => {
    const months = timeframes.map((option) => [
      option.id,
      statusMonthOf(option.id, today),
    ]);

    expect(months).toEqual([
      ["ThisMonth", "2026-12"],
      ["LastMonth", "2026-11"],
      ["Months3", null],
      ["Months6", null],
      ["UkTaxYear", null],
      ["Months12", null],
      ["All", null],
    ]);
    expect(statusMonthOf("LastMonth", date("2026-01-15"))).toBe("2025-12");
  });
});
