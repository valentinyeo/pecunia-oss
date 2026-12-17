import { Command, Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  AllocateTaxPaymentCommand,
  CreateManualTaxObligationCommand,
  DeleteManualTaxObligationCommand,
  DeleteTaxAllocationCommand,
  ReadTaxOverviewQuery,
  SyncFreeAgentTaxCommand,
  TaxObligationKindSchema,
} from "../../client/pecunia-ui/queries.js";
import type {
  HmrcPaymentViewType,
  TaxObligationViewType,
} from "../../client/pecunia-ui/queries.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor, minorDigitsOf } from "../pecunia/money-format.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";
import { TxIdBadge } from "./tx-id-badge.js";

interface Choice {
  readonly id: string;
  readonly label: string;
}

const kindChoices: readonly Choice[] = [
  { id: "SelfAssessment", label: "Self Assessment" },
  { id: "CorporationTax", label: "Corporation Tax" },
  { id: "VAT", label: "VAT" },
  { id: "PAYE", label: "PAYE" },
  { id: "Other", label: "Other" },
];

const currencyChoices: readonly Choice[] = [
  { id: "GBP", label: "GBP" },
  { id: "EUR", label: "EUR" },
  { id: "USD", label: "USD" },
];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

const AMOUNT_PATTERN = /^\d+(?:\.\d+)?$/u;

const kindLabelOf = (kind: string): string =>
  kindChoices.find((choice) => choice.id === kind)?.label ?? kind;

const statusPill = (
  h: TaxHtml,
  status: TaxObligationViewType["effectiveStatus"]
) => {
  if (status === "paid") {
    return h.span.class(sx(pecuniaUiStyles.pillOk)).children("Paid");
  }

  if (status === "partial") {
    return h.span
      .class(sx(pecuniaUiStyles.pillInfo))
      .children("Partially paid");
  }

  if (status === "written_off") {
    return h.span.class(sx(pecuniaUiStyles.pillMuted)).children("Written off");
  }

  return h.span.class(sx(pecuniaUiStyles.pillWarn)).children("Due");
};

const parseMajorToMinor = (
  text: string,
  currency: string
): Option.Option<number> => {
  const digits = minorDigitsOf(currency);
  const cleaned = text.trim().replaceAll(",", "");

  if (!AMOUNT_PATTERN.test(cleaned)) {
    return Option.none();
  }

  const [whole = "0", fraction = ""] = cleaned.split(".");

  if (fraction.length > digits) {
    return Option.none();
  }

  const minor = Number(`${whole}${fraction.padEnd(digits, "0")}`);

  return Number.isSafeInteger(minor) && minor > 0
    ? Option.some(minor)
    : Option.none();
};

const formatMajor = (minor: number, currency: string): string => {
  const digits = minorDigitsOf(currency);
  const scale = 10 ** digits;
  const whole = Math.trunc(minor / scale);

  return digits === 0
    ? String(whole)
    : `${whole}.${String(minor % scale).padStart(digits, "0")}`;
};

const byDueOn = (left: TaxObligationViewType, right: TaxObligationViewType) =>
  left.dueOn.localeCompare(right.dueOn);

const decodeKind = Schema.decodeUnknownOption(TaxObligationKindSchema);

const AllocationDraftSchema = Schema.Struct({
  amount: Schema.NullOr(Schema.String),
  obligationId: Schema.String,
});

export const TaxMessage = UiSchema.TaggedEnum({
  ChangedAmount: { value: Schema.String },
  ChangedCurrency: { value: Schema.String },
  ChangedDraftAmount: { transactionId: Schema.String, value: Schema.String },
  ChangedDraftObligation: {
    transactionId: Schema.String,
    value: Schema.String,
  },
  ChangedDueOn: { value: Schema.String },
  ChangedKind: { value: Schema.String },
  ChangedLabel: { value: Schema.String },
  ChangedPeriodEnd: { value: Schema.String },
  ClickedAllocate: {
    amount: Schema.String,
    currency: Schema.String,
    obligationId: Schema.String,
    transactionId: Schema.String,
  },
  ClickedDeleteObligation: { obligationId: Schema.String },
  ClickedSync: {},
  ClickedToggleForm: {},
  ClickedUnlink: { allocationId: Schema.String },
  Failed: { message: Schema.String },
  Succeeded: { message: Schema.String },
  SubmittedObligation: {},
});

