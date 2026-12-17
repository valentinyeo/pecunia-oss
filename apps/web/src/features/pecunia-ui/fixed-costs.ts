import { Command, Head, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import type {
  BankLine,
  CategorizationStudio,
  CategoryItem,
} from "@pecunia/bank-lines/model";
import type {
  Bound,
  CategoryReference,
  FixedCostCategory,
  FixedCostsReport,
  FixedCostsWindow,
  FixedCostVendor,
} from "@pecunia/reporting";
import {
  BoundSchema,
  CategoryReferenceSchema,
  DateOnlySchema,
  FixedCostsWindowSchema,
  MinorUnitsSchema,
  ShareBasisPointsSchema,
  SpendBucketSchema,
  UNKNOWN_VENDOR,
  monthsOfBound,
} from "@pecunia/reporting";
import type { SubscriptionView } from "@pecunia/subscriptions";
import * as stylex from "@stylexjs/stylex";
import { Match, Option, Predicate, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  readStoredFixedCostsPrefs,
  saveFixedCostsSettings,
} from "../../client/pecunia-ui/fixed-costs-prefs.js";
import type {
  SpendingOverrideChoice,
  SubscriptionFilterName,
  UpsertSubscriptionArgs,
} from "../../client/pecunia-ui/queries.js";
import {
  EditBankLineNoteCommand,
  FlagResearchCommand,
  ListSubscriptionsQuery,
  ListVendorHistoryQuery,
  ReadFixedCostsQuery,
  ReadStudioQuery,
  ReadTodayQuery,
  ReassignVendorCategoryCommand,
  ReviewBankLineCommand,
  SetSpendingOverrideCommand,
  SpendingOverrideChoiceSchema,
  UpsertSubscriptionArgsSchema,
  UpsertSubscriptionCommand,
  UpsertSubscriptionStatusSchema,
} from "../../client/pecunia-ui/queries.js";
import { PecuniaRoute } from "../../client/pecunia-ui/route.js";
import {
  poppedUrlSearches,
  pushUrlParams,
  readSearchParams,
  replaceUrlParams,
} from "../../client/pecunia-ui/url-state.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor } from "../pecunia/money-format.js";
import { pecunia } from "../pecunia/tokens.stylex.js";
import { categoryOverviewHref, externalHrefOf } from "./entity-links.js";
import type { HmrcClassification, HmrcProfileKind } from "./hmrc.js";
import { hmrcClassificationOf } from "./hmrc.js";
import { hmrcVerdictOf, renderHmrcBadge } from "./hmrc-badge.js";
import {
  invoiceFileHref,
  invoiceHrefForLine,
  renderInvoiceBadge,
} from "./invoice-badge.js";
import { categoryLabelOf, sharePercentOf } from "./period.js";
import { fixedCostsStyles, pecuniaUiStyles, styles, sx } from "./styles.js";
import type { Timeframe } from "./timeframe.js";
import {
  DEFAULT_TIMEFRAME,
  TIMEFRAME_LABEL,
  TimeframeSchema,
  timeframeOfParam,
  timeframeParamOf,
  timeframes,
  windowOfTimeframe,
} from "./timeframe.js";
import { TxIdBadge } from "./tx-id-badge.js";
import { vendorDisplayOf } from "./vendor-display.js";

const windows = FixedCostsWindowSchema.cases;

const ledgerInteractionStyles = stylex.create({
  detailSticky: {
    alignSelf: "start",
    position: {
      default: "sticky",
      "@media (max-width: 960px)": "static",
    },
    top: {
      default: "1rem",
      "@media (max-width: 960px)": "auto",
    },
  },
  rowInteractive: {
    backgroundColor: {
      default: "transparent",
      ":hover": pecunia.chartTrack,
    },
    cursor: "pointer",
  },
});

const isDateOnly = Schema.is(DateOnlySchema);

const SEARCH_LIMIT = 200;

const COMPACT_SHARE_BASIS_POINTS = 600;

const VENDOR_DRAG_TYPE = "application/x-pecunia-vendor";

const SOURCE_DRAG_TYPE = "application/x-pecunia-category";

const ALL_SUBSCRIPTIONS: typeof SubscriptionFilterName.Type = "All";

const ScopeSchema = Schema.Literals([
  "All",
  "Business",
  "Private",
  "Recurring",
]);

type Scope = typeof ScopeSchema.Type;

const ScaleSchema = Schema.Literals(["Proportional", "Full"]);

type Scale = typeof ScaleSchema.Type;

const HistoryRangeSchema = Schema.Literals(["Timeframe", "AllDates"]);

type HistoryRange = typeof HistoryRangeSchema.Type;

const scopes: readonly {
  readonly id: Scope;
  readonly label: string;
  readonly param: string;
  readonly title: string;
}[] = [
  {
    id: "All",
    label: "All",
    param: "all",
    title: "Show every expense category",
  },
  {
    id: "Business",
    label: "Business only",
    param: "business",
    title: "Only business-tagged categories",
  },
  {
    id: "Private",
    label: "Private only",
    param: "private",
    title: "Only private personal categories",
  },
  {
    id: "Recurring",
    label: "Recurring only",
    param: "recurring",
    title: "Only vendors paid in 2+ months or confirmed subscriptions",
  },
];

const categoryPalettes = [
  { name: "indigo", shades: ["#3730a3", "#4338ca", "#4f46e5", "#635bff"] },
  { name: "sky", shades: ["#075985", "#0369a1", "#0284c7", "#0ea5e9"] },
  { name: "emerald", shades: ["#065f46", "#047857", "#059669", "#10b981"] },
  { name: "amber", shades: ["#78350f", "#92400e", "#b45309", "#d97706"] },
  { name: "rose", shades: ["#881337", "#9f1239", "#be123c", "#e11d48"] },
  { name: "slate", shades: ["#1e293b", "#334155", "#475569", "#64748b"] },
  { name: "teal", shades: ["#134e4a", "#115e59", "#0f766e", "#0d9488"] },
  { name: "violet", shades: ["#4c1d95", "#5b21b6", "#6d28d9", "#7c3aed"] },
];

const fallbackShade = "#475569";

const shadeOf = (categoryIndex: number, vendorIndex: number): string => {
  const palette = categoryPalettes[categoryIndex % categoryPalettes.length];

  if (palette === undefined) {
    return fallbackShade;
  }

  return palette.shades[vendorIndex % palette.shades.length] ?? fallbackShade;
};

const customWindowOf = (from: string, to: string): FixedCostsWindow | null => {
  if (!isDateOnly(from) || !isDateOnly(to) || from > to) {
    return null;
  }

  return windows.Between.make({ from, to });
};

export interface FixedCostsUrlState {
  readonly customFrom: string;
  readonly customTo: string;
  readonly historyRange: HistoryRange;
  readonly preset: Timeframe | null;
  readonly scale: Scale;
  readonly scope: Scope;
  readonly search: string;
  readonly selectedCategory: string | null;
  readonly selectedVendor: string | null;
  readonly window: FixedCostsWindow;
}

const textParam = (value: string | null): string | null =>
  value === null || value.length === 0 ? null : value;

const windowParamsOf = (window: FixedCostsWindow, preset: Timeframe | null) =>
  Predicate.isTagged(window, "Between")
    ? { from: window.from, to: window.to, window: "custom" }
    : {
        from: null,
        to: null,
        window: preset === null ? null : timeframeParamOf(preset),
      };

const historyParamOf = (
  drilled: boolean,
  historyRange: FixedCostsUrlState["historyRange"]
) => {
  if (!drilled) {
    return null;
  }

  return historyRange === "Timeframe" ? "timeframe" : "all-dates";
};

export const fixedCostsUrlParams = (state: FixedCostsUrlState) => {
  const drilled = state.selectedVendor !== null;

  return {
    ...windowParamsOf(state.window, state.preset),
    category: drilled ? textParam(state.selectedCategory) : null,
    history: historyParamOf(drilled, state.historyRange),
    q: textParam(state.search),
    scale: state.scale.toLowerCase(),
    scope: scopes.find((option) => option.id === state.scope)?.param ?? null,
    vendor: textParam(state.selectedVendor),
  };
};

interface FixedCostsLinkState extends FixedCostsUrlState {
  readonly selectedLineId: string | null;
}

const fixedCostsLinkParams = (state: FixedCostsLinkState) => ({
  ...fixedCostsUrlParams(state),
  line: state.selectedVendor === null ? null : state.selectedLineId,
});

const syncFixedCostsUrl = (state: FixedCostsLinkState) =>
  replaceUrlParams(fixedCostsLinkParams(state));

const pushFixedCostsUrl = (state: FixedCostsLinkState) =>
  pushUrlParams(fixedCostsLinkParams(state));

const FixedCostsPrefsSchema = Schema.Struct({
  customFrom: Schema.String,
  customTo: Schema.String,
  preset: Schema.NullOr(TimeframeSchema),
  scale: ScaleSchema,
  scope: ScopeSchema,
});

export type FixedCostsPrefs = typeof FixedCostsPrefsSchema.Type;

export const DEFAULT_FIXED_COSTS_PREFS: FixedCostsPrefs = {
  customFrom: "",
  customTo: "",
  preset: DEFAULT_TIMEFRAME,
  scale: "Proportional",
  scope: "All",
};

const decodeFixedCostsPrefs = Schema.decodeUnknownOption(
  Schema.fromJsonString(FixedCostsPrefsSchema)
);

export const fixedCostsPrefsOf = (stored: string | null): FixedCostsPrefs =>
  Option.getOrElse(
    decodeFixedCostsPrefs(stored),
    (): FixedCostsPrefs => DEFAULT_FIXED_COSTS_PREFS
  );

const prefsOfState = (state: FixedCostsUrlState): FixedCostsPrefs => ({
  customFrom: state.customFrom,
  customTo: state.customTo,
  preset: state.preset,
  scale: state.scale,
  scope: state.scope,
});

const syncFixedCostsSettings = (state: FixedCostsLinkState) =>
  saveFixedCostsSettings(
    fixedCostsLinkParams(state),
    JSON.stringify(prefsOfState(state))
  );

type WindowState = Pick<
  FixedCostsUrlState,
  "customFrom" | "customTo" | "preset" | "window"
>;

const presetWindowStateOf = (preset: Timeframe): WindowState => ({
  customFrom: "",
  customTo: "",
  preset,
  window: windowOfTimeframe(preset),
});

const customWindowStateOf = (from: string, to: string): WindowState | null => {
  const custom = customWindowOf(from, to);

  return custom === null
    ? null
    : { customFrom: from, customTo: to, preset: null, window: custom };
};

const savedWindowStateOf = (saved: FixedCostsPrefs): WindowState => {
  if (saved.preset !== null) {
    return presetWindowStateOf(saved.preset);
  }

  return (
    customWindowStateOf(saved.customFrom, saved.customTo) ??
    presetWindowStateOf(DEFAULT_TIMEFRAME)
  );
};

const windowStateOf = (
  params: URLSearchParams,
  saved: FixedCostsPrefs
): WindowState => {
  const custom = customWindowStateOf(
    params.get("from") ?? "",
    params.get("to") ?? ""
  );

  if (custom !== null) {
    return custom;
  }

  const preset = timeframeOfParam(params.get("window"));

  return preset === null
    ? savedWindowStateOf(saved)
    : presetWindowStateOf(preset);
};

const scaleOfParam = (raw: string | null): Scale | null => {
  if (raw === "full") {
    return "Full";
  }

  return raw === "proportional" ? "Proportional" : null;
};

export const fixedCostsStateFromUrl = (
  params: URLSearchParams,
  saved: FixedCostsPrefs = DEFAULT_FIXED_COSTS_PREFS
): FixedCostsUrlState => {
  const vendor = textParam(params.get("vendor"));

  return {
    ...windowStateOf(params, saved),
    historyRange:
      vendor !== null && params.get("history") !== "timeframe"
        ? "AllDates"
        : "Timeframe",
    scale: scaleOfParam(params.get("scale")) ?? saved.scale,
    scope:
      scopes.find((option) => option.param === params.get("scope"))?.id ??
      saved.scope,
    search: params.get("q") ?? "",
    selectedCategory:
      vendor === null ? null : textParam(params.get("category")),
    selectedVendor: vendor,
  };
};

const fixedCostsLinkStateFromUrl = (
  params: URLSearchParams,
  saved: FixedCostsPrefs
): FixedCostsLinkState => {
  const state = fixedCostsStateFromUrl(params, saved);

  return {
    ...state,
    selectedLineId:
      state.selectedVendor === null ? null : textParam(params.get("line")),
  };
};

interface DateRangeText {
  readonly from: string;
  readonly to: string;
}

const boundDatesOf = (report: FixedCostsReport | null): DateRangeText =>
  report === null
    ? { from: "", to: "" }
    : Match.value(report.bound).pipe(
        Match.tag("All", () => ({ from: "", to: "" })),
        Match.tag("Between", ({ from, to }) => ({ from, to })),
        Match.exhaustive
      );

const monthCountOf = (bound: Bound): number =>
  Match.value(bound).pipe(
    Match.tag("All", () => 0),
    Match.tag("Between", () => monthsOfBound(bound).length),
    Match.exhaustive
  );

const perMonthOf = (
  spendMinor: number,
  months: number,
  currency: string
): string =>
  months === 0
    ? "all time"
    : `${formatMinor(Math.floor(spendMinor / months), currency)}/mo`;

const shareOfTotal = (part: number, total: number): number =>
  total === 0 ? 0 : Math.floor((part * 10_000) / total);

const PendingVendorMoveSchema = Schema.Struct({
  categoryId: Schema.String,
  categoryName: Schema.String,
  spendBucket: SpendBucketSchema,
  vendor: Schema.String,
});

type PendingVendorMove = typeof PendingVendorMoveSchema.Type;

const FixedCostsModelSchema = Schema.Struct({
  cancelEndDate: Schema.NullOr(Schema.String),
  customFrom: Schema.String,
  customTo: Schema.String,
  dragOver: Schema.NullOr(Schema.String),
  dragVendor: Schema.NullOr(Schema.String),
  feedback: Schema.NullOr(Schema.String),
  historyRange: HistoryRangeSchema,
  justMovedVendor: Schema.NullOr(Schema.String),
  noteDraft: Schema.String,
  noteLineId: Schema.NullOr(Schema.String),
  pendingMoves: Schema.Array(PendingVendorMoveSchema),
  preset: Schema.NullOr(TimeframeSchema),
  scale: ScaleSchema,
  scope: ScopeSchema,
  search: Schema.String,
  selectedCategory: Schema.NullOr(Schema.String),
  selectedLineId: Schema.NullOr(Schema.String),
  selectedVendor: Schema.NullOr(Schema.String),
  window: FixedCostsWindowSchema,
});

type FixedCostsModel = typeof FixedCostsModelSchema.Type;

export const FixedCostsMessage = UiSchema.TaggedEnum({
  ChangedCancelEndDate: { value: Schema.String },
  ChangedFrom: { value: Schema.String },
  ChangedNoteDraft: { value: Schema.String },
  ChangedSearch: { value: Schema.String },
  ChangedTo: { value: Schema.String },
  ClickedBack: {},
  ClickedCancelNote: {},
  ClickedEditNote: { lineId: Schema.String, note: Schema.String },
  ClickedHistoryRange: {},
  ClickedKeepSubscription: {},
  ClickedLine: { lineId: Schema.String },
  ClickedMarkCancelled: {},
  ClickedPreset: { preset: TimeframeSchema },
  ClickedResearch: { flag: Schema.Boolean, lineId: Schema.String },
  ClickedReview: { lineId: Schema.String },
  ClickedScale: {},
  ClickedScope: { scope: ScopeSchema },
  ClickedSpendingOverride: {
    lineId: Schema.String,
    spendingOverride: SpendingOverrideChoiceSchema,
  },
  ClickedVendor: { category: Schema.String, vendor: Schema.String },
  EndedDrag: {},
  EnteredDropTarget: { categoryId: Schema.String },
  FailedMove: {
    categoryId: Schema.String,
    message: Schema.String,
    vendor: Schema.String,
  },
  FailedNote: { message: Schema.String },
  FailedResearch: { message: Schema.String },
  FailedReview: { message: Schema.String },
  FailedSpendingOverride: { message: Schema.String },
  FailedSubscription: { message: Schema.String },
  LeftDropTarget: { categoryId: Schema.String },
  PoppedUrl: { prefs: Schema.NullOr(Schema.String), search: Schema.String },
  PressedEscape: {},
  RequestedMove: { categoryId: Schema.String, vendor: Schema.String },
  RequestedSubscription: { args: UpsertSubscriptionArgsSchema },
  StartedDrag: { vendor: Schema.String },
  SubmittedNote: {},
  SucceededMove: {
    categoryName: Schema.String,
    movedCount: Schema.Finite,
    vendor: Schema.String,
  },
  SucceededNote: {},
  SucceededResearch: { flag: Schema.Boolean },
  SucceededReview: {},
  SucceededSpendingOverride: { spendingOverride: SpendingOverrideChoiceSchema },
  SucceededSubscription: { status: UpsertSubscriptionStatusSchema },
});

const closedEditors = {
  cancelEndDate: null,
  noteDraft: "",
  noteLineId: null,
};

type FixedCostsHtml = Html.H<typeof FixedCostsMessage.Type>;

interface VisibleCategory {
  readonly categoryId: string | null;
  readonly label: string;
  readonly spendBucket: FixedCostCategory["spendBucket"];
  readonly spendMinor: number;
  readonly transactionCount: number;
  readonly vendors: readonly FixedCostVendor[];
}

const categoryIdOf = (reference: CategoryReference): string | null =>
  Match.value(reference).pipe(
    Match.tag("Categorised", ({ categoryId }) => categoryId),
    Match.tag("Uncategorised", () => null),
    Match.exhaustive
  );

const decodeMinorUnits = Schema.decodeOption(MinorUnitsSchema);

const decodeShare = Schema.decodeOption(ShareBasisPointsSchema);

const decodeCategoryId = Schema.decodeOption(
  CategoryReferenceSchema.cases.Categorised.fields.categoryId
);

const isSameVendor = (left: string, right: string): boolean =>
  left.toLowerCase() === right.toLowerCase();

const byVendorSpend = (
  left: FixedCostVendor,
  right: FixedCostVendor
): number => {
  if (left.spendMinor !== right.spendMinor) {
    return right.spendMinor - left.spendMinor;
  }

  return left.vendor.localeCompare(right.vendor);
};

const spendSumOf = (vendors: readonly FixedCostVendor[]): number => {
  let total = 0;

  for (const vendor of vendors) {
    total += vendor.spendMinor;
  }

  return total;
};

const countSumOf = (vendors: readonly FixedCostVendor[]): number => {
  let total = 0;

  for (const vendor of vendors) {
    total += vendor.transactionCount;
  }

  return total;
};

const regroupedOf = (
  category: FixedCostCategory,
  vendors: readonly FixedCostVendor[]
): Option.Option<FixedCostCategory> =>
  decodeMinorUnits(spendSumOf(vendors)).pipe(
    Option.map((spendMinor) => ({
      ...category,
      spendMinor,
      transactionCount: countSumOf(vendors),
      vendors: vendors.toSorted(byVendorSpend),
    }))
  );

const mergedVendorOf = (
  entries: readonly FixedCostVendor[]
): Option.Option<FixedCostVendor> => {
  const [first] = entries;

  if (first === undefined) {
    return Option.none();
  }

  return decodeMinorUnits(spendSumOf(entries)).pipe(
    Option.map((spendMinor) => ({
      ...first,
      recurring: entries.some((entry) => entry.recurring),
      spendMinor,
      transactionCount: countSumOf(entries),
    }))
  );
};

const emptyTargetOf = (
  move: PendingVendorMove
): Option.Option<FixedCostCategory> =>
  Option.all({
    categoryId: decodeCategoryId(move.categoryId),
    share: decodeShare(0),
    spendMinor: decodeMinorUnits(0),
  }).pipe(
    Option.map(({ categoryId, share, spendMinor }) => ({
      category: CategoryReferenceSchema.cases.Categorised.make({
        categoryId,
        name: move.categoryName,
      }),
      shareBasisPoints: share,
      spendBucket: move.spendBucket,
      spendMinor,
      transactionCount: 0,
      vendors: [],
    }))
  );

const leftBehindOf = (
  category: FixedCostCategory,
  isMoved: (vendor: FixedCostVendor) => boolean
): readonly Option.Option<FixedCostCategory>[] => {
  const kept = category.vendors.filter((vendor) => !isMoved(vendor));

  if (kept.length === category.vendors.length) {
    return [Option.some(category)];
  }

  return kept.length === 0 ? [] : [regroupedOf(category, kept)];
};

const applyPendingMove = (
  report: FixedCostsReport,
  move: PendingVendorMove
): FixedCostsReport => {
  const inTarget = (category: FixedCostCategory): boolean =>
    categoryIdOf(category.category) === move.categoryId;

  const isMoved = (vendor: FixedCostVendor): boolean =>
    isSameVendor(vendor.vendor, move.vendor);

  const moving = report.categories.flatMap((category) =>
    inTarget(category) ? [] : category.vendors.filter(isMoved)
  );

  if (moving.length === 0) {
    return report;
  }

  const existing = report.categories.find(inTarget);

  const target =
    existing === undefined ? emptyTargetOf(move) : Option.some(existing);

  const categories = target.pipe(
    Option.flatMap((base) =>
      mergedVendorOf([...moving, ...base.vendors.filter(isMoved)]).pipe(
        Option.flatMap((vendor) => {
          const landed = regroupedOf(base, [
            ...base.vendors.filter((entry) => !isMoved(entry)),
            vendor,
          ]);

          const rebuilt = report.categories.flatMap((category) =>
            inTarget(category) ? [landed] : leftBehindOf(category, isMoved)
          );

          return Option.all(
            existing === undefined ? [...rebuilt, landed] : rebuilt
          );
        })
      )
    )
  );

  return Option.match(categories, {
    onNone: () => report,
    onSome: (next) => ({ ...report, categories: next }),
  });
};

export const applyPendingMoves = (
  report: FixedCostsReport,
  pendingMoves: readonly PendingVendorMove[]
): FixedCostsReport => {
  let current = report;

  for (const move of pendingMoves) {
    current = applyPendingMove(current, move);
  }

  return current;
};

const moveTargetsOf = (
  studio: CategorizationStudio | null
): readonly CategoryItem[] =>
  studio === null
    ? []
    : studio.categories
        .filter((category) => !category.archived)
        .toSorted((left, right) => left.name.localeCompare(right.name));

interface MoveTarget {
  readonly name: string;
  readonly spendBucket: PendingVendorMove["spendBucket"];
}

const moveTargetOf = (input: {
  readonly categoryId: string;
  readonly report: FixedCostsReport | null;
  readonly studio: CategorizationStudio | null;
}): MoveTarget | undefined => {
  const listed = moveTargetsOf(input.studio).find(
    (candidate) => candidate.id === input.categoryId
  );

  if (listed !== undefined) {
    return { name: listed.name, spendBucket: listed.spendingType };
  }

  const shown = input.report?.categories.find(
    (category) => categoryIdOf(category.category) === input.categoryId
  );

  return shown === undefined
    ? undefined
    : {
        name: categoryLabelOf(shown.category),
        spendBucket: shown.spendBucket,
      };
};

const requestedMoveOf = (
  data: Readonly<Record<string, string>>,
  categoryId: string
): typeof FixedCostsMessage.Type | undefined => {
  const vendor = data[VENDOR_DRAG_TYPE];

  return vendor === undefined || vendor.length === 0
    ? undefined
    : FixedCostsMessage.RequestedMove({ categoryId, vendor });
};

const scopedVendorsOf = (
  category: FixedCostCategory,
  scope: Scope
): readonly FixedCostVendor[] =>
  Match.value(scope).pipe(
    Match.when("All", () => category.vendors),
    Match.when("Business", () =>
      category.spendBucket === "business" ? category.vendors : []
    ),
    Match.when("Private", () =>
      category.spendBucket === "personal" ? category.vendors : []
    ),
    Match.when("Recurring", () =>
      category.vendors.filter((vendor) => vendor.recurring)
    ),
    Match.exhaustive
  );

const searchedVendorsOf = (
  label: string,
  vendors: readonly FixedCostVendor[],
  needle: string
): readonly FixedCostVendor[] =>
  needle.length === 0 || label.toLowerCase().includes(needle)
    ? vendors
    : vendors.filter((vendor) => vendor.vendor.toLowerCase().includes(needle));

const byVisibleSpend = (
  left: VisibleCategory,
  right: VisibleCategory
): number => {
  if (left.spendMinor !== right.spendMinor) {
    return right.spendMinor - left.spendMinor;
  }

  return left.label.localeCompare(right.label);
};

const sameNamedVendorsOf = (
  vendors: readonly FixedCostVendor[]
): readonly FixedCostVendor[] => {
  const byName = new Map<string, readonly FixedCostVendor[]>();

  for (const vendor of vendors) {
    byName.set(vendor.vendor, [...(byName.get(vendor.vendor) ?? []), vendor]);
  }

  return [...byName.values()]
    .flatMap((entries) =>
      Option.match(mergedVendorOf(entries), {
        onNone: () => entries,
        onSome: (vendor) => [vendor],
      })
    )
    .toSorted(byVendorSpend);
};

const oneRowPerCategoryOf = (
  rows: readonly VisibleCategory[]
): readonly VisibleCategory[] => {
  const byCategory = new Map<string, VisibleCategory>();

  for (const row of rows) {
    const key = row.categoryId ?? "";
    const seen = byCategory.get(key);

    byCategory.set(
      key,
      seen === undefined
        ? row
        : {
            ...seen,
            spendMinor: seen.spendMinor + row.spendMinor,
            transactionCount: seen.transactionCount + row.transactionCount,
            vendors: sameNamedVendorsOf([...seen.vendors, ...row.vendors]),
          }
    );
  }

  return [...byCategory.values()];
};

const visibleCategoriesOf = (
  report: FixedCostsReport,
  scope: Scope,
  search: string
): readonly VisibleCategory[] => {
  const needle = search.trim().toLowerCase();

  const rows = report.categories.flatMap((category) => {
    const label = categoryLabelOf(category.category);

    const vendors = searchedVendorsOf(
      label,
      scopedVendorsOf(category, scope),
      needle
    );

    let spendMinor = 0;
    let transactionCount = 0;

    for (const vendor of vendors) {
      spendMinor += vendor.spendMinor;
      transactionCount += vendor.transactionCount;
    }

    return vendors.length === 0
      ? []
      : [
          {
            categoryId: categoryIdOf(category.category),
            label,
            spendBucket: category.spendBucket,
            spendMinor,
            transactionCount,
            vendors,
          },
        ];
  });

  return oneRowPerCategoryOf(rows).toSorted(byVisibleSpend);
};

const totalOf = (categories: readonly VisibleCategory[]): number => {
  let total = 0;

  for (const category of categories) {
    total += category.spendMinor;
  }

  return total;
};

const vendorCountOf = (categories: readonly VisibleCategory[]): number =>
  new Set(
    categories.flatMap((category) =>
      category.vendors.map((vendor) => vendor.vendor.toLowerCase())
    )
  ).size;

const renderSegments = <Id extends string>(
  h: FixedCostsHtml,
  group: {
    readonly active: Id | null;
    readonly label: string;
    readonly messageOf: (id: Id) => typeof FixedCostsMessage.Type;
    readonly options: readonly {
      readonly id: Id;
      readonly label: string;
      readonly title?: string;
    }[];
  }
) =>
  h.div
    .attr("aria-label", group.label)
    .attr("role", "group")
    .class(sx(pecuniaUiStyles.segmented))
    .children(
      group.options.map((option) =>
        h.button
          .key(option.id)
          .attr("type", "button")
          .attr("aria-label", `${group.label}: ${option.label}`)
          .attr("aria-pressed", String(group.active === option.id))
          .attr("title", option.title ?? option.label)
          .class(
            sx(
              pecuniaUiStyles.segment,
              group.active === option.id && pecuniaUiStyles.segmentOn
            )
          )
          .on("click", group.messageOf(option.id))
          .children(option.label)
      )
    );

const renderDateField = (
  h: FixedCostsHtml,
  label: string,
  input: {
    readonly onChange: (value: string) => typeof FixedCostsMessage.Type;
    readonly value: string;
  }
) =>
  h.label.class(sx(fixedCostsStyles.dateField)).children(
    label,
    h.input
      .attr("aria-label", label)
      .attr("type", "date")
      .class(sx(fixedCostsStyles.dateInput, styles.focus))
      .value(input.value)
      .on("change", ({ value }) => input.onChange(value))
  );

const summaryOf = (
  report: FixedCostsReport | null,
  categories: readonly VisibleCategory[]
): string => {
  if (report === null) {
    return "Loading…";
  }

  const total = totalOf(categories);
  const vendors = vendorCountOf(categories);

  return `${formatMinor(total, report.currency)} · ${perMonthOf(total, monthCountOf(report.bound), report.currency)} · ${vendors} ${vendors === 1 ? "vendor" : "vendors"}`;
};

const renderTopbar = (
  h: FixedCostsHtml,
  model: FixedCostsModel,
  report: FixedCostsReport | null
) => {
  const bounds = boundDatesOf(report);

  const categories =
    report === null
      ? []
      : visibleCategoriesOf(report, model.scope, model.search);

  return h.div.class(sx(fixedCostsStyles.topbar)).children(
    h.div
      .class(sx(fixedCostsStyles.titleGroup))
      .children(
        h.h1.class(sx(fixedCostsStyles.title)).children("All expenses"),
        h.span
          .class(sx(fixedCostsStyles.summary))
          .children(summaryOf(report, categories))
      ),
    h.div.class(sx(fixedCostsStyles.controls)).children(
      renderSegments(h, {
        active: model.preset,
        label: TIMEFRAME_LABEL,
        messageOf: (preset) => FixedCostsMessage.ClickedPreset({ preset }),
        options: timeframes,
      }),
      renderDateField(h, "From", {
        onChange: (value) => FixedCostsMessage.ChangedFrom({ value }),
        value: model.customFrom === "" ? bounds.from : model.customFrom,
      }),
      renderDateField(h, "To", {
        onChange: (value) => FixedCostsMessage.ChangedTo({ value }),
        value: model.customTo === "" ? bounds.to : model.customTo,
      }),
      renderSegments(h, {
        active: model.scope,
        label: "Scope",
        messageOf: (scope) => FixedCostsMessage.ClickedScope({ scope }),
        options: scopes,
      }),
      h.button
        .attr("type", "button")
        .attr("aria-pressed", String(model.scale === "Full"))
        .class(sx(pecuniaUiStyles.button, styles.focus))
        .on("click", FixedCostsMessage.ClickedScale())
        .children(
          model.scale === "Full" ? "Scale: 100% height" : "Scale: Proportional"
        ),
      h.input
        .attr("aria-label", "Filter categories or vendors")
        .attr("placeholder", "Filter categories or vendors…")
        .attr("type", "search")
        .class(sx(pecuniaUiStyles.input, fixedCostsStyles.search))
        .value(model.search)
        .on("input", ({ value }) => FixedCostsMessage.ChangedSearch({ value }))
    )
  );
};

interface ColumnInput {
  readonly category: VisibleCategory;
  readonly dragOver: string | null;
  readonly dragVendor: string | null;
  readonly heightPercent: number;
  readonly index: number;
  readonly justMovedVendor: string | null;
  readonly months: number;
  readonly report: FixedCostsReport;
  readonly total: number;
}

const renderVendor = (
  h: FixedCostsHtml,
  input: ColumnInput,
  position: { readonly vendor: FixedCostVendor; readonly vendorIndex: number }
) => {
  const { category, index, report } = input;
  const { vendor, vendorIndex } = position;
  const amount = formatMinor(vendor.spendMinor, report.currency);
  const share = shareOfTotal(vendor.spendMinor, category.spendMinor);
  const recurring = vendor.recurring ? " · Recurring" : "";
  const compact = share < COMPACT_SHARE_BASIS_POINTS;

  const button = h.button
    .key(vendor.vendor)
    .attr("type", "button")
    .attr("aria-label", vendor.vendor)
    .attr(
      "title",
      `${vendor.vendor} · ${category.label} · ${amount} (${sharePercentOf(share)}) · ${vendor.transactionCount} tx${recurring}`
    )
    .attr(
      "style",
      `flex: ${vendor.spendMinor} 1 0%; background-color: ${shadeOf(index, vendorIndex)}`
    )
    .class(
      sx(
        fixedCostsStyles.vendor,
        vendor.vendor !== UNKNOWN_VENDOR && fixedCostsStyles.vendorGrab,
        compact && fixedCostsStyles.vendorCompact,
        input.dragVendor === vendor.vendor && fixedCostsStyles.vendorDragging,
        input.justMovedVendor === vendor.vendor &&
          fixedCostsStyles.vendorJustMoved,
        styles.focus
      )
    )
    .on(
      "click",
      FixedCostsMessage.ClickedVendor({
        category: category.label,
        vendor: vendor.vendor,
      })
    );

  const source =
    vendor.vendor === UNKNOWN_VENDOR
      ? button
      : button
          .draggable(
            {
              [SOURCE_DRAG_TYPE]: category.categoryId ?? "",
              [VENDOR_DRAG_TYPE]: vendor.vendor,
            },
            { effectAllowed: "move" }
          )
          .on(
            "dragstart",
            FixedCostsMessage.StartedDrag({ vendor: vendor.vendor })
          )
          .on("dragend", FixedCostsMessage.EndedDrag());

  return source.children(
    h.span.class(sx(fixedCostsStyles.vendorName)).children(vendor.vendor),
    vendor.recurring
      ? h.span
          .attr("aria-label", "Recurring subscription")
          .attr("role", "img")
          .attr("title", "Recurring / subscription")
          .class(sx(fixedCostsStyles.recurringTag))
          .children("↻")
      : null,
    h.span.class(sx(fixedCostsStyles.vendorAmount)).children(amount)
  );
};

const renderColumn = (h: FixedCostsHtml, input: ColumnInput) => {
  const { category, dragOver, heightPercent, index } = input;
  const { months, report, total } = input;
  const { categoryId } = category;
  const vendors = category.vendors.length;

  const column = h.div
    .key(category.label)
    .attr("aria-label", `${category.label} category`)
    .attr("role", "group")
    .class(
      sx(
        fixedCostsStyles.column,
        categoryId !== null &&
          dragOver === categoryId &&
          fixedCostsStyles.columnDropTarget
      )
    );

  const target =
    categoryId === null
      ? column
      : column
          .dropTarget({ accepts: [VENDOR_DRAG_TYPE], dropEffect: "move" })
          .on("drop", ({ data }) =>
            data[SOURCE_DRAG_TYPE] === categoryId
              ? undefined
              : requestedMoveOf(data, categoryId)
          )
          .on("dragenter", FixedCostsMessage.EnteredDropTarget({ categoryId }))
          .on("dragleave", FixedCostsMessage.LeftDropTarget({ categoryId }));

  return target.children(
    h.div.children(
      h.div.class(sx(fixedCostsStyles.columnName)).children(
        h.span
          .attr("aria-hidden", "true")
          .attr("style", `background-color: ${shadeOf(index, 0)}`)
          .class(sx(fixedCostsStyles.swatch)),
        category.categoryId === null
          ? category.label
          : h.a
              .attr(
                "href",
                categoryOverviewHref(category.categoryId, category.label)
              )
              .class(sx(pecuniaUiStyles.linkButton, styles.focus))
              .children(category.label)
      ),
      h.div
        .class(sx(fixedCostsStyles.columnMeta))
        .children(
          `${vendors} ${vendors === 1 ? "vendor" : "vendors"} · ${category.transactionCount} tx`
        )
    ),
    h.div
      .class(sx(fixedCostsStyles.columnTop))
      .children(
        h.span
          .class(sx(fixedCostsStyles.columnAmount))
          .children(formatMinor(category.spendMinor, report.currency)),
        h.span
          .class(sx(fixedCostsStyles.columnSub))
          .children(
            `${perMonthOf(category.spendMinor, months, report.currency)} · ${sharePercentOf(shareOfTotal(category.spendMinor, total))}`
          )
      ),
    h.div.class(sx(fixedCostsStyles.well)).children(
      h.div
        .attr("style", `height: ${heightPercent}%`)
        .class(sx(fixedCostsStyles.stack))
        .children(
          category.vendors.toReversed().map((vendor, reversedIndex) =>
            renderVendor(h, input, {
              vendor,
              vendorIndex: vendors - 1 - reversedIndex,
            })
          )
        )
    )
  );
};

const renderColumns = (
  h: FixedCostsHtml,
  model: FixedCostsModel,
  report: FixedCostsReport
) => {
  const categories = visibleCategoriesOf(report, model.scope, model.search);

  if (categories.length === 0) {
    return h.p
      .class(sx(fixedCostsStyles.empty))
      .children("No spend matches this time frame, scope or filter.");
  }

  const total = totalOf(categories);

  let largest = 0;

  for (const category of categories) {
    largest = Math.max(largest, category.spendMinor);
  }

  const months = monthCountOf(report.bound);

  return h.div
    .attr("aria-label", "Spend by category and vendor")
    .class(sx(fixedCostsStyles.grid))
    .children(
      categories.map((category, index) =>
        renderColumn(h, {
          category,
          dragOver: model.dragOver,
          dragVendor: model.dragVendor,
          heightPercent:
            model.scale === "Full" || largest === 0
              ? 100
              : Math.max(3, Math.round((category.spendMinor * 100) / largest)),
          index,
          justMovedVendor: model.justMovedVendor,
          months,
          report,
          total,
        })
      )
    );
};

const inTimeframe = (line: BankLine, bound: Bound): boolean =>
  Match.value(bound).pipe(
    Match.tag("All", () => true),
    Match.tag(
      "Between",
      ({ from, to }) => from <= line.valueDate && line.valueDate <= to
    ),
    Match.exhaustive
  );

const titleOf = (line: BankLine): string =>
  line.raw.merchant.length > 0 ? line.raw.merchant : line.raw.description;

const isRecurringVendor = (
  model: FixedCostsModel,
  report: FixedCostsReport | null
): boolean =>
  report !== null &&
  report.categories.some(
    (category) =>
      categoryLabelOf(category.category) === model.selectedCategory &&
      category.vendors.some(
        (vendor) => vendor.vendor === model.selectedVendor && vendor.recurring
      )
  );

const renderMoveSelect = (
  h: FixedCostsHtml,
  vendor: string,
  targets: readonly CategoryItem[]
) =>
  h.label.class(sx(fixedCostsStyles.moveField)).children(
    "Move vendor to",
    h.select
      .attr("aria-label", "Move vendor to category")
      .class(sx(pecuniaUiStyles.input, styles.focus))
      .value("")
      .on("change", ({ value }) =>
        value === ""
          ? undefined
          : FixedCostsMessage.RequestedMove({ categoryId: value, vendor })
      )
      .children([
        h.option.key("none").attr("value", "").children("Choose a category…"),
        ...targets.map((target) =>
          h.option.key(target.id).attr("value", target.id).children(target.name)
        ),
      ])
  );

const renderInvoiceAction = (
  h: FixedCostsHtml,
  line: BankLine,
  profileParam: string | null
) => {
  const fileHref = invoiceFileHref(line);

  if (fileHref !== null) {
    return h.a
      .attr("href", fileHref)
      .attr("rel", "noopener noreferrer")
      .attr("target", "_blank")
      .class(sx(pecuniaUiStyles.linkButton, styles.focus))
      .children("Open invoice");
  }

  if (line.invoiceStatus !== "missing") {
    return null;
  }

  return h.a
    .attr("href", invoiceHrefForLine(line, profileParam))
    .class(sx(pecuniaUiStyles.linkButton, styles.focus))
    .children("Upload / resolve on Invoices");
};

interface DetailContext {
  readonly categories: readonly CategoryItem[];
  readonly profileId: string;
  readonly profileKind: string | null;
  readonly subscriptions: readonly SubscriptionView[] | null;
}

type SubscriptionStatus = UpsertSubscriptionArgs["status"];

const categoryOfLine = (
  line: BankLine,
  context: DetailContext
): CategoryItem | undefined => {
  const categoryId = Option.getOrNull(line.category);

  return context.categories.find((item) => item.id === categoryId);
};

const effectiveSpendingTypeOf = (
  line: BankLine,
  context: DetailContext
): string | null =>
  line.spendingOverride ?? categoryOfLine(line, context)?.spendingType ?? null;

const hmrcOfLine = (
  line: BankLine,
  model: FixedCostsModel,
  context: DetailContext
): HmrcClassification =>
  hmrcClassificationOf({
    categoryName: categoryOfLine(line, context)?.name ?? model.selectedCategory,
    profileKind: context.profileKind,
    spendingType: effectiveSpendingTypeOf(line, context),
  });

const profileKindOfContext = (raw: string | null): HmrcProfileKind | null =>
  raw === "company" || raw === "personal" || raw === "sole_trader" ? raw : null;

const hmrcBadgeOfLine = (
  h: FixedCostsHtml,
  line: BankLine,
  context: DetailContext
) => {
  const category = categoryOfLine(line, context);

  return renderHmrcBadge(
    h,
    hmrcVerdictOf({
      categoryName: category?.name ?? null,
      direction: line.direction,
      overridden: line.spendingOverride !== undefined,
      profileKind: profileKindOfContext(context.profileKind),
      spendingType: line.spendingOverride ?? category?.spendingType ?? null,
    })
  );
};

const spendingChoices: readonly {
  readonly id: NonNullable<SpendingOverrideChoice>;
  readonly label: string;
}[] = [
  { id: "business", label: "Business" },
  { id: "personal", label: "Private" },
];

const spendingOverrideFeedbackOf = (choice: SpendingOverrideChoice): string => {
  if (choice === null) {
    return "Payment follows its category's business or private setting again.";
  }

  return choice === "personal"
    ? "Payment marked private and saved to D1."
    : "Payment marked business and saved to D1.";
};

const renderSpendingToggle = (
  h: FixedCostsHtml,
  line: BankLine,
  context: DetailContext
) => {
  const effective = effectiveSpendingTypeOf(line, context);
  const overridden = line.spendingOverride !== undefined;

  return h.span.class(sx(pecuniaUiStyles.actionRow)).children(
    h.div
      .attr("aria-label", "Usage")
      .attr("role", "group")
      .class(sx(pecuniaUiStyles.segmented))
      .children(
        spendingChoices.map((choice) =>
          h.button
            .key(choice.id)
            .attr("type", "button")
            .attr("aria-label", `Usage: ${choice.label}`)
            .attr("aria-pressed", String(effective === choice.id))
            .class(
              sx(
                pecuniaUiStyles.segment,
                effective === choice.id && pecuniaUiStyles.segmentOn
              )
            )
            .on(
              "click",
              FixedCostsMessage.ClickedSpendingOverride({
                lineId: line.id,
                spendingOverride: choice.id,
              })
            )
            .children(choice.label)
        )
      ),
    overridden
      ? h.span
          .attr("title", "Set on this payment, not by its category")
          .class(sx(pecuniaUiStyles.badge))
          .children("Override")
      : null,
    overridden
      ? h.button
          .attr("type", "button")
          .attr("title", "Use the category's default again")
          .class(sx(pecuniaUiStyles.linkButton, styles.focus))
          .on(
            "click",
            FixedCostsMessage.ClickedSpendingOverride({
              lineId: line.id,
              spendingOverride: null,
            })
          )
          .children("Reset")
      : null
  );
};

const renderHmrcFact = (h: FixedCostsHtml, hmrc: HmrcClassification) =>
  h.span
    .attr("title", hmrc.note)
    .class(sx(pecuniaUiStyles.actionRow))
    .children(
      h.span.class(sx(pecuniaUiStyles.badge)).children(hmrc.allowability),
      hmrc.box
    );

const renderNoteForm = (h: FixedCostsHtml, draft: string) =>
  h.form
    .class(sx(pecuniaUiStyles.actionRow))
    .on("submit", FixedCostsMessage.SubmittedNote())
    .children(
      h.input
        .attr("aria-label", "Payment note")
        .attr("type", "text")
        .class(sx(pecuniaUiStyles.input, styles.focus))
        .value(draft)
        .on("input", ({ value }) =>
          FixedCostsMessage.ChangedNoteDraft({ value })
        ),
      h.button
        .attr("type", "submit")
        .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary))
        .children("Save note"),
      h.button
        .attr("aria-label", "Cancel note edit")
        .attr("type", "button")
        .class(sx(pecuniaUiStyles.button, styles.focus))
        .on("click", FixedCostsMessage.ClickedCancelNote())
        .children("Cancel")
    );

