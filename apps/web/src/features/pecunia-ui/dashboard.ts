import { Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { CategoryItem } from "@pecunia/bank-lines/model";
import type { Forecast, SpendingReport } from "@pecunia/reporting";
import { Match, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  ReadCategoriesQuery,
  ReadControlRoomQuery,
  ReadDashboardQuery,
  ReadSetupQuery,
  ReadSpendingQuery,
  ReadStudioQuery,
} from "../../client/pecunia-ui/queries.js";
import { PecuniaRoute } from "../../client/pecunia-ui/route.js";
import {
  hrefWithProfile,
  readSearchParams,
  replaceUrlParams,
} from "../../client/pecunia-ui/url-state.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor } from "../pecunia/money-format.js";
import { dailyBarChart, horizontalShareBar, paletteColor } from "./charts.js";
import {
  complianceWatchdogs,
  controlRoomGrid,
  controlRoomPending,
  controlRoomStrip,
  inboxBanner,
  weeklyPulse,
} from "./control-room.js";
import { categoryReferenceHref, paymentHref } from "./entity-links.js";
import { hmrcVerdictOfReference, renderHmrcBadge } from "./hmrc-badge.js";
import { hmrcProfileKindOf } from "./hmrc.js";
import {
  allPeriodPresets,
  categoryLabelOf,
  initialPeriodOf,
  periodChoiceOf,
  PeriodPresetSchema,
  periodToUrlParam,
  sharePercentOf,
} from "./period.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";
import { TxIdBadge } from "./tx-id-badge.js";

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

const heroMetric = <Msg>(
  h: Html.H<Msg>,
  label: string,
  value: string,
  tone: ReturnType<typeof signTone>
) =>
  h.li
    .class(sx(pecuniaUiStyles.heroMetric))
    .children(
      h.span.class(sx(pecuniaUiStyles.heroLabel)).children(label),
      h.p.class(sx(pecuniaUiStyles.heroValue, tone)).children(value)
    );

const transactionsHref = PecuniaRoute.print(PecuniaRoute.Transactions());

type SpendBucketName = SpendingReport["split"][number]["bucket"];

const splitMinorOf = (
  report: SpendingReport,
  bucket: SpendBucketName
): number => {
  let total = 0;

  for (const entry of report.split) {
    if (entry.bucket === bucket) {
      total += entry.spendMinor;
    }
  }

  return total;
};

const nonBusinessHrefOf = (profileParam: string | null): string => {
  const params = new URLSearchParams();

  if (profileParam !== null) {
    params.set("profile", profileParam);
  }

  params.set("tax", "non-business");

  return `${transactionsHref}?${params.toString()}`;
};

interface HmrcSplitInput {
  readonly report: SpendingReport;
}

const categoryMapOf = (
  categories: readonly CategoryItem[]
): ReadonlyMap<string, CategoryItem> =>
  new Map(categories.map((item) => [item.id, item] as const));

const hmrcSplitStrip = <Msg>(h: Html.H<Msg>, { report }: HmrcSplitInput) => {
  const { currency } = report.totals;
  const businessMinor = splitMinorOf(report, "business");
  const mixedMinor = splitMinorOf(report, "mixed");
  const personalMinor = splitMinorOf(report, "personal");

  const chip = (label: string, minor: number) => {
    const top = h.span.class(sx(pecuniaUiStyles.chipLabel)).children(label);

    const value = h.span
      .class(sx(styles.accountValue))
      .children(formatMinor(minor, currency));

    const item = h.li.key(label).class(sx(pecuniaUiStyles.chip));

    return item.children(top, value);
  };

  const chips = [
    chip("HMRC Allowable (Business)", businessMinor),
    chip("Not HMRC (Private / Drawings)", personalMinor),
    mixedMinor > 0 ? chip("HMRC Partial (Mixed)", mixedMinor) : null,
  ];

  const heading = h.h3
    .class(sx(styles.sectionTitle))
    .children("HMRC relevance split");

  const list = h.ul.class(sx(pecuniaUiStyles.chipStrip)).children(chips);
  const href = nonBusinessHrefOf(readSearchParams().get("profile"));

  const link = h.a
    .attr("href", href)
    .class(sx(pecuniaUiStyles.headLink, styles.focus))
    .children("Review non-business →");

  const box = h.div
    .attr("aria-label", "HMRC relevance split")
    .class(sx(pecuniaUiStyles.subsection));

  return box.children(heading, list, link);
};

export const DashboardMessage = UiSchema.TaggedEnum({
  ClickedAllScope: {},
  ClickedPeriod: { preset: PeriodPresetSchema },
  ClickedScope: { profileId: Schema.String },
});

interface ScopeProfile {
  readonly id: string;
  readonly name: string;
}

const scopeButton = <Msg>(
  h: Html.H<Msg>,
  key: string,
  label: string,
  pressed: boolean,
  message: Msg
) =>
  h.button
    .key(key)
    .attr("type", "button")
    .attr("aria-pressed", String(pressed))
    .class(sx(pecuniaUiStyles.segment, pressed && pecuniaUiStyles.segmentOn))
    .on("click", message)
    .children(label);

const scopeToggle = <Msg>(
  h: Html.H<Msg>,
  profiles: readonly ScopeProfile[],
  scope: string | null,
  all: Msg,
  pick: (profileId: string) => Msg
) => {
  if (profiles.length < 2) {
    return null;
  }

  return h.div
    .attr("aria-label", "Scope")
    .attr("role", "group")
    .class(sx(pecuniaUiStyles.segmented))
    .children(
      scopeButton(h, "all", "All Accounts", scope === null, all),
      ...profiles.map((profile) =>
        scopeButton(
          h,
          profile.id,
          profile.name,
          scope === profile.id,
          pick(profile.id)
        )
      )
    );
};

export const DashboardPage = Html.component({
  message: DashboardMessage,
  model: Schema.Struct({
    preset: PeriodPresetSchema,
    scope: Schema.NullOr(Schema.String),
  }),
  name: "DashboardPage",
  props: Schema.Struct({
    profileId: Schema.String,
    profileIds: Schema.String,
  }),
  queries: {
    categories: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : {
              period: periodChoiceOf(model.preset),
              profileId: model.scope ?? props.profileId,
            },
      query: ReadCategoriesQuery,
    },
    controlRoom: {
      args: ({ model, props }) => {
        const profileIds = model.scope ?? props.profileIds;

        return profileIds.length === 0
          ? undefined
          : { period: periodChoiceOf(model.preset), profileIds };
      },
      query: ReadControlRoomQuery,
    },
    dashboard: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : {
              period: periodChoiceOf(model.preset),
              profileId: model.scope ?? props.profileId,
            },
      query: ReadDashboardQuery,
    },
    setup: {
      args: () => ({}),
      query: ReadSetupQuery,
    },
    spending: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : {
              period: periodChoiceOf(model.preset),
              profileId: model.scope ?? props.profileId,
            },
      query: ReadSpendingQuery,
    },
    studio: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: model.scope ?? props.profileId },
      query: ReadStudioQuery,
    },
  },
}).make({
  head: () => [Head.title("Dashboard")],
  init: () => ({
    preset: initialPeriodOf(allPeriodPresets, "LastMonth"),
    scope: null,
  }),
  update: ($, message) =>
    DashboardMessage.match(message, {
      ClickedAllScope: () => $.evolve({ scope: null }),
      ClickedPeriod: ({ preset }) =>
        $.evolve({ preset }).run(
          replaceUrlParams({ period: periodToUrlParam(preset) })
        ),
      ClickedScope: ({ profileId }) => $.evolve({ scope: profileId }),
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
        scopeToggle(
          h,
          AsyncResult.isSuccess(h.queries.setup)
            ? h.queries.setup.value.profiles
            : [],
          model.scope,
          DashboardMessage.ClickedAllScope(),
          (profileId) => DashboardMessage.ClickedScope({ profileId })
        ),
        AsyncResult.match(h.queries.controlRoom, {
          onFailure: ({ cause }) =>
            h.p
              .attr("role", "alert")
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Could not load savings figures: ${String(cause)}`),
          onInitial: () => controlRoomPending(h, "Loading savings figures…"),
          onSuccess: ({ value: room }) =>
            h.div
              .class(sx(pecuniaUiStyles.stackCol))
              .children(inboxBanner(h, room), controlRoomStrip(h, room)),
        }),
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
            const activeProfileId = model.scope ?? h.props.profileId;

            const setup = AsyncResult.isSuccess(h.queries.setup)
              ? h.queries.setup.value
              : null;

            const activeProfile = setup?.profiles.find(
              (profile) => profile.id === activeProfileId
            );

            const profileKind = hmrcProfileKindOf(activeProfile);

            const studioCategories: readonly CategoryItem[] =
              AsyncResult.isSuccess(h.queries.studio)
                ? h.queries.studio.value.categories
                : [];

            const categoriesById = categoryMapOf(studioCategories);

            const spendingReport = AsyncResult.isSuccess(h.queries.spending)
              ? h.queries.spending.value
              : null;

            const splitStrip =
              profileKind !== "personal" && spendingReport !== null
                ? hmrcSplitStrip(h, { report: spendingReport })
                : null;

            const balanceTone = signTone(data.balance.totalMinor);

            const taxDue = data.taxOwed.minor > 0;

            const taxTone = taxDue && pecuniaUiStyles.warning;

            const taxPill = taxDue
              ? h.span.class(sx(pecuniaUiStyles.pillWarn)).children("Due")
              : h.span.class(sx(pecuniaUiStyles.badge)).children("Clear");

            const taxCaption = taxDue
              ? "Self Assessment dues recorded for this profile"
              : "No unpaid tax obligations recorded";

            const heroMetrics = h.ul
              .class(sx(pecuniaUiStyles.heroMetrics))
              .children(
                heroMetric(
                  h,
                  "Net balance",
                  formatMinor(data.balance.totalMinor, data.balance.currency),
                  balanceTone
                ),
                heroMetric(
                  h,
                  "Money in",
                  formatMinor(data.totals.moneyInMinor, data.totals.currency),
                  signTone(data.totals.moneyInMinor)
                ),
                heroMetric(
                  h,
                  "Posted spend",
                  formatMinor(data.totals.spendMinor, data.totals.currency),
                  false
                ),
                heroMetric(
                  h,
                  "Net",
                  formatMinor(data.totals.netMinor, data.totals.currency),
                  signTone(data.totals.netMinor)
                )
              );

            const cashflowPanel = h.div
              .class(sx(pecuniaUiStyles.panel))
              .children(
                h.div
                  .class(sx(pecuniaUiStyles.panelHead))
                  .children(
                    h.h2
                      .class(sx(pecuniaUiStyles.panelTitle))
                      .children("Cashflow overview"),
                    h.span
                      .class(sx(pecuniaUiStyles.panelMeta))
                      .children(
                        formatForecast(data.forecast, data.totals.currency)
                      )
                  ),
                h.div
                  .class(sx(pecuniaUiStyles.panelBody))
                  .children(
                    heroMetrics,
                    splitStrip,
                    dailyBarChart(
                      h,
                      data.dailySpend,
                      data.totals.currency,
                      "Daily spend",
                      undefined,
                      true
                    )
                  )
              );

            const accountsPanel = h.div
              .class(sx(pecuniaUiStyles.panel))
              .children(
                h.div
                  .class(sx(pecuniaUiStyles.panelHead))
                  .children(
                    h.h2
                      .class(sx(pecuniaUiStyles.panelTitle))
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
                h.div.class(sx(pecuniaUiStyles.panelBody)).children(
                  data.balance.accounts.length === 0
                    ? h.p
                        .class(sx(pecuniaUiStyles.muted))
                        .children("No accounts recorded for this profile yet.")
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
                )
              );

            const taxHref = hrefWithProfile(
              PecuniaRoute.print(PecuniaRoute.Tax()),
              readSearchParams().get("profile")
            );

            const taxLink = h.a
              .attr("href", taxHref)
              .class(sx(pecuniaUiStyles.headLink, styles.focus))
              .children("Tax obligations →");

            const taxPanel = h.div
              .class(sx(pecuniaUiStyles.panel))
              .children(
                h.div
                  .class(sx(pecuniaUiStyles.panelHead))
                  .children(
                    h.h2
                      .class(sx(pecuniaUiStyles.panelTitle))
                      .children("Tax owed"),
                    taxPill,
                    taxLink
                  ),
                h.div
                  .class(sx(pecuniaUiStyles.panelBody))
                  .children(
                    h.p
                      .class(sx(pecuniaUiStyles.taxFigure, taxTone))
                      .children(
                        formatMinor(data.taxOwed.minor, data.taxOwed.currency)
                      ),
                    h.p
                      .class(sx(pecuniaUiStyles.figureNote))
                      .children(taxCaption)
                  )
              );

            const paymentRows = data.recentPayments.map((payment) => {
              const href = paymentHref(payment);

              const title = h.span
                .class(sx(pecuniaUiStyles.rowTitle))
                .children(
                  payment.merchant.length > 0
                    ? payment.merchant
                    : payment.reference
                );

              const hmrcBadge = renderHmrcBadge(
                h,
                hmrcVerdictOfReference({
                  categoriesById,
                  category: payment.category,
                  direction: payment.direction,
                  profileKind,
                })
              );

              const txBadge = TxIdBadge(h, {
                key: `txid:dash:${payment.id}`,
                props: { transactionId: payment.id },
              });

              return h.li
                .key(payment.id)
                .class(sx(styles.accountRow))
                .children(
                  h.span
                    .class(sx(styles.accountName))
                    .children(
                      href === null
                        ? title
                        : h.a
                            .attr("href", href)
                            .class(sx(pecuniaUiStyles.linkButton, styles.focus))
                            .children(title),
                      h.span
                        .class(sx(pecuniaUiStyles.rowMeta))
                        .children(
                          `${formatDay(payment.occurredAt.slice(0, 10))} · ${categoryLabelOf(payment.category)}`
                        ),
                      hmrcBadge,
                      txBadge
                    ),
                  h.span
                    .class(sx(styles.accountValue))
                    .children(
                      formatMinor(payment.amount.minor, payment.amount.currency)
                    )
                );
            });

            const paymentsPanel = h.div
              .class(sx(pecuniaUiStyles.panel))
              .children(
                h.div
                  .class(sx(pecuniaUiStyles.panelHead))
                  .children(
                    h.h2
                      .class(sx(pecuniaUiStyles.panelTitle))
                      .children("Recent payments"),
                    h.a
                      .attr("href", transactionsHref)
                      .class(sx(pecuniaUiStyles.headLink, styles.focus))
                      .children("All transactions")
                  ),
                h.div
                  .class(sx(pecuniaUiStyles.panelBody))
                  .children(
                    data.recentPayments.length === 0
                      ? h.p
                          .class(sx(pecuniaUiStyles.muted))
                          .children("No counted payments in this period.")
                      : h.ul.class(sx(styles.accountList)).children(paymentRows)
                  )
              );

            const categoriesPanel = h.div
              .class(sx(pecuniaUiStyles.panel))
              .children(
                h.div
                  .class(sx(pecuniaUiStyles.panelHead))
                  .children(
                    h.h2
                      .class(sx(pecuniaUiStyles.panelTitle))
                      .children("Spend by category")
                  ),
                h.div.class(sx(pecuniaUiStyles.panelBody)).children(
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
                      report.categories.length === 0
                        ? h.p
                            .class(sx(pecuniaUiStyles.muted))
                            .children("No posted spend in this period.")
                        : h.ul.class(sx(styles.barList)).children(
                            report.categories.map((row, index) => {
                              const label = categoryLabelOf(row.category);
                              const href = categoryReferenceHref(row.category);

                              const badge = renderHmrcBadge(
                                h,
                                hmrcVerdictOfReference({
                                  categoriesById,
                                  category: row.category,
                                  profileKind,
                                })
                              );

                              return h.li
                                .key(label)
                                .class(sx(styles.barRow))
                                .children(
                                  h.span
                                    .class(sx(styles.barLabel))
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
                                            .children(label),
                                      badge
                                    ),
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
                          ),
                  }),
                  h.div.class(sx(pecuniaUiStyles.subsection)).children(
                    h.h3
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
              );

            return h.div.class(sx(pecuniaUiStyles.stackCol)).children(
              h.div
                .class(sx(pecuniaUiStyles.splitTop))
                .children(
                  cashflowPanel,
                  h.div
                    .class(sx(pecuniaUiStyles.stackCol))
                    .children(accountsPanel, taxPanel)
                ),
              AsyncResult.match(h.queries.controlRoom, {
                onFailure: () => null,
                onInitial: () => null,
                onSuccess: ({ value: room }) =>
                  h.div.class(sx(pecuniaUiStyles.stackCol)).children(
                    weeklyPulse(h, room),
                    controlRoomGrid(h, room, (profileId) =>
                      DashboardMessage.ClickedScope({ profileId })
                    ),
                    complianceWatchdogs(h, room)
                  ),
              }),
              h.div
                .class(sx(pecuniaUiStyles.splitBot))
                .children(paymentsPanel, categoriesPanel)
            );
          },
        })
      ),
});