const TaxModel = Schema.Struct({
  amount: Schema.String,
  currency: Schema.String,
  drafts: Schema.Record(Schema.String, AllocationDraftSchema),
  dueOn: Schema.String,
  failed: Schema.Boolean,
  feedback: Schema.NullOr(Schema.String),
  formOpen: Schema.Boolean,
  kind: TaxObligationKindSchema,
  label: Schema.String,
  periodEndsOn: Schema.String,
});

type TaxHtml = Html.H<typeof TaxMessage.Type>;

const choiceOptions = (h: TaxHtml, choices: readonly Choice[]) =>
  choices.map((choice) =>
    h.option.key(choice.id).attr("value", choice.id).children(choice.label)
  );

const kpiCard = (h: TaxHtml, label: string, value: string, note: string) =>
  h.li
    .key(label)
    .class(sx(pecuniaUiStyles.kpi))
    .children(
      h.span.class(sx(styles.cardLabel)).children(label),
      h.p
        .class(sx(styles.cardValue, pecuniaUiStyles.kpiValue))
        .children(value),
      h.p.class(sx(pecuniaUiStyles.figureNote)).children(note)
    );

const headerCell = (h: TaxHtml, label: string, right: boolean) => {
  const align = right && pecuniaUiStyles.tableCellRight;

  return h.th.class(sx(pecuniaUiStyles.tableHeader, align)).children(label);
};

const textCell = (h: TaxHtml, value: string, right: boolean) => {
  const align = right && pecuniaUiStyles.tableCellRight;

  return h.td.class(sx(pecuniaUiStyles.tableCell, align)).children(value);
};

const labelSpan = (h: TaxHtml, text: string) =>
  h.span.class(sx(pecuniaUiStyles.fieldLabel)).children(text);

const allocationChip = (
  h: TaxHtml,
  allocation: TaxObligationViewType["allocations"][number]
) => {
  const badge = TxIdBadge(h, {
    key: `txid:tax:obl:${allocation.id}`,
    props: { transactionId: allocation.transactionId },
  });

  const amountText = formatMinor(
    allocation.allocatedMinor,
    allocation.allocatedCurrency
  );

  const unlink = h.button
    .attr("type", "button")
    .attr("aria-label", `Remove allocation of ${amountText}`)
    .class(sx(pecuniaUiStyles.linkButton, styles.focus))
    .on("click", TaxMessage.ClickedUnlink({ allocationId: allocation.id }))
    .children("Remove");

  return h.li
    .key(allocation.id)
    .class(sx(pecuniaUiStyles.actionRow))
    .children(badge, h.span.children(amountText), unlink);
};

const obligationRow = (h: TaxHtml, obligation: TaxObligationViewType) => {
  const currency = obligation.amountCurrency;

  const kindBadge = h.span
    .class(sx(pecuniaUiStyles.badge))
    .children(kindLabelOf(obligation.kind));

  const chips = h.ul
    .class(sx(pecuniaUiStyles.stack))
    .children(obligation.allocations.map((item) => allocationChip(h, item)));

  const nameCell = h.td
    .class(sx(pecuniaUiStyles.tableCell))
    .children(
      h.div
        .class(sx(pecuniaUiStyles.actionRow))
        .children(kindBadge, h.span.children(obligation.label)),
      obligation.allocations.length === 0 ? null : chips
    );

  const statusCell = h.td
    .class(sx(pecuniaUiStyles.tableCell))
    .children(statusPill(h, obligation.effectiveStatus));

  const deleteButton = h.button
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.button))
    .on(
      "click",
      TaxMessage.ClickedDeleteObligation({ obligationId: obligation.id })
    )
    .children("Delete");

  const actionCell = h.td
    .class(sx(pecuniaUiStyles.tableCell))
    .children(obligation.booksStatus === "manual" ? deleteButton : null);

  return h.tr
    .key(obligation.id)
    .children(
      nameCell,
      textCell(h, formatDay(obligation.periodEndsOn), false),
      textCell(h, formatDay(obligation.dueOn), false),
      textCell(h, formatMinor(obligation.grossMinor, currency), true),
      textCell(h, formatMinor(obligation.paidMinor, currency), true),
      textCell(h, formatMinor(obligation.remainingMinor, currency), true),
      statusCell,
      actionCell
    );
};

