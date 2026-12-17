import { Command, Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type {
  CategoryItem,
  RuleItem,
  RuleKind,
} from "@pecunia/bank-lines/model";
import {
  MatchFieldSchema,
  RuleDirectionSchema,
  RuleItemSchema,
  RuleMatchTypeSchema,
} from "@pecunia/bank-lines/model";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  DeleteRuleCommand,
  ReadSetupQuery,
  ReadStudioQuery,
  ReapplyRulesCommand,
  SaveRuleCommand,
} from "../../client/pecunia-ui/queries.js";
import type { HmrcBucket, HmrcVerdict } from "./hmrc-badge.js";
import {
  categoryOptionLabelOf,
  hmrcVerdictOf,
  renderHmrcBadge,
} from "./hmrc-badge.js";
import type { HmrcProfileKind } from "./hmrc.js";
import { hmrcProfileKindOf } from "./hmrc.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";

const HmrcFilterSchema = Schema.Literals([
  "all",
  "business",
  "mixed",
  "non_business",
]);

type HmrcFilter = typeof HmrcFilterSchema.Type;

interface RuleRowData {
  readonly rule: RuleItem;
  readonly verdict: HmrcVerdict;
}

const NewRuleKindSchema = Schema.Literals([
  "categorize",
  "exclude",
  "internal_transfer",
  "refund",
  "self_transfer",
]);

interface Choice<A extends string> {
  readonly id: A;
  readonly label: string;
}

const matchFields: readonly Choice<typeof MatchFieldSchema.Type>[] = [
  { id: "description", label: "Description" },
  { id: "merchant", label: "Merchant" },
  { id: "reference", label: "Reference" },
];

const matchTypes: readonly Choice<typeof RuleMatchTypeSchema.Type>[] = [
  { id: "contains", label: "Contains" },
  { id: "digits_only", label: "Digits only" },
  { id: "exact", label: "Exact" },
  { id: "prefix", label: "Prefix" },
];

const directions: readonly Choice<typeof RuleDirectionSchema.Type>[] = [
  { id: "any", label: "Any direction" },
  { id: "in", label: "Money in" },
  { id: "out", label: "Money out" },
];

const newRuleKinds: readonly Choice<typeof NewRuleKindSchema.Type>[] = [
  { id: "categorize", label: "Categorize" },
  { id: "exclude", label: "Exclude from reports" },
  { id: "internal_transfer", label: "Internal transfer" },
  { id: "refund", label: "Refund" },
  { id: "self_transfer", label: "Self transfer" },
];

const kindLabels: Record<RuleKind, string> = {
  categorize: "Categorize",
  exclude: "Exclude from reports",
  income_client: "Client income",
  internal_transfer: "Internal transfer",
  refund: "Refund",
  self_transfer: "Self transfer",
  tax_payment: "Tax payment",
};

const choiceOf = <A extends string>(
  choices: readonly Choice<A>[],
  value: string,
  fallback: A
): A => choices.find((choice) => choice.id === value)?.id ?? fallback;

const byPriority = (left: RuleItem, right: RuleItem): number =>
  right.priority === left.priority
    ? left.id.localeCompare(right.id)
    : right.priority - left.priority;

const actionLabelOf = (
  rule: RuleItem,
  categories: readonly CategoryItem[]
): string => {
  if (rule.kind !== "categorize") {
    return kindLabels[rule.kind];
  }

  return (
    categories.find((category) => category.id === rule.categoryId)?.name ??
    "No category"
  );
};

const hmrcFilterOfBucket = (bucket: HmrcBucket): HmrcFilter => {
  if (bucket === "business" || bucket === "income") {
    return "business";
  }

  return bucket === "mixed" ? "mixed" : "non_business";
};

const hmrcFilters: readonly Choice<HmrcFilter>[] = [
  { id: "all", label: "All rules" },
  { id: "business", label: "HMRC" },
  { id: "non_business", label: "Not HMRC" },
  { id: "mixed", label: "Mixed" },
];

const hmrcFilterCountOf = (
  rows: readonly RuleRowData[],
  filter: HmrcFilter
): number =>
  filter === "all"
    ? rows.length
    : rows.filter((row) => hmrcFilterOfBucket(row.verdict.bucket) === filter)
        .length;