const renderNoteFact = (
  h: FixedCostsHtml,
  model: FixedCostsModel,
  line: BankLine
) =>
  model.noteLineId === line.id
    ? renderNoteForm(h, model.noteDraft)
    : h.span.class(sx(pecuniaUiStyles.actionRow)).children(
        line.note.length > 0 ? line.note : "—",
        h.button
          .attr("type", "button")
          .class(sx(pecuniaUiStyles.button, styles.focus))
          .on(
            "click",
            FixedCostsMessage.ClickedEditNote({
              lineId: line.id,
              note: line.note,
            })
          )
          .children("Edit note")
      );

const matchedSubscriptionOf = (
  subscriptions: readonly SubscriptionView[],
  names: readonly string[]
): SubscriptionView | undefined =>
  subscriptions.find((subscription) =>
    names.some((name) => isSameVendor(subscription.payeeName, name))
  );

const upsertArgsOf = (input: {
  readonly line: BankLine;
  readonly matched: boolean;
  readonly notes: string | undefined;
  readonly payeeName: string;
  readonly profileId: string;
  readonly status: SubscriptionStatus;
}): UpsertSubscriptionArgs => ({
  baseCurrency: input.line.baseAmount.currency,
  categoryId: input.matched
    ? undefined
    : Option.getOrUndefined(input.line.category),
  lastChargedOn: input.matched ? undefined : input.line.valueDate,
  notes: input.notes,
  payeeName: input.payeeName,
  profileId: input.profileId,
  status: input.status,
  typicalBaseMinor: Math.abs(input.line.baseAmount.minor),
  typicalCurrency: input.line.amount.currency,
  typicalMinor: Math.abs(input.line.amount.minor),
});

