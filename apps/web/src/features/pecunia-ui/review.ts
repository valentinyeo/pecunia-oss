import { Command, Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { CategoryItem, InboxItem } from "@pecunia/bank-lines/model";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  AcceptAllSuggestionsCommand,
  CategorizeAndRememberCommand,
  ReadSetupQuery,
  ReadStudioQuery,
  ReapplyRulesCommand,
} from "../../client/pecunia-ui/queries.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor } from "../pecunia/money-format.js";
import { vendorHistoryHref, vendorNameOf } from "./entity-links.js";
import type { HmrcProfileKind } from "./hmrc.js";
import { hmrcProfileKindOf } from "./hmrc.js";
import {
  categoryOptionLabelOf,
  hmrcVerdictOf,
  renderHmrcBadge,
} from "./hmrc-badge.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";
import { TxIdBadge } from "./tx-id-badge.js";

export const ReviewMessage = UiSchema.TaggedEnum({
  ChangedCategory: { categoryId: Schema.String, lineId: Schema.String },
  ClickedAcceptAll: {},
  ClickedApprove: {
    categoryId: Schema.String,
    lineId: Schema.String,
    remember: Schema.Boolean,
  },
  ClickedReapply: {},
  FailedAction: { message: Schema.String },
  SucceededAcceptAll: { acceptedCount: Schema.Int },
  SucceededApprove: { backfilledCount: Schema.Int, remember: Schema.Boolean },
  SucceededReapply: { matchedCount: Schema.Int },
  ToggledRemember: { lineId: Schema.String, remember: Schema.Boolean },
});

const ReviewModel = Schema.Struct({
  choices: Schema.Record(Schema.String, Schema.String),
  feedback: Schema.NullOr(Schema.String),
  forgotten: Schema.Array(Schema.String),
});

type ReviewHtml = Html.H<typeof ReviewMessage.Type>;

const headerCell = (h: ReviewHtml, label: string, right: boolean) =>
  h.th
    .class(
      sx(pecuniaUiStyles.tableHeader, right && pecuniaUiStyles.tableCellRight)
    )
    .children(label);

const inboxRow = (
  h: ReviewHtml,
  item: InboxItem,
  categories: readonly CategoryItem[],
  model: typeof ReviewModel.Type,
  profileKind: HmrcProfileKind | null
) => {
  const title = item.merchant.length > 0 ? item.merchant : item.description;
  const chosen = model.choices[item.id] ?? item.suggestedCategoryId ?? "";
  const chosenCategory = categories.find((category) => category.id === chosen);

  const verdict = hmrcVerdictOf({
    categoryName: chosenCategory?.name ?? null,
    direction: "out",
    profileKind,
    spendingType: chosenCategory?.spendingType ?? null,
  });

  const remember = !model.forgotten.includes(item.id);
  const vendor = vendorNameOf(title);
  const titleSpan = h.span.class(sx(styles.accountName)).children(title);

  return h.tr.key(item.id).children(
    h.td
      .class(sx(pecuniaUiStyles.tableCell))
      .children(formatDay(item.occurredOn)),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(
      vendor.length === 0
        ? titleSpan
        : h.a
            .attr("href", vendorHistoryHref(vendor, { lineId: item.id }))
            .class(sx(pecuniaUiStyles.linkButton, styles.focus))
            .children(titleSpan),
      item.description.length > 0 && item.description !== title
        ? h.span.class(sx(pecuniaUiStyles.rowMeta)).children(item.description)
        : null,
      TxIdBadge(h, {
        key: `txid:${item.id}`,
        props: { transactionId: item.id },
      })
    ),
    h.td
      .class(sx(pecuniaUiStyles.tableCell, pecuniaUiStyles.tableCellRight))
      .children(formatMinor(item.amountMinor, item.currency)),
    h.td
      .class(sx(pecuniaUiStyles.tableCell))
      .children(
        item.suggestedCategoryName ?? "None",
        renderHmrcBadge(h, verdict),
        item.similarUncategorizedCount > 0
          ? h.span
              .class(sx(pecuniaUiStyles.badge))
              .children(`+${item.similarUncategorizedCount} similar`)
          : null
      ),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(
      h.select
        .attr("aria-label", `Category for ${title}`)
        .class(sx(pecuniaUiStyles.profileSelect))
        .value(chosen)
        .on("change", ({ value }) =>
          ReviewMessage.ChangedCategory({
            categoryId: value,
            lineId: item.id,
          })
        )
        .children(
          h.option.attr("value", "").children("Choose a category"),
          ...categories.map((category) =>
            h.option
              .key(category.id)
              .attr("value", category.id)
              .children(categoryOptionLabelOf(category, profileKind))
          )
        )
    ),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(
      h.div.class(sx(pecuniaUiStyles.actionRow)).children(
        h.label.class(sx(pecuniaUiStyles.actionRow)).children(
          h.input
            .attr("type", "checkbox")
            .checked(remember)
            .on("change", ({ checked }) =>
              ReviewMessage.ToggledRemember({
                lineId: item.id,
                remember: checked,
              })
            ),
          "Save rule"
        ),
        h.button
          .attr("type", "button")
          .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary))
          .on(
            "click",
            ReviewMessage.ClickedApprove({
              categoryId: chosen,
              lineId: item.id,
              remember,
            })
          )
          .children(remember ? "Approve & remember" : "Save")
      )
    )
  );
};