const hmrcVerdictOfRule = (
  rule: RuleItem,
  categories: readonly CategoryItem[],
  profileKind: HmrcProfileKind | null
): HmrcVerdict => {
  if (rule.kind === "categorize") {
    const category = categories.find((item) => item.id === rule.categoryId);

    return hmrcVerdictOf({
      categoryName: category?.name ?? null,
      direction: rule.direction === "in" ? "in" : "out",
      profileKind,
      spendingType: category?.spendingType ?? null,
    });
  }

  if (rule.kind === "income_client") {
    return hmrcVerdictOf({
      categoryName: "Income",
      direction: "in",
      profileKind,
      spendingType: "business",
    });
  }

  return hmrcVerdictOf({
    categoryName: kindLabels[rule.kind],
    direction: "out",
    profileKind,
    spendingType: null,
  });
};

export const RulesMessage = UiSchema.TaggedEnum({
  ChangedCategory: { value: Schema.String },
  ChangedDirection: { value: Schema.String },
  ChangedKind: { value: Schema.String },
  ChangedMatchField: { value: Schema.String },
  ChangedMatchType: { value: Schema.String },
  ChangedPattern: { value: Schema.String },
  ChangedPriority: { value: Schema.String },
  ClickedDelete: { ruleId: Schema.String },
  ClickedHmrcFilter: { filter: HmrcFilterSchema },
  ClickedNewRule: {},
  ClickedReapply: {},
  ClickedToggle: { rule: RuleItemSchema },
  FailedAction: { message: Schema.String },
  SubmittedRule: {},
  SucceededDelete: {},
  SucceededReapply: { matchedCount: Schema.Int },
  SucceededSave: { pattern: Schema.String },
  SucceededToggle: { pattern: Schema.String },
});

const RulesModel = Schema.Struct({
  categoryId: Schema.String,
  direction: RuleDirectionSchema,
  feedback: Schema.NullOr(Schema.String),
  formOpen: Schema.Boolean,
  hmrcFilter: HmrcFilterSchema,
  kind: NewRuleKindSchema,
  matchField: MatchFieldSchema,
  matchType: RuleMatchTypeSchema,
  pattern: Schema.String,
  priority: Schema.String,
});

type RulesHtml = Html.H<typeof RulesMessage.Type>;

const choiceOptions = <A extends string>(
  h: RulesHtml,
  choices: readonly Choice<A>[]
) =>
  choices.map((choice) =>
    h.option.key(choice.id).attr("value", choice.id).children(choice.label)
  );

const ruleRow = (
  h: RulesHtml,
  { rule, verdict }: RuleRowData,
  categories: readonly CategoryItem[]
) =>
  h.tr.key(rule.id).children(
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(rule.pattern),
    h.td
      .class(sx(pecuniaUiStyles.tableCell))
      .children(`${rule.matchField} · ${rule.matchType}`),
    h.td
      .class(sx(pecuniaUiStyles.tableCell))
      .children(actionLabelOf(rule, categories)),
    h.td
      .class(sx(pecuniaUiStyles.tableCell))
      .children(renderHmrcBadge(h, verdict)),
    h.td
      .class(sx(pecuniaUiStyles.tableCell, pecuniaUiStyles.tableCellRight))
      .children(String(rule.priority)),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(
      h.button
        .attr("type", "button")
        .attr("aria-pressed", String(rule.enabled))
        .class(
          sx(
            pecuniaUiStyles.button,
            rule.enabled && pecuniaUiStyles.buttonActive
          )
        )
        .on("click", RulesMessage.ClickedToggle({ rule }))
        .children(rule.enabled ? "Enabled" : "Disabled")
    ),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(
      h.button
        .attr("type", "button")
        .class(sx(pecuniaUiStyles.button))
        .on("click", RulesMessage.ClickedDelete({ ruleId: rule.id }))
        .children("Delete")
    )
  );

