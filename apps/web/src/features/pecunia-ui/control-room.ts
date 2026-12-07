import type { Html } from "@effect/ui/html";
import type {
  ControlRoom,
  EntityCard,
  SpendMover,
  WatchdogSeverity,
} from "@pecunia/reporting";

import { PecuniaRoute } from "../../client/pecunia-ui/route.js";
import { formatMinor } from "../pecunia/money-format.js";
import { sharePercentOf } from "./period.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";

const invoicesHref = PecuniaRoute.print(PecuniaRoute.Invoices());

const subscriptionsHref = PecuniaRoute.print(PecuniaRoute.Subscriptions());

const reviewHref = PecuniaRoute.print(PecuniaRoute.Review());

const kpiLabels = [
  "Total net worth",
  "Savings rate",
  "Monthly burn pace",
  "Annual recurring drain",
] as const;

const toneOf = (minor: number) =>
  minor < 0 ? pecuniaUiStyles.negative : minor > 0 && pecuniaUiStyles.positive;

const pointsOf = (basisPoints: number): string =>
  `${(Math.abs(basisPoints) / 100).toFixed(1)} pts`;

const rateTextOf = (rate: number | null): string =>
  rate === null ? "No income" : sharePercentOf(rate);

const rateDeltaOf = (room: ControlRoom): number | null => {
  if (room.savingsRateBps === null || room.baseline.savingsRateBps === null) {
    return null;
  }

  return room.savingsRateBps - room.baseline.savingsRateBps;
};

const rateNoteOf = (room: ControlRoom): string => {
  const saved = `${formatMinor(room.netSavedMinor, room.currency)} saved`;
  const delta = rateDeltaOf(room);

  if (delta === null) {
    return `${saved} · no 3-month baseline yet`;
  }

  const direction = delta >= 0 ? "above" : "below";

  return `${saved} · ${pointsOf(delta)} ${direction} 3-month avg`;
};

const paceValueOf = (room: ControlRoom): string => {
  const delta = room.pace.paceDeltaMinor;
  const amount = formatMinor(Math.abs(delta), room.currency);

  if (delta > 0) {
    return `${amount} over avg`;
  }

  if (delta < 0) {
    return `${amount} under avg`;
  }

  return "On the 3-month avg";
};

const paceNoteOf = (room: ControlRoom): string => {
  const projected = formatMinor(room.pace.projectedSpendMinor, room.currency);
  const average = formatMinor(room.pace.baselineSpendMinor, room.currency);
  const { elapsedDays, totalDays } = room.pace;

  return `Projected ${projected} vs ${average} avg · day ${elapsedDays} of ${totalDays}`;
};

const worthNoteOf = (room: ControlRoom): string => {
  const cash = formatMinor(room.cashMinor, room.currency);
  const invested = formatMinor(room.investedMinor, room.currency);
  const split = `Cash ${cash} · Invested ${invested}`;

  if (room.unpricedCount === 0) {
    return split;
  }

  return `${split} · ${room.unpricedCount} at cost, no price yet`;
};

const kpiCard = <Msg>(
  h: Html.H<Msg>,
  label: string,
  value: string,
  note: string,
  tone: ReturnType<typeof toneOf> | typeof pecuniaUiStyles.warning
) =>
  h.li
    .key(label)
    .class(sx(pecuniaUiStyles.kpi))
    .children(
      h.span.class(sx(styles.cardLabel)).children(label),
      h.p
        .class(sx(styles.cardValue, pecuniaUiStyles.kpiValue, tone))
        .children(value),
      h.p.class(sx(pecuniaUiStyles.figureNote)).children(note)
    );

export const controlRoomPending = <Msg>(h: Html.H<Msg>, note: string) =>
  h.ul
    .attr("aria-label", "Savings figures")
    .class(sx(styles.cardGrid))
    .children(kpiLabels.map((label) => kpiCard(h, label, "—", note, false)));

