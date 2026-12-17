import type { DateOnly, FixedCostsWindow } from "@pecunia/reporting";
import {
  FixedCostsWindowSchema,
  resolveFixedCostsWindow,
} from "@pecunia/reporting";
import { Match, Predicate, Schema } from "effect";

const windows = FixedCostsWindowSchema.cases;

export const TimeframeSchema = Schema.Literals([
  "ThisMonth",
  "LastMonth",
  "Months3",
  "Months6",
  "UkTaxYear",
  "Months12",
  "All",
]);

export type Timeframe = typeof TimeframeSchema.Type;

export const timeframes: readonly {
  readonly id: Timeframe;
  readonly label: string;
  readonly param: string;
}[] = [
  { id: "ThisMonth", label: "This Month", param: "this-month" },
  { id: "LastMonth", label: "Last Month", param: "last-month" },
  { id: "Months3", label: "3M", param: "3m" },
  { id: "Months6", label: "6M", param: "6m" },
  { id: "UkTaxYear", label: "UK Tax Year", param: "uk-tax-year" },
  { id: "Months12", label: "12M", param: "12m" },
  { id: "All", label: "All", param: "all" },
];

export const TIMEFRAME_LABEL = "Time frame";

export const DEFAULT_TIMEFRAME = "LastMonth";

export const windowOfTimeframe = (timeframe: Timeframe): FixedCostsWindow =>
  Match.value(timeframe).pipe(
    Match.when("ThisMonth", () => windows.ThisMonth.make({})),
    Match.when("LastMonth", () => windows.LastMonth.make({})),
    Match.when("Months3", () => windows.Months.make({ count: 3 })),
    Match.when("Months6", () => windows.Months.make({ count: 6 })),
    Match.when("UkTaxYear", () => windows.UkTaxYear.make({})),
    Match.when("Months12", () => windows.Months.make({ count: 12 })),
    Match.when("All", () => windows.All.make({})),
    Match.exhaustive
  );

export const timeframeParamOf = (timeframe: Timeframe): string =>
  timeframes.find((option) => option.id === timeframe)?.param ?? "all";

export const timeframeOfParam = (raw: string | null): Timeframe | null => {
  const wanted = raw?.trim().toLowerCase() ?? "";

  return timeframes.find((option) => option.param === wanted)?.id ?? null;
};

export interface DateBounds {
  readonly from: DateOnly;
  readonly to: DateOnly;
}

export const dateBoundsOf = (
  timeframe: Timeframe,
  today: DateOnly
): DateBounds | null => {
  const bound = resolveFixedCostsWindow(windowOfTimeframe(timeframe), today);

  return Predicate.isTagged(bound, "Between")
    ? { from: bound.from, to: bound.to }
    : null;
};

export const statusMonthOf = (
  timeframe: Timeframe,
  today: DateOnly
): string | null => {
  const bounds = dateBoundsOf(timeframe, today);

  if (bounds === null) {
    return null;
  }

  const fromMonth = bounds.from.slice(0, 7);

  return fromMonth === bounds.to.slice(0, 7) ? fromMonth : null;
};

export const isWithinBounds = (
  bounds: DateBounds | null,
  date: string
): boolean => bounds === null || (bounds.from <= date && date <= bounds.to);