export const RulesPage = Html.component({
  message: RulesMessage,
  model: RulesModel,
  name: "RulesPage",
  props: Schema.Struct({ profileId: Schema.String }),
  queries: {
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
  head: () => [Head.title("Rules")],
  init: () => ({
    categoryId: "",
    direction: "out",
    feedback: null,
    formOpen: false,
    hmrcFilter: "all",
    kind: "categorize",
    matchField: "merchant",
    matchType: "contains",
    pattern: "",
    priority: "50",
  }),
  update: ($, message) =>
    RulesMessage.match(message, {
      ChangedCategory: ({ value }) => $.evolve({ categoryId: value }),
      ChangedDirection: ({ value }) =>
        $.evolve({
          direction: choiceOf(directions, value, $.model.direction),
        }),
      ChangedKind: ({ value }) =>
        $.evolve({ kind: choiceOf(newRuleKinds, value, $.model.kind) }),
      ChangedMatchField: ({ value }) =>
        $.evolve({
          matchField: choiceOf(matchFields, value, $.model.matchField),
        }),
      ChangedMatchType: ({ value }) =>
        $.evolve({
          matchType: choiceOf(matchTypes, value, $.model.matchType),
        }),
      ChangedPattern: ({ value }) => $.evolve({ pattern: value }),
      ChangedPriority: ({ value }) => $.evolve({ priority: value }),
      ClickedDelete: ({ ruleId }) =>
        $.evolve({ feedback: null }).run(
          DeleteRuleCommand.make({
            profileId: $.props.profileId,
            ruleId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                RulesMessage.FailedAction({ message: error.message }),
              onSuccess: () => RulesMessage.SucceededDelete(),
            })
          )
        ),
      ClickedHmrcFilter: ({ filter }) => $.evolve({ hmrcFilter: filter }),
      ClickedNewRule: () =>
        $.evolve({ feedback: null, formOpen: !$.model.formOpen }),
      ClickedReapply: () =>
        $.evolve({ feedback: null }).run(
          ReapplyRulesCommand.make({ profileId: $.props.profileId }).pipe(
            Command.match({
              onFailure: (error) =>
                RulesMessage.FailedAction({ message: error.message }),
              onSuccess: (result) =>
                RulesMessage.SucceededReapply({
                  matchedCount: result.matchedCount,
                }),
            })
          )
        ),
      ClickedToggle: ({ rule }) =>
        $.evolve({ feedback: null }).run(
          SaveRuleCommand.make({
            categoryId: rule.categoryId ?? "",
            direction: rule.direction,
            enabled: !rule.enabled,
            kind: rule.kind,
            matchField: rule.matchField,
            matchType: rule.matchType,
            pattern: rule.pattern,
            priority: rule.priority,
            profileId: $.props.profileId,
            ruleId: rule.id,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                RulesMessage.FailedAction({ message: error.message }),
              onSuccess: () =>
                RulesMessage.SucceededToggle({ pattern: rule.pattern }),
            })
          )
        ),
      FailedAction: ({ message: text }) => $.evolve({ feedback: text }),
      SubmittedRule: () => {
        const pattern = $.model.pattern.trim();
        const priority = Number($.model.priority);

        if (pattern.length === 0) {
          return $.evolve({ feedback: "Enter the text this rule matches." });
        }

        if (
          $.model.priority.trim().length === 0 ||
          !Number.isInteger(priority)
        ) {
          return $.evolve({ feedback: "Priority must be a whole number." });
        }

        if ($.model.kind === "categorize" && $.model.categoryId.length === 0) {
          return $.evolve({
            feedback: "Choose a category for a categorize rule.",
          });
        }

        return $.evolve({ feedback: null }).run(
          SaveRuleCommand.make({
            categoryId: $.model.kind === "categorize" ? $.model.categoryId : "",
            direction: $.model.direction,
            enabled: true,
            kind: $.model.kind,
            matchField: $.model.matchField,
            matchType: $.model.matchType,
            pattern,
            priority,
            profileId: $.props.profileId,
            ruleId: "",
          }).pipe(
            Command.match({
              onFailure: (error) =>
                RulesMessage.FailedAction({ message: error.message }),
              onSuccess: (saved) =>
                RulesMessage.SucceededSave({ pattern: saved.pattern }),
            })
          )
        );
      },
      SucceededDelete: () => $.evolve({ feedback: "Rule deleted." }),
      SucceededReapply: ({ matchedCount }) =>
        $.evolve({
          feedback: `Re-applied rules: ${matchedCount} lines changed.`,
        }),
      SucceededSave: ({ pattern }) =>
        $.evolve({
          categoryId: "",
          feedback: `Saved rule for ${pattern}.`,
          formOpen: false,
          pattern: "",
        }),
      SucceededToggle: ({ pattern }) =>
        $.evolve({ feedback: `Updated rule for ${pattern}.` }),
    }),
  view: (h, model) => {
    const studio = AsyncResult.isSuccess(h.queries.studio)
      ? h.queries.studio.value
      : null;

    const liveCategories = (studio?.categories ?? []).filter(
      (category) => !category.archived
    );

    const profileKind = hmrcProfileKindOf(
      AsyncResult.isSuccess(h.queries.setup)
        ? h.queries.setup.value.profiles.find(
            (profile) => profile.id === h.props.profileId
          )
        : undefined
    );

    const allCategories = studio?.categories ?? [];

    const rows: readonly RuleRowData[] = (studio?.rules ?? [])
      .toSorted(byPriority)
      .map((rule) => ({
        rule,
        verdict: hmrcVerdictOfRule(rule, allCategories, profileKind),
      }));

    const visibleRows = rows.filter(
      (row) =>
        model.hmrcFilter === "all" ||
        hmrcFilterOfBucket(row.verdict.bucket) === model.hmrcFilter
    );

    return h.section
      .attr("aria-label", "Rules")
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(
        h.div
          .class(sx(pecuniaUiStyles.pageHeader))
          .children(
            h.h1.class(sx(styles.pageTitle)).children("Rules"),
            studio === null
              ? null
              : h.div
                  .class(sx(pecuniaUiStyles.actionRow))
                  .children(
                    h.span
                      .class(sx(pecuniaUiStyles.badge))
                      .children(`${studio.rules.length} rules`),
                    h.button
                      .attr("type", "button")
                      .class(sx(pecuniaUiStyles.button))
                      .on("click", RulesMessage.ClickedReapply())
                      .children("Re-apply rules"),
                    h.button
                      .attr("type", "button")
                      .attr("aria-expanded", String(model.formOpen))
                      .class(
                        sx(
                          pecuniaUiStyles.button,
                          pecuniaUiStyles.buttonPrimary
                        )
                      )
                      .on("click", RulesMessage.ClickedNewRule())
                      .children("New rule")
                  )
          ),
        model.feedback === null
          ? null
          : h.p
              .attr("role", "status")
              .class(sx(pecuniaUiStyles.feedback))
              .children(model.feedback),
        studio !== null && model.formOpen
          ? h.form
              .attr("aria-label", "New rule")
              .class(sx(styles.card))
              .on("submit", RulesMessage.SubmittedRule())
              .children(
                h.div.class(sx(pecuniaUiStyles.formGrid)).children(
                  h.label.class(sx(pecuniaUiStyles.field)).children(
                    h.span
                      .class(sx(pecuniaUiStyles.fieldLabel))
                      .children("Pattern"),
                    h.input
                      .attr("type", "text")
                      .class(sx(pecuniaUiStyles.input))
                      .value(model.pattern)
                      .on("input", ({ value }) =>
                        RulesMessage.ChangedPattern({ value })
                      )
                  ),
                  h.label.class(sx(pecuniaUiStyles.field)).children(
                    h.span
                      .class(sx(pecuniaUiStyles.fieldLabel))
                      .children("Match field"),
                    h.select
                      .class(sx(pecuniaUiStyles.input))
                      .value(model.matchField)
                      .on("change", ({ value }) =>
                        RulesMessage.ChangedMatchField({ value })
                      )
                      .children(choiceOptions(h, matchFields))
                  ),
                  h.label.class(sx(pecuniaUiStyles.field)).children(
                    h.span
                      .class(sx(pecuniaUiStyles.fieldLabel))
                      .children("Match type"),
                    h.select
                      .class(sx(pecuniaUiStyles.input))
                      .value(model.matchType)
                      .on("change", ({ value }) =>
                        RulesMessage.ChangedMatchType({ value })
                      )
                      .children(choiceOptions(h, matchTypes))
                  ),
                  h.label.class(sx(pecuniaUiStyles.field)).children(
                    h.span
                      .class(sx(pecuniaUiStyles.fieldLabel))
                      .children("Direction"),
                    h.select
                      .class(sx(pecuniaUiStyles.input))
                      .value(model.direction)
                      .on("change", ({ value }) =>
                        RulesMessage.ChangedDirection({ value })
                      )
                      .children(choiceOptions(h, directions))
                  ),
                  h.label.class(sx(pecuniaUiStyles.field)).children(
                    h.span
                      .class(sx(pecuniaUiStyles.fieldLabel))
                      .children("Kind"),
                    h.select
                      .class(sx(pecuniaUiStyles.input))
                      .value(model.kind)
                      .on("change", ({ value }) =>
                        RulesMessage.ChangedKind({ value })
                      )
                      .children(choiceOptions(h, newRuleKinds))
                  ),
                  model.kind === "categorize"
                    ? h.label.class(sx(pecuniaUiStyles.field)).children(
                        h.span
                          .class(sx(pecuniaUiStyles.fieldLabel))
                          .children("Category"),
                        h.select
                          .class(sx(pecuniaUiStyles.input))
                          .value(model.categoryId)
                          .on("change", ({ value }) =>
                            RulesMessage.ChangedCategory({ value })
                          )
                          .children(
                            h.option
                              .attr("value", "")
                              .children("Choose a category"),
                            ...liveCategories.map((category) =>
                              h.option
                                .key(category.id)
                                .attr("value", category.id)
                                .children(
                                  categoryOptionLabelOf(category, profileKind)
                                )
                            )
                          )
                      )
                    : null,
                  h.label.class(sx(pecuniaUiStyles.field)).children(
                    h.span
                      .class(sx(pecuniaUiStyles.fieldLabel))
                      .children("Priority"),
                    h.input
                      .attr("type", "number")
                      .class(sx(pecuniaUiStyles.input))
                      .value(model.priority)
                      .on("input", ({ value }) =>
                        RulesMessage.ChangedPriority({ value })
                      )
                  )
                ),
                h.button
                  .attr("type", "submit")
                  .class(
                    sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary)
                  )
                  .children("Save")
              )
          : null,
        studio === null
          ? null
          : h.div
              .attr("aria-label", "Filter rules by HMRC")
              .attr("role", "group")
              .class(sx(pecuniaUiStyles.segmented))
              .children(
                hmrcFilters.map((option) =>
                  h.button
                    .key(option.id)
                    .attr("type", "button")
                    .attr(
                      "aria-pressed",
                      String(model.hmrcFilter === option.id)
                    )
                    .class(
                      sx(
                        pecuniaUiStyles.segment,
                        model.hmrcFilter === option.id &&
                          pecuniaUiStyles.segmentOn
                      )
                    )
                    .on(
                      "click",
                      RulesMessage.ClickedHmrcFilter({ filter: option.id })
                    )
                    .children(
                      `${option.label} (${hmrcFilterCountOf(rows, option.id)})`
                    )
                )
              ),
        AsyncResult.match(h.queries.studio, {
          onFailure: ({ cause }) =>
            h.p
              .attr("role", "alert")
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Could not load rules: ${String(cause)}`),
          onInitial: () =>
            h.p.class(sx(pecuniaUiStyles.muted)).children("Loading rules…"),
          onSuccess: ({ value }) =>
            h.div
              .class(sx(pecuniaUiStyles.tableCard))
              .children(
                h.div
                  .class(sx(pecuniaUiStyles.tableWrap))
                  .children(
                    h.table
                      .class(sx(pecuniaUiStyles.table))
                      .children(
                        h.thead.children(
                          h.tr.children(
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("Pattern"),
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("Match"),
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("Action"),
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("HMRC"),
                            h.th
                              .class(
                                sx(
                                  pecuniaUiStyles.tableHeader,
                                  pecuniaUiStyles.tableCellRight
                                )
                              )
                              .children("Priority"),
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("Enabled"),
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("Actions")
                          )
                        ),
                        h.tbody.children(
                          visibleRows.length === 0
                            ? h.tr.children(
                                h.td
                                  .attr("colspan", "7")
                                  .class(sx(pecuniaUiStyles.tableCell))
                                  .children(
                                    rows.length === 0
                                      ? "No rules yet"
                                      : "No rules match this filter"
                                  )
                              )
                            : visibleRows.map((row) =>
                                ruleRow(h, row, value.categories)
                              )
                        )
                      )
                  )
              ),
        })
      );
  },
});