export const controlRoomStrip = <Msg>(h: Html.H<Msg>, room: ControlRoom) => {
  const rateDelta = rateDeltaOf(room) ?? 0;
  const { recurring } = room;
  const monthly = formatMinor(recurring.monthlyMinor, room.currency);

  return h.ul
    .attr("aria-label", "Savings figures")
    .class(sx(styles.cardGrid))
    .children(
      kpiCard(
        h,
        "Total net worth",
        formatMinor(room.netWorthMinor, room.currency),
        worthNoteOf(room),
        toneOf(room.netWorthMinor)
      ),
      kpiCard(
        h,
        "Savings rate",
        rateTextOf(room.savingsRateBps),
        rateNoteOf(room),
        toneOf(rateDelta)
      ),
      kpiCard(
        h,
        "Monthly burn pace",
        paceValueOf(room),
        paceNoteOf(room),
        toneOf(-Number(room.pace.paceDeltaMinor))
      ),
      kpiCard(
        h,
        "Annual recurring drain",
        `${formatMinor(recurring.annualMinor, room.currency)}/yr`,
        `${monthly}/mo across ${recurring.activeCount} active`,
        recurring.annualMinor > 0 && pecuniaUiStyles.warning
      )
    );
};

const entityWord = (count: number): string =>
  count === 1 ? "entity" : "entities";

const pricedNoteOf = (unpricedCount: number): string =>
  unpricedCount === 0
    ? "every holding priced"
    : `${unpricedCount} at cost, no price yet`;

const worthPulseOf = (room: ControlRoom): string => {
  const worth = formatMinor(room.netWorthMinor, room.currency);
  const count = room.entities.length;
  const scope = `across ${count} ${entityWord(count)}`;

  return `${worth} ${scope} · ${pricedNoteOf(room.unpricedCount)}`;
};

const baselineTextOf = (rate: number | null): string =>
  rate === null
    ? "no 3-month baseline yet"
    : `${sharePercentOf(rate)} 3-month avg`;

const ratePulseOf = (room: ControlRoom): string => {
  const now = rateTextOf(room.savingsRateBps);
  const baseline = baselineTextOf(room.baseline.savingsRateBps);

  return `${now} this period vs ${baseline}`;
};

const pacePulseOf = (room: ControlRoom): string => {
  const projected = formatMinor(room.pace.projectedSpendMinor, room.currency);
  const average = formatMinor(room.pace.baselineSpendMinor, room.currency);
  const verdict = room.pace.paceDeltaMinor > 0 ? "over pace" : "on track";

  return `Projected ${projected} vs ${average} 3-month avg · ${verdict}`;
};

const drainPulseOf = (room: ControlRoom): string => {
  const { recurring } = room;
  const monthly = formatMinor(recurring.monthlyMinor, room.currency);
  const annual = formatMinor(recurring.annualMinor, room.currency);

  return `${monthly}/mo · ${annual}/yr across ${recurring.activeCount} active`;
};

const moverPulseOf = (room: ControlRoom): string => {
  const [top] = room.topSpendMovers;

  if (top === undefined) {
    return "no category above its 3-month pace";
  }

  const delta = formatMinor(top.deltaMinor, room.currency);

  return `top mover ${top.categoryName} +${delta}`;
};

const pulseRow = <Msg>(h: Html.H<Msg>, label: string, text: string) =>
  h.li
    .key(label)
    .class(sx(styles.accountRow))
    .children(
      h.span.class(sx(styles.accountName)).children(label),
      h.span.class(sx(pecuniaUiStyles.rowMeta)).children(text)
    );

const actionPulse = <Msg>(h: Html.H<Msg>, room: ControlRoom) =>
  h.li
    .key("Action queue")
    .class(sx(styles.accountRow))
    .children(
      h.span.class(sx(styles.accountName)).children("Action queue"),
      h.span
        .class(sx(pecuniaUiStyles.rowMeta))
        .children(
          h.a
            .attr("href", reviewHref)
            .class(sx(pecuniaUiStyles.headLink, styles.focus))
            .children(`${room.inbox.totalNeedsAction} to review`),
          ` · ${moverPulseOf(room)}`
        )
    );

