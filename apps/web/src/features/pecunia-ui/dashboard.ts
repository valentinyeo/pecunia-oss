import { Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Forecast } from "@pecunia/reporting";
import { Match, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  ReadCategoriesQuery,
  ReadDashboardQuery,
} from "../../client/pecunia-ui/queries.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor } from "../pecunia/money-format.js";
import { dailyBarChart, horizontalShareBar, paletteColor } from "./charts.js";
import {
  allPeriodPresets,
  categoryLabelOf,
  periodChoiceOf,
  PeriodPresetSchema,
  sharePercentOf,
} from "./period.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";

const formatForecast = (forecast: Forecast, currency: string): string =>
  Match.value(forecast).pipe(
    Match.tags({
      Closed: ({ month, spendMinor }) =>
        `${month} closed at ${formatMinor(spendMinor, currency)}`,
      Pending: ({ month }) => `${month} has not started yet`,
      Running: ({
        averageDailyMinor,
        elapsedDays,
        month,
        projectedSpendMinor,
        totalDays,
      }) =>
        `${month} (day ${elapsedDays}/${totalDays}): projected ${formatMinor(projectedSpendMinor, currency)} (${formatMinor(averageDailyMinor, currency)}/day)`,
    }),
    Match.exhaustive
  );

const signTone = (minor: number) =>
  minor < 0 ? pecuniaUiStyles.negative : minor > 0 && pecuniaUiStyles.positive;

export const DashboardMessage = UiSchema.TaggedEnum({
  ClickedPeriod: { preset: PeriodPresetSchema },
});