const obligationsPanel = (
  h: TaxHtml,
  obligations: readonly TaxObligationViewType[]
) => {
  const sorted = obligations.toSorted(byDueOn);

  const emptyRow = h.tr.children(
    h.td
      .attr("colspan", "8")
      .class(sx(pecuniaUiStyles.tableCell))
      .children(
        "No tax obligations recorded yet. Sync FreeAgent or add one manually."
      )
  );

  const bodyRows =
    sorted.length === 0 ? emptyRow : sorted.map((row) => obligationRow(h, row));

  const head = h.thead.children(
    h.tr.children(
      headerCell(h, "Obligation", false),
      headerCell(h, "Period end", false),
      headerCell(h, "Due date", false),
      headerCell(h, "Gross", true),
      headerCell(h, "Paid", true),
      headerCell(h, "Remaining", true),
      headerCell(h, "Status", false),
      headerCell(h, "Actions", false)
    )
  );

  const table = h.table
    .class(sx(pecuniaUiStyles.table))
    .children(head, h.tbody.children(bodyRows));

  const wrap = h.div.class(sx(pecuniaUiStyles.tableWrap)).children(table);

  return h.section
    .attr("aria-label", "Tax obligations list")
    .class(sx(pecuniaUiStyles.stack))
    .children(
      h.h2.class(sx(styles.sectionTitle)).children("Tax obligations"),
      h.div.class(sx(pecuniaUiStyles.tableCard)).children(wrap)
    );
};

const allocateControls = (
  h: TaxHtml,
  payment: HmrcPaymentViewType,
  open: readonly TaxObligationViewType[],
  draft: typeof AllocationDraftSchema.Type | undefined
) => {
  const target =
    open.find((item) => item.id === draft?.obligationId) ?? open[0];

  if (target === undefined || payment.unallocatedMinor <= 0) {
    return null;
  }

  const currency = payment.sourceCurrency;

  const defaultAmount = formatMajor(
    Math.min(payment.unallocatedMinor, target.remainingMinor),
    currency
  );

  const amountText = draft?.amount ?? defaultAmount;

  const options = open.map((item) =>
    h.option
      .key(item.id)
      .attr("value", item.id)
      .children(
        `${item.label} · due ${formatDay(item.dueOn)} · ${formatMinor(item.remainingMinor, item.amountCurrency)} left`
      )
  );

  const select = h.select
    .attr("aria-label", "Obligation to allocate to")
    .class(sx(pecuniaUiStyles.input))
    .value(target.id)
    .on("change", ({ value }) =>
      TaxMessage.ChangedDraftObligation({
        transactionId: payment.id,
        value,
      })
    )
    .children(options);

  const input = h.input
    .attr("type", "text")
    .attr("inputmode", "decimal")
    .attr("aria-label", "Amount to allocate")
    .class(sx(pecuniaUiStyles.input))
    .value(amountText)
    .on("input", ({ value }) =>
      TaxMessage.ChangedDraftAmount({ transactionId: payment.id, value })
    );

  const button = h.button
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary))
    .on(
      "click",
      TaxMessage.ClickedAllocate({
        amount: amountText,
        currency,
        obligationId: target.id,
        transactionId: payment.id,
      })
    )
    .children("Allocate");

  return h.div
    .class(sx(pecuniaUiStyles.actionRow))
    .children(select, input, button);
};

const paymentRow = (
  h: TaxHtml,
  payment: HmrcPaymentViewType,
  open: readonly TaxObligationViewType[],
  draft: typeof AllocationDraftSchema.Type | undefined
) => {
  const currency = payment.sourceCurrency;

  const sameCurrencyOpen = open
    .filter((item) => item.amountCurrency === currency)
    .toSorted(byDueOn);

  const badge = TxIdBadge(h, {
    key: `txid:tax:${payment.id}`,
    props: { transactionId: payment.id },
  });

  const allocationChips = payment.allocations.map((item) =>
    h.li
      .key(item.id)
      .children(
        `${item.obligationLabel} · ${formatMinor(item.allocatedMinor, item.allocatedCurrency)}`
      )
  );

  const unallocatedText = `${formatMinor(payment.unallocatedMinor, currency)} unallocated`;

  const remainderPill =
    payment.unallocatedMinor > 0
      ? h.span.class(sx(pecuniaUiStyles.pillWarn)).children(unallocatedText)
      : h.span.class(sx(pecuniaUiStyles.pillOk)).children("Fully allocated");

  const statusCell = h.td
    .class(sx(pecuniaUiStyles.tableCell))
    .children(
      payment.allocations.length === 0
        ? null
        : h.ul.class(sx(pecuniaUiStyles.stack)).children(allocationChips),
      remainderPill
    );

  return h.tr
    .key(payment.id)
    .children(
      textCell(h, formatDay(payment.valueDate), false),
      h.td
        .class(sx(pecuniaUiStyles.tableCell))
        .children(
          h.div
            .class(sx(pecuniaUiStyles.actionRow))
            .children(h.span.children(payment.merchant), badge)
        ),
      textCell(h, formatMinor(payment.sourceMinor, currency), true),
      statusCell,
      h.td
        .class(sx(pecuniaUiStyles.tableCell))
        .children(allocateControls(h, payment, sameCurrencyOpen, draft))
    );
};