const subscriptionButton = (
  h: FixedCostsHtml,
  label: string,
  message: typeof FixedCostsMessage.Type
) =>
  h.button
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.button, styles.focus))
    .on("click", message)
    .children(label);

const subscriptionBadge = (h: FixedCostsHtml, label: string) =>
  h.span.class(sx(pecuniaUiStyles.badge)).children(label);

const renderCancelStrip = (
  h: FixedCostsHtml,
  endDate: string,
  cancel: (notes: string | undefined) => UpsertSubscriptionArgs
) =>
  h.form
    .class(sx(pecuniaUiStyles.actionRow))
    .on(
      "submit",
      FixedCostsMessage.RequestedSubscription({
        args: cancel(endDate.length === 0 ? undefined : `Ended ${endDate}`),
      })
    )
    .children(
      renderDateField(h, "End date", {
        onChange: (value) => FixedCostsMessage.ChangedCancelEndDate({ value }),
        value: endDate,
      }),
      h.button
        .attr("type", "submit")
        .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary))
        .children("Confirm cancel"),
      subscriptionButton(
        h,
        "Keep subscription",
        FixedCostsMessage.ClickedKeepSubscription()
      )
    );

const isActiveSubscription = (subscription: SubscriptionView): boolean =>
  Predicate.isTagged(subscription.status, "Detected") ||
  Predicate.isTagged(subscription.status, "Confirmed");

