import { Command, Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { BankLine } from "@pecunia/bank-lines/model";
import { PeriodChoiceSchema } from "@pecunia/reporting";
import { Option, Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  DirectionFilterName,
  EditBankLineCategoryCommand,
  EditBankLineNoteCommand,
  FlagResearchCommand,
  ListBankLinesQuery,
  ReadCategoriesQuery,
  ReviewBankLineCommand,
  ReviewFilterName,
} from "../../client/pecunia-ui/queries.js";
import {
  readSearchParams,
  replaceUrlParams,
} from "../../client/pecunia-ui/url-state.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor } from "../pecunia/money-format.js";
import { vendorHistoryHref, vendorNameOf } from "./entity-links.js";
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
import { vendorDisplayOf } from "./vendor-display.js";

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
  readonly timeframe: Timeframe;
}

const directionParamOf = (direction: typeof DirectionFilterName.Type) =>
  directionFilters.find((choice) => choice.id === direction)?.param ?? null;

const reviewParamOf = (review: typeof ReviewFilterName.Type) =>
  reviewFilters.find((choice) => choice.id === review)?.param ?? null;

const directionOfParam = (raw: string | null) =>
  directionFilters.find((choice) => choice.param === raw)?.id;

const reviewOfParam = (raw: string | null) =>
  reviewFilters.find((choice) => choice.param === raw)?.id;

const visibleLinesOf = (
  lines: readonly BankLine[],
  filters: Pick<TransactionFilters, "researchOnly">
): readonly BankLine[] =>
  filters.researchOnly
    ? lines.filter((line) => line.researchStatus === "requested")
    : lines;