const paymentsPanel = (
  h: TaxHtml,
  payments: readonly HmrcPaymentViewType[],
  obligations: readonly TaxObligationViewType[],
  drafts: Readonly<Record<string, typeof AllocationDraftSchema.Type>>
) => {
  const open = obligations.filter((item) => item.remainingMinor > 0);

  const newestFirst = payments.toSorted((left, right) =>
    right.valueDate.localeCompare(left.valueDate)
  );

  const emptyRow = h.tr.children(
    h.td
      .attr("colspan", "5")
      .class(sx(pecuniaUiStyles.tableCell))
      .children("No HMRC payments found in the bank ledger yet.")
  );

  const bodyRows =
    newestFirst.length === 0
      ? emptyRow
      : newestFirst.map((payment) =>
          paymentRow(h, payment, open, drafts[payment.id])
        );

  const head = h.thead.children(
    h.tr.children(
      headerCell(h, "Date", false),
      headerCell(h, "Payment", false),
      headerCell(h, "Amount", true),
      headerCell(h, "Allocation", false),
      headerCell(h, "Action", false)
    )
  );

  const table = h.table
    .class(sx(pecuniaUiStyles.table))
    .children(head, h.tbody.children(bodyRows));

  const wrap = h.div.class(sx(pecuniaUiStyles.tableWrap)).children(table);

  return h.section
    .attr("aria-label", "HMRC bank payments")
    .class(sx(pecuniaUiStyles.stack))
    .children(
      h.h2.class(sx(styles.sectionTitle)).children("HMRC bank payments"),
      h.div.class(sx(pecuniaUiStyles.tableCard)).children(wrap)
    );
};

