import { Command, Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { BankLine, CategoryItem } from "@pecunia/bank-lines/model";
import type { CategoryReference } from "@pecunia/reporting";
import { PeriodChoiceSchema } from "@pecunia/reporting";
import * as stylex from "@stylexjs/stylex";
import { Option, Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  DirectionFilterName,
  EditBankLineCategoryCommand,
  EditBankLineNoteCommand,
  FlagResearchCommand,
  ListBankLinesQuery,
  ReadCategoriesQuery,
  ReadSetupQuery,
  ReadStudioQuery,
  ReviewBankLineCommand,
  ReviewFilterName,
  SetSpendingOverrideCommand,
  SpendingOverrideChoiceSchema,
} from "../../client/pecunia-ui/queries.js";
import {
  readSearchParams,
  replaceUrlParams,
} from "../../client/pecunia-ui/url-state.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor } from "../pecunia/money-format.js";
import { pecunia } from "../pecunia/tokens.stylex.js";
import { vendorHistoryHref, vendorNameOf } from "./entity-links.js";
import type { HmrcAllowability, HmrcProfileKind } from "./hmrc.js";
import { hmrcClassificationOf, hmrcProfileKindOf } from "./hmrc.js";
import { renderInvoiceBadge } from "./invoice-badge.js";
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
import { TxIdBadge } from "./tx-id-badge.js";
import { vendorDisplayOf } from "./vendor-display.js";
import { workstation } from "./workstation.stylex.js";

const txHmrcStyles = stylex.create({
  alertBanner: {
    alignItems: "center",
    backgroundColor: workstation.warningBg,
    borderBottomColor: workstation.warning,
    borderBottomStyle: "solid",
    borderBottomWidth: "1px",
    color: pecunia.ink,
    display: "flex",
    flexWrap: "wrap",
    gap: "0.5rem 0.85rem",
    justifyContent: "space-between",
    paddingBlock: "0.65rem",
    paddingInline: "0.95rem",
  },
  alertBody: {
    display: "flex",
    flexDirection: "column",
    gap: "0.18rem",
    minWidth: 0,
  },
  alertNote: {
    color: pecunia.inkMuted,
    fontSize: "0.8125rem",
    margin: 0,
  },
  alertTitle: {
    color: workstation.warning,
    fontSize: "0.875rem",
    fontWeight: 700,
    margin: 0,
  },
  nonBusinessRow: {
    backgroundColor: workstation.warningBg,
  },
});

const HmrcFilterSchema = Schema.Literals([
  "all",
  "business",
  "mixed",
  "non_business",
]);

type HmrcFilter = typeof HmrcFilterSchema.Type;

type HmrcBucket = "business" | "excluded" | "income" | "mixed" | "non_business";

interface LineHmrcVerdict {
  readonly badgeLabel: string;
  readonly box: string;
  readonly bucket: HmrcBucket;
  readonly effectiveSpending: "business" | "mixed" | "personal" | null;
  readonly note: string;
  readonly overridden: boolean;
}

const hmrcFilters: readonly {
  readonly id: HmrcFilter;
  readonly label: string;
  readonly param: string;
}[] = [
  { id: "all", label: "All HMRC", param: "all" },
  { id: "non_business", label: "Non-business", param: "non-business" },
  { id: "mixed", label: "Mixed", param: "mixed" },
  { id: "business", label: "Business", param: "business" },
];

const usageChoices: readonly {
  readonly id: "business" | "personal";
  readonly label: string;
}[] = [
  { id: "business", label: "Business" },
  { id: "personal", label: "Private" },
];

const reviewFilters: readonly {
  readonly id: typeof ReviewFilterName.Type;
  readonly label: string;
  readonly param: string;
}[] = [
  { id: "Any", label: "All", param: "all" },
  { id: "Awaiting", label: "Awaiting review", param: "awaiting" },
  { id: "Reviewed", label: "Reviewed", param: "reviewed" },
];

const directionFilters: readonly {
  readonly id: typeof DirectionFilterName.Type;
  readonly label: string;
  readonly param: string;
}[] = [
  { id: "Any", label: "All flow", param: "all" },
  { id: "out", label: "Out", param: "out" },
  { id: "in", label: "In", param: "in" },
];

const lineCellClass = {
  actions: sx(
    pecuniaUiStyles.tableCell,
    pecuniaUiStyles.txCell,
    pecuniaUiStyles.txActions
  ),
  amount: sx(
    pecuniaUiStyles.tableCell,
    pecuniaUiStyles.tableCellRight,
    pecuniaUiStyles.txCell,
    pecuniaUiStyles.txAmount
  ),
  category: sx(
    pecuniaUiStyles.tableCell,
    pecuniaUiStyles.txCell,
    pecuniaUiStyles.txCategory
  ),
  date: sx(
    pecuniaUiStyles.tableCell,
    pecuniaUiStyles.txCell,
    pecuniaUiStyles.txDate
  ),
  description: sx(
    pecuniaUiStyles.tableCell,
    pecuniaUiStyles.txCell,
    pecuniaUiStyles.txDesc
  ),
  review: sx(
    pecuniaUiStyles.tableCell,
    pecuniaUiStyles.txCell,
    pecuniaUiStyles.txReview
  ),
};

interface TransactionFilters {
  readonly direction: typeof DirectionFilterName.Type;
  readonly researchOnly: boolean;
  readonly review: typeof ReviewFilterName.Type;
  readonly search: string;
  readonly tax: HmrcFilter;
  readonly timeframe: Timeframe;
}

const directionParamOf = (direction: typeof DirectionFilterName.Type) =>
  directionFilters.find((choice) => choice.id === direction)?.param ?? null;

const reviewParamOf = (review: typeof ReviewFilterName.Type) =>
  reviewFilters.find((choice) => choice.id === review)?.param ?? null;

const hmrcParamOf = (tax: HmrcFilter): string | null =>
  tax === "all"
    ? null
    : (hmrcFilters.find((choice) => choice.id === tax)?.param ?? null);

const directionOfParam = (raw: string | null) =>
  directionFilters.find((choice) => choice.param === raw)?.id;

const reviewOfParam = (raw: string | null) =>
  reviewFilters.find((choice) => choice.param === raw)?.id;

const hmrcOfParam = (raw: string | null): HmrcFilter =>
  hmrcFilters.find((choice) => choice.param === raw)?.id ?? "all";

interface HmrcVerdictMeta {
  readonly badgeLabel: string;
  readonly bucket: HmrcBucket;
}

const verdictMetaOf = (
  allowability: HmrcAllowability,
  box: string,
  profileKind: HmrcProfileKind | null
): HmrcVerdictMeta => {
  if (allowability === "Personal / Drawings") {
    return { badgeLabel: "Private · Non-business", bucket: "non_business" };
  }

  if (allowability === "Disallowable") {
    return { badgeLabel: "Disallowable · HMRC", bucket: "non_business" };
  }

  if (allowability === "Capital / CGT") {
    return { badgeLabel: "Private · Capital", bucket: "non_business" };
  }

  if (allowability === "Not an expense") {
    return { badgeLabel: "Drawings · Non-business", bucket: "non_business" };
  }

  if (allowability === "Mixed") {
    return { badgeLabel: "Mixed · HMRC", bucket: "mixed" };
  }

  if (allowability === "Capital allowance") {
    return { badgeLabel: "Business · Capital", bucket: "business" };
  }

  if (allowability === "Allowable") {
    return {
      badgeLabel:
        profileKind === "company" ? "Business · CT600" : "Business · SA103",
      bucket: "business",
    };
  }

  return {
    badgeLabel:
      box === "Uncategorised" ? "Uncategorised · HMRC" : "Excluded · HMRC",
    bucket: "excluded",
  };
};

const verdictOfLine = (
  line: BankLine,
  categoriesById: ReadonlyMap<string, CategoryItem>,
  profileKind: HmrcProfileKind | null
): LineHmrcVerdict => {
  const { category: categoryOption, direction, spendingOverride } = line;

  const category = Option.isSome(categoryOption)
    ? categoriesById.get(categoryOption.value)
    : undefined;

  const effectiveSpending = spendingOverride ?? category?.spendingType ?? null;
  const overridden = spendingOverride !== undefined;

  if (direction === "in" && effectiveSpending !== "personal") {
    return {
      badgeLabel: "Income · Business",
      box: profileKind === "company" ? "CT600 · Turnover" : "SA103 · Turnover",
      bucket: "income",
      effectiveSpending,
      note: "Incoming business receipt or refund.",
      overridden,
    };
  }

  const { allowability, box, note } = hmrcClassificationOf({
    categoryName: category?.name ?? null,
    profileKind,
    spendingType: effectiveSpending,
  });

  const { badgeLabel, bucket } = verdictMetaOf(allowability, box, profileKind);

  return {
    badgeLabel,
    box,
    bucket,
    effectiveSpending,
    note,
    overridden,
  };
};

const pillStyleOfBucket = (bucket: HmrcBucket) => {
  if (bucket === "non_business") {
    return pecuniaUiStyles.pillWarn;
  }

  if (bucket === "mixed") {
    return pecuniaUiStyles.pillInfo;
  }

  if (bucket === "business") {
    return pecuniaUiStyles.pillOk;
  }

  return pecuniaUiStyles.pillMuted;
};

const matchesTaxFilter = (bucket: HmrcBucket, tax: HmrcFilter): boolean => {
  if (tax === "all") {
    return true;
  }

  return bucket === tax;
};

const formatCurrencyTotals = (lines: readonly BankLine[]): string => {
  const totals = new Map<string, number>();

  for (const line of lines) {
    const { currency, minor } = line.amount;

    totals.set(currency, (totals.get(currency) ?? 0) + minor);
  }

  const currencies = [...totals.keys()].toSorted((left, right) =>
    left.localeCompare(right)
  );

  return currencies
    .map((currency) => formatMinor(totals.get(currency) ?? 0, currency))
    .join(" + ");
};

const hmrcCountsOf = (
  lines: readonly BankLine[],
  verdicts: ReadonlyMap<string, LineHmrcVerdict>
): Readonly<Record<HmrcFilter, number>> => {
  let business = 0;
  let mixed = 0;
  let nonBusiness = 0;

  for (const line of lines) {
    const bucket = verdicts.get(line.id)?.bucket;

    if (bucket === "non_business") {
      nonBusiness += 1;
    } else if (bucket === "mixed") {
      mixed += 1;
    } else if (bucket === "business") {
      business += 1;
    }
  }

  return {
    all: lines.length,
    business,
    mixed,
    non_business: nonBusiness,
  };
};

const spendingOverrideMessageOf = (
  choice: typeof SpendingOverrideChoiceSchema.Type
): string => {
  if (choice === null) {
    return "Transaction follows its category HMRC rule again.";
  }

  return choice === "personal"
    ? "Flagged as Private (non-business) in D1."
    : "Flagged as Business in D1.";
};

const syncTransactionsUrl = ({
  direction,
  researchOnly,
  review,
  search,
  tax,
  timeframe,
}: TransactionFilters) =>
  replaceUrlParams({
    flow: directionParamOf(direction),
    q: search,
    research: researchOnly ? "1" : null,
    review: reviewParamOf(review),
    tax: hmrcParamOf(tax),
    window: timeframeParamOf(timeframe),
  });

export const TransactionsMessage = UiSchema.TaggedEnum({
  ChangedCategory: { categoryId: Schema.String, lineId: Schema.String },
  ClickedCancelEdit: {},
  ClickedDirection: { direction: DirectionFilterName },
  ClickedEdit: { lineId: Schema.String, note: Schema.String },
  ClickedFilter: { review: ReviewFilterName },
  ClickedResearch: { flag: Schema.Boolean, lineId: Schema.String },
  ClickedResearchFilter: {},
  ClickedReview: { lineId: Schema.String },
  ClickedSpendingOverride: {
    lineId: Schema.String,
    spendingOverride: SpendingOverrideChoiceSchema,
  },
  ClickedTaxFilter: { tax: HmrcFilterSchema },
  ClickedTimeframe: { timeframe: TimeframeSchema },
  FailedMutation: { message: Schema.String },
  SubmittedNote: {},
  SucceededMutation: { message: Schema.String },
  UpdatedNoteDraft: { value: Schema.String },
  UpdatedSearch: { value: Schema.String },
});

type TransactionsHtml = Html.H<typeof TransactionsMessage.Type>;

interface NonBusinessBannerInput {
  readonly h: TransactionsHtml;
  readonly nonBusinessLines: readonly BankLine[];
  readonly profileKind: HmrcProfileKind | null;
  readonly tax: HmrcFilter;
}

const renderNonBusinessBanner = ({
  h,
  nonBusinessLines,
  profileKind,
  tax,
}: NonBusinessBannerInput) => {
  if (profileKind === "personal" || nonBusinessLines.length === 0) {
    return null;
  }

  const count = nonBusinessLines.length;
  const totals = formatCurrencyTotals(nonBusinessLines);
  const noun = count === 1 ? "transaction" : "transactions";

  const guidance =
    profileKind === "company"
      ? "Limited company (CT600): personal spend paid by the company must be booked to the Director's Loan Account, not P&L."
      : "Sole trader (SA103): treat personal spend on the business account as owner drawings and exclude it from business expenses.";

  const titleText = `${count} non-business ${noun} in this view (${totals}) should not be claimed as business expenses.`;
  const title = h.p.class(sx(txHmrcStyles.alertTitle)).children(titleText);

  const note = h.p.class(sx(txHmrcStyles.alertNote)).children(guidance);
  const body = h.div.class(sx(txHmrcStyles.alertBody)).children(title, note);
  const viewingFlagged = tax === "non_business";

  const actionClass = sx(
    pecuniaUiStyles.button,
    !viewingFlagged && pecuniaUiStyles.buttonPrimary
  );

  const clickAction = TransactionsMessage.ClickedTaxFilter({
    tax: viewingFlagged ? "all" : "non_business",
  });

  const actionLabel = viewingFlagged
    ? "Show all transactions"
    : "Show non-business only";

  const actionBtn = h.button
    .attr("type", "button")
    .class(actionClass)
    .on("click", clickAction)
    .children(actionLabel);

  return h.div
    .attr("role", "region")
    .attr("aria-label", "Non-business HMRC summary")
    .class(sx(txHmrcStyles.alertBanner))
    .children(body, actionBtn);
};

interface UsageToggleInput {
  readonly h: TransactionsHtml;
  readonly line: BankLine;
  readonly title: string;
  readonly verdict: LineHmrcVerdict;
}

const renderUsageToggle = ({ h, line, title, verdict }: UsageToggleInput) => {
  if (line.direction !== "out" && !verdict.overridden) {
    return null;
  }

  const buttons = usageChoices.map((choice) => {
    const active = verdict.effectiveSpending === choice.id;

    return h.button
      .key(`${line.id}:${choice.id}`)
      .attr("type", "button")
      .attr("aria-pressed", String(active))
      .class(sx(pecuniaUiStyles.segment, active && pecuniaUiStyles.segmentOn))
      .on(
        "click",
        TransactionsMessage.ClickedSpendingOverride({
          lineId: line.id,
          spendingOverride: choice.id,
        })
      )
      .children(choice.label);
  });

  const group = h.div
    .attr("aria-label", `HMRC usage for ${title}`)
    .attr("role", "group")
    .class(sx(pecuniaUiStyles.segmented));

  return group.children(buttons);
};

const baseLinesOf = (
  lines: readonly BankLine[],
  researchOnly: boolean
): readonly BankLine[] =>
  researchOnly
    ? lines.filter((line) => line.researchStatus === "requested")
    : lines;

const emptyLinesMessageOf = (
  researchOnly: boolean,
  tax: HmrcFilter
): string => {
  if (researchOnly) {
    return "No bank line in this view is queued for research.";
  }

  if (tax === "non_business") {
    return "No non-business transactions found in this time frame.";
  }

  return "No bank line matches this search, filter or time frame.";
};

interface CategoryOption {
  readonly id: string;
  readonly name: string;
}

const categoryOptionsOf = (
  studioCategories: readonly CategoryItem[],
  fallbackRows: readonly { readonly category: CategoryReference }[]
): readonly CategoryOption[] => {
  if (studioCategories.length > 0) {
    return studioCategories.flatMap((category) =>
      category.archived ? [] : [{ id: category.id, name: category.name }]
    );
  }

  return fallbackRows.flatMap((row) =>
    Predicate.isTagged(row.category, "Categorised")
      ? [{ id: row.category.categoryId, name: row.category.name }]
      : []
  );
};

interface MerchantCellInput {
  readonly editingId: string | null;
  readonly h: TransactionsHtml;
  readonly line: BankLine;
  readonly noteDraft: string;
  readonly processorBadge: string | null;
  readonly statement: string;
  readonly title: string;
  readonly verdict: LineHmrcVerdict;
}

const renderMerchantCell = ({
  editingId,
  h,
  line,
  noteDraft,
  processorBadge,
  statement,
  title,
  verdict,
}: MerchantCellInput) => {
  const vendor = vendorNameOf(statement, line.payeeName ?? null);

  const titleSpan = h.span
    .attr("title", statement)
    .class(sx(styles.accountName, pecuniaUiStyles.txMerchant))
    .children(title);

  const merchant =
    vendor.length === 0 || line.direction !== "out"
      ? titleSpan
      : h.a
          .attr("href", vendorHistoryHref(vendor, { lineId: line.id }))
          .class(sx(pecuniaUiStyles.linkButton, styles.focus))
          .children(titleSpan);

  const processorPill =
    processorBadge === null
      ? null
      : h.span
          .attr("title", "Payment processor")
          .class(sx(pecuniaUiStyles.badge))
          .children(processorBadge);

  const merchantHead = h.div
    .class(sx(pecuniaUiStyles.txDescHead))
    .children(merchant, processorPill);

  const hmrcText = `HMRC: ${verdict.box}${verdict.overridden ? " (manual override)" : ""}`;

  const hmrcLine = h.span
    .attr("title", verdict.note)
    .class(sx(pecuniaUiStyles.rowMeta))
    .children(hmrcText);

  const rawDesc =
    line.raw.description.length > 0 && line.raw.description !== title
      ? h.span.class(sx(pecuniaUiStyles.rowMeta)).children(line.raw.description)
      : null;

  const noteMeta =
    line.note.length > 0
      ? h.span.class(sx(pecuniaUiStyles.rowMeta)).children(`Note: ${line.note}`)
      : null;

  const researchMeta =
    line.researchSummary === undefined
      ? null
      : h.span
          .class(sx(pecuniaUiStyles.researchSummary))
          .children(`Research: ${line.researchSummary}`);

  const noteForm =
    editingId === line.id
      ? h.form
          .class(sx(pecuniaUiStyles.actionRow))
          .on("submit", TransactionsMessage.SubmittedNote())
          .children(
            h.input
              .attr("aria-label", "Edit note")
              .attr("type", "text")
              .class(sx(pecuniaUiStyles.input))
              .value(noteDraft)
              .on("input", ({ value }) =>
                TransactionsMessage.UpdatedNoteDraft({ value })
              ),
            h.button
              .attr("type", "submit")
              .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary))
              .children("Save note"),
            h.button
              .attr("type", "button")
              .class(sx(pecuniaUiStyles.button))
              .on("click", TransactionsMessage.ClickedCancelEdit())
              .children("Cancel")
          )
      : null;

  const txIdBadge = TxIdBadge(h, {
    key: `txid:${line.id}`,
    props: { transactionId: line.id },
  });

  const merchantMeta = h.div
    .class(sx(pecuniaUiStyles.txDescMeta))
    .children(hmrcLine, txIdBadge, rawDesc, noteMeta, researchMeta, noteForm);

  return h.td
    .class(lineCellClass.description)
    .children(merchantHead, merchantMeta);
};