const renderSubscriptionControl = (
  h: FixedCostsHtml,
  model: FixedCostsModel,
  input: {
    readonly context: DetailContext;
    readonly displayName: string;
    readonly line: BankLine;
  }
) => {
  const { context, line } = input;
  const vendor = model.selectedVendor;

  if (
    context.subscriptions === null ||
    vendor === null ||
    vendor === UNKNOWN_VENDOR ||
    line.amount.minor === 0 ||
    line.baseAmount.minor === 0
  ) {
    return null;
  }

  const matched = matchedSubscriptionOf(context.subscriptions, [
    vendor,
    input.displayName,
    line.payeeName ?? vendor,
  ]);

  const argsFor = (status: SubscriptionStatus, notes?: string) =>
    upsertArgsOf({
      line,
      matched: matched !== undefined,
      notes,
      payeeName: matched?.payeeName ?? line.payeeName ?? vendor,
      profileId: context.profileId,
      status,
    });

  const request = (status: SubscriptionStatus) =>
    FixedCostsMessage.RequestedSubscription({
      args: argsFor(status),
    });

  const group = h.div
    .attr("aria-label", "Subscription")
    .attr("role", "group")
    .class(sx(pecuniaUiStyles.actionRow));

  if (matched !== undefined && isActiveSubscription(matched)) {
    return group.children(
      subscriptionBadge(h, "Active subscription"),
      model.cancelEndDate === null
        ? subscriptionButton(
            h,
            "Mark cancelled",
            FixedCostsMessage.ClickedMarkCancelled()
          )
        : renderCancelStrip(h, model.cancelEndDate, (notes) =>
            argsFor("cancelled", notes)
          )
    );
  }

  if (
    matched !== undefined &&
    Predicate.isTagged(matched.status, "Cancelled")
  ) {
    return group.children(
      subscriptionBadge(h, "Cancelled subscription"),
      subscriptionButton(h, "Restore subscription", request("confirmed"))
    );
  }

  return group.children(
    h.span
      .class(sx(pecuniaUiStyles.muted))
      .children("Not tracked as a subscription"),
    subscriptionButton(h, "Mark as subscription", request("confirmed")),
    subscriptionButton(h, "Mark cancelled", request("cancelled"))
  );
};