const syncTransactionsUrl = ({
  direction,
  researchOnly,
  review,
  search,
  timeframe,
}: TransactionFilters) =>
  replaceUrlParams({
    flow: directionParamOf(direction),
    q: search,
    research: researchOnly ? "1" : null,
    review: reviewParamOf(review),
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
  ClickedTimeframe: { timeframe: TimeframeSchema },
  FailedMutation: { message: Schema.String },
  SubmittedNote: {},
  SucceededMutation: { message: Schema.String },
  UpdatedNoteDraft: { value: Schema.String },
  UpdatedSearch: { value: Schema.String },
});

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
    const categoryOptions = AsyncResult.isSuccess(h.queries.categories)
      ? h.queries.categories.value.categories.flatMap((row) =>
          Predicate.isTagged(row.category, "Categorised")
            ? [{ id: row.category.categoryId, name: row.category.name }]
            : []
        )
      : [];

    const profileParam = readSearchParams().get("profile");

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
            onSuccess: ({ value: page }) =>
              visibleLinesOf(page.lines, model).length === 0
                ? h.p
                    .class(sx(pecuniaUiStyles.muted, pecuniaUiStyles.panelBody))
                    .children(
                      model.researchOnly
                        ? "No bank line in this view is queued for research."
                        : "No bank line matches this search, filter or time frame."
                    )
                : h.div.class(sx(pecuniaUiStyles.tableWrap)).children(
                    h.table.class(sx(pecuniaUiStyles.txTable)).children(
                      h.thead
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
                              .children("Review"),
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
                        ),
                      h.tbody.class(sx(pecuniaUiStyles.txBody)).children(
                        visibleLinesOf(page.lines, model).map((line) => {
                          const reviewed = Predicate.isTagged(
                            line.review,
                            "Reviewed"
                          );

                          const queued = line.researchStatus === "requested";

                          const statement =
                            line.raw.merchant.length > 0
                              ? line.raw.merchant
                              : line.raw.description;

                          const display = vendorDisplayOf({
                            displayName: statement,
                            rawDescription: line.raw.description,
                            rawMerchant: line.raw.merchant,
                          });

                          const title = display.name;

                          const vendor = vendorNameOf(
                            statement,
                            line.payeeName ?? null
                          );

                          const titleSpan = h.span
                            .attr("title", statement)
                            .class(
                              sx(styles.accountName, pecuniaUiStyles.txMerchant)
                            )
                            .children(title);

                          const merchant =
                            vendor.length === 0 || line.direction !== "out"
                              ? titleSpan
                              : h.a
                                  .attr(
                                    "href",
                                    vendorHistoryHref(vendor, {
                                      lineId: line.id,
                                    })
                                  )
                                  .class(
                                    sx(pecuniaUiStyles.linkButton, styles.focus)
                                  )
                                  .children(titleSpan);

                          const merchantHead = h.div
                            .class(sx(pecuniaUiStyles.txDescHead))
                            .children(
                              merchant,
                              display.processorBadge === null
                                ? null
                                : h.span
                                    .attr("title", "Payment processor")
                                    .class(sx(pecuniaUiStyles.badge))
                                    .children(display.processorBadge)
                            );

                          const isEditing = model.editingId === line.id;

                          const currentCategoryId = Option.getOrElse(
                            line.category,
                            () => ""
                          );

                          const hasCurrentInOptions =
                            currentCategoryId.length === 0 ||
                            categoryOptions.some(
                              (option) => option.id === currentCategoryId
                            );

                          const merchantMeta = h.div
                            .class(sx(pecuniaUiStyles.txDescMeta))
                            .children(
                              line.raw.description.length > 0 &&
                                line.raw.description !== title
                                ? h.span
                                    .class(sx(pecuniaUiStyles.rowMeta))
                                    .children(line.raw.description)
                                : null,
                              line.note.length > 0
                                ? h.span
                                    .class(sx(pecuniaUiStyles.rowMeta))
                                    .children(`Note: ${line.note}`)
                                : null,
                              line.researchSummary === undefined
                                ? null
                                : h.span
                                    .class(sx(pecuniaUiStyles.researchSummary))
                                    .children(
                                      `Research: ${line.researchSummary}`
                                    ),
                              isEditing
                                ? h.form
                                    .class(sx(pecuniaUiStyles.actionRow))
                                    .on(
                                      "submit",
                                      TransactionsMessage.SubmittedNote()
                                    )
                                    .children(
                                      h.input
                                        .attr("aria-label", "Edit note")
                                        .attr("type", "text")
                                        .class(sx(pecuniaUiStyles.input))
                                        .value(model.noteDraft)
                                        .on("input", ({ value }) =>
                                          TransactionsMessage.UpdatedNoteDraft({
                                            value,
                                          })
                                        ),
                                      h.button
                                        .attr("type", "submit")
                                        .class(
                                          sx(
                                            pecuniaUiStyles.button,
                                            pecuniaUiStyles.buttonPrimary
                                          )
                                        )
                                        .children("Save note"),
                                      h.button
                                        .attr("type", "button")
                                        .class(sx(pecuniaUiStyles.button))
                                        .on(
                                          "click",
                                          TransactionsMessage.ClickedCancelEdit()
                                        )
                                        .children("Cancel")
                                    )
                                : null
                            );

                          return h.tr
                            .key(line.id)
                            .class(sx(pecuniaUiStyles.txRow))
                            .children(
                              h.td
                                .class(lineCellClass.date)
                                .children(formatDay(line.valueDate)),
                              h.td
                                .class(lineCellClass.description)
                                .children(merchantHead, merchantMeta),
                              h.td.class(lineCellClass.category).children(
                                h.select
                                  .attr("aria-label", `Category for ${title}`)
                                  .class(
                                    sx(
                                      pecuniaUiStyles.profileSelect,
                                      pecuniaUiStyles.txSelect
                                    )
                                  )
                                  .value(currentCategoryId)
                                  .on("change", ({ value }) =>
                                    TransactionsMessage.ChangedCategory({
                                      categoryId: value,
                                      lineId: line.id,
                                    })
                                  )
                                  .children(
                                    h.option
                                      .attr("value", "")
                                      .children("Uncategorised"),
                                    hasCurrentInOptions
                                      ? null
                                      : h.option
                                          .attr("value", currentCategoryId)
                                          .children("Assigned category"),
                                    ...categoryOptions.map((option) =>
                                      h.option
                                        .key(option.id)
                                        .attr("value", option.id)
                                        .children(option.name)
                                    )
                                  )
                              ),
                              h.td
                                .class(lineCellClass.review)
                                .children(
                                  h.span
                                    .class(sx(pecuniaUiStyles.invoiceRowBadges))
                                    .children(
                                      h.span
                                        .class(sx(pecuniaUiStyles.badge))
                                        .children(
                                          reviewed ? "Reviewed" : "Awaiting"
                                        ),
                                      renderInvoiceBadge(h, line, profileParam)
                                    )
                                ),
                              h.td
                                .class(lineCellClass.amount)
                                .children(
                                  `${line.direction === "out" ? "-" : ""}${formatMinor(line.amount.minor, line.amount.currency)}`
                                ),
                              h.td.class(lineCellClass.actions).children(
                                h.div
                                  .class(sx(pecuniaUiStyles.actionRow))
                                  .children(
                                    h.button
                                      .attr("type", "button")
                                      .class(sx(pecuniaUiStyles.button))
                                      .on(
                                        "click",
                                        TransactionsMessage.ClickedEdit({
                                          lineId: line.id,
                                          note: line.note,
                                        })
                                      )
                                      .children("Edit note"),
                                    h.button
                                      .attr("type", "button")
                                      .attr("aria-pressed", String(queued))
                                      .class(sx(pecuniaUiStyles.button))
                                      .on(
                                        "click",
                                        TransactionsMessage.ClickedResearch({
                                          flag: !queued,
                                          lineId: line.id,
                                        })
                                      )
                                      .children(queued ? "Queued" : "Research"),
                                    reviewed
                                      ? null
                                      : h.button
                                          .attr("type", "button")
                                          .class(sx(pecuniaUiStyles.button))
                                          .on(
                                            "click",
                                            TransactionsMessage.ClickedReview({
                                              lineId: line.id,
                                            })
                                          )
                                          .children("Confirm")
                                  )
                              )
                            );
                        })
                      )
                    )
                  ),
          })
        )
      );
  },
});