export const weeklyPulse = <Msg>(h: Html.H<Msg>, room: ControlRoom) =>
  h.div
    .class(sx(pecuniaUiStyles.panel))
    .children(
      h.div
        .class(sx(pecuniaUiStyles.panelHead))
        .children(
          h.h2.class(sx(pecuniaUiStyles.panelTitle)).children("Weekly pulse"),
          h.span
            .class(sx(pecuniaUiStyles.panelMeta))
            .children("Savings posture in five lines")
        ),
      h.div
        .class(sx(pecuniaUiStyles.panelBody))
        .children(
          h.ul
            .class(sx(styles.accountList))
            .children(
              pulseRow(h, "Net worth", worthPulseOf(room)),
              pulseRow(h, "Savings rate", ratePulseOf(room)),
              pulseRow(h, "Burn pace", pacePulseOf(room)),
              pulseRow(h, "Recurring drain", drainPulseOf(room)),
              actionPulse(h, room)
            )
        )
    );

export const inboxBanner = <Msg>(h: Html.H<Msg>, room: ControlRoom) => {
  const { suggestedCount, totalNeedsAction, uncategorizedCount } = room.inbox;

  if (totalNeedsAction === 0) {
    return null;
  }

  return h.div
    .attr("role", "status")
    .class(sx(pecuniaUiStyles.feedback, pecuniaUiStyles.cardHead))
    .children(
      h.span.children(
        `${totalNeedsAction} spend lines need a category: ${uncategorizedCount} uncategorised and ${suggestedCount} AI suggestions to confirm.`
      ),
      h.a
        .attr("href", reviewHref)
        .class(sx(pecuniaUiStyles.headLink, styles.focus))
        .children("Categorise now")
    );
};

const tableHead = <Msg>(h: Html.H<Msg>, label: string, numeric: boolean) =>
  h.th
    .key(label)
    .attr("scope", "col")
    .class(
      sx(pecuniaUiStyles.tableHeader, numeric && pecuniaUiStyles.tableCellRight)
    )
    .children(label);

const numberCell = <Msg>(h: Html.H<Msg>, text: string, minor: number) =>
  h.td
    .class(
      sx(
        pecuniaUiStyles.tableCell,
        pecuniaUiStyles.tableCellRight,
        toneOf(minor)
      )
    )
    .children(text);

const entityRow = <Msg>(
  h: Html.H<Msg>,
  entity: EntityCard,
  currency: string,
  drillInto: (profileId: string) => Msg
) =>
  h.tr
    .key(entity.profileId)
    .children(
      h.td
        .class(sx(pecuniaUiStyles.tableCell))
        .children(
          h.button
            .attr("type", "button")
            .class(sx(pecuniaUiStyles.linkButton, styles.focus))
            .on("click", drillInto(entity.profileId))
            .children(entity.name),
          h.span
            .class(sx(pecuniaUiStyles.rowMeta))
            .children(entity.kind === "business" ? "Business" : "Personal")
        ),
      numberCell(h, formatMinor(entity.cashMinor, currency), 0),
      numberCell(h, formatMinor(entity.investedMinor, currency), 0),
      numberCell(h, formatMinor(entity.spendMinor, currency), 0),
      numberCell(h, formatMinor(entity.incomeMinor, currency), 0),
      numberCell(
        h,
        rateTextOf(entity.savingsRateBps),
        entity.savingsRateBps ?? 0
      )
    );

const entityPanel = <Msg>(
  h: Html.H<Msg>,
  room: ControlRoom,
  drillInto: (profileId: string) => Msg
) =>
  h.div
    .class(sx(pecuniaUiStyles.panel))
    .children(
      h.div
        .class(sx(pecuniaUiStyles.panelHead))
        .children(
          h.h2
            .class(sx(pecuniaUiStyles.panelTitle))
            .children("Entity breakdown"),
          h.span
            .class(sx(pecuniaUiStyles.panelMeta))
            .children(`${room.entities.length} in view`)
        ),
      h.div
        .class(sx(pecuniaUiStyles.panelBody))
        .children(
          h.div
            .class(sx(pecuniaUiStyles.tableWrap))
            .children(
              h.table
                .class(sx(pecuniaUiStyles.table))
                .children(
                  h.thead.children(
                    h.tr.children(
                      tableHead(h, "Entity", false),
                      tableHead(h, "Cash", true),
                      tableHead(h, "Invested", true),
                      tableHead(h, "Spend", true),
                      tableHead(h, "Income", true),
                      tableHead(h, "Saved", true)
                    )
                  ),
                  h.tbody.children(
                    room.entities.map((entity) =>
                      entityRow(h, entity, room.currency, drillInto)
                    )
                  )
                )
            )
        )
    );