const renderLineActionRow = (
  h: FixedCostsHtml,
  line: BankLine,
  display: ReturnType<typeof vendorDisplayOf>,
  recurring: boolean
) => {
  const reviewed = Predicate.isTagged(line.review, "Reviewed");
  const queued = line.researchStatus === "requested";

  return h.div.class(sx(pecuniaUiStyles.actionRow)).children(
    h.span
      .class(sx(pecuniaUiStyles.badge))
      .children(reviewed ? "Reviewed" : "Awaiting review"),
    recurring
      ? h.span
          .attr("title", "Recurring / subscription")
          .class(sx(pecuniaUiStyles.badge))
          .children("Recurring")
      : null,
    display.processorBadge === null
      ? null
      : h.span
          .attr("title", "Payment processor")
          .class(sx(pecuniaUiStyles.badge))
          .children(display.processorBadge),
    reviewed
      ? null
      : h.button
          .attr("type", "button")
          .class(sx(pecuniaUiStyles.button, styles.focus))
          .on("click", FixedCostsMessage.ClickedReview({ lineId: line.id }))
          .children("Mark reviewed"),
    h.button
      .attr("type", "button")
      .attr("aria-pressed", String(queued))
      .class(sx(pecuniaUiStyles.button, styles.focus))
      .on(
        "click",
        FixedCostsMessage.ClickedResearch({
          flag: !queued,
          lineId: line.id,
        })
      )
      .children(queued ? "Queued for research" : "Flag for research")
  );
};