interface CategoryCellInput {
  readonly categoryOptions: readonly CategoryOption[];
  readonly h: TransactionsHtml;
  readonly line: BankLine;
  readonly title: string;
}

const renderCategoryCell = ({
  categoryOptions,
  h,
  line,
  title,
}: CategoryCellInput) => {
  const currentCategoryId = Option.getOrElse(line.category, () => "");

  const hasCurrentInOptions =
    currentCategoryId.length === 0 ||
    categoryOptions.some((option) => option.id === currentCategoryId);

  const missingOption = hasCurrentInOptions
    ? null
    : h.option.attr("value", currentCategoryId).children("Assigned category");

  const options = categoryOptions.map((option) =>
    h.option.key(option.id).attr("value", option.id).children(option.name)
  );

  const select = h.select
    .attr("aria-label", `Category for ${title}`)
    .class(sx(pecuniaUiStyles.profileSelect, pecuniaUiStyles.txSelect))
    .value(currentCategoryId)
    .on("change", ({ value }) =>
      TransactionsMessage.ChangedCategory({
        categoryId: value,
        lineId: line.id,
      })
    )
    .children(
      h.option.attr("value", "").children("Uncategorised"),
      missingOption,
      ...options
    );

  return h.td.class(lineCellClass.category).children(select);
};