export const ReviewPage = Html.component({
  message: ReviewMessage,
  model: ReviewModel,
  name: "ReviewPage",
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
  head: () => [Head.title("Inbox")],
  init: () => ({ choices: {}, feedback: null, forgotten: [] }),
  update: ($, message) =>
    ReviewMessage.match(message, {
      ChangedCategory: ({ categoryId, lineId }) =>
        $.evolve({ choices: { ...$.model.choices, [lineId]: categoryId } }),
      ClickedAcceptAll: () =>
        $.evolve({ feedback: null }).run(
          AcceptAllSuggestionsCommand.make({
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                ReviewMessage.FailedAction({ message: error.message }),
              onSuccess: (result) =>
                ReviewMessage.SucceededAcceptAll({
                  acceptedCount: result.acceptedCount,
                }),
            })
          )
        ),
      ClickedApprove: ({ categoryId, lineId, remember }) => {
        if (categoryId.length === 0) {
          return $.evolve({
            feedback: "Choose a category before approving this line.",
          });
        }

        return $.evolve({ feedback: null }).run(
          CategorizeAndRememberCommand.make({
            bankLineId: lineId,
            categoryId,
            createRule: remember,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                ReviewMessage.FailedAction({ message: error.message }),
              onSuccess: (result) =>
                ReviewMessage.SucceededApprove({
                  backfilledCount: result.backfilledCount,
                  remember,
                }),
            })
          )
        );
      },
      ClickedReapply: () =>
        $.evolve({ feedback: null }).run(
          ReapplyRulesCommand.make({ profileId: $.props.profileId }).pipe(
            Command.match({
              onFailure: (error) =>
                ReviewMessage.FailedAction({ message: error.message }),
              onSuccess: (result) =>
                ReviewMessage.SucceededReapply({
                  matchedCount: result.matchedCount,
                }),
            })
          )
        ),
      FailedAction: ({ message: text }) => $.evolve({ feedback: text }),
      SucceededAcceptAll: ({ acceptedCount }) =>
        $.evolve({ feedback: `Accepted ${acceptedCount} suggestions.` }),
      SucceededApprove: ({ backfilledCount, remember }) =>
        $.evolve({
          feedback: remember
            ? `Categorized and backfilled ${backfilledCount} similar lines`
            : "Categorized the line without creating a rule.",
        }),
      SucceededReapply: ({ matchedCount }) =>
        $.evolve({
          feedback: `Re-applied rules: ${matchedCount} lines changed.`,
        }),
      ToggledRemember: ({ lineId, remember }) => {
        const others = $.model.forgotten.filter((id) => id !== lineId);

        return $.evolve({ forgotten: remember ? others : [...others, lineId] });
      },
    }),
  view: (h, model) => {
    const studio = AsyncResult.isSuccess(h.queries.studio)
      ? h.queries.studio.value
      : null;

    const categories = (studio?.categories ?? []).filter(
      (category) => !category.archived
    );

    const profileKind = hmrcProfileKindOf(
      AsyncResult.isSuccess(h.queries.setup)
        ? h.queries.setup.value.profiles.find(
            (profile) => profile.id === h.props.profileId
          )
        : undefined
    );

    return h.section
      .attr("aria-label", "Inbox")
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(
        h.div
          .class(sx(pecuniaUiStyles.pageHeader))
          .children(
            h.h1.class(sx(styles.pageTitle)).children("Inbox"),
            studio === null
              ? null
              : h.div
                  .class(sx(pecuniaUiStyles.actionRow))
                  .children(
                    h.span
                      .class(sx(pecuniaUiStyles.badge))
                      .children(
                        `Needs action ${studio.inboxCounts.totalNeedsAction}`
                      ),
                    h.span
                      .class(sx(pecuniaUiStyles.badge))
                      .children(
                        `Suggested ${studio.inboxCounts.suggestedCount}`
                      ),
                    h.span
                      .class(sx(pecuniaUiStyles.badge))
                      .children(
                        `Uncategorized ${studio.inboxCounts.uncategorizedCount}`
                      ),
                    studio.inboxCounts.suggestedCount > 0
                      ? h.button
                          .attr("type", "button")
                          .class(
                            sx(
                              pecuniaUiStyles.button,
                              pecuniaUiStyles.buttonPrimary
                            )
                          )
                          .on("click", ReviewMessage.ClickedAcceptAll())
                          .children("Accept all suggestions")
                      : null,
                    h.button
                      .attr("type", "button")
                      .class(sx(pecuniaUiStyles.button))
                      .on("click", ReviewMessage.ClickedReapply())
                      .children("Re-apply rules")
                  )
          ),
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
              .children(`Could not load the inbox: ${String(cause)}`),
          onInitial: () =>
            h.p.class(sx(pecuniaUiStyles.muted)).children("Loading inbox…"),
          onSuccess: ({ value }) =>
            value.inbox.length === 0
              ? h.p
                  .class(sx(pecuniaUiStyles.muted))
                  .children("Inbox zero. Nothing needs a category.")
              : h.div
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
                                headerCell(h, "Date", false),
                                headerCell(h, "Merchant", false),
                                headerCell(h, "Amount", true),
                                headerCell(h, "Suggested", false),
                                headerCell(h, "Category", false),
                                headerCell(h, "Action", false)
                              )
                            ),
                            h.tbody.children(
                              value.inbox.map((item) =>
                                inboxRow(
                                  h,
                                  item,
                                  categories,
                                  model,
                                  profileKind
                                )
                              )
                            )
                          )
                      )
                  ),
        })
      );
  },
});
