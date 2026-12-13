import { Command, Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { CategoryItem } from "@pecunia/bank-lines/model";
import {
  CategoryItemSchema,
  SpendingTypeSchema,
} from "@pecunia/bank-lines/model";
import type { CategoryReference, PeriodChoice } from "@pecunia/reporting";
import { PeriodChoiceSchema } from "@pecunia/reporting";
import { Match, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  ReadCategoriesQuery,
  ReadSpendingQuery,
  ReadStudioQuery,
  SaveCategoryCommand,
} from "../../client/pecunia-ui/queries.js";
import { replaceUrlParams } from "../../client/pecunia-ui/url-state.js";
import { formatMinor } from "../pecunia/money-format.js";
import { categoryOverviewHref, categoryReferenceHref } from "./entity-links.js";
import { hmrcClassificationOf } from "./hmrc.js";
import { initialPeriodOf, periodToUrlParam } from "./period.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";

const PeriodPresetSchema = Schema.Literals([
  "All",
  "Year",
  "Quarter",
  "Month",
  "LastMonth",
]);

type PeriodPreset = typeof PeriodPresetSchema.Type;

const presets: readonly {
  readonly id: PeriodPreset;
  readonly label: string;
}[] = [
  { id: "Month", label: "Month" },
  { id: "LastMonth", label: "Last month" },
  { id: "Quarter", label: "Quarter" },
  { id: "Year", label: "Year" },
  { id: "All", label: "All time" },
];

const periodChoiceOf = (preset: PeriodPreset): PeriodChoice =>
  Match.value(preset).pipe(
    Match.when("All", () => PeriodChoiceSchema.cases.All.make({})),
    Match.when("Year", () => PeriodChoiceSchema.cases.Year.make({})),
    Match.when("Quarter", () => PeriodChoiceSchema.cases.Quarter.make({})),
    Match.when("Month", () => PeriodChoiceSchema.cases.Month.make({})),
    Match.when("LastMonth", () => PeriodChoiceSchema.cases.LastMonth.make({})),
    Match.exhaustive
  );

const categoryLabelOf = (category: CategoryReference): string =>
  Match.value(category).pipe(
    Match.tags({
      Categorised: ({ name }) => name,
      Uncategorised: () => "Uncategorised",
    }),
    Match.exhaustive
  );

const spendingTypes: readonly {
  readonly id: typeof SpendingTypeSchema.Type;
  readonly label: string;
}[] = [
  { id: "business", label: "Business" },
  { id: "personal", label: "Personal" },
  { id: "mixed", label: "Mixed" },
];

export const CategoriesMessage = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ChangedSpendingType: { value: Schema.String },
  ClickedArchive: { category: CategoryItemSchema },
  ClickedNewCategory: {},
  ClickedPeriod: { preset: PeriodPresetSchema },
  FailedAction: { message: Schema.String },
  SubmittedCategory: {},
  SucceededArchive: { archived: Schema.Boolean, name: Schema.String },
  SucceededSave: { name: Schema.String },
});

type CategoriesHtml = Html.H<typeof CategoriesMessage.Type>;

const renderHmrcHint = (
  h: CategoriesHtml,
  category: CategoryItem,
  profileKind: string | null
) => {
  if (profileKind === null) {
    return null;
  }

  const hmrc = hmrcClassificationOf({
    categoryName: category.name,
    profileKind,
    spendingType: category.spendingType,
  });

  return h.p
    .attr("title", `${hmrc.allowability}: ${hmrc.note}`)
    .class(sx(pecuniaUiStyles.muted))
    .children(`HMRC: ${hmrc.box}`);
};

const categoryRow = (
  h: CategoriesHtml,
  category: CategoryItem,
  profileKind: string | null
) =>
  h.tr.key(category.id).children(
    h.td
      .class(sx(pecuniaUiStyles.tableCell))
      .children(
        h.a
          .attr("href", categoryOverviewHref(category.id, category.name))
          .class(sx(pecuniaUiStyles.linkButton, styles.focus))
          .children(category.name),
        renderHmrcHint(h, category, profileKind)
      ),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(category.spendingType),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(
      h.button
        .attr("type", "button")
        .attr("aria-pressed", String(category.archived))
        .class(
          sx(
            pecuniaUiStyles.button,
            category.archived && pecuniaUiStyles.buttonActive
          )
        )
        .on("click", CategoriesMessage.ClickedArchive({ category }))
        .children(category.archived ? "Archived" : "Archive")
    )
  );