const renderLineDetail = (
  h: FixedCostsHtml,
  model: FixedCostsModel,
  detail: {
    readonly context: DetailContext;
    readonly line: BankLine | undefined;
    readonly recurring: boolean;
    readonly targets: readonly CategoryItem[];
  }
) => {
  const { context, line, recurring, targets } = detail;

  const moveField =
    model.selectedVendor === null || model.selectedVendor === UNKNOWN_VENDOR
      ? null
      : renderMoveSelect(h, model.selectedVendor, targets);

  if (line === undefined) {
    return h.div
      .class(sx(fixedCostsStyles.card))
      .children(
        h.p
          .class(sx(pecuniaUiStyles.muted))
          .children("No payment to this vendor in the chosen dates."),
        moveField
      );
  }

  const researchHref = externalHrefOf(line.merchantUrl ?? line.payeeWebsiteUrl);
  const profileParam = readSearchParams().get("profile");

  const display = vendorDisplayOf({
    displayName: titleOf(line),
    rawDescription: line.raw.description,
    rawMerchant: line.raw.merchant,
  });

  return h.div
    .class(sx(fixedCostsStyles.card, ledgerInteractionStyles.detailSticky))
    .children(
      h.h2
        .class(sx(styles.sectionTitle))
        .children(model.selectedVendor ?? display.name),
      h.p
        .class(sx(fixedCostsStyles.detailAmount))
        .children(formatMinor(line.amount.minor, line.amount.currency)),
      h.dl.class(sx(fixedCostsStyles.factList)).children(
        h.dt.class(sx(fixedCostsStyles.factLabel)).children("Date"),
        h.dd
          .class(sx(fixedCostsStyles.factValue))
          .children(formatDay(line.valueDate)),
        h.dt.class(sx(fixedCostsStyles.factLabel)).children("Description"),
        h.dd
          .class(sx(fixedCostsStyles.factValue))
          .children(line.raw.description),
        h.dt.class(sx(fixedCostsStyles.factLabel)).children("Reference"),
        h.dd
          .class(sx(fixedCostsStyles.factValue))
          .children(line.raw.reference.length > 0 ? line.raw.reference : "—"),
        h.dt.class(sx(fixedCostsStyles.factLabel)).children("Note"),
        h.dd
          .class(sx(fixedCostsStyles.factValue))
          .children(renderNoteFact(h, model, line)),
        h.dt.class(sx(fixedCostsStyles.factLabel)).children("Usage"),
        h.dd
          .class(sx(fixedCostsStyles.factValue))
          .children(renderSpendingToggle(h, line, context)),
        context.profileKind === null
          ? null
          : h.dt.class(sx(fixedCostsStyles.factLabel)).children("HMRC"),
        context.profileKind === null
          ? null
          : h.dd
              .class(sx(fixedCostsStyles.factValue))
              .children(renderHmrcFact(h, hmrcOfLine(line, model, context))),
        h.dt.class(sx(fixedCostsStyles.factLabel)).children("Status"),
        h.dd.class(sx(fixedCostsStyles.factValue)).children(line.status),
        line.invoiceStatus === undefined
          ? null
          : h.dt.class(sx(fixedCostsStyles.factLabel)).children("Invoice"),
        line.invoiceStatus === undefined
          ? null
          : h.dd.class(sx(fixedCostsStyles.factValue)).children(
              h.span.class(sx(pecuniaUiStyles.actionRow)).children(
                renderInvoiceBadge(h, line, profileParam, {
                  labelled: true,
                }),
                renderInvoiceAction(h, line, profileParam)
              )
            ),
        h.dt.class(sx(fixedCostsStyles.factLabel)).children("Transaction ID"),
        h.dd.class(sx(fixedCostsStyles.factValue)).children(
          TxIdBadge(h, {
            key: `txid:detail:${line.id}`,
            props: { transactionId: line.id },
          })
        ),
        display.processorFact === null
          ? null
          : h.dt.class(sx(fixedCostsStyles.factLabel)).children("Processor"),
        display.processorFact === null
          ? null
          : h.dd
              .class(sx(fixedCostsStyles.factValue))
              .children(display.processorFact),
        line.researchSummary === undefined
          ? null
          : h.dt.class(sx(fixedCostsStyles.factLabel)).children("Research"),
        line.researchSummary === undefined
          ? null
          : h.dd
              .class(sx(fixedCostsStyles.factValue))
              .children(line.researchSummary),
        researchHref === null
          ? null
          : h.dt.class(sx(fixedCostsStyles.factLabel)).children("Website"),
        researchHref === null
          ? null
          : h.dd
              .class(sx(fixedCostsStyles.factValue))
              .children(
                h.a
                  .attr("href", researchHref)
                  .attr("rel", "noopener noreferrer")
                  .attr("target", "_blank")
                  .class(sx(pecuniaUiStyles.linkButton, styles.focus))
                  .children(researchHref)
              )
      ),
      renderLineActionRow(h, line, display, recurring),
      renderSubscriptionControl(h, model, {
        context,
        displayName: display.name,
        line,
      }),
      moveField
    );
};

const renderSparkline = (
  h: FixedCostsHtml,
  lines: readonly BankLine[],
  selectedId: string | null
) => {
  let largest = 0;

  for (const line of lines) {
    largest = Math.max(largest, Math.abs(line.baseAmount.minor));
  }

  return h.div
    .attr("aria-label", "Payments over time")
    .attr("role", "group")
    .class(sx(fixedCostsStyles.spark))
    .children(
      lines.map((line) => {
        const height =
          largest === 0
            ? 12
            : Math.max(
                12,
                Math.round((Math.abs(line.baseAmount.minor) * 100) / largest)
              );

        return h.button
          .key(line.id)
          .attr("type", "button")
          .attr(
            "aria-label",
            `${formatDay(line.valueDate)} ${formatMinor(line.amount.minor, line.amount.currency)}`
          )
          .attr(
            "style",
            `height: ${height}%; background-color: ${fallbackShade}`
          )
          .class(
            sx(
              fixedCostsStyles.sparkBar,
              line.id === selectedId && fixedCostsStyles.sparkBarOn
            )
          )
          .on("click", FixedCostsMessage.ClickedLine({ lineId: line.id }))
          .children();
      })
    );
};

const renderLedger = (
  h: FixedCostsHtml,
  lines: readonly BankLine[],
  selectedId: string | null,
  context: DetailContext
) => {
  const profileParam = readSearchParams().get("profile");

  return h.div.class(sx(pecuniaUiStyles.tableWrap)).children(
    h.table.class(sx(pecuniaUiStyles.table)).children(
      h.thead.children(
        h.tr.children(
          h.th.class(sx(pecuniaUiStyles.tableHeader)).children("Date"),
          h.th.class(sx(pecuniaUiStyles.tableHeader)).children("Description"),
          h.th.class(sx(pecuniaUiStyles.tableHeader)).children("Review"),
          h.th
            .class(
              sx(pecuniaUiStyles.tableHeader, pecuniaUiStyles.tableCellRight)
            )
            .children("Amount")
        )
      ),
      h.tbody.children(
        lines.map((line) =>
          h.tr
            .key(line.id)
            .attr("aria-selected", line.id === selectedId ? "true" : "false")
            .class(
              sx(
                ledgerInteractionStyles.rowInteractive,
                line.id === selectedId && fixedCostsStyles.rowSelected
              )
            )
            .on("click", FixedCostsMessage.ClickedLine({ lineId: line.id }))
            .children(
              h.td
                .class(sx(pecuniaUiStyles.tableCell))
                .children(
                  h.button
                    .attr("type", "button")
                    .class(sx(pecuniaUiStyles.linkButton, styles.focus))
                    .children(formatDay(line.valueDate))
                ),
              h.td.class(sx(pecuniaUiStyles.tableCell)).children(
                h.span.class(sx(pecuniaUiStyles.actionRow)).children(
                  line.raw.description,
                  TxIdBadge(h, {
                    key: `txid:ledger:${line.id}`,
                    props: { transactionId: line.id },
                  })
                )
              ),
              h.td.class(sx(pecuniaUiStyles.tableCell)).children(
                h.span.class(sx(pecuniaUiStyles.actionRow)).children(
                  Predicate.isTagged(line.review, "Reviewed")
                    ? "Reviewed"
                    : "Awaiting",
                  hmrcBadgeOfLine(h, line, context),
                  renderInvoiceBadge(h, line, profileParam, {
                    newTab: true,
                  })
                )
              ),
              h.td
                .class(
                  sx(pecuniaUiStyles.tableCell, pecuniaUiStyles.tableCellRight)
                )
                .children(formatMinor(line.amount.minor, line.amount.currency))
            )
        )
      )
    )
  );
};

const chronological = (left: BankLine, right: BankLine): number =>
  left.occurredAt - right.occurredAt;

const historyTotalOf = (lines: readonly BankLine[]): number => {
  let totalMinor = 0;

  for (const line of lines) {
    totalMinor += Math.abs(line.baseAmount.minor);
  }

  return totalMinor;
};

const historyDatesOf = (lines: readonly BankLine[]): string | null => {
  const [first] = lines;
  const last = lines.at(-1);

  if (first === undefined || last === undefined) {
    return null;
  }

  return lines.length === 1
    ? formatDay(first.valueDate)
    : `${formatDay(first.valueDate)} to ${formatDay(last.valueDate)}`;
};

const historyMetaOf = (
  lines: readonly BankLine[],
  currency: string,
  range: HistoryRange
): string => {
  const countLabel =
    lines.length === 1 ? "1 payment" : `${lines.length} payments`;

  const average =
    lines.length > 1
      ? `${formatMinor(Math.round(historyTotalOf(lines) / lines.length), currency)} avg`
      : null;

  const scope = range === "AllDates" ? "all dates" : "active timeframe";

  return [countLabel, average, historyDatesOf(lines), scope]
    .filter(Predicate.isNotNull)
    .join(" · ");
};