interface TransactionRowInput {
  readonly categoryOptions: readonly CategoryOption[];
  readonly editingId: string | null;
  readonly h: TransactionsHtml;
  readonly isBusinessProfile: boolean;
  readonly line: BankLine;
  readonly noteDraft: string;
  readonly profileParam: string | null;
  readonly verdict: LineHmrcVerdict;
}

const renderTransactionRow = ({
  categoryOptions,
  editingId,
  h,
  isBusinessProfile,
  line,
  noteDraft,
  profileParam,
  verdict,
}: TransactionRowInput) => {
  const reviewed = Predicate.isTagged(line.review, "Reviewed");
  const queued = line.researchStatus === "requested";

  const statement =
    line.raw.merchant.length > 0 ? line.raw.merchant : line.raw.description;

  const display = vendorDisplayOf({
    displayName: statement,
    rawDescription: line.raw.description,
    rawMerchant: line.raw.merchant,
  });

  const title = display.name;

  const hmrcPill = h.span
    .attr("title", `${verdict.box}: ${verdict.note}`)
    .class(sx(pillStyleOfBucket(verdict.bucket)))
    .children(verdict.badgeLabel);

  const reviewPill = h.span
    .class(sx(pecuniaUiStyles.badge))
    .children(reviewed ? "Reviewed" : "Awaiting");

  const statusBadges = h.span
    .class(sx(pecuniaUiStyles.invoiceRowBadges))
    .children(hmrcPill, reviewPill, renderInvoiceBadge(h, line, profileParam));

  const formattedAmount = formatMinor(line.amount.minor, line.amount.currency);

  const amountText =
    line.direction === "out" ? `-${formattedAmount}` : formattedAmount;

  const clickEdit = TransactionsMessage.ClickedEdit({
    lineId: line.id,
    note: line.note,
  });

  const editBtn = h.button
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.button))
    .on("click", clickEdit)
    .children("Edit note");

  const clickResearch = TransactionsMessage.ClickedResearch({
    flag: !queued,
    lineId: line.id,
  });

  const researchBtn = h.button
    .attr("type", "button")
    .attr("aria-pressed", String(queued))
    .class(sx(pecuniaUiStyles.button))
    .on("click", clickResearch)
    .children(queued ? "Queued" : "Research");

  const confirmBtn = reviewed
    ? null
    : h.button
        .attr("type", "button")
        .class(sx(pecuniaUiStyles.button))
        .on("click", TransactionsMessage.ClickedReview({ lineId: line.id }))
        .children("Confirm");

  const usageToggle = renderUsageToggle({ h, line, title, verdict });

  const actionRow = h.div
    .class(sx(pecuniaUiStyles.actionRow))
    .children(usageToggle, editBtn, researchBtn, confirmBtn);

  const rowClass = sx(
    pecuniaUiStyles.txRow,
    isBusinessProfile &&
      verdict.bucket === "non_business" &&
      txHmrcStyles.nonBusinessRow
  );

  const descCell = renderMerchantCell({
    editingId,
    h,
    line,
    noteDraft,
    processorBadge: display.processorBadge,
    statement,
    title,
    verdict,
  });

  const categoryCell = renderCategoryCell({ categoryOptions, h, line, title });

  const rowEl = h.tr.key(line.id).class(rowClass);

  return rowEl.children(
    h.td.class(lineCellClass.date).children(formatDay(line.valueDate)),
    descCell,
    categoryCell,
    h.td.class(lineCellClass.review).children(statusBadges),
    h.td.class(lineCellClass.amount).children(amountText),
    h.td.class(lineCellClass.actions).children(actionRow)
  );
};