const moverRow = <Msg>(
  h: Html.H<Msg>,
  mover: SpendMover,
  room: ControlRoom
) => {
  const owner = room.entities.find(
    (entity) => entity.profileId === mover.profileId
  );

  const current = formatMinor(mover.currentMinor, room.currency);
  const pace = formatMinor(mover.baselineMinor, room.currency);

  const where =
    owner === undefined || room.entities.length < 2 ? "" : ` · ${owner.name}`;

  return h.li
    .key(`${mover.profileId}:${mover.categoryId}`)
    .class(sx(styles.accountRow))
    .children(
      h.span
        .class(sx(styles.accountName))
        .children(
          h.span
            .class(sx(pecuniaUiStyles.rowTitle))
            .children(mover.categoryName),
          h.span
            .class(sx(pecuniaUiStyles.rowMeta))
            .children(`${current} so far vs ${pace} pace${where}`)
        ),
      h.span
        .class(sx(pecuniaUiStyles.pillWarn))
        .children(`+${formatMinor(mover.deltaMinor, room.currency)}`)
    );
};

const leakPanel = <Msg>(h: Html.H<Msg>, room: ControlRoom) => {
  const { recurring } = room;
  const monthly = formatMinor(recurring.monthlyMinor, room.currency);

  return h.div
    .class(sx(pecuniaUiStyles.panel))
    .children(
      h.div
        .class(sx(pecuniaUiStyles.panelHead))
        .children(
          h.h2.class(sx(pecuniaUiStyles.panelTitle)).children("Leak radar"),
          h.span
            .class(sx(pecuniaUiStyles.panelMeta))
            .children("Month to date vs 3-month pace")
        ),
      h.div
        .class(sx(pecuniaUiStyles.panelBody))
        .children(
          room.topSpendMovers.length === 0
            ? h.p
                .class(sx(pecuniaUiStyles.muted))
                .children("No category is above its 3-month pace yet.")
            : h.ul
                .class(sx(styles.accountList))
                .children(
                  room.topSpendMovers.map((mover) => moverRow(h, mover, room))
                ),
          h.div
            .class(sx(pecuniaUiStyles.subsection, pecuniaUiStyles.cardHead))
            .children(
              h.span
                .class(sx(pecuniaUiStyles.muted))
                .children(
                  `${recurring.activeCount} active subscriptions · ${monthly}/mo`
                ),
              h.a
                .attr("href", subscriptionsHref)
                .class(sx(pecuniaUiStyles.headLink, styles.focus))
                .children("Cancel leaks")
            )
        )
    );
};

export const controlRoomGrid = <Msg>(
  h: Html.H<Msg>,
  room: ControlRoom,
  drillInto: (profileId: string) => Msg
) =>
  h.div
    .class(sx(pecuniaUiStyles.splitBot))
    .children(entityPanel(h, room, drillInto), leakPanel(h, room));

const watchdogPill = <Msg>(h: Html.H<Msg>, status: WatchdogSeverity) => {
  if (status === "alert") {
    return h.span.class(sx(pecuniaUiStyles.pillAlert)).children("Alert");
  }

  if (status === "warning") {
    return h.span.class(sx(pecuniaUiStyles.pillWarn)).children("Warning");
  }

  return h.span.class(sx(pecuniaUiStyles.pillOk)).children("OK");
};

const vatWatchdogRow = <Msg>(h: Html.H<Msg>, room: ControlRoom) => {
  const { vatThreshold } = room.watchdogs;

  const rolling = formatMinor(
    vatThreshold.rolling12mIncomeMinor,
    vatThreshold.currency
  );

  const limit = formatMinor(vatThreshold.thresholdMinor, vatThreshold.currency);

  return h.li
    .key("vat-threshold")
    .class(sx(styles.accountRow))
    .children(
      h.span
        .class(sx(styles.accountName))
        .children(
          h.span
            .class(sx(pecuniaUiStyles.rowTitle))
            .children("UK VAT threshold (rolling 12m)"),
          h.span
            .class(sx(pecuniaUiStyles.rowMeta))
            .children(
              `${rolling} of ${limit} (${vatThreshold.percentOfThreshold}%)`
            )
        ),
      watchdogPill(h, vatThreshold.status)
    );
};

