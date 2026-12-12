import { Command, Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { SubscriptionView } from "@pecunia/subscriptions";
import { Option, Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import type { SubscriptionFilterName } from "../../client/pecunia-ui/queries.js";
import {
  ChangeSubscriptionStatusCommand,
  ListSubscriptionsQuery,
  ReadTodayQuery,
} from "../../client/pecunia-ui/queries.js";
import {
  readSearchParams,
  replaceUrlParams,
} from "../../client/pecunia-ui/url-state.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor } from "../pecunia/money-format.js";
import { vendorHistoryHref } from "./entity-links.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";
import { timeframeControl } from "./timeframe-control.js";
import type { Timeframe } from "./timeframe.js";
import {
  DEFAULT_TIMEFRAME,
  TimeframeSchema,
  dateBoundsOf,
  isWithinBounds,
  timeframeOfParam,
  timeframeParamOf,
} from "./timeframe.js";
import { vendorDisplayOf } from "./vendor-display.js";

const frequencyLabel = (frequency: string): string =>
  frequency.length === 0
    ? frequency
    : `${frequency[0]?.toUpperCase() ?? ""}${frequency.slice(1)}`;

const StatusFilterSchema = Schema.Literals(["Active", "Ended", "All"]);

type StatusFilter = typeof StatusFilterSchema.Type;

const statusFilters: readonly {
  readonly id: StatusFilter;
  readonly param: string;
}[] = [
  { id: "Active", param: "active" },
  { id: "Ended", param: "ended" },
  { id: "All", param: "all" },
];

const SortOrderSchema = Schema.Literals(["Largest", "Recent", "NextDue", "Name"]);

type SortOrder = typeof SortOrderSchema.Type;

const sortOrders: readonly {
  readonly id: SortOrder;
  readonly label: string;
  readonly param: string;
}[] = [
  { id: "Largest", label: "Largest", param: "largest" },
  { id: "Recent", label: "Recent", param: "recent" },
  { id: "NextDue", label: "Next due", param: "due" },
  { id: "Name", label: "Name", param: "name" },
];

const ALL_SUBSCRIPTIONS: typeof SubscriptionFilterName.Type = "All";

const statusFilterOfParam = (raw: string | null) =>
  statusFilters.find((choice) => choice.param === raw)?.id;

const statusFilterParamOf = (filter: StatusFilter) =>
  statusFilters.find((choice) => choice.id === filter)?.param ?? null;

const sortOrderOfParam = (raw: string | null) =>
  sortOrders.find((choice) => choice.param === raw)?.id;

const sortOrderParamOf = (sort: SortOrder) =>
  sortOrders.find((choice) => choice.id === sort)?.param ?? null;

const syncSubscriptionsUrl = (
  filter: StatusFilter,
  sort: SortOrder,
  timeframe: Timeframe
) =>
  replaceUrlParams({
    filter: statusFilterParamOf(filter),
    sort: sortOrderParamOf(sort),
    window: timeframeParamOf(timeframe),
  });

const nextDueKeyOf = (sub: SubscriptionView): string =>
  Option.getOrElse(sub.nextCharge, () => "9999-12-31");

const sortSubscriptions = (
  subs: readonly SubscriptionView[],
  sort: SortOrder
): readonly SubscriptionView[] =>
  subs.toSorted((left, right) => {
    if (sort === "Largest") {
      return (
        right.cost.annual.minor - left.cost.annual.minor ||
        right.lastChargedOn.localeCompare(left.lastChargedOn) ||
        left.payeeName.localeCompare(right.payeeName)
      );
    }

    if (sort === "Recent") {
      return (
        right.lastChargedOn.localeCompare(left.lastChargedOn) ||
        right.cost.annual.minor - left.cost.annual.minor ||
        left.payeeName.localeCompare(right.payeeName)
      );
    }

    if (sort === "NextDue") {
      return (
        nextDueKeyOf(left).localeCompare(nextDueKeyOf(right)) ||
        right.cost.annual.minor - left.cost.annual.minor ||
        left.payeeName.localeCompare(right.payeeName)
      );
    }

    return (
      left.payeeName.localeCompare(right.payeeName) ||
      right.cost.annual.minor - left.cost.annual.minor
    );
  });

const isActive = (sub: SubscriptionView): boolean =>
  Option.isSome(sub.nextCharge);

const keepsStatus = (filter: StatusFilter, sub: SubscriptionView): boolean => {
  if (filter === "All") {
    return true;
  }

  return filter === "Active" ? isActive(sub) : !isActive(sub);
};

const activeTotalsOf = (subs: readonly SubscriptionView[]) => {
  let annual = 0;
  let monthly = 0;

  for (const sub of subs) {
    if (isActive(sub)) {
      annual += sub.cost.annual.minor;
      monthly += sub.cost.monthly.minor;
    }
  }

  return { annual, monthly };
};

const recencyOf = (sub: SubscriptionView, today: string | null): string => {
  const lastCharged = `Last charged ${formatDay(sub.lastChargedOn)}`;

  return Option.match(sub.nextCharge, {
    onNone: () => lastCharged,
    onSome: (date) =>
      today !== null && date < today
        ? `${lastCharged} · Overdue / possibly cancelled`
        : `${lastCharged} · Next due ${formatDay(date)}`,
  });
};

export const SubscriptionsMessage = UiSchema.TaggedEnum({
  ClickedCancel: { subscriptionId: Schema.String },
  ClickedFilter: { filter: StatusFilterSchema },
  ClickedRestore: { subscriptionId: Schema.String },
  ClickedSort: { sort: SortOrderSchema },
  ClickedTimeframe: { timeframe: TimeframeSchema },
  FailedStatusChange: { message: Schema.String },
  SucceededStatusChange: { payeeName: Schema.String, statusTag: Schema.String },
});

export const SubscriptionsPage = Html.component({
  message: SubscriptionsMessage,
  model: Schema.Struct({
    feedback: Schema.NullOr(Schema.String),
    filter: StatusFilterSchema,
    sort: SortOrderSchema,
    timeframe: TimeframeSchema,
  }),
  name: "SubscriptionsPage",
  props: Schema.Struct({
    profileId: Schema.String,
  }),
  queries: {
    page: {
      args: ({ props }) =>
        props.profileId.length === 0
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
  head: () => [Head.title("Subscriptions")],
  init: () => {
    const params = readSearchParams();

    return {
      feedback: null,
      filter: statusFilterOfParam(params.get("filter")) ?? "Active",
      sort: sortOrderOfParam(params.get("sort")) ?? "Largest",
      timeframe: timeframeOfParam(params.get("window")) ?? DEFAULT_TIMEFRAME,
    };
  },
  update: ($, message) =>
    SubscriptionsMessage.match(message, {
      ClickedCancel: ({ subscriptionId }) =>
        $.evolve({ feedback: null }).run(
          ChangeSubscriptionStatusCommand.make({
            action: "Cancel",
            profileId: $.props.profileId,
            subscriptionId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                SubscriptionsMessage.FailedStatusChange({
                  message: error.message,
                }),
              onSuccess: (updated) =>
                SubscriptionsMessage.SucceededStatusChange({
                  payeeName: updated.payeeName,
                  statusTag: updated.status._tag,
                }),
            })
          )
        ),
      ClickedFilter: ({ filter }) =>
        $.evolve({ feedback: null, filter }).run(
          syncSubscriptionsUrl(filter, $.model.sort, $.model.timeframe)
        ),
      ClickedRestore: ({ subscriptionId }) =>
        $.evolve({ feedback: null }).run(
          ChangeSubscriptionStatusCommand.make({
            action: "RestoreConfirmed",
            profileId: $.props.profileId,
            subscriptionId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                SubscriptionsMessage.FailedStatusChange({
                  message: error.message,
                }),
              onSuccess: (updated) =>
                SubscriptionsMessage.SucceededStatusChange({
                  payeeName: updated.payeeName,
                  statusTag: updated.status._tag,
                }),
            })
          )
        ),
      ClickedSort: ({ sort }) =>
        $.evolve({ feedback: null, sort }).run(
          syncSubscriptionsUrl($.model.filter, sort, $.model.timeframe)
        ),
      ClickedTimeframe: ({ timeframe }) =>
        $.evolve({ feedback: null, timeframe }).run(
          syncSubscriptionsUrl($.model.filter, $.model.sort, timeframe)
        ),
      FailedStatusChange: ({ message: text }) => $.evolve({ feedback: text }),
      SucceededStatusChange: ({ payeeName, statusTag }) =>
        $.evolve({
          feedback: `${payeeName} updated to ${statusTag} and saved to D1.`,
        }),
    }),
  view: (h, model) => {
    const today = AsyncResult.isSuccess(h.queries.today)
      ? h.queries.today.value
      : null;

    const bounds = today === null ? null : dateBoundsOf(model.timeframe, today);

    return h.section
      .attr("aria-label", "Subscriptions")
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(
        h.div.class(sx(pecuniaUiStyles.pageHeader)).children(
          h.h1.class(sx(styles.pageTitle)).children("Subscriptions"),
          h.div.class(sx(pecuniaUiStyles.actionRow)).children(
            timeframeControl(h, model.timeframe, (timeframe) =>
              SubscriptionsMessage.ClickedTimeframe({ timeframe })
            ),
            h.div
              .attr("aria-label", "Filter subscriptions")
              .attr("role", "group")
              .class(sx(pecuniaUiStyles.segmented))
              .children(
                statusFilters.map((choice) =>
                  h.button
                    .key(`status:${choice.id}`)
                    .attr("type", "button")
                    .attr("aria-pressed", String(model.filter === choice.id))
                    .class(
                      sx(
                        pecuniaUiStyles.segment,
                        model.filter === choice.id && pecuniaUiStyles.segmentOn
                      )
                    )
                    .on(
                      "click",
                      SubscriptionsMessage.ClickedFilter({ filter: choice.id })
                    )
                    .children(choice.id)
                )
              ),
            h.div
              .attr("aria-label", "Sort subscriptions")
              .attr("role", "group")
              .class(sx(pecuniaUiStyles.segmented))
              .children(
                sortOrders.map((choice) =>
                  h.button
                    .key(`sort:${choice.id}`)
                    .attr("type", "button")
                    .attr("aria-label", `Sort subscriptions: ${choice.label}`)
                    .attr("aria-pressed", String(model.sort === choice.id))
                    .class(
                      sx(
                        pecuniaUiStyles.segment,
                        model.sort === choice.id && pecuniaUiStyles.segmentOn
                      )
                    )
                    .on(
                      "click",
                      SubscriptionsMessage.ClickedSort({ sort: choice.id })
                    )
                    .children(choice.label)
                )
              )
          )
        ),
        model.feedback === null
          ? null
          : h.p
              .attr("role", "status")
              .class(sx(pecuniaUiStyles.feedback))
              .children(model.feedback),
        AsyncResult.match(h.queries.page, {
          onFailure: ({ cause }) =>
            h.p
              .attr("role", "alert")
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Could not load subscriptions: ${String(cause)}`),
          onInitial: () =>
            h.p
              .class(sx(pecuniaUiStyles.muted))
              .children("Loading repeat payments…"),
          onSuccess: ({ value: page }) => {
            const charged = page.subscriptions.filter(
              (sub) =>
                isActive(sub) || isWithinBounds(bounds, sub.lastChargedOn)
            );

            const shown = sortSubscriptions(
              charged.filter((sub) => keepsStatus(model.filter, sub)),
              model.sort
            );

            const totals = activeTotalsOf(charged);

            return h.div.class(sx(pecuniaUiStyles.stack)).children(
              h.ul
                .class(sx(styles.cardGrid))
                .children(
                  h.li
                    .class(sx(pecuniaUiStyles.kpi))
                    .children(
                      h.span
                        .class(sx(styles.cardLabel))
                        .children("Active monthly"),
                      h.p
                        .class(sx(styles.cardValue))
                        .children(
                          formatMinor(totals.monthly, page.baseCurrency)
                        )
                    ),
                  h.li
                    .class(sx(pecuniaUiStyles.kpi))
                    .children(
                      h.span
                        .class(sx(styles.cardLabel))
                        .children("Active yearly"),
                      h.p
                        .class(sx(styles.cardValue))
                        .children(formatMinor(totals.annual, page.baseCurrency))
                    )
                ),
              shown.length === 0
                ? h.p
                    .class(sx(pecuniaUiStyles.muted))
                    .children(
                      "No repeat payments match this filter and time frame."
                    )
                : h.ul.class(sx(styles.card, styles.accountList)).children(
                    shown.map((sub) => {
                      const isCancelled = Predicate.isTagged(
                        sub.status,
                        "Cancelled"
                      );

                      const display = vendorDisplayOf({
                        displayName: sub.payeeName,
                        rawMerchant: sub.rawMerchant,
                      });

                      return h.li
                        .key(sub.id)
                        .class(sx(styles.accountRow))
                        .children(
                          h.div.children(
                            h.div
                              .class(sx(pecuniaUiStyles.actionRow))
                              .children(
                                h.a
                                  .attr(
                                    "href",
                                    vendorHistoryHref(sub.payeeName)
                                  )
                                  .class(
                                    sx(pecuniaUiStyles.linkButton, styles.focus)
                                  )
                                  .children(
                                    h.span
                                      .class(sx(styles.accountName))
                                      .children(display.name)
                                  ),
                                display.processorBadge === null
                                  ? null
                                  : h.span
                                      .attr("title", "Payment processor")
                                      .class(sx(pecuniaUiStyles.badge))
                                      .children(display.processorBadge)
                              ),
                            h.span
                              .class(sx(pecuniaUiStyles.rowMeta))
                              .children(
                                `${frequencyLabel(sub.frequency)} · ${formatMinor(sub.cost.annual.minor, sub.cost.annual.currency)} a year · ${Math.round(sub.confidence * 100)}% confidence · ${recencyOf(sub, today)}`
                              )
                          ),
                          h.div.class(sx(pecuniaUiStyles.actionRow)).children(
                            h.span
                              .class(sx(pecuniaUiStyles.monoValue))
                              .children(
                                `${formatMinor(sub.cost.monthly.minor, sub.cost.monthly.currency)}/mo`
                              ),
                            h.span
                              .class(sx(pecuniaUiStyles.badge))
                              .children(sub.status._tag),
                            isCancelled
                              ? h.button
                                  .attr("type", "button")
                                  .class(sx(pecuniaUiStyles.button))
                                  .on(
                                    "click",
                                    SubscriptionsMessage.ClickedRestore({
                                      subscriptionId: sub.id,
                                    })
                                  )
                                  .children("Restore")
                              : h.button
                                  .attr("type", "button")
                                  .class(sx(pecuniaUiStyles.button))
                                  .on(
                                    "click",
                                    SubscriptionsMessage.ClickedCancel({
                                      subscriptionId: sub.id,
                                    })
                                  )
                                  .children("Cancel")
                          )
                        );
                    })
                  )
            );
          },
        })
      );
  },
});