export const TaxPage = Html.component({
  message: TaxMessage,
  model: TaxModel,
  name: "TaxPage",
  props: Schema.Struct({ profileId: Schema.String }),
  queries: {
    overview: {
      args: ({ props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId },
      query: ReadTaxOverviewQuery,
    },
  },
}).make({
  head: () => [Head.title("Tax")],
  init: () => ({
    amount: "",
    currency: "GBP",
    drafts: {},
    dueOn: "",
    failed: false,
    feedback: null,
    formOpen: false,
    kind: "SelfAssessment",
    label: "",
    periodEndsOn: "",
  }),
  update: ($, message) =>
    TaxMessage.match(message, {
      ChangedAmount: ({ value }) => $.evolve({ amount: value }),
      ChangedCurrency: ({ value }) => $.evolve({ currency: value }),
      ChangedDraftAmount: ({ transactionId, value }) =>
        $.evolve({
          drafts: {
            ...$.model.drafts,
            [transactionId]: {
              amount: value,
              obligationId: $.model.drafts[transactionId]?.obligationId ?? "",
            },
          },
        }),
      ChangedDraftObligation: ({ transactionId, value }) =>
        $.evolve({
          drafts: {
            ...$.model.drafts,
            [transactionId]: { amount: null, obligationId: value },
          },
        }),
      ChangedDueOn: ({ value }) => $.evolve({ dueOn: value }),
      ChangedKind: ({ value }) =>
        $.evolve({
          kind: Option.getOrElse(decodeKind(value), () => $.model.kind),
        }),
      ChangedLabel: ({ value }) => $.evolve({ label: value }),
      ChangedPeriodEnd: ({ value }) => $.evolve({ periodEndsOn: value }),
      ClickedAllocate: ({ amount, currency, obligationId, transactionId }) => {
        const minor = parseMajorToMinor(amount, currency);

        if (Option.isNone(minor)) {
          return $.evolve({
            failed: true,
            feedback: "Enter a positive amount, for example 3000.00.",
          });
        }

        return $.evolve({ failed: false, feedback: null }).run(
          AllocateTaxPaymentCommand.make({
            allocatedMinor: minor.value,
            obligationId,
            profileId: $.props.profileId,
            transactionId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                TaxMessage.Failed({ message: error.message }),
              onSuccess: (result) =>
                TaxMessage.Succeeded({
                  message: `Allocated ${formatMinor(result.allocatedMinor, currency)}.`,
                }),
            })
          )
        );
      },
      ClickedDeleteObligation: ({ obligationId }) =>
        $.evolve({ failed: false, feedback: null }).run(
          DeleteManualTaxObligationCommand.make({
            obligationId,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                TaxMessage.Failed({ message: error.message }),
              onSuccess: () =>
                TaxMessage.Succeeded({ message: "Obligation deleted." }),
            })
          )
        ),
      ClickedSync: () =>
        $.evolve({ failed: false, feedback: "Syncing FreeAgent…" }).run(
          SyncFreeAgentTaxCommand.make({}).pipe(
            Command.match({
              onFailure: (error) =>
                TaxMessage.Failed({ message: error.message }),
              onSuccess: (result) =>
                TaxMessage.Succeeded({
                  message: `FreeAgent synced: ${result.inserted} new, ${result.updated} updated, ${result.removed} removed, ${result.unchanged} unchanged.`,
                }),
            })
          )
        ),
      ClickedToggleForm: () =>
        $.evolve({
          failed: false,
          feedback: null,
          formOpen: !$.model.formOpen,
        }),
      ClickedUnlink: ({ allocationId }) =>
        $.evolve({ failed: false, feedback: null }).run(
          DeleteTaxAllocationCommand.make({
            allocationId,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                TaxMessage.Failed({ message: error.message }),
              onSuccess: () =>
                TaxMessage.Succeeded({ message: "Allocation removed." }),
            })
          )
        ),
      Failed: ({ message: text }) =>
        $.evolve({ failed: true, feedback: text }),
      SubmittedObligation: () => {
        const label = $.model.label.trim();
        const minor = parseMajorToMinor($.model.amount, $.model.currency);

        if (label.length === 0) {
          return $.evolve({
            failed: true,
            feedback: "Enter a label, for example Corporation Tax FY26.",
          });
        }

        if (
          !DATE_PATTERN.test($.model.periodEndsOn) ||
          !DATE_PATTERN.test($.model.dueOn)
        ) {
          return $.evolve({
            failed: true,
            feedback: "Choose a period end and a due date.",
          });
        }

        if (Option.isNone(minor)) {
          return $.evolve({
            failed: true,
            feedback: "Enter a positive amount, for example 3000.00.",
          });
        }

        return $.evolve({ failed: false, feedback: null }).run(
          CreateManualTaxObligationCommand.make({
            amountCurrency: $.model.currency,
            amountMinor: minor.value,
            dueOn: $.model.dueOn,
            kind: $.model.kind,
            label,
            periodEndsOn: $.model.periodEndsOn,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                TaxMessage.Failed({ message: error.message }),
              onSuccess: () =>
                TaxMessage.Succeeded({ message: `Added ${label}.` }),
            })
          )
        );
      },
      Succeeded: ({ message: text }) =>
        $.evolve({
          amount: "",
          drafts: {},
          failed: false,
          feedback: text,
          formOpen: false,
          label: "",
        }),
    }),
  view: (h, model) => {
    const overview = AsyncResult.isSuccess(h.queries.overview)
      ? h.queries.overview.value
      : null;

    const syncButton = h.button
      .attr("type", "button")
      .class(sx(pecuniaUiStyles.button))
      .on("click", TaxMessage.ClickedSync())
      .children("Sync FreeAgent");

    const addButton = h.button
      .attr("type", "button")
      .attr("aria-expanded", String(model.formOpen))
      .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary))
      .on("click", TaxMessage.ClickedToggleForm())
      .children("+ Add obligation");

    const header = h.div
      .class(sx(pecuniaUiStyles.pageHeader))
      .children(
        h.h1.class(sx(styles.pageTitle)).children("Tax obligations"),
        h.div
          .class(sx(pecuniaUiStyles.actionRow))
          .children(syncButton, addButton)
      );

    const bannerTone = model.failed && pecuniaUiStyles.warning;

    const banner =
      model.feedback === null
        ? null
        : h.p
            .attr("role", model.failed ? "alert" : "status")
            .class(sx(pecuniaUiStyles.feedback, bannerTone))
            .children(model.feedback);

    const kindSelect = h.select
      .class(sx(pecuniaUiStyles.input))
      .value(model.kind)
      .on("change", ({ value }) => TaxMessage.ChangedKind({ value }))
      .children(choiceOptions(h, kindChoices));

    const labelInput = h.input
      .attr("type", "text")
      .attr("placeholder", "Corporation Tax FY26")
      .class(sx(pecuniaUiStyles.input))
      .value(model.label)
      .on("input", ({ value }) => TaxMessage.ChangedLabel({ value }));

    const periodInput = h.input
      .attr("type", "date")
      .class(sx(pecuniaUiStyles.input))
      .value(model.periodEndsOn)
      .on("input", ({ value }) => TaxMessage.ChangedPeriodEnd({ value }));

    const dueInput = h.input
      .attr("type", "date")
      .class(sx(pecuniaUiStyles.input))
      .value(model.dueOn)
      .on("input", ({ value }) => TaxMessage.ChangedDueOn({ value }));

    const amountInput = h.input
      .attr("type", "text")
      .attr("inputmode", "decimal")
      .attr("placeholder", "3000.00")
      .class(sx(pecuniaUiStyles.input))
      .value(model.amount)
      .on("input", ({ value }) => TaxMessage.ChangedAmount({ value }));

    const currencySelect = h.select
      .class(sx(pecuniaUiStyles.input))
      .value(model.currency)
      .on("change", ({ value }) => TaxMessage.ChangedCurrency({ value }))
      .children(choiceOptions(h, currencyChoices));

    const saveButton = h.button
      .attr("type", "submit")
      .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary))
      .children("Save obligation");

    const formGrid = h.div
      .class(sx(pecuniaUiStyles.formGrid))
      .children(
        h.label
          .class(sx(pecuniaUiStyles.field))
          .children(labelSpan(h, "Kind"), kindSelect),
        h.label
          .class(sx(pecuniaUiStyles.field))
          .children(labelSpan(h, "Label"), labelInput),
        h.label
          .class(sx(pecuniaUiStyles.field))
          .children(labelSpan(h, "Period end"), periodInput),
        h.label
          .class(sx(pecuniaUiStyles.field))
          .children(labelSpan(h, "Due date"), dueInput),
        h.label
          .class(sx(pecuniaUiStyles.field))
          .children(labelSpan(h, "Amount"), amountInput),
        h.label
          .class(sx(pecuniaUiStyles.field))
          .children(labelSpan(h, "Currency"), currencySelect)
      );

    const form = model.formOpen
      ? h.form
          .attr("aria-label", "Add obligation")
          .class(sx(styles.card))
          .on("submit", TaxMessage.SubmittedObligation())
          .children(formGrid, saveButton)
      : null;

    const summary = overview?.summary ?? null;

    const kpis =
      summary === null
        ? null
        : h.ul
            .attr("aria-label", "Tax summary")
            .class(sx(styles.cardGrid))
            .children(
              kpiCard(
                h,
                "Remaining tax owed",
                formatMinor(summary.remainingDueMinor, summary.currency),
                `${formatMinor(summary.grossDueMinor, summary.currency)} gross, ${formatMinor(summary.paidTowardObligationsMinor, summary.currency)} paid`
              ),
              kpiCard(
                h,
                "Next deadline",
                summary.nextDueOn === null
                  ? "None due"
                  : formatDay(summary.nextDueOn),
                formatMinor(summary.nextDueAmountMinor, summary.currency)
              ),
              kpiCard(
                h,
                "Paid to HMRC (tax year)",
                formatMinor(
                  summary.totalHmrcPaidThisTaxYearMinor,
                  summary.currency
                ),
                "From the bank ledger"
              ),
              kpiCard(
                h,
                "Unallocated HMRC payments",
                formatMinor(summary.unallocatedHmrcMinor, summary.currency),
                "Ready to allocate to an obligation"
              )
            );

    const body = AsyncResult.match(h.queries.overview, {
      onFailure: ({ cause }) =>
        h.p
          .attr("role", "alert")
          .class(sx(pecuniaUiStyles.feedback))
          .children(`Could not load tax obligations: ${String(cause)}`),
      onInitial: () =>
        h.p
          .class(sx(pecuniaUiStyles.muted))
          .children("Loading tax obligations…"),
      onSuccess: ({ value }) =>
        h.div
          .class(sx(pecuniaUiStyles.stack))
          .children(
            obligationsPanel(h, value.obligations),
            paymentsPanel(
              h,
              value.hmrcPayments,
              value.obligations,
              model.drafts
            )
          ),
    });

    return h.section
      .attr("aria-label", "Tax")
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(header, banner, form, kpis, body);
  },
});