export const TransactionsPage = Html.component({
  message: TransactionsMessage,
  model: Schema.Struct({
    direction: DirectionFilterName,
    editingId: Schema.NullOr(Schema.String),
    feedback: Schema.NullOr(Schema.String),
    noteDraft: Schema.String,
    researchOnly: Schema.Boolean,
    review: ReviewFilterName,
    search: Schema.String,
    tax: HmrcFilterSchema,
    timeframe: TimeframeSchema,
  }),
  name: "TransactionsPage",
  props: Schema.Struct({
    initialReview: ReviewFilterName,
    profileId: Schema.String,
    title: Schema.String,
  }),
  queries: {
    categories: {
      args: ({ props }) =>
        props.profileId.length === 0
          ? undefined
          : {
              period: PeriodChoiceSchema.cases.All.make({}),
              profileId: props.profileId,
            },
      query: ReadCategoriesQuery,
    },
    page: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : {
              direction: model.direction,
              profileId: props.profileId,
              review: model.review,
              search: model.search,
              window: windowOfTimeframe(model.timeframe),
            },
      debounce: "150 millis",
      query: ListBankLinesQuery,
    },
    setup: {
      args: () => ({}),
      query: ReadSetupQuery,
    },
    studio: {
      args: ({ props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId },
      query: ReadStudioQuery,
    },
  },
}).make({
  head: ({ props }) => [Head.title(props.title)],
  init: ({ props }) => {
    const params = readSearchParams();

    return {
      direction: directionOfParam(params.get("flow")) ?? "Any",
      editingId: null,
      feedback: null,
      noteDraft: "",
      researchOnly: params.get("research") === "1",
      review: reviewOfParam(params.get("review")) ?? props.initialReview,
      search: params.get("q") ?? "",
      tax: hmrcOfParam(params.get("tax")),
      timeframe: timeframeOfParam(params.get("window")) ?? DEFAULT_TIMEFRAME,
    };
  },
  update: ($, message) =>
    TransactionsMessage.match(message, {
      ChangedCategory: ({ categoryId, lineId }) =>
        $.evolve({ feedback: null }).run(
          EditBankLineCategoryCommand.make({
            categoryId,
            lineId,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                TransactionsMessage.FailedMutation({ message: error.message }),
              onSuccess: () =>
                TransactionsMessage.SucceededMutation({
                  message: "Category updated in D1.",
                }),
            })
          )
        ),
      ClickedCancelEdit: () => $.evolve({ editingId: null, noteDraft: "" }),
      ClickedDirection: ({ direction }) =>
        $.evolve({ direction, feedback: null }).run(
          syncTransactionsUrl({ ...$.model, direction })
        ),
      ClickedEdit: ({ lineId, note }) =>
        $.evolve({ editingId: lineId, feedback: null, noteDraft: note }),
      ClickedFilter: ({ review }) =>
        $.evolve({ feedback: null, review }).run(
          syncTransactionsUrl({ ...$.model, review })
        ),
      ClickedResearch: ({ flag, lineId }) =>
        $.evolve({ feedback: null }).run(
          FlagResearchCommand.make({ flag, lineId }).pipe(
            Command.match({
              onFailure: (error) =>
                TransactionsMessage.FailedMutation({ message: error.message }),
              onSuccess: () =>
                TransactionsMessage.SucceededMutation({
                  message: flag
                    ? "Queued for research."
                    : "Removed from the research queue.",
                }),
            })
          )
        ),
      ClickedResearchFilter: () => {
        const researchOnly = !$.model.researchOnly;

        return $.evolve({ feedback: null, researchOnly }).run(
          syncTransactionsUrl({ ...$.model, researchOnly })
        );
      },
      ClickedReview: ({ lineId }) =>
        $.evolve({ feedback: null }).run(
          ReviewBankLineCommand.make({
            lineId,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                TransactionsMessage.FailedMutation({ message: error.message }),
              onSuccess: () =>
                TransactionsMessage.SucceededMutation({
                  message: "Marked reviewed and saved to D1.",
                }),
            })
          )
        ),
      ClickedSpendingOverride: ({ lineId, spendingOverride }) =>
        $.evolve({ feedback: null }).run(
          SetSpendingOverrideCommand.make({ lineId, spendingOverride }).pipe(
            Command.match({
              onFailure: (error) =>
                TransactionsMessage.FailedMutation({ message: error.message }),
              onSuccess: ({ spendingOverride: saved }) =>
                TransactionsMessage.SucceededMutation({
                  message: spendingOverrideMessageOf(saved),
                }),
            })
          )
        ),
      ClickedTaxFilter: ({ tax }) =>
        $.evolve({ feedback: null, tax }).run(
          syncTransactionsUrl({ ...$.model, tax })
        ),
      ClickedTimeframe: ({ timeframe }) =>
        $.evolve({ feedback: null, timeframe }).run(
          syncTransactionsUrl({ ...$.model, timeframe })
        ),
      FailedMutation: ({ message: text }) => $.evolve({ feedback: text }),
      SubmittedNote: () => {
        const lineId = $.model.editingId;

        if (lineId === null) {
          return $.model;
        }

        return $.evolve({ editingId: null, feedback: null }).run(
          EditBankLineNoteCommand.make({
            lineId,
            note: $.model.noteDraft,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                TransactionsMessage.FailedMutation({ message: error.message }),
              onSuccess: () =>
                TransactionsMessage.SucceededMutation({
                  message: "Note saved to D1.",
                }),
            })
          )
        );
      },
      SucceededMutation: ({ message: text }) => $.evolve({ feedback: text }),
      UpdatedNoteDraft: ({ value }) => $.evolve({ noteDraft: value }),
      UpdatedSearch: ({ value }) =>
        $.evolve({ search: value }).run(
          syncTransactionsUrl({ ...$.model, search: value })
        ),
    }),
  view: (h, model) => {
    const studioCategories = AsyncResult.isSuccess(h.queries.studio)
      ? h.queries.studio.value.categories
      : [];

    const categoriesById = new Map(
      studioCategories.map((category) => [category.id, category] as const)
    );

    const fallbackCategories = AsyncResult.isSuccess(h.queries.categories)
      ? h.queries.categories.value.categories
      : [];

    const categoryOptions = categoryOptionsOf(
      studioCategories,
      fallbackCategories
    );

    const setup = AsyncResult.isSuccess(h.queries.setup)
      ? h.queries.setup.value
      : null;

    const profileKind = hmrcProfileKindOf(
      setup?.profiles.find((profile) => profile.id === h.props.profileId)
    );

    const isBusinessProfile = profileKind !== "personal";
    const profileParam = readSearchParams().get("profile");

    const pageLines = AsyncResult.isSuccess(h.queries.page)
      ? h.queries.page.value.lines
      : [];

    const baseLines = baseLinesOf(pageLines, model.researchOnly);

    const verdicts = new Map(
      baseLines.map(
        (line) =>
          [line.id, verdictOfLine(line, categoriesById, profileKind)] as const
      )
    );

    const taxCounts = hmrcCountsOf(baseLines, verdicts);

    const nonBusinessLines = baseLines.filter(
      (line) => verdicts.get(line.id)?.bucket === "non_business"
    );

    const visibleLines = baseLines.filter((line) =>
      matchesTaxFilter(verdicts.get(line.id)?.bucket ?? "excluded", model.tax)
    );

    const taxFilterButtons = hmrcFilters.map((choice) => {
      const active = model.tax === choice.id;
      const count = taxCounts[choice.id];

      const label =
        choice.id === "all" ? choice.label : `${choice.label} (${count})`;

      return h.button
        .key(`tax:${choice.id}`)
        .attr("type", "button")
        .attr("aria-pressed", String(active))
        .class(sx(pecuniaUiStyles.segment, active && pecuniaUiStyles.segmentOn))
        .on("click", TransactionsMessage.ClickedTaxFilter({ tax: choice.id }))
        .children(label);
    });

    const taxFilterGroup = h.div
      .attr("aria-label", "HMRC tax status")
      .attr("role", "group")
      .class(sx(pecuniaUiStyles.segmented))
      .children(taxFilterButtons);

    return h.section
      .attr("aria-label", h.props.title)
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(
        h.div.class(sx(pecuniaUiStyles.pageHeader)).children(
          h.h1.class(sx(styles.pageTitle)).children(h.props.title),
          h.div
            .attr("aria-label", "Review state")
            .attr("role", "group")
            .class(sx(pecuniaUiStyles.segmented))
            .children(
              reviewFilters.map((choice) =>
                h.button
                  .key(`rev:${choice.id}`)
                  .attr("type", "button")
                  .attr("aria-pressed", String(model.review === choice.id))
                  .class(
                    sx(
                      pecuniaUiStyles.segment,
                      model.review === choice.id && pecuniaUiStyles.segmentOn
                    )
                  )
                  .on(
                    "click",
                    TransactionsMessage.ClickedFilter({ review: choice.id })
                  )
                  .children(choice.label)
              )
            )
        ),
        model.feedback === null
          ? null
          : h.p
              .attr("role", "status")
              .class(sx(pecuniaUiStyles.feedback))
              .children(model.feedback),
        h.div.class(sx(pecuniaUiStyles.panel)).children(
          h.div.class(sx(pecuniaUiStyles.panelHead)).children(
            h.input
              .attr("aria-label", "Search bank lines")
              .attr("placeholder", "Search merchant, description, note…")
              .attr("type", "search")
              .class(sx(pecuniaUiStyles.input, pecuniaUiStyles.searchInput))
              .value(model.search)
              .on("input", ({ value }) =>
                TransactionsMessage.UpdatedSearch({ value })
              ),
            taxFilterGroup,
            h.div
              .attr("aria-label", "Direction")
              .attr("role", "group")
              .class(sx(pecuniaUiStyles.segmented))
              .children(
                directionFilters.map((choice) =>
                  h.button
                    .key(`dir:${choice.id}`)
                    .attr("type", "button")
                    .attr("aria-pressed", String(model.direction === choice.id))
                    .class(
                      sx(
                        pecuniaUiStyles.segment,
                        model.direction === choice.id &&
                          pecuniaUiStyles.segmentOn
                      )
                    )
                    .on(
                      "click",
                      TransactionsMessage.ClickedDirection({
                        direction: choice.id,
                      })
                    )
                    .children(choice.label)
                )
              ),
            h.div
              .attr("aria-label", "Research")
              .attr("role", "group")
              .class(sx(pecuniaUiStyles.segmented))
              .children(
                h.button
                  .attr("type", "button")
                  .attr("aria-pressed", String(model.researchOnly))
                  .class(
                    sx(
                      pecuniaUiStyles.segment,
                      model.researchOnly && pecuniaUiStyles.segmentOn
                    )
                  )
                  .on("click", TransactionsMessage.ClickedResearchFilter())
                  .children("Needs research")
              ),
            timeframeControl(h, model.timeframe, (timeframe) =>
              TransactionsMessage.ClickedTimeframe({ timeframe })
            )
          ),
          AsyncResult.isSuccess(h.queries.page)
            ? renderNonBusinessBanner({
                h,
                nonBusinessLines,
                profileKind,
                tax: model.tax,
              })
            : null,
          AsyncResult.match(h.queries.page, {
            onFailure: ({ cause }) =>
              h.p
                .attr("role", "alert")
                .class(sx(pecuniaUiStyles.feedback))
                .children(`Could not load transactions: ${String(cause)}`),
            onInitial: () =>
              h.p
                .class(sx(pecuniaUiStyles.muted, pecuniaUiStyles.panelBody))
                .children("Loading bank lines…"),
            onSuccess: () => {
              if (visibleLines.length === 0) {
                const emptyText = emptyLinesMessageOf(
                  model.researchOnly,
                  model.tax
                );

                return h.p
                  .class(sx(pecuniaUiStyles.muted, pecuniaUiStyles.panelBody))
                  .children(emptyText);
              }

              const rows = visibleLines.map((line) => {
                const verdict =
                  verdicts.get(line.id) ??
                  verdictOfLine(line, categoriesById, profileKind);

                return renderTransactionRow({
                  categoryOptions,
                  editingId: model.editingId,
                  h,
                  isBusinessProfile,
                  line,
                  noteDraft: model.noteDraft,
                  profileParam,
                  verdict,
                });
              });

              const tableBody = h.tbody
                .class(sx(pecuniaUiStyles.txBody))
                .children(rows);

              const tableHead = h.thead
                .class(sx(pecuniaUiStyles.txHead))
                .children(
                  h.tr.children(
                    h.th
                      .class(sx(pecuniaUiStyles.tableHeader))
                      .children("Date"),
                    h.th
                      .class(sx(pecuniaUiStyles.tableHeader))
                      .children("Description"),
                    h.th
                      .class(sx(pecuniaUiStyles.tableHeader))
                      .children("Category"),
                    h.th
                      .class(sx(pecuniaUiStyles.tableHeader))
                      .children("HMRC & Review"),
                    h.th
                      .class(
                        sx(
                          pecuniaUiStyles.tableHeader,
                          pecuniaUiStyles.tableCellRight
                        )
                      )
                      .children("Amount"),
                    h.th
                      .class(sx(pecuniaUiStyles.tableHeader))
                      .children("Actions")
                  )
                );

              const table = h.table
                .class(sx(pecuniaUiStyles.txTable))
                .children(tableHead, tableBody);

              return h.div.class(sx(pecuniaUiStyles.tableWrap)).children(table);
            },
          })
        )
      );
  },
});