export const DashboardPage = Html.component({
  message: DashboardMessage,
  model: Schema.Struct({
    preset: PeriodPresetSchema,
  }),
  name: "DashboardPage",
  props: Schema.Struct({
    profileId: Schema.String,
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
    dashboard: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : {
              period: periodChoiceOf(model.preset),
              profileId: props.profileId,
            },
      query: ReadDashboardQuery,
    },
  },
}).make({
  head: () => [Head.title("Dashboard")],
  init: () => ({ preset: "All" }),
  update: ($, message) =>
    DashboardMessage.match(message, {
      ClickedPeriod: ({ preset }) => $.evolve({ preset }),
    }),
  view: (h, model) =>
    h.section
      .attr("aria-label", "Dashboard")
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(
        h.div.class(sx(pecuniaUiStyles.pageHeader)).children(
          h.h1.class(sx(styles.pageTitle)).children("Dashboard"),
          h.div
            .attr("aria-label", "Period")
            .attr("role", "group")
            .class(sx(pecuniaUiStyles.segmented))
            .children(
              allPeriodPresets.map((option) =>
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
                    DashboardMessage.ClickedPeriod({ preset: option.id })
                  )
                  .children(option.label)
              )
            )
        ),
        AsyncResult.match(h.queries.dashboard, {
          onFailure: ({ cause }) =>
            h.p
              .attr("role", "alert")
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Could not load dashboard: ${String(cause)}`),
          onInitial: () =>
            h.p
              .class(sx(pecuniaUiStyles.muted))
              .children("Loading dashboard sums from /app/rpc…"),
          onSuccess: ({ value: data }) => {
            const balanceTone = signTone(data.balance.totalMinor);

            const moneyInTone = signTone(data.totals.moneyInMinor);

            const netTone = signTone(data.totals.netMinor);

            const taxTone = data.taxOwed.minor > 0 && pecuniaUiStyles.warning;

            const paymentRows = data.recentPayments.map((payment) =>
              h.tr
                .key(payment.id)
                .children(
                  h.td
                    .class(sx(pecuniaUiStyles.tableCell))
                    .children(formatDay(payment.occurredAt.slice(0, 10))),
                  h.td
                    .class(sx(pecuniaUiStyles.tableCell))
                    .children(
                      payment.merchant.length > 0
                        ? payment.merchant
                        : payment.reference
                    ),
                  h.td
                    .class(sx(pecuniaUiStyles.tableCell))
                    .children(
                      h.span
                        .class(sx(pecuniaUiStyles.pill))
                        .children(categoryLabelOf(payment.category))
                    ),
                  h.td
                    .class(
                      sx(
                        pecuniaUiStyles.tableCell,
                        pecuniaUiStyles.tableCellRight
                      )
                    )
                    .children(
                      formatMinor(payment.amount.minor, payment.amount.currency)
                    )
                )
            );

            const recentPanel = h.div
              .class(sx(pecuniaUiStyles.tableCard))
              .children(
                h.div
                  .class(sx(pecuniaUiStyles.panelHead))
                  .children(
                    h.h2
                      .class(sx(styles.sectionTitle))
                      .children("Recent payments"),
                    h.span
                      .class(sx(pecuniaUiStyles.panelMeta))
                      .children(`${data.recentPayments.length} latest`)
                  ),
                data.recentPayments.length === 0
                  ? h.p
                      .class(sx(pecuniaUiStyles.muted))
                      .children("No counted payments in this period.")
                  : h.table
                      .class(sx(pecuniaUiStyles.table))
                      .children(
                        h.thead.children(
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
                              .class(
                                sx(
                                  pecuniaUiStyles.tableHeader,
                                  pecuniaUiStyles.tableCellRight
                                )
                              )
                              .children("Amount")
                          )
                        ),
                        h.tbody.children(paymentRows)
                      )
              );

            return h.div.class(sx(pecuniaUiStyles.stack)).children(
              h.ul
                .class(sx(styles.cardGrid, pecuniaUiStyles.kpiFive))
                .children(
                  h.li
                    .class(sx(pecuniaUiStyles.kpi))
                    .children(
                      h.span
                        .class(sx(styles.cardLabel))
                        .children("Net balance"),
                      h.p
                        .class(sx(styles.cardValue, balanceTone))
                        .children(
                          formatMinor(
                            data.balance.totalMinor,
                            data.balance.currency
                          )
                        )
                    ),
                  h.li
                    .class(sx(pecuniaUiStyles.kpi))
                    .children(
                      h.span.class(sx(styles.cardLabel)).children("Money in"),
                      h.p
                        .class(sx(styles.cardValue, moneyInTone))
                        .children(
                          formatMinor(
                            data.totals.moneyInMinor,
                            data.totals.currency
                          )
                        )
                    ),
                  h.li
                    .class(sx(pecuniaUiStyles.kpi))
                    .children(
                      h.span
                        .class(sx(styles.cardLabel))
                        .children("Posted spend"),
                      h.p
                        .class(sx(styles.cardValue))
                        .children(
                          formatMinor(
                            data.totals.spendMinor,
                            data.totals.currency
                          )
                        )
                    ),
                  h.li
                    .class(sx(pecuniaUiStyles.kpi))
                    .children(
                      h.span.class(sx(styles.cardLabel)).children("Net"),
                      h.p
                        .class(sx(styles.cardValue, netTone))
                        .children(
                          formatMinor(
                            data.totals.netMinor,
                            data.totals.currency
                          )
                        )
                    ),
                  h.li
                    .class(sx(pecuniaUiStyles.kpi, pecuniaUiStyles.kpiSpan))
                    .children(
                      h.span.class(sx(styles.cardLabel)).children("Tax owed"),
                      h.p
                        .class(sx(styles.cardValue, taxTone))
                        .children(
                          formatMinor(data.taxOwed.minor, data.taxOwed.currency)
                        )
                    )
                ),
              h.div.class(sx(pecuniaUiStyles.dashboardGrid)).children(
                h.div
                  .class(sx(pecuniaUiStyles.column))
                  .children(
                    dailyBarChart(
                      h,
                      data.dailySpend,
                      data.totals.currency,
                      "Daily spend",
                      formatForecast(data.forecast, data.totals.currency)
                    ),
                    recentPanel
                  ),
                h.div.class(sx(pecuniaUiStyles.column)).children(
                  h.div.class(sx(styles.card)).children(
                    h.div
                      .class(sx(pecuniaUiStyles.panelHead))
                      .children(
                        h.h2
                          .class(sx(styles.sectionTitle))
                          .children("Accounts"),
                        h.span
                          .class(sx(pecuniaUiStyles.panelMeta, balanceTone))
                          .children(
                            formatMinor(
                              data.balance.totalMinor,
                              data.balance.currency
                            )
                          )
                      ),
                    data.balance.accounts.length === 0
                      ? h.p
                          .class(sx(pecuniaUiStyles.muted))
                          .children(
                            "No accounts recorded for this profile yet."
                          )
                      : h.ul.class(sx(styles.accountList)).children(
                          data.balance.accounts.map((account) =>
                            h.li
                              .key(account.accountId)
                              .class(sx(styles.accountRow))
                              .children(
                                h.span
                                  .class(sx(styles.accountName))
                                  .children(account.name),
                                h.span
                                  .class(
                                    sx(
                                      styles.accountValue,
                                      signTone(account.amount.minor)
                                    )
                                  )
                                  .children(
                                    formatMinor(
                                      account.amount.minor,
                                      account.amount.currency
                                    )
                                  )
                              )
                          )
                        )
                  ),
                  AsyncResult.match(h.queries.categories, {
                    onFailure: () =>
                      h.p
                        .class(sx(pecuniaUiStyles.muted))
                        .children("Category breakdown unavailable."),
                    onInitial: () =>
                      h.p
                        .class(sx(pecuniaUiStyles.muted))
                        .children("Loading category breakdown…"),
                    onSuccess: ({ value: report }) =>
                      h.div.class(sx(styles.card)).children(
                        h.h2
                          .class(sx(styles.sectionTitle))
                          .children("Spend by category"),
                        report.categories.length === 0
                          ? h.p
                              .class(sx(pecuniaUiStyles.muted))
                              .children("No posted spend in this period.")
                          : h.ul.class(sx(styles.barList)).children(
                              report.categories.map((row, index) => {
                                const label = categoryLabelOf(row.category);

                                return h.li
                                  .key(label)
                                  .class(sx(styles.barRow))
                                  .children(
                                    h.span
                                      .class(sx(styles.barLabel))
                                      .children(label),
                                    horizontalShareBar(
                                      h,
                                      row.shareBasisPoints,
                                      paletteColor(index)
                                    ),
                                    h.span
                                      .class(sx(styles.barAmount))
                                      .children(
                                        `${formatMinor(row.spendMinor, report.totals.currency)} (${sharePercentOf(row.shareBasisPoints)})`
                                      )
                                  );
                              })
                            )
                      ),
                  }),
                  h.div.class(sx(styles.card)).children(
                    h.h2
                      .class(sx(styles.sectionTitle))
                      .children("Spend by currency"),
                    data.spendByCurrency.length === 0
                      ? h.p
                          .class(sx(pecuniaUiStyles.muted))
                          .children("No multi-currency spend in this period.")
                      : h.ul.class(sx(pecuniaUiStyles.chipStrip)).children(
                          data.spendByCurrency.map((entry) =>
                            h.li
                              .key(entry.currency)
                              .class(sx(pecuniaUiStyles.chip))
                              .children(
                                h.span
                                  .class(sx(pecuniaUiStyles.chipLabel))
                                  .children(entry.currency),
                                h.span
                                  .class(sx(styles.accountValue))
                                  .children(
                                    formatMinor(
                                      entry.spendMinor,
                                      data.totals.currency
                                    )
                                  )
                              )
                          )
                        )
                  )
                )
              )
            );
          },
        })
      ),
});
