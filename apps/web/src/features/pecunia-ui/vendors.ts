import { Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type {
  CategoryReference,
  FixedCostCategory,
  FixedCostsReport,
} from "@pecunia/reporting";
import {
  FixedCostsWindowSchema,
  parsePaymentProcessor,
} from "@pecunia/reporting";
import * as stylex from "@stylexjs/stylex";
import { Match, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import { ReadFixedCostsQuery } from "../../client/pecunia-ui/queries.js";
import {
  readSearchParams,
  replaceUrlParams,
} from "../../client/pecunia-ui/url-state.js";
import { formatMinor } from "../pecunia/money-format.js";
import { fonts, pecunia } from "../pecunia/tokens.stylex.js";
import { horizontalShareBar } from "./charts.js";
import { categoryOverviewHref, vendorHistoryHref } from "./entity-links.js";
import { categoryLabelOf, sharePercentOf } from "./period.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";
import { timeframeControl } from "./timeframe-control.js";
import type { Timeframe } from "./timeframe.js";
import {
  DEFAULT_TIMEFRAME,
  TimeframeSchema,
  timeframeOfParam,
  timeframeParamOf,
  windowOfTimeframe,
} from "./timeframe.js";
import { workstation } from "./workstation.stylex.js";

const VISIBLE_LIMIT = 100;

export const VendorScopeSchema = Schema.Literals([
  "all",
  "business",
  "private",
  "recurring",
]);

export type VendorScope = typeof VendorScopeSchema.Type;

export const VendorSortSchema = Schema.Literals([
  "spend",
  "count",
  "avg",
  "name",
]);

export type VendorSort = typeof VendorSortSchema.Type;

export const SortDirSchema = Schema.Literals(["desc", "asc"]);

export type SortDir = typeof SortDirSchema.Type;

type SpendBucket = FixedCostCategory["spendBucket"];

const isVendorScope = Schema.is(VendorScopeSchema);

const isVendorSort = Schema.is(VendorSortSchema);

const isSortDir = Schema.is(SortDirSchema);

interface Choice<Id extends string> {
  readonly id: Id;
  readonly label: string;
}

const scopes: readonly Choice<VendorScope>[] = [
  { id: "all", label: "All" },
  { id: "business", label: "Business" },
  { id: "private", label: "Private" },
  { id: "recurring", label: "Recurring" },
];

const sorts: readonly Choice<VendorSort>[] = [
  { id: "spend", label: "Total spend" },
  { id: "count", label: "Payments" },
  { id: "avg", label: "Avg" },
  { id: "name", label: "Vendor" },
];

export interface VendorsUrlState {
  readonly dir: SortDir;
  readonly preset: Timeframe;
  readonly scope: VendorScope;
  readonly search: string;
  readonly sort: VendorSort;
}

type SortState = Pick<VendorsUrlState, "dir" | "sort">;

export const defaultDirOf = (sort: VendorSort): SortDir =>
  sort === "name" ? "asc" : "desc";

export const vendorsStateFromUrl = (
  params: URLSearchParams
): VendorsUrlState => {
  const rawScope = params.get("scope");
  const rawSort = params.get("sort");
  const rawDir = params.get("dir");
  const sort = isVendorSort(rawSort) ? rawSort : "spend";

  return {
    dir: isSortDir(rawDir) ? rawDir : defaultDirOf(sort),
    preset: timeframeOfParam(params.get("window")) ?? DEFAULT_TIMEFRAME,
    scope: isVendorScope(rawScope) ? rawScope : "all",
    search: params.get("q") ?? "",
    sort,
  };
};

export const vendorsUrlParams = (
  state: VendorsUrlState
): Readonly<Record<string, string | null>> => ({
  dir: state.dir === defaultDirOf(state.sort) ? null : state.dir,
  q: state.search.length === 0 ? null : state.search,
  scope: state.scope === "all" ? null : state.scope,
  sort: state.sort === "spend" ? null : state.sort,
  window:
    state.preset === DEFAULT_TIMEFRAME ? null : timeframeParamOf(state.preset),
});

export const nextSortOf = (
  current: SortState,
  clicked: VendorSort
): SortState =>
  clicked === current.sort
    ? { dir: current.dir === "desc" ? "asc" : "desc", sort: clicked }
    : { dir: defaultDirOf(clicked), sort: clicked };

export interface VendorRow {
  readonly avgMinor: number;
  readonly categoryId: string | null;
  readonly categoryLabel: string;
  readonly recurring: boolean;
  readonly spendBucket: SpendBucket;
  readonly spendMinor: number;
  readonly transactionCount: number;
  readonly vendor: string;
}

export interface VendorSourceEntry {
  readonly recurring: boolean;
  readonly spendMinor: number;
  readonly transactionCount: number;
  readonly vendor: string;
}

export interface VendorSource {
  readonly category: CategoryReference;
  readonly spendBucket: SpendBucket;
  readonly vendors: readonly VendorSourceEntry[];
}

interface VendorEntry extends VendorSourceEntry {
  readonly categoryId: string | null;
  readonly categoryLabel: string;
  readonly primarySpendMinor: number;
  readonly spendBucket: SpendBucket;
}

const categoryIdOf = (reference: CategoryReference): string | null =>
  Match.value(reference).pipe(
    Match.tags({
      Categorised: ({ categoryId }) => categoryId,
      Uncategorised: () => null,
    }),
    Match.exhaustive
  );

const inScope = (
  source: VendorSource,
  vendor: VendorSourceEntry,
  scope: VendorScope
): boolean =>
  Match.value(scope).pipe(
    Match.when("all", () => true),
    Match.when("business", () => source.spendBucket === "business"),
    Match.when("private", () => source.spendBucket === "personal"),
    Match.when("recurring", () => vendor.recurring),
    Match.exhaustive
  );

const mergeEntries = (left: VendorEntry, right: VendorEntry): VendorEntry => {
  const primary =
    right.primarySpendMinor > left.primarySpendMinor ? right : left;

  return {
    ...primary,
    recurring: left.recurring || right.recurring,
    spendMinor: left.spendMinor + right.spendMinor,
    transactionCount: left.transactionCount + right.transactionCount,
  };
};

const averageOf = (spendMinor: number, count: number): number =>
  count > 0 ? Math.round(spendMinor / count) : 0;

export const vendorRowsOf = (
  sources: readonly VendorSource[],
  scope: VendorScope
): readonly VendorRow[] => {
  const byVendor = new Map<string, VendorEntry>();

  for (const source of sources) {
    const categoryId = categoryIdOf(source.category);
    const categoryLabel = categoryLabelOf(source.category);

    for (const vendor of source.vendors) {
      if (inScope(source, vendor, scope)) {
        const key = vendor.vendor.trim().toLowerCase();
        const existing = byVendor.get(key);

        const entry: VendorEntry = {
          categoryId,
          categoryLabel,
          primarySpendMinor: vendor.spendMinor,
          recurring: vendor.recurring,
          spendBucket: source.spendBucket,
          spendMinor: vendor.spendMinor,
          transactionCount: vendor.transactionCount,
          vendor: vendor.vendor,
        };

        byVendor.set(
          key,
          existing === undefined ? entry : mergeEntries(existing, entry)
        );
      }
    }
  }

  return [...byVendor.values()].map((entry) => ({
    avgMinor: averageOf(entry.spendMinor, entry.transactionCount),
    categoryId: entry.categoryId,
    categoryLabel: entry.categoryLabel,
    recurring: entry.recurring,
    spendBucket: entry.spendBucket,
    spendMinor: entry.spendMinor,
    transactionCount: entry.transactionCount,
    vendor: entry.vendor,
  }));
};

const processorTermsOf = (vendor: string): readonly string[] =>
  Match.value(parsePaymentProcessor(vendor)).pipe(
    Match.tagsExhaustive({
      Direct: (): readonly string[] => [],
      Opaque: ({ processor }): readonly string[] => [processor],
      Resolved: ({ processor, serviceName }): readonly string[] => [
        processor,
        serviceName,
      ],
    })
  );

const searchTermsOf = (row: VendorRow): readonly string[] => [
  row.vendor,
  row.categoryLabel,
  ...processorTermsOf(row.vendor),
];

export const searchVendorRows = (
  rows: readonly VendorRow[],
  search: string
): readonly VendorRow[] => {
  const needle = search.trim().toLowerCase();

  if (needle.length === 0) {
    return rows;
  }

  return rows.filter((row) =>
    searchTermsOf(row).some((term) => term.toLowerCase().includes(needle))
  );
};

const compareBy = (sort: VendorSort, left: VendorRow, right: VendorRow) =>
  Match.value(sort).pipe(
    Match.when("avg", () => left.avgMinor - right.avgMinor),
    Match.when("count", () => left.transactionCount - right.transactionCount),
    Match.when("name", () => left.vendor.localeCompare(right.vendor)),
    Match.when("spend", () => left.spendMinor - right.spendMinor),
    Match.exhaustive
  );

export const sortVendorRows = (
  rows: readonly VendorRow[],
  sort: VendorSort,
  dir: SortDir
): readonly VendorRow[] => {
  const sign = dir === "asc" ? 1 : -1;

  return rows.toSorted((left, right) => {
    const primary = compareBy(sort, left, right);

    if (primary === 0) {
      return left.vendor.localeCompare(right.vendor);
    }

    return primary * sign;
  });
};

const shareBasisPointsOf = (spendMinor: number, totalMinor: number): number =>
  totalMinor > 0 ? Math.round((spendMinor * 10_000) / totalMinor) : 0;

const bucketLabelOf = (bucket: SpendBucket): string | null =>
  Match.value(bucket).pipe(
    Match.when("business", () => "Business"),
    Match.when("personal", () => "Private"),
    Match.orElse(() => null)
  );

const vendorsStyles = stylex.create({
  avgCell: {
    gridArea: "avg",
  },
  card: {
    backgroundColor: {
      default: workstation.panel,
      "@media (max-width: 840px)": "transparent",
    },
    borderColor: pecunia.rule,
    borderRadius: "10px",
    borderStyle: "solid",
    borderWidth: {
      default: "1px",
      "@media (max-width: 840px)": "0",
    },
    boxShadow: {
      default: workstation.panelShadow,
      "@media (max-width: 840px)": "none",
    },
    maxWidth: "100%",
    minWidth: 0,
    paddingBlock: {
      default: "0.4rem",
      "@media (max-width: 840px)": "0",
    },
    paddingInline: {
      default: "0.6rem",
      "@media (max-width: 840px)": "0",
    },
  },
  categoryCell: {
    gridArea: "category",
    minWidth: 0,
  },
  cell: {
    borderBottomColor: pecunia.rule,
    borderBottomStyle: "solid",
    borderBottomWidth: {
      default: "1px",
      "@media (max-width: 840px)": "0",
    },
    display: {
      default: "table-cell",
      "@media (max-width: 840px)": "block",
    },
    minWidth: 0,
    paddingBlock: {
      default: "0.55rem",
      "@media (max-width: 840px)": "0",
    },
    paddingInline: {
      default: "0.6rem",
      "@media (max-width: 840px)": "0",
    },
    verticalAlign: "middle",
  },
  controls: {
    alignItems: "center",
    display: "flex",
    flexWrap: "wrap",
    gap: "0.6rem",
    maxWidth: "100%",
    minWidth: 0,
  },
  end: {
    textAlign: "end",
  },
  head: {
    display: {
      default: "table-header-group",
      "@media (max-width: 840px)": "none",
    },
  },
  headCell: {
    borderBottomColor: pecunia.rule,
    borderBottomStyle: "solid",
    borderBottomWidth: "1px",
    color: pecunia.inkMuted,
    fontSize: "0.75rem",
    fontWeight: 500,
    paddingBlock: "0.45rem",
    paddingInline: "0.6rem",
    textAlign: "start",
    whiteSpace: "nowrap",
  },
  kpiGrid: {
    display: "grid",
    gap: "0.75rem",
    gridTemplateColumns: "repeat(auto-fit, minmax(9rem, 1fr))",
    listStyle: "none",
    margin: 0,
    minWidth: 0,
    padding: 0,
  },
  link: {
    color: pecunia.ink,
    overflowWrap: "anywhere",
    textDecorationColor: pecunia.rule,
    textDecorationLine: "underline",
    textUnderlineOffset: "3px",
  },
  mobileLabel: {
    color: pecunia.inkMuted,
    display: {
      default: "none",
      "@media (max-width: 840px)": "inline",
    },
  },
  numeric: {
    fontFamily: fonts.sans,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  paymentsCell: {
    gridArea: "payments",
    textAlign: {
      default: "end",
      "@media (max-width: 840px)": "start",
    },
  },
  rank: {
    color: pecunia.inkMuted,
    fontSize: "0.75rem",
    fontVariantNumeric: "tabular-nums",
  },
  row: {
    backgroundColor: {
      default: null,
      "@media (max-width: 840px)": workstation.panel,
    },
    borderColor: pecunia.rule,
    borderRadius: {
      default: null,
      "@media (max-width: 840px)": "10px",
    },
    borderStyle: {
      default: null,
      "@media (max-width: 840px)": "solid",
    },
    borderWidth: {
      default: null,
      "@media (max-width: 840px)": "1px",
    },
    columnGap: "0.75rem",
    display: {
      default: "table-row",
      "@media (max-width: 840px)": "grid",
    },
    gridTemplateAreas: '"vendor total" "category share" "payments avg"',
    gridTemplateColumns: "minmax(0, 1fr) auto",
    maxWidth: "100%",
    minWidth: 0,
    paddingBlock: {
      default: null,
      "@media (max-width: 840px)": "0.7rem",
    },
    paddingInline: {
      default: null,
      "@media (max-width: 840px)": "0.8rem",
    },
    rowGap: "0.35rem",
  },
  rows: {
    display: {
      default: "table-row-group",
      "@media (max-width: 840px)": "grid",
    },
    gap: "0.6rem",
  },
  search: {
    flexBasis: "14rem",
    flexGrow: 1,
    maxWidth: "24rem",
  },
  shareBar: {
    display: "block",
    flexShrink: 0,
    width: "4.5rem",
  },
  shareCell: {
    gridArea: "share",
  },
  shareInner: {
    alignItems: "center",
    display: "flex",
    gap: "0.5rem",
    justifyContent: "flex-end",
  },
  sortButton: {
    backgroundColor: "transparent",
    borderStyle: "none",
    color: "inherit",
    cursor: "pointer",
    fontFamily: "inherit",
    fontSize: "inherit",
    fontWeight: "inherit",
    padding: 0,
    whiteSpace: "nowrap",
  },
  subtle: {
    color: pecunia.inkMuted,
    fontSize: "0.75rem",
  },
  table: {
    borderCollapse: "collapse",
    display: {
      default: "table",
      "@media (max-width: 840px)": "block",
    },
    fontSize: "0.875rem",
    maxWidth: "100%",
    width: "100%",
  },
  totalCell: {
    fontWeight: 700,
    gridArea: "total",
  },
  vendorCell: {
    gridArea: "vendor",
    minWidth: 0,
  },
  vendorHead: {
    alignItems: "baseline",
    columnGap: "0.4rem",
    display: "flex",
    flexWrap: "wrap",
    minWidth: 0,
    rowGap: "0.2rem",
  },
  vendorName: {
    fontWeight: 600,
  },
});

export const VendorsMessage = UiSchema.TaggedEnum({
  ChangedSearch: { value: Schema.String },
  ClickedPreset: { preset: TimeframeSchema },
  ClickedScope: { scope: VendorScopeSchema },
  ClickedShowAll: {},
  ClickedSort: { sort: VendorSortSchema },
});

type VendorsHtml = Html.H<typeof VendorsMessage.Type>;

interface VendorsViewModel extends VendorsUrlState {
  readonly showAll: boolean;
}

const arrowOf = (model: VendorsViewModel, sort: VendorSort): string => {
  if (model.sort !== sort) {
    return "";
  }

  return model.dir === "desc" ? " ↓" : " ↑";
};

const ariaSortOf = (model: VendorsViewModel, sort: VendorSort): string => {
  if (model.sort !== sort) {
    return "none";
  }

  return model.dir === "desc" ? "descending" : "ascending";
};

const renderScopes = (h: VendorsHtml, active: VendorScope) =>
  h.div
    .attr("aria-label", "Scope")
    .attr("role", "group")
    .class(sx(pecuniaUiStyles.segmented))
    .children(
      scopes.map((option) =>
        h.button
          .key(`scope:${option.id}`)
          .attr("type", "button")
          .attr("aria-label", `Scope: ${option.label}`)
          .attr("aria-pressed", String(active === option.id))
          .class(
            sx(
              pecuniaUiStyles.segment,
              active === option.id && pecuniaUiStyles.segmentOn
            )
          )
          .on("click", VendorsMessage.ClickedScope({ scope: option.id }))
          .children(option.label)
      )
    );

const renderSorts = (h: VendorsHtml, model: VendorsViewModel) =>
  h.div
    .attr("aria-label", "Sort vendors")
    .attr("role", "group")
    .class(sx(pecuniaUiStyles.segmented))
    .children(
      sorts.map((option) =>
        h.button
          .key(`sort:${option.id}`)
          .attr("type", "button")
          .attr("aria-label", `Sort by ${option.label}`)
          .attr("aria-pressed", String(model.sort === option.id))
          .class(
            sx(
              pecuniaUiStyles.segment,
              model.sort === option.id && pecuniaUiStyles.segmentOn
            )
          )
          .on("click", VendorsMessage.ClickedSort({ sort: option.id }))
          .children(`${option.label}${arrowOf(model, option.id)}`)
      )
    );

const sortHeader = (
  h: VendorsHtml,
  model: VendorsViewModel,
  column: Choice<VendorSort>
) =>
  h.button
    .attr("type", "button")
    .attr("aria-label", `Sort by ${column.label}`)
    .class(sx(vendorsStyles.sortButton, styles.focus))
    .on("click", VendorsMessage.ClickedSort({ sort: column.id }))
    .children(`${column.label}${arrowOf(model, column.id)}`);

const renderHead = (h: VendorsHtml, model: VendorsViewModel) =>
  h.thead
    .class(sx(vendorsStyles.head))
    .children(
      h.tr.children(
        h.th
          .attr("aria-sort", ariaSortOf(model, "name"))
          .class(sx(vendorsStyles.headCell))
          .children(sortHeader(h, model, { id: "name", label: "Vendor" })),
        h.th.class(sx(vendorsStyles.headCell)).children("Category"),
        h.th
          .attr("aria-sort", ariaSortOf(model, "count"))
          .class(sx(vendorsStyles.headCell, vendorsStyles.end))
          .children(sortHeader(h, model, { id: "count", label: "Payments" })),
        h.th
          .attr("aria-sort", ariaSortOf(model, "avg"))
          .class(sx(vendorsStyles.headCell, vendorsStyles.end))
          .children(sortHeader(h, model, { id: "avg", label: "Avg" })),
        h.th
          .class(sx(vendorsStyles.headCell, vendorsStyles.end))
          .children("Share"),
        h.th
          .attr("aria-sort", ariaSortOf(model, "spend"))
          .class(sx(vendorsStyles.headCell, vendorsStyles.end))
          .children(sortHeader(h, model, { id: "spend", label: "Total spend" }))
      )
    );

const renderVendorName = (h: VendorsHtml, row: VendorRow) => {
  const processor = parsePaymentProcessor(row.vendor);

  const name = Match.value(processor).pipe(
    Match.tag("Resolved", ({ serviceName }) => serviceName),
    Match.orElse(() => row.vendor)
  );

  const via = Match.value(processor).pipe(
    Match.tagsExhaustive({
      Direct: () => null,
      Opaque: ({ processor: processorName }) => `via ${processorName}`,
      Resolved: ({ processor: processorName }) => `via ${processorName}`,
    })
  );

  return [
    h.a
      .attr("href", vendorHistoryHref(row.vendor))
      .class(sx(vendorsStyles.link, vendorsStyles.vendorName, styles.focus))
      .children(name),
    via === null ? null : h.span.class(sx(vendorsStyles.subtle)).children(via),
    row.recurring
      ? h.span.class(sx(pecuniaUiStyles.pillMuted)).children("Recurring")
      : null,
  ];
};

interface RowInput {
  readonly currency: string;
  readonly rank: number;
  readonly row: VendorRow;
  readonly totalMinor: number;
}

const renderCategory = (h: VendorsHtml, row: VendorRow) => {
  const bucket = bucketLabelOf(row.spendBucket);

  return h.div
    .class(sx(vendorsStyles.vendorHead))
    .children(
      row.categoryId === null
        ? h.span.children(row.categoryLabel)
        : h.a
            .attr(
              "href",
              categoryOverviewHref(row.categoryId, row.categoryLabel)
            )
            .class(sx(vendorsStyles.link, styles.focus))
            .children(row.categoryLabel),
      bucket === null
        ? null
        : h.span.class(sx(vendorsStyles.subtle)).children(bucket)
    );
};

const renderRow = (h: VendorsHtml, input: RowInput) => {
  const { currency, rank, row, totalMinor } = input;
  const share = shareBasisPointsOf(row.spendMinor, totalMinor);

  return h.tr
    .key(`vendor:${row.vendor}`)
    .class(sx(vendorsStyles.row))
    .children(
      h.td
        .class(sx(vendorsStyles.cell, vendorsStyles.vendorCell))
        .children(
          h.div
            .class(sx(vendorsStyles.vendorHead))
            .children(
              h.span.class(sx(vendorsStyles.rank)).children(`#${rank}`),
              ...renderVendorName(h, row)
            )
        ),
      h.td
        .class(sx(vendorsStyles.cell, vendorsStyles.categoryCell))
        .children(renderCategory(h, row)),
      h.td
        .class(
          sx(
            vendorsStyles.cell,
            vendorsStyles.numeric,
            vendorsStyles.paymentsCell
          )
        )
        .children(
          String(row.transactionCount),
          h.span
            .class(sx(vendorsStyles.mobileLabel))
            .children(row.transactionCount === 1 ? " payment" : " payments")
        ),
      h.td
        .class(
          sx(
            vendorsStyles.cell,
            vendorsStyles.numeric,
            vendorsStyles.end,
            vendorsStyles.avgCell
          )
        )
        .children(
          h.span.class(sx(vendorsStyles.mobileLabel)).children("Avg "),
          formatMinor(row.avgMinor, currency)
        ),
      h.td
        .class(
          sx(vendorsStyles.cell, vendorsStyles.numeric, vendorsStyles.shareCell)
        )
        .children(
          h.div
            .class(sx(vendorsStyles.shareInner))
            .children(
              h.span
                .class(sx(vendorsStyles.shareBar))
                .children(horizontalShareBar(h, share)),
              sharePercentOf(share)
            )
        ),
      h.td
        .class(
          sx(
            vendorsStyles.cell,
            vendorsStyles.numeric,
            vendorsStyles.end,
            vendorsStyles.totalCell
          )
        )
        .children(formatMinor(row.spendMinor, currency))
    );
};

const renderKpi = (h: VendorsHtml, label: string, value: string) =>
  h.li
    .key(`kpi:${label}`)
    .class(sx(pecuniaUiStyles.kpi))
    .children(
      h.span.class(sx(styles.cardLabel)).children(label),
      h.p.class(sx(styles.cardValue)).children(value)
    );

const renderReport = (
  h: VendorsHtml,
  model: VendorsViewModel,
  report: FixedCostsReport
) => {
  const scoped = vendorRowsOf(report.categories, model.scope);
  const rows = sortVendorRows(
    searchVendorRows(scoped, model.search),
    model.sort,
    model.dir
  );

  let totalMinor = 0;
  let payments = 0;
  let recurring = 0;

  for (const row of rows) {
    totalMinor += row.spendMinor;
    payments += row.transactionCount;
    recurring += row.recurring ? 1 : 0;
  }

  const shown = model.showAll ? rows : rows.slice(0, VISIBLE_LIMIT);

  return h.div.class(sx(pecuniaUiStyles.stack)).children(
    h.ul
      .attr("aria-label", "Vendor totals")
      .class(sx(vendorsStyles.kpiGrid))
      .children(
        renderKpi(h, "Total spend", formatMinor(totalMinor, report.currency)),
        renderKpi(h, "Vendors", String(rows.length)),
        renderKpi(h, "Payments", String(payments)),
        renderKpi(h, "Recurring", String(recurring))
      ),
    rows.length === 0
      ? h.p
          .class(sx(pecuniaUiStyles.muted))
          .children("No vendors match these filters.")
      : h.div.class(sx(vendorsStyles.card)).children(
          h.table.class(sx(vendorsStyles.table)).children(
            renderHead(h, model),
            h.tbody.class(sx(vendorsStyles.rows)).children(
              shown.map((row, index) =>
                renderRow(h, {
                  currency: report.currency,
                  rank: index + 1,
                  row,
                  totalMinor,
                })
              )
            )
          )
        ),
    !model.showAll && rows.length > VISIBLE_LIMIT
      ? h.button
          .attr("type", "button")
          .class(sx(pecuniaUiStyles.button, styles.focus))
          .on("click", VendorsMessage.ClickedShowAll())
          .children(`Show all ${rows.length} vendors`)
      : null
  );
};

const syncVendorsUrl = (state: VendorsUrlState) =>
  replaceUrlParams(vendorsUrlParams(state));

export const VendorsPage = Html.component({
  message: VendorsMessage,
  model: Schema.Struct({
    dir: SortDirSchema,
    preset: TimeframeSchema,
    scope: VendorScopeSchema,
    search: Schema.String,
    showAll: Schema.Boolean,
    sort: VendorSortSchema,
    window: FixedCostsWindowSchema,
  }),
  name: "VendorsPage",
  props: Schema.Struct({
    profileId: Schema.String,
  }),
  queries: {
    report: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId, window: model.window },
      query: ReadFixedCostsQuery,
    },
  },
}).make({
  head: () => [Head.title("Vendors")],
  init: () => {
    const state = vendorsStateFromUrl(readSearchParams());

    return {
      ...state,
      showAll: false,
      window: windowOfTimeframe(state.preset),
    };
  },
  update: ($, message) =>
    VendorsMessage.match(message, {
      ChangedSearch: ({ value }) =>
        $.evolve({ search: value, showAll: false }).run(
          syncVendorsUrl({ ...$.model, search: value })
        ),
      ClickedPreset: ({ preset }) =>
        $.evolve({
          preset,
          showAll: false,
          window: windowOfTimeframe(preset),
        }).run(syncVendorsUrl({ ...$.model, preset })),
      ClickedScope: ({ scope }) =>
        $.evolve({ scope, showAll: false }).run(
          syncVendorsUrl({ ...$.model, scope })
        ),
      ClickedShowAll: () => $.evolve({ showAll: true }),
      ClickedSort: ({ sort }) => {
        const next = nextSortOf($.model, sort);

        return $.evolve(next).run(syncVendorsUrl({ ...$.model, ...next }));
      },
    }),
  view: (h, model) =>
    h.section
      .attr("aria-label", "Vendors")
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(
        h.div
          .class(sx(pecuniaUiStyles.pageHeader))
          .children(
            h.h1.class(sx(styles.pageTitle)).children("Vendors"),
            timeframeControl(h, model.preset, (preset) =>
              VendorsMessage.ClickedPreset({ preset })
            )
          ),
        h.div.class(sx(vendorsStyles.controls)).children(
          renderScopes(h, model.scope),
          renderSorts(h, model),
          h.input
            .attr("aria-label", "Search vendors")
            .attr("placeholder", "Search vendor, service or category…")
            .attr("type", "search")
            .class(sx(pecuniaUiStyles.input, vendorsStyles.search))
            .value(model.search)
            .on("input", ({ value }) => VendorsMessage.ChangedSearch({ value }))
        ),
        AsyncResult.match(h.queries.report, {
          onFailure: ({ cause }) =>
            h.p
              .attr("role", "alert")
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Could not load vendors: ${String(cause)}`),
          onInitial: () =>
            h.p.class(sx(pecuniaUiStyles.muted)).children("Loading vendors…"),
          onSuccess: ({ value: report }) => renderReport(h, model, report),
        })
      ),
});