const renderHistoryHead = (
  h: FixedCostsHtml,
  model: FixedCostsModel,
  lines: readonly BankLine[]
) => {
  const currency = lines[0]?.baseAmount.currency ?? "EUR";
  const total = formatMinor(historyTotalOf(lines), currency);
  const meta = historyMetaOf(lines, currency, model.historyRange);

  return h.div
    .class(sx(pecuniaUiStyles.cardHead, fixedCostsStyles.historyHead))
    .children(
      h.div
        .class(sx(fixedCostsStyles.historySummary))
        .children(
          h.h2.class(sx(styles.sectionTitle)).children("Payment history"),
          lines.length === 0
            ? null
            : h.p
                .class(sx(fixedCostsStyles.historyTotalAmount))
                .children(total),
          lines.length === 0
            ? null
            : h.p.class(sx(fixedCostsStyles.historyMeta)).children(meta)
        ),
      h.button
        .attr("type", "button")
        .class(sx(pecuniaUiStyles.button, styles.focus))
        .on("click", FixedCostsMessage.ClickedHistoryRange())
        .children(
          model.historyRange === "AllDates"
            ? "Active timeframe"
            : "Show all dates"
        )
    );
};

const renderHistory = (
  h: FixedCostsHtml,
  model: FixedCostsModel,
  input: {
    readonly context: DetailContext;
    readonly lines: readonly BankLine[];
    readonly report: FixedCostsReport | null;
    readonly targets: readonly CategoryItem[];
  }
) => {
  const bound =
    input.report === null || model.historyRange === "AllDates"
      ? BoundSchema.cases.All.make({})
      : input.report.bound;

  const lines = input.lines
    .filter((line) => inTimeframe(line, bound))
    .toSorted(chronological);

  const selected =
    lines.find((line) => line.id === model.selectedLineId) ?? lines.at(-1);

  const selectedId = selected === undefined ? null : selected.id;

  return h.div.class(sx(fixedCostsStyles.detail)).children(
    renderLineDetail(h, model, {
      context: input.context,
      line: selected,
      recurring: isRecurringVendor(model, input.report),
      targets: input.targets,
    }),
    h.div
      .class(sx(fixedCostsStyles.card))
      .children(
        renderHistoryHead(h, model, lines),
        lines.length === 0
          ? h.p
              .class(sx(pecuniaUiStyles.muted))
              .children("No payment to this vendor in the chosen dates.")
          : h.div.children(
              lines.length < 2 ? null : renderSparkline(h, lines, selectedId),
              renderLedger(h, lines.toReversed(), selectedId, input.context)
            )
      )
  );
};

const renderDropBar = (
  h: FixedCostsHtml,
  vendor: string,
  input: {
    readonly dragOver: string | null;
    readonly targets: readonly CategoryItem[];
  }
) =>
  h.div
    .attr("aria-label", "Drop onto any category")
    .attr("role", "group")
    .class(sx(fixedCostsStyles.dropBar))
    .children(
      h.span
        .class(sx(fixedCostsStyles.dropBarLabel))
        .children(`Drop ${vendor} onto any category`),
      h.div.class(sx(fixedCostsStyles.dropPills)).children(
        input.targets.map((target) =>
          h.div
            .key(target.id)
            .attr("title", `Move ${vendor} to ${target.name}`)
            .class(
              sx(
                fixedCostsStyles.dropPill,
                input.dragOver === target.id && fixedCostsStyles.dropPillOn
              )
            )
            .dropTarget({ accepts: [VENDOR_DRAG_TYPE], dropEffect: "move" })
            .on("drop", ({ data }) => requestedMoveOf(data, target.id))
            .on(
              "dragenter",
              FixedCostsMessage.EnteredDropTarget({ categoryId: target.id })
            )
            .on(
              "dragleave",
              FixedCostsMessage.LeftDropTarget({ categoryId: target.id })
            )
            .children(target.name)
        )
      )
    );

const selectedCategoryIdOf = (
  model: FixedCostsModel,
  report: FixedCostsReport | null
): string | null => {
  const category = report?.categories.find(
    (candidate) =>
      categoryLabelOf(candidate.category) === model.selectedCategory
  );

  return category === undefined ? null : categoryIdOf(category.category);
};

const renderCrumbs = (
  h: FixedCostsHtml,
  model: FixedCostsModel,
  report: FixedCostsReport | null
) => {
  const categoryName = model.selectedCategory ?? "Category";

  const categoryId = selectedCategoryIdOf(model, report);

  return h.div.class(sx(fixedCostsStyles.crumbs)).children(
    h.button
      .attr("type", "button")
      .attr("aria-label", "Back to All expenses")
      .attr("title", "Back to All expenses (Esc)")
      .class(
        sx(pecuniaUiStyles.button, fixedCostsStyles.crumbBack, styles.focus)
      )
      .on("click", FixedCostsMessage.ClickedBack())
      .children("← Back"),
    h.div.class(sx(fixedCostsStyles.crumbTitle)).children(
      categoryId === null
        ? h.span
            .class(sx(fixedCostsStyles.crumbCategory))
            .children(categoryName)
        : h.a
            .attr("href", categoryOverviewHref(categoryId, categoryName))
            .class(
              sx(
                pecuniaUiStyles.linkButton,
                fixedCostsStyles.crumbCategory,
                styles.focus
              )
            )
            .children(categoryName),
      h.h1
        .class(sx(fixedCostsStyles.crumbVendor))
        .children(model.selectedVendor ?? "")
    ),
    h.a
      .attr("href", PecuniaRoute.print(PecuniaRoute.Transactions()))
      .class(
        sx(pecuniaUiStyles.button, fixedCostsStyles.crumbAction, styles.focus)
      )
      .children("Open in Transactions")
  );
};

const shownDatesOf = (
  model: FixedCostsModel,
  report: FixedCostsReport | null
): DateRangeText => {
  const bounds = boundDatesOf(report);

  return {
    from: model.customFrom === "" ? bounds.from : model.customFrom,
    to: model.customTo === "" ? bounds.to : model.customTo,
  };
};