const missingInvoicesRow = <Msg>(h: Html.H<Msg>, room: ControlRoom) => {
  const { missingInvoices } = room.watchdogs;

  return h.li
    .key("missing-invoices")
    .class(sx(styles.accountRow))
    .children(
      h.span
        .class(sx(styles.accountName))
        .children(
          h.span
            .class(sx(pecuniaUiStyles.rowTitle))
            .children("Missing invoices"),
          h.span
            .class(sx(pecuniaUiStyles.rowMeta))
            .children(
              `${missingInvoices.currentMonthCount} this month · ${missingInvoices.last90DaysCount} in last 90d · `,
              h.a
                .attr("href", invoicesHref)
                .class(sx(pecuniaUiStyles.headLink, styles.focus))
                .children("Open invoice vault")
            )
        ),
      watchdogPill(h, missingInvoices.status)
    );
};

const cancelledRebillsRow = <Msg>(h: Html.H<Msg>, room: ControlRoom) => {
  const { cancelledRebills } = room.watchdogs;
  const latest = cancelledRebills.at(0);

  if (latest === undefined) {
    return h.li
      .key("cancelled-rebills")
      .class(sx(styles.accountRow))
      .children(
        h.span
          .class(sx(styles.accountName))
          .children(
            h.span
              .class(sx(pecuniaUiStyles.rowTitle))
              .children("Cancelled subscription re-bills"),
            h.span.class(sx(pecuniaUiStyles.rowMeta)).children("All clear")
          ),
        watchdogPill(h, "ok")
      );
  }

  const amount = formatMinor(latest.amountMinor, latest.currency);

  return h.li
    .key("cancelled-rebills")
    .class(sx(styles.accountRow))
    .children(
      h.span
        .class(sx(styles.accountName))
        .children(
          h.span
            .class(sx(pecuniaUiStyles.rowTitle))
            .children("Cancelled subscription re-bills"),
          h.span
            .class(sx(pecuniaUiStyles.rowMeta))
            .children(
              `${cancelledRebills.length} detected · ${latest.merchant} ${amount} on ${latest.occurredOn} · `,
              h.a
                .attr("href", subscriptionsHref)
                .class(sx(pecuniaUiStyles.headLink, styles.focus))
                .children("Review subscriptions")
            )
        ),
      watchdogPill(h, "alert")
    );
};

const bankFeedsRow = <Msg>(h: Html.H<Msg>, room: ControlRoom) => {
  const { bankFeeds } = room.watchdogs;

  const feedSummary =
    bankFeeds.staleCount === 0
      ? "All feeds fresh"
      : `${bankFeeds.staleCount} stale bank feed${bankFeeds.staleCount === 1 ? "" : "s"} (>7d)`;

  const filingSummary =
    bankFeeds.nextObligationDueOn === null
      ? ""
      : ` · Next filing due ${bankFeeds.nextObligationDueOn} (${bankFeeds.upcomingObligationsCount} open)`;

  return h.li
    .key("bank-feeds")
    .class(sx(styles.accountRow))
    .children(
      h.span
        .class(sx(styles.accountName))
        .children(
          h.span
            .class(sx(pecuniaUiStyles.rowTitle))
            .children("Bank feeds & filing deadlines"),
          h.span
            .class(sx(pecuniaUiStyles.rowMeta))
            .children(`${feedSummary}${filingSummary}`)
        ),
      watchdogPill(h, bankFeeds.status)
    );
};

export const complianceWatchdogs = <Msg>(h: Html.H<Msg>, room: ControlRoom) =>
  h.div
    .class(sx(pecuniaUiStyles.panel))
    .children(
      h.div
        .class(sx(pecuniaUiStyles.panelHead))
        .children(
          h.h2
            .class(sx(pecuniaUiStyles.panelTitle))
            .children("Compliance watchdogs"),
          h.span
            .class(sx(pecuniaUiStyles.panelMeta))
            .children("VAT threshold, invoices, re-bills & feeds")
        ),
      h.div
        .class(sx(pecuniaUiStyles.panelBody))
        .children(
          h.ul
            .class(sx(styles.accountList))
            .children(
              vatWatchdogRow(h, room),
              missingInvoicesRow(h, room),
              cancelledRebillsRow(h, room),
              bankFeedsRow(h, room)
            )
        )
    );