export const CategoriesPage = Html.component({
  message: CategoriesMessage,
  model: Schema.Struct({
    feedback: Schema.NullOr(Schema.String),
    formOpen: Schema.Boolean,
    name: Schema.String,
    preset: PeriodPresetSchema,
    spendingType: SpendingTypeSchema,
  }),
  name: "CategoriesPage",
  props: Schema.Struct({
    profileId: Schema.String,
    profileKind: Schema.NullOr(Schema.String),
  }),
  queries: {
    categories: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : {
              period: periodChoiceOf(model.preset),
              profileId: props.profileId,
            },
      query: ReadCategoriesQuery,
    },
    spending: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : {
              period: periodChoiceOf(model.preset),
              profileId: props.profileId,
            },
      query: ReadSpendingQuery,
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
  head: () => [Head.title("Categories")],
  init: () => ({
    feedback: null,
    formOpen: false,
    name: "",
    preset: initialPeriodOf(presets, "LastMonth"),
    spendingType: "personal",
  }),
  update: ($, message) =>
    CategoriesMessage.match(message, {
      ChangedName: ({ value }) => $.evolve({ name: value }),
      ChangedSpendingType: ({ value }) =>
        $.evolve({
          spendingType:
            spendingTypes.find((choice) => choice.id === value)?.id ??
            $.model.spendingType,
        }),
      ClickedArchive: ({ category }) =>
        $.evolve({ feedback: null }).run(
          SaveCategoryCommand.make({
            archived: !category.archived,
            categoryId: category.id,
            color: category.color ?? "",
            name: category.name,
            parentId: category.parentId ?? "",
            profileId: $.props.profileId,
            spendingType: category.spendingType,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                CategoriesMessage.FailedAction({ message: error.message }),
              onSuccess: (saved) =>
                CategoriesMessage.SucceededArchive({
                  archived: saved.archived,
                  name: saved.name,
                }),
            })
          )
        ),
      ClickedNewCategory: () =>
        $.evolve({ feedback: null, formOpen: !$.model.formOpen }),
      ClickedPeriod: ({ preset }) =>
        $.evolve({ preset }).run(
          replaceUrlParams({ period: periodToUrlParam(preset) })
        ),
      FailedAction: ({ message: text }) => $.evolve({ feedback: text }),
      SubmittedCategory: () => {
        const name = $.model.name.trim();

        if (name.length === 0) {
          return $.evolve({ feedback: "Enter a name for the category." });
        }

        return $.evolve({ feedback: null }).run(
          SaveCategoryCommand.make({
            archived: false,
            categoryId: "",
            color: "",
            name,
            parentId: "",
            profileId: $.props.profileId,
            spendingType: $.model.spendingType,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                CategoriesMessage.FailedAction({ message: error.message }),
              onSuccess: (saved) =>
                CategoriesMessage.SucceededSave({ name: saved.name }),
            })
          )
        );
      },
      SucceededArchive: ({ archived, name }) =>
        $.evolve({
          feedback: archived ? `Archived ${name}.` : `Restored ${name}.`,
        }),
      SucceededSave: ({ name }) =>
        $.evolve({
          feedback: `Saved category ${name}.`,
          formOpen: false,
          name: "",
        }),
    }),
  view: (h, model) =>
    h.section
      .attr("aria-label", "Categories")
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(
        h.div.class(sx(pecuniaUiStyles.pageHeader)).children(
          h.h1.class(sx(styles.pageTitle)).children("Categories"),
          h.div
            .attr("aria-label", "Period")
            .attr("role", "group")
            .class(sx(pecuniaUiStyles.segmented))
            .children(
              presets.map((option) =>
                h.button
                  .key(option.id)
                  .attr("type", "button")
                  .attr("aria-pressed", String(model.preset === option.id))
                  .class(
                    sx(
                      pecuniaUiStyles.segment,
                      model.preset === option.id && pecuniaUiStyles.segmentOn
                    )
                  )
                  .on(
                    "click",
                    CategoriesMessage.ClickedPeriod({ preset: option.id })
                  )
                  .children(option.label)
              )
            )
        ),
        AsyncResult.match(h.queries.spending, {
          onFailure: () =>
            h.p
              .class(sx(pecuniaUiStyles.muted))
              .children("Could not load spend split."),
          onInitial: () =>
            h.p
              .class(sx(pecuniaUiStyles.muted))
              .children("Loading spending split…"),
          onSuccess: ({ value: spending }) =>
            h.ul.class(sx(styles.cardGrid)).children(
              spending.split.map((entry) =>
                h.li
                  .key(entry.bucket)
                  .class(sx(pecuniaUiStyles.kpi))
                  .children(
                    h.span
                      .class(sx(styles.cardLabel))
                      .children(
                        `${entry.bucket} · ${(entry.shareBasisPoints / 100).toFixed(1)}%`
                      ),
                    h.p
                      .class(sx(styles.cardValue))
                      .children(
                        formatMinor(entry.spendMinor, spending.totals.currency)
                      )
                  )
              )
            ),
        }),
        AsyncResult.match(h.queries.categories, {
          onFailure: ({ cause }) =>
            h.p
              .attr("role", "alert")
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Could not load categories: ${String(cause)}`),
          onInitial: () =>
            h.p
              .class(sx(pecuniaUiStyles.muted))
              .children("Loading categories…"),
          onSuccess: ({ value: report }) =>
            h.div.class(sx(pecuniaUiStyles.tableCard)).children(
              h.h2
                .class(sx(styles.sectionTitle))
                .children(`Spend across ${report.categoryCount} categories`),
              report.categories.length === 0
                ? h.p
                    .class(sx(pecuniaUiStyles.muted))
                    .children("No categorised spend in this period.")
                : h.table.class(sx(pecuniaUiStyles.table)).children(
                    h.thead.children(
                      h.tr.children(
                        h.th
                          .class(sx(pecuniaUiStyles.tableHeader))
                          .children("Category"),
                        h.th
                          .class(sx(pecuniaUiStyles.tableHeader))
                          .children("Share"),
                        h.th
                          .class(
                            sx(
                              pecuniaUiStyles.tableHeader,
                              pecuniaUiStyles.tableCellRight
                            )
                          )
                          .children("Spend")
                      )
                    ),
                    h.tbody.children(
                      report.categories.map((row) => {
                        const label = categoryLabelOf(row.category);
                        const href = categoryReferenceHref(row.category);

                        return h.tr
                          .key(label)
                          .children(
                            h.td
                              .class(sx(pecuniaUiStyles.tableCell))
                              .children(
                                href === null
                                  ? label
                                  : h.a
                                      .attr("href", href)
                                      .class(
                                        sx(
                                          pecuniaUiStyles.linkButton,
                                          styles.focus
                                        )
                                      )
                                      .children(label)
                              ),
                            h.td
                              .class(sx(pecuniaUiStyles.tableCell))
                              .children(
                                `${(row.shareBasisPoints / 100).toFixed(1)}%`
                              ),
                            h.td
                              .class(
                                sx(
                                  pecuniaUiStyles.tableCell,
                                  pecuniaUiStyles.tableCellRight
                                )
                              )
                              .children(
                                formatMinor(
                                  row.spendMinor,
                                  report.totals.currency
                                )
                              )
                          );
                      })
                    )
                  )
            ),
        }),
        model.feedback === null
          ? null
          : h.p
              .attr("role", "status")
              .class(sx(pecuniaUiStyles.feedback))
              .children(model.feedback),
        AsyncResult.match(h.queries.studio, {
          onFailure: ({ cause }) =>
            h.p
              .attr("role", "alert")
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Could not load category management: ${String(cause)}`),
          onInitial: () =>
            h.p
              .class(sx(pecuniaUiStyles.muted))
              .children("Loading category management…"),
          onSuccess: ({ value: studio }) =>
            h.div.class(sx(pecuniaUiStyles.tableCard)).children(
              h.div
                .class(sx(pecuniaUiStyles.actionRow))
                .children(
                  h.h2
                    .class(sx(styles.sectionTitle))
                    .children("Manage categories"),
                  h.button
                    .attr("type", "button")
                    .attr("aria-expanded", String(model.formOpen))
                    .class(
                      sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary)
                    )
                    .on("click", CategoriesMessage.ClickedNewCategory())
                    .children("New category")
                ),
              model.formOpen
                ? h.form
                    .attr("aria-label", "New category")
                    .on("submit", CategoriesMessage.SubmittedCategory())
                    .children(
                      h.div.class(sx(pecuniaUiStyles.formGrid)).children(
                        h.label.class(sx(pecuniaUiStyles.field)).children(
                          h.span
                            .class(sx(pecuniaUiStyles.fieldLabel))
                            .children("Name"),
                          h.input
                            .attr("type", "text")
                            .class(sx(pecuniaUiStyles.input))
                            .value(model.name)
                            .on("input", ({ value }) =>
                              CategoriesMessage.ChangedName({ value })
                            )
                        ),
                        h.label.class(sx(pecuniaUiStyles.field)).children(
                          h.span
                            .class(sx(pecuniaUiStyles.fieldLabel))
                            .children("Spending type"),
                          h.select
                            .class(sx(pecuniaUiStyles.input))
                            .value(model.spendingType)
                            .on("change", ({ value }) =>
                              CategoriesMessage.ChangedSpendingType({ value })
                            )
                            .children(
                              spendingTypes.map((choice) =>
                                h.option
                                  .key(choice.id)
                                  .attr("value", choice.id)
                                  .children(choice.label)
                              )
                            )
                        )
                      ),
                      h.button
                        .attr("type", "submit")
                        .class(
                          sx(
                            pecuniaUiStyles.button,
                            pecuniaUiStyles.buttonPrimary
                          )
                        )
                        .children("Save category")
                    )
                : null,
              h.table
                .class(sx(pecuniaUiStyles.table))
                .children(
                  h.thead.children(
                    h.tr.children(
                      h.th
                        .class(sx(pecuniaUiStyles.tableHeader))
                        .children("Name"),
                      h.th
                        .class(sx(pecuniaUiStyles.tableHeader))
                        .children("Spending type"),
                      h.th
                        .class(sx(pecuniaUiStyles.tableHeader))
                        .children("Archive")
                    )
                  ),
                  h.tbody.children(
                    studio.categories.map((category) =>
                      categoryRow(h, category, h.props.profileKind)
                    )
                  )
                )
            ),
        })
      ),
});