export const FixedCostsPage = Html.component({
  message: FixedCostsMessage,
  model: FixedCostsModelSchema,
  name: "FixedCostsPage",
  props: Schema.Struct({
    profileId: Schema.String,
    profileKind: Schema.NullOr(Schema.String),
  }),
  queries: {
    history: {
      args: ({ model, props }) =>
        props.profileId.length === 0 || model.selectedVendor === null
          ? undefined
          : {
              profileId: props.profileId,
              search: model.selectedVendor.slice(0, SEARCH_LIMIT),
            },
      query: ListVendorHistoryQuery,
    },
    report: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId, window: model.window },
      query: ReadFixedCostsQuery,
    },
    studio: {
      args: ({ props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId },
      query: ReadStudioQuery,
    },
    subscriptions: {
      args: ({ model, props }) =>
        props.profileId.length === 0 || model.selectedVendor === null
          ? undefined
          : { filter: ALL_SUBSCRIPTIONS, profileId: props.profileId },
      query: ListSubscriptionsQuery,
    },
    today: {
      args: () => ({}),
      query: ReadTodayQuery,
    },
  },
}).make({
  head: () => [Head.title("All expenses")],
  init: () => ({
    ...fixedCostsLinkStateFromUrl(
      readSearchParams(),
      fixedCostsPrefsOf(readStoredFixedCostsPrefs())
    ),
    ...closedEditors,
    dragOver: null,
    dragVendor: null,
    feedback: null,
    justMovedVendor: null,
    pendingMoves: [],
  }),
  subscriptions: () => [
    HtmlSubscription.shortcuts([
      { key: "Escape", message: FixedCostsMessage.PressedEscape() },
    ]),
    Subscription.make(
      "poppedUrl",
      poppedUrlSearches().pipe(
        Stream.map((search) =>
          FixedCostsMessage.PoppedUrl({
            prefs: readStoredFixedCostsPrefs(),
            search,
          })
        )
      )
    ),
  ],
  update: ($, message) =>
    FixedCostsMessage.match(message, {
      ChangedCancelEndDate: ({ value }) => $.evolve({ cancelEndDate: value }),
      ChangedFrom: ({ value }) => {
        const report = AsyncResult.isSuccess($.queries.report)
          ? $.queries.report.value
          : null;

        const { to } = shownDatesOf($.model, report);
        const window = customWindowOf(value, to);

        if (window === null) {
          return $.evolve({ customFrom: value });
        }

        const next = { customFrom: value, customTo: to, preset: null, window };

        return $.evolve(next).run(
          syncFixedCostsSettings({ ...$.model, ...next })
        );
      },
      ChangedNoteDraft: ({ value }) => $.evolve({ noteDraft: value }),
      ChangedSearch: ({ value }) =>
        $.evolve({ search: value }).run(
          syncFixedCostsUrl({ ...$.model, search: value })
        ),
      ChangedTo: ({ value }) => {
        const report = AsyncResult.isSuccess($.queries.report)
          ? $.queries.report.value
          : null;

        const { from } = shownDatesOf($.model, report);
        const window = customWindowOf(from, value);

        if (window === null) {
          return $.evolve({ customTo: value });
        }

        const next = {
          customFrom: from,
          customTo: value,
          preset: null,
          window,
        };

        return $.evolve(next).run(
          syncFixedCostsSettings({ ...$.model, ...next })
        );
      },
      ClickedBack: () => {
        const next = {
          ...closedEditors,
          feedback: null,
          selectedCategory: null,
          selectedLineId: null,
          selectedVendor: null,
        };

        return $.evolve(next).run(pushFixedCostsUrl({ ...$.model, ...next }));
      },
      ClickedCancelNote: () => $.evolve({ noteDraft: "", noteLineId: null }),
      ClickedEditNote: ({ lineId, note }) =>
        $.evolve({ feedback: null, noteDraft: note, noteLineId: lineId }),
      ClickedHistoryRange: () => {
        const historyRange =
          $.model.historyRange === "AllDates" ? "Timeframe" : "AllDates";

        return $.evolve({ historyRange }).run(
          syncFixedCostsUrl({ ...$.model, historyRange })
        );
      },
      ClickedKeepSubscription: () => $.evolve({ cancelEndDate: null }),
      ClickedLine: ({ lineId }) =>
        $.evolve({ ...closedEditors, selectedLineId: lineId }).run(
          syncFixedCostsUrl({ ...$.model, selectedLineId: lineId })
        ),
      ClickedMarkCancelled: () =>
        $.evolve({
          cancelEndDate: AsyncResult.isSuccess($.queries.today)
            ? $.queries.today.value
            : "",
          feedback: null,
        }),
      ClickedPreset: ({ preset }) => {
        const next = {
          customFrom: "",
          customTo: "",
          preset,
          window: windowOfTimeframe(preset),
        };

        return $.evolve(next).run(
          syncFixedCostsSettings({ ...$.model, ...next })
        );
      },
      ClickedResearch: ({ flag, lineId }) =>
        $.evolve({ feedback: null }).run(
          FlagResearchCommand.make({ flag, lineId }).pipe(
            Command.match({
              onFailure: (error) =>
                FixedCostsMessage.FailedResearch({ message: error.message }),
              onSuccess: () => FixedCostsMessage.SucceededResearch({ flag }),
            })
          )
        ),
      ClickedReview: ({ lineId }) =>
        $.evolve({ feedback: null }).run(
          ReviewBankLineCommand.make({
            lineId,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                FixedCostsMessage.FailedReview({ message: error.message }),
              onSuccess: () => FixedCostsMessage.SucceededReview(),
            })
          )
        ),
      ClickedScale: () => {
        const scale = $.model.scale === "Full" ? "Proportional" : "Full";

        return $.evolve({ scale }).run(
          syncFixedCostsSettings({ ...$.model, scale })
        );
      },
      ClickedScope: ({ scope }) =>
        $.evolve({ scope }).run(syncFixedCostsSettings({ ...$.model, scope })),
      ClickedSpendingOverride: ({ lineId, spendingOverride }) =>
        $.evolve({ feedback: null }).run(
          SetSpendingOverrideCommand.make({ lineId, spendingOverride }).pipe(
            Command.match({
              onFailure: (error) =>
                FixedCostsMessage.FailedSpendingOverride({
                  message: error.message,
                }),
              onSuccess: () =>
                FixedCostsMessage.SucceededSpendingOverride({
                  spendingOverride,
                }),
            })
          )
        ),
      ClickedVendor: ({ category, vendor }) =>
        $.evolve({
          ...closedEditors,
          feedback: null,
          historyRange: "AllDates",
          selectedCategory: category,
          selectedLineId: null,
          selectedVendor: vendor,
        }).run(
          pushFixedCostsUrl({
            ...$.model,
            historyRange: "AllDates",
            selectedCategory: category,
            selectedLineId: null,
            selectedVendor: vendor,
          })
        ),
      EndedDrag: () => $.evolve({ dragOver: null, dragVendor: null }),
      EnteredDropTarget: ({ categoryId }) => $.evolve({ dragOver: categoryId }),
      FailedMove: ({ categoryId, message: text, vendor }) =>
        $.evolve({
          feedback: `Could not move the vendor: ${text}`,
          justMovedVendor:
            $.model.justMovedVendor === vendor ? null : $.model.justMovedVendor,
          pendingMoves: $.model.pendingMoves.filter(
            (move) =>
              !isSameVendor(move.vendor, vendor) ||
              move.categoryId !== categoryId
          ),
        }),
      FailedNote: ({ message: text }) =>
        $.evolve({ feedback: `Could not save the note: ${text}` }),
      FailedResearch: ({ message: text }) => $.evolve({ feedback: text }),
      FailedReview: ({ message: text }) => $.evolve({ feedback: text }),
      FailedSpendingOverride: ({ message: text }) =>
        $.evolve({ feedback: text }),
      FailedSubscription: ({ message: text }) =>
        $.evolve({ feedback: `Could not update the subscription: ${text}` }),
      LeftDropTarget: ({ categoryId }) =>
        $.model.dragOver === categoryId
          ? $.evolve({ dragOver: null })
          : $.model,
      PoppedUrl: ({ prefs, search }) =>
        $.evolve({
          ...fixedCostsLinkStateFromUrl(
            new URLSearchParams(search),
            fixedCostsPrefsOf(prefs)
          ),
          ...closedEditors,
          feedback: null,
        }),
      PressedEscape: () => {
        if ($.model.selectedVendor === null) {
          return $.model;
        }

        const next = {
          ...closedEditors,
          feedback: null,
          selectedCategory: null,
          selectedLineId: null,
          selectedVendor: null,
        };

        return $.evolve(next).run(pushFixedCostsUrl({ ...$.model, ...next }));
      },
      RequestedMove: ({ categoryId, vendor }) => {
        const studio = AsyncResult.isSuccess($.queries.studio)
          ? $.queries.studio.value
          : null;

        const report = AsyncResult.isSuccess($.queries.report)
          ? $.queries.report.value
          : null;

        const target = moveTargetOf({ categoryId, report, studio });

        const categoryName = target?.name ?? "the chosen category";

        return $.evolve({
          dragOver: null,
          dragVendor: null,
          feedback: `Moving ${vendor} to ${categoryName}…`,
          justMovedVendor: vendor,
          pendingMoves: [
            ...$.model.pendingMoves.filter(
              (move) => !isSameVendor(move.vendor, vendor)
            ),
            {
              categoryId,
              categoryName,
              spendBucket: target?.spendBucket ?? "uncategorised",
              vendor,
            },
          ],
        }).run(
          ReassignVendorCategoryCommand.make({
            categoryId,
            profileId: $.props.profileId,
            vendor,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                FixedCostsMessage.FailedMove({
                  categoryId,
                  message: error.message,
                  vendor,
                }),
              onSuccess: ({ movedCount }) =>
                FixedCostsMessage.SucceededMove({
                  categoryName,
                  movedCount,
                  vendor,
                }),
            })
          )
        );
      },
      RequestedSubscription: ({ args }) =>
        $.evolve({ cancelEndDate: null, feedback: null }).run(
          UpsertSubscriptionCommand.make(args).pipe(
            Command.match({
              onFailure: (error) =>
                FixedCostsMessage.FailedSubscription({
                  message: error.message,
                }),
              onSuccess: () =>
                FixedCostsMessage.SucceededSubscription({
                  status: args.status,
                }),
            })
          )
        ),
      StartedDrag: ({ vendor }) =>
        $.evolve({ dragVendor: vendor, justMovedVendor: null }),
      SubmittedNote: () => {
        const lineId = $.model.noteLineId;

        if (lineId === null) {
          return $.model;
        }

        return $.evolve({ ...closedEditors, feedback: null }).run(
          EditBankLineNoteCommand.make({
            lineId,
            note: $.model.noteDraft,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                FixedCostsMessage.FailedNote({ message: error.message }),
              onSuccess: () => FixedCostsMessage.SucceededNote(),
            })
          )
        );
      },
      SucceededMove: ({ categoryName, movedCount, vendor }) =>
        $.evolve({
          feedback: `Moved ${vendor} (${movedCount} transactions) to ${categoryName} and saved rule for future payments.`,
          selectedCategory:
            $.model.selectedVendor === vendor
              ? categoryName
              : $.model.selectedCategory,
        }),
      SucceededNote: () => $.evolve({ feedback: "Note saved to D1." }),
      SucceededResearch: ({ flag }) =>
        $.evolve({
          feedback: flag
            ? "Payment queued for research."
            : "Payment removed from the research queue.",
        }),
      SucceededReview: () =>
        $.evolve({ feedback: "Payment marked reviewed and saved to D1." }),
      SucceededSpendingOverride: ({ spendingOverride }) =>
        $.evolve({ feedback: spendingOverrideFeedbackOf(spendingOverride) }),
      SucceededSubscription: ({ status }) =>
        $.evolve({
          feedback:
            status === "cancelled"
              ? "Subscription marked cancelled."
              : "Subscription marked active.",
        }),
    }),
  view: (h, model) => {
    const report = AsyncResult.isSuccess(h.queries.report)
      ? applyPendingMoves(h.queries.report.value, model.pendingMoves)
      : null;

    const studio = AsyncResult.isSuccess(h.queries.studio)
      ? h.queries.studio.value
      : null;

    const targets = moveTargetsOf(studio);

    const context: DetailContext = {
      categories: studio === null ? [] : studio.categories,
      profileId: h.props.profileId,
      profileKind: h.props.profileKind,
      subscriptions: AsyncResult.isSuccess(h.queries.subscriptions)
        ? h.queries.subscriptions.value.subscriptions
        : null,
    };

    return h.section
      .attr("aria-label", "All expenses")
      .class(sx(fixedCostsStyles.page))
      .children(
        model.selectedVendor === null ? renderTopbar(h, model, report) : null,
        model.dragVendor === null
          ? null
          : renderDropBar(h, model.dragVendor, {
              dragOver: model.dragOver,
              targets,
            }),
        model.feedback === null
          ? null
          : h.p
              .attr("role", "status")
              .class(sx(pecuniaUiStyles.feedback))
              .children(model.feedback),
        model.selectedVendor === null
          ? AsyncResult.match(h.queries.report, {
              onFailure: ({ cause }) =>
                h.p
                  .attr("role", "alert")
                  .class(sx(pecuniaUiStyles.feedback))
                  .children(`Could not load expenses: ${String(cause)}`),
              onInitial: () =>
                h.p
                  .class(sx(fixedCostsStyles.empty))
                  .children("Loading expenses…"),
              onSuccess: ({ value }) =>
                renderColumns(
                  h,
                  model,
                  applyPendingMoves(value, model.pendingMoves)
                ),
            })
          : h.div.class(sx(fixedCostsStyles.page)).children(
              renderCrumbs(h, model, report),
              AsyncResult.match(h.queries.history, {
                onFailure: ({ cause }) =>
                  h.p
                    .attr("role", "alert")
                    .class(sx(pecuniaUiStyles.feedback))
                    .children(
                      `Could not load payment history: ${String(cause)}`
                    ),
                onInitial: () =>
                  h.p
                    .class(sx(pecuniaUiStyles.muted))
                    .children("Loading payment history…"),
                onSuccess: ({ value }) =>
                  renderHistory(h, model, {
                    context,
                    lines: value.lines,
                    report,
                    targets,
                  }),
              })
            )
      );
  },
});
