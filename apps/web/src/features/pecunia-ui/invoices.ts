import { Command, Head, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import type {
  ArchivePlace,
  InvoiceDocument,
  InvoiceStatusRow,
  MatchProposal,
  PaymentInvoiceStatus,
} from "@pecunia/invoices";
import { Match, Option, Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  AttachInvoiceCommand,
  CountInvoiceCoverageQuery,
  ListInvoiceDocumentsQuery,
  ListInvoiceStatusQuery,
  MatchInvoicesQuery,
  ReadArchivePlacesQuery,
  RecordInvoiceExceptionCommand,
  RemoveInvoiceDocumentCommand,
  UploadInvoiceFileCommand,
} from "../../client/pecunia-ui/queries.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor } from "../pecunia/money-format.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";

const InvoiceFilterSchema = Schema.Literals([
  "All",
  "Archived",
  "Excepted",
  "Invoiced",
  "Missing",
  "Unlinked",
]);

type InvoiceFilter = typeof InvoiceFilterSchema.Type;

const filterChoices: readonly {
  readonly id: InvoiceFilter;
  readonly label: string;
}[] = [
  { id: "All", label: "All" },
  { id: "Missing", label: "Missing" },
  { id: "Invoiced", label: "Invoiced" },
  { id: "Archived", label: "Archived" },
  { id: "Excepted", label: "Excepted" },
  { id: "Unlinked", label: "Unlinked PDFs" },
];

const quickExceptionReasons = [
  "Personal expense",
  "Bank fee",
  "No receipt issued",
] as const;

type StatusPillStyle =
  | typeof pecuniaUiStyles.pillInfo
  | typeof pecuniaUiStyles.pillMuted
  | typeof pecuniaUiStyles.pillOk
  | typeof pecuniaUiStyles.pillWarn;

type MissingTone = typeof pecuniaUiStyles.warning | false;

const statusLabelOf = (status: PaymentInvoiceStatus): string =>
  Match.value(status).pipe(
    Match.tagsExhaustive({
      Archived: () => "Archived",
      Excepted: () => "Excepted",
      Invoiced: () => "Invoiced",
      Missing: () => "Missing",
    })
  );

const statusPillStyleOf = (status: PaymentInvoiceStatus): StatusPillStyle =>
  Match.value(status).pipe(
    Match.tagsExhaustive({
      Archived: () => pecuniaUiStyles.pillOk,
      Excepted: () => pecuniaUiStyles.pillMuted,
      Invoiced: () => pecuniaUiStyles.pillInfo,
      Missing: () => pecuniaUiStyles.pillWarn,
    })
  );

const archiveBadgeOf = (
  archive: InvoiceDocument["archive"]
): { readonly label: string; readonly style: StatusPillStyle } =>
  Match.value(archive).pipe(
    Match.tagsExhaustive({
      Archived: () => ({ label: "Archived", style: pecuniaUiStyles.pillOk }),
      Failed: ({ reason }) => ({
        label: `Archive failed: ${reason}`,
        style: pecuniaUiStyles.pillWarn,
      }),
      Reserved: () => ({
        label: "Archive reserved",
        style: pecuniaUiStyles.pillInfo,
      }),
      Unarchived: () => ({
        label: "Stored in R2",
        style: pecuniaUiStyles.pillMuted,
      }),
    })
  );

const fileUrlOf = (documentId: string, download = false): string =>
  `/app/invoices/${encodeURIComponent(documentId)}/file${download ? "?download=1" : ""}`;

const formatKilobytes = (sizeBytes: number): string =>
  `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;

const archiveSummaryOf = (places: readonly ArchivePlace[]): string => {
  const first = places.at(0);

  if (first === undefined) {
    return "Not set";
  }

  return `${first.provider}: ${first.rootRef}`;
};

const matchesPaymentFilter = (
  row: InvoiceStatusRow,
  filter: InvoiceFilter
): boolean => {
  if (filter === "All") {
    return true;
  }

  if (filter === "Archived") {
    return Predicate.isTagged(row.status, "Archived");
  }

  if (filter === "Invoiced") {
    return Predicate.isTagged(row.status, "Invoiced");
  }

  if (filter === "Missing") {
    return Predicate.isTagged(row.status, "Missing");
  }

  if (filter === "Excepted") {
    return Predicate.isTagged(row.status, "Excepted");
  }

  return false;
};

const attachedDocumentsFor = (
  row: InvoiceStatusRow,
  documentsById: ReadonlyMap<string, InvoiceDocument>
): readonly InvoiceDocument[] =>
  Match.value(row.status).pipe(
    Match.tagsExhaustive({
      Archived: ({ documents }) =>
        documents.flatMap((id) => {
          const found = documentsById.get(id);

          return found === undefined ? [] : [found];
        }),
      Excepted: () => [],
      Invoiced: ({ documents }) =>
        documents.flatMap((id) => {
          const found = documentsById.get(id);

          return found === undefined ? [] : [found];
        }),
      Missing: () => [],
    })
  );

const filterPaymentRows = (
  rows: readonly InvoiceStatusRow[],
  filter: InvoiceFilter,
  search: string,
  documentsById: ReadonlyMap<string, InvoiceDocument>
): readonly InvoiceStatusRow[] => {
  const needle = search.trim().toLowerCase();

  return rows.filter((row) => {
    if (!matchesPaymentFilter(row, filter)) {
      return false;
    }

    if (needle.length === 0) {
      return true;
    }

    if (row.merchant.toLowerCase().includes(needle)) {
      return true;
    }

    return attachedDocumentsFor(row, documentsById).some((doc) =>
      doc.originalFilename.toLowerCase().includes(needle)
    );
  });
};

const filterUnlinkedDocuments = (
  documents: readonly InvoiceDocument[],
  search: string
): readonly InvoiceDocument[] => {
  const needle = search.trim().toLowerCase();

  return documents.filter((doc) => {
    if (Option.isSome(doc.transactionId)) {
      return false;
    }

    if (needle.length === 0) {
      return true;
    }

    return doc.originalFilename.toLowerCase().includes(needle);
  });
};

const visibleIdsFrom = (
  rows: readonly InvoiceStatusRow[],
  documents: readonly InvoiceDocument[],
  filter: InvoiceFilter,
  search: string
): readonly string[] => {
  if (filter === "Unlinked") {
    return filterUnlinkedDocuments(documents, search).map((doc) => doc.id);
  }

  const documentsById = new Map(documents.map((doc) => [doc.id, doc] as const));

  return filterPaymentRows(rows, filter, search, documentsById).map(
    (row) => row.transactionId
  );
};

const nextSelectedId = (
  ids: readonly string[],
  currentId: string | null,
  delta: -1 | 1
): string | null => {
  if (ids.length === 0) {
    return null;
  }

  const currentIndex = currentId === null ? -1 : ids.indexOf(currentId);

  if (currentIndex === -1) {
    return ids[0] ?? null;
  }

  const targetIndex = Math.min(
    ids.length - 1,
    Math.max(0, currentIndex + delta)
  );

  return ids[targetIndex] ?? null;
};

export const InvoicesMessage = UiSchema.TaggedEnum({
  ChangedAttachDocPick: { value: Schema.String },
  ChangedAttachPaymentPick: { value: Schema.String },
  ChangedMonth: { value: Schema.String },
  ChangedUploadDate: { value: Schema.String },
  ChangedUploadTarget: { value: Schema.String },
  ClickedAttach: { documentId: Schema.String, transactionId: Schema.String },
  ClickedFilter: { filter: InvoiceFilterSchema },
  ClickedQuickReason: { reason: Schema.String },
  ClickedRemoveDocument: {
    documentId: Schema.String,
    filename: Schema.String,
  },
  ClickedSelectDocumentTab: { documentId: Schema.String },
  ClickedSelectRow: { id: Schema.String },
  ClickedToggleUpload: {},
  FailedAction: { message: Schema.String },
  PressedNext: {},
  PressedPrevious: {},
  SelectedUploadFile: {
    documentDate: Schema.String,
    file: Schema.instanceOf(File),
    transactionId: Schema.NullOr(Schema.String),
  },
  SubmittedException: { transactionId: Schema.String },
  SucceededAttach: { filename: Schema.String },
  SucceededException: {},
  SucceededRemove: { filename: Schema.String },
  SucceededUpload: { filename: Schema.String, status: Schema.String },
  UpdatedExceptionDraft: { value: Schema.String },
  UpdatedSearch: { value: Schema.String },
});

type InvoicesHtml = Html.H<typeof InvoicesMessage.Type>;

interface DocumentViewerInput {
  readonly attachPaymentPick: string;
  readonly document: InvoiceDocument;
  readonly h: InvoicesHtml;
  readonly missingRows: readonly InvoiceStatusRow[];
  readonly proposals: readonly MatchProposal[];
}

const renderDocumentViewer = ({
  attachPaymentPick,
  document,
  h,
  missingRows,
  proposals,
}: DocumentViewerInput) => {
  const archiveBadge = archiveBadgeOf(document.archive);
  const isUnlinked = Option.isNone(document.transactionId);

  const proposal = isUnlinked
    ? proposals.find((item) => item.documentId === document.id)
    : undefined;

  const proposedRow =
    proposal === undefined
      ? undefined
      : missingRows.find((row) => row.transactionId === proposal.transactionId);

  const chosenPaymentId =
    attachPaymentPick.length > 0 &&
    missingRows.some((row) => row.transactionId === attachPaymentPick)
      ? attachPaymentPick
      : (missingRows[0]?.transactionId ?? "");

  const amountText = document.amount.pipe(
    Option.map((amount) => formatMinor(amount.minor, amount.currency)),
    Option.getOrElse(() => "No amount stored")
  );

  return h.div.class(sx(pecuniaUiStyles.stackCol)).children(
    h.div.class(sx(pecuniaUiStyles.panelHead)).children(
      h.div.children(
        h.h2
          .class(sx(pecuniaUiStyles.panelTitle))
          .children(document.originalFilename),
        h.span
          .class(sx(pecuniaUiStyles.rowMeta))
          .children(
            `${formatDay(document.documentDate)} · ${formatKilobytes(document.sizeBytes)} · ${amountText}`
          )
      ),
      h.div.class(sx(pecuniaUiStyles.actionRow)).children(
        h.span.class(sx(archiveBadge.style)).children(archiveBadge.label),
        h.a
          .attr("href", fileUrlOf(document.id))
          .attr("rel", "noopener noreferrer")
          .attr("target", "_blank")
          .class(sx(pecuniaUiStyles.headLink))
          .children("Open PDF"),
        h.a
          .attr("href", fileUrlOf(document.id, true))
          .class(sx(pecuniaUiStyles.headLink))
          .children("Download"),
        h.button
          .attr("type", "button")
          .class(sx(pecuniaUiStyles.button))
          .on(
            "click",
            InvoicesMessage.ClickedRemoveDocument({
              documentId: document.id,
              filename: document.originalFilename,
            })
          )
          .children("Remove")
      )
    ),
    isUnlinked
      ? h.div
          .class(sx(pecuniaUiStyles.panelBody, pecuniaUiStyles.stackCol))
          .children(
            proposal !== undefined && proposedRow !== undefined
              ? h.div.class(sx(pecuniaUiStyles.actionRow)).children(
                  h.span
                    .class(sx(pecuniaUiStyles.pillInfo))
                    .children("Suggested match"),
                  h.button
                    .attr("type", "button")
                    .class(
                      sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary)
                    )
                    .on(
                      "click",
                      InvoicesMessage.ClickedAttach({
                        documentId: document.id,
                        transactionId: proposedRow.transactionId,
                      })
                    )
                    .children(
                      `Attach to ${proposedRow.merchant} (${formatDay(proposedRow.paidOn)})`
                    )
                )
              : null,
            missingRows.length > 0
              ? h.div.class(sx(pecuniaUiStyles.actionRow)).children(
                  h.select
                    .attr("aria-label", "Choose payment to attach")
                    .class(sx(pecuniaUiStyles.profileSelect))
                    .value(chosenPaymentId)
                    .on("change", ({ value }) =>
                      InvoicesMessage.ChangedAttachPaymentPick({ value })
                    )
                    .children(
                      missingRows.map((row) =>
                        h.option
                          .key(row.transactionId)
                          .attr("value", row.transactionId)
                          .children(
                            `${row.merchant} · ${formatDay(row.paidOn)} · ${formatMinor(row.amount.minor, row.amount.currency)}`
                          )
                      )
                    ),
                  h.button
                    .attr("type", "button")
                    .class(sx(pecuniaUiStyles.button))
                    .on(
                      "click",
                      InvoicesMessage.ClickedAttach({
                        documentId: document.id,
                        transactionId: chosenPaymentId,
                      })
                    )
                    .children("Attach")
                )
              : h.p
                  .class(sx(pecuniaUiStyles.muted))
                  .children("No missing outgoing payments waiting for a PDF.")
          )
      : null,
    h.div
      .class(sx(pecuniaUiStyles.panelBody))
      .children(
        h.iframe
          .attr("src", fileUrlOf(document.id))
          .attr("title", document.originalFilename)
          .class(sx(pecuniaUiStyles.pdfFrame))
      )
  );
};

interface ExceptionFormInput {
  readonly exceptionDraft: string;
  readonly h: InvoicesHtml;
  readonly heading: string;
  readonly transactionId: string;
}

const renderExceptionForm = ({
  exceptionDraft,
  h,
  heading,
  transactionId,
}: ExceptionFormInput) =>
  h.form
    .class(sx(pecuniaUiStyles.subsection, pecuniaUiStyles.stackCol))
    .on("submit", InvoicesMessage.SubmittedException({ transactionId }))
    .children(
      h.h3.class(sx(pecuniaUiStyles.panelTitle)).children(heading),
      h.div
        .class(sx(pecuniaUiStyles.actionRow))
        .children(
          quickExceptionReasons.map((reason) =>
            h.button
              .key(reason)
              .attr("type", "button")
              .class(sx(pecuniaUiStyles.button))
              .on("click", InvoicesMessage.ClickedQuickReason({ reason }))
              .children(reason)
          )
        ),
      h.label.class(sx(pecuniaUiStyles.field)).children(
        h.span
          .class(sx(pecuniaUiStyles.fieldLabel))
          .children("Exception reason"),
        h.input
          .attr("placeholder", "Why does this payment have no invoice?")
          .attr("type", "text")
          .class(sx(pecuniaUiStyles.input))
          .value(exceptionDraft)
          .on("input", ({ value }) =>
            InvoicesMessage.UpdatedExceptionDraft({ value })
          )
      ),
      h.div
        .class(sx(pecuniaUiStyles.actionRow))
        .children(
          h.button
            .attr("type", "submit")
            .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary))
            .children("Save exception")
        )
    );

const renderUploadForPayment = (h: InvoicesHtml, row: InvoiceStatusRow) =>
  h.div
    .class(sx(pecuniaUiStyles.subsection, pecuniaUiStyles.stackCol))
    .children(
      h.h3.class(sx(pecuniaUiStyles.panelTitle)).children("Upload PDF"),
      h.label.class(sx(pecuniaUiStyles.field)).children(
        h.span
          .class(sx(pecuniaUiStyles.fieldLabel))
          .children("Choose a PDF to store and link to this payment"),
        h.input
          .attr("accept", "application/pdf")
          .attr("aria-label", "Upload PDF for payment")
          .attr("type", "file")
          .class(sx(pecuniaUiStyles.input))
          .on("change", ({ files }) => {
            const [file] = files;

            return file === undefined
              ? undefined
              : InvoicesMessage.SelectedUploadFile({
                  documentDate: row.paidOn,
                  file,
                  transactionId: row.transactionId,
                });
          })
      )
    );

interface MissingPaneInput {
  readonly attachDocPick: string;
  readonly exceptionDraft: string;
  readonly h: InvoicesHtml;
  readonly proposals: readonly MatchProposal[];
  readonly row: InvoiceStatusRow;
  readonly unlinkedDocs: readonly InvoiceDocument[];
}

const renderMissingOrExceptedPane = ({
  attachDocPick,
  exceptionDraft,
  h,
  proposals,
  row,
  unlinkedDocs,
}: MissingPaneInput) => {
  const proposal = proposals.find(
    (item) => item.transactionId === row.transactionId
  );

  const proposedDoc =
    proposal === undefined
      ? undefined
      : unlinkedDocs.find((doc) => doc.id === proposal.documentId);

  const chosenDocId =
    attachDocPick.length > 0 &&
    unlinkedDocs.some((doc) => doc.id === attachDocPick)
      ? attachDocPick
      : (unlinkedDocs[0]?.id ?? "");

  const exceptedReason = Predicate.isTagged(row.status, "Excepted")
    ? row.status.reason
    : null;

  return h.div.class(sx(pecuniaUiStyles.stackCol)).children(
    h.div
      .class(sx(pecuniaUiStyles.panelHead))
      .children(
        h.div.children(
          h.h2.class(sx(pecuniaUiStyles.panelTitle)).children(row.merchant),
          h.span
            .class(sx(pecuniaUiStyles.rowMeta))
            .children(
              `${formatDay(row.paidOn)} · ${formatMinor(row.amount.minor, row.amount.currency)}`
            )
        ),
        h.span
          .class(sx(statusPillStyleOf(row.status)))
          .children(statusLabelOf(row.status))
      ),
    h.div
      .class(sx(pecuniaUiStyles.panelBody, pecuniaUiStyles.stackCol))
      .children(
        exceptedReason === null
          ? null
          : h.p
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Recorded exception: ${exceptedReason}`),
        proposedDoc === undefined
          ? null
          : h.div.class(sx(pecuniaUiStyles.stackCol)).children(
              h.div.class(sx(pecuniaUiStyles.actionRow)).children(
                h.span
                  .class(sx(pecuniaUiStyles.pillInfo))
                  .children("Suggested PDF match"),
                h.span
                  .class(sx(pecuniaUiStyles.rowMeta))
                  .children(proposedDoc.originalFilename),
                h.button
                  .attr("type", "button")
                  .class(
                    sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary)
                  )
                  .on(
                    "click",
                    InvoicesMessage.ClickedAttach({
                      documentId: proposedDoc.id,
                      transactionId: row.transactionId,
                    })
                  )
                  .children("Attach suggested PDF")
              ),
              h.iframe
                .attr("src", fileUrlOf(proposedDoc.id))
                .attr("title", proposedDoc.originalFilename)
                .class(sx(pecuniaUiStyles.pdfFrame))
            ),
        unlinkedDocs.length > 0
          ? h.div
              .class(sx(pecuniaUiStyles.subsection, pecuniaUiStyles.stackCol))
              .children(
                h.h3
                  .class(sx(pecuniaUiStyles.panelTitle))
                  .children("Attach an unlinked PDF"),
                h.div.class(sx(pecuniaUiStyles.actionRow)).children(
                  h.select
                    .attr("aria-label", "Attach unlinked PDF")
                    .class(sx(pecuniaUiStyles.profileSelect))
                    .value(chosenDocId)
                    .on("change", ({ value }) =>
                      InvoicesMessage.ChangedAttachDocPick({ value })
                    )
                    .children(
                      unlinkedDocs.map((doc) =>
                        h.option
                          .key(doc.id)
                          .attr("value", doc.id)
                          .children(
                            `${doc.originalFilename} (${formatDay(doc.documentDate)})`
                          )
                      )
                    ),
                  h.button
                    .attr("type", "button")
                    .class(sx(pecuniaUiStyles.button))
                    .on(
                      "click",
                      InvoicesMessage.ClickedAttach({
                        documentId: chosenDocId,
                        transactionId: row.transactionId,
                      })
                    )
                    .children("Attach")
                )
              )
          : null,
        renderUploadForPayment(h, row),
        renderExceptionForm({
          exceptionDraft,
          h,
          heading:
            exceptedReason === null ? "Mark exception" : "Update exception",
          transactionId: row.transactionId,
        })
      )
  );
};

interface LeftPaneInput {
  readonly activeRow: InvoiceStatusRow | undefined;
  readonly activeUnlinkedDoc: InvoiceDocument | undefined;
  readonly filter: InvoiceFilter;
  readonly filteredPayments: readonly InvoiceStatusRow[];
  readonly filteredUnlinked: readonly InvoiceDocument[];
  readonly h: InvoicesHtml;
}

const renderLeftPane = ({
  activeRow,
  activeUnlinkedDoc,
  filter,
  filteredPayments,
  filteredUnlinked,
  h,
}: LeftPaneInput) => {
  if (filter === "Unlinked") {
    if (filteredUnlinked.length === 0) {
      return h.p
        .class(sx(pecuniaUiStyles.muted, pecuniaUiStyles.panelBody))
        .children("No unlinked PDFs match this search.");
    }

    return h.ul.class(sx(pecuniaUiStyles.invoiceList)).children(
      filteredUnlinked.map((doc) => {
        const selected = activeUnlinkedDoc?.id === doc.id;

        const docAmount = doc.amount.pipe(
          Option.map((amount) => formatMinor(amount.minor, amount.currency)),
          Option.getOrElse(() => "")
        );

        return h.li.key(doc.id).children(
          h.button
            .attr("aria-pressed", String(selected))
            .attr("type", "button")
            .class(
              sx(
                pecuniaUiStyles.invoiceRowBtn,
                selected && pecuniaUiStyles.invoiceRowSelected
              )
            )
            .on("click", InvoicesMessage.ClickedSelectRow({ id: doc.id }))
            .children(
              h.div.children(
                h.span
                  .class(sx(pecuniaUiStyles.rowTitle))
                  .children(doc.originalFilename),
                h.span
                  .class(sx(pecuniaUiStyles.rowMeta))
                  .children(
                    docAmount.length > 0
                      ? `${formatDay(doc.documentDate)} · ${docAmount}`
                      : formatDay(doc.documentDate)
                  )
              ),
              h.span.class(sx(pecuniaUiStyles.pillMuted)).children("Unlinked")
            )
        );
      })
    );
  }

  if (filteredPayments.length === 0) {
    return h.p
      .class(sx(pecuniaUiStyles.muted, pecuniaUiStyles.panelBody))
      .children("No outgoing payments match this filter.");
  }

  return h.ul.class(sx(pecuniaUiStyles.invoiceList)).children(
    filteredPayments.map((row) => {
      const selected = activeRow?.transactionId === row.transactionId;

      return h.li.key(row.transactionId).children(
        h.button
          .attr("aria-pressed", String(selected))
          .attr("type", "button")
          .class(
            sx(
              pecuniaUiStyles.invoiceRowBtn,
              selected && pecuniaUiStyles.invoiceRowSelected
            )
          )
          .on(
            "click",
            InvoicesMessage.ClickedSelectRow({ id: row.transactionId })
          )
          .children(
            h.div.children(
              h.span.class(sx(pecuniaUiStyles.rowTitle)).children(row.merchant),
              h.span
                .class(sx(pecuniaUiStyles.rowMeta))
                .children(
                  `${formatDay(row.paidOn)} · ${formatMinor(row.amount.minor, row.amount.currency)}`
                )
            ),
            h.span
              .class(sx(statusPillStyleOf(row.status)))
              .children(statusLabelOf(row.status))
          )
      );
    })
  );
};

interface RightPaneInput {
  readonly activeAttachedDoc: InvoiceDocument | undefined;
  readonly activeAttachedDocs: readonly InvoiceDocument[];
  readonly activeRow: InvoiceStatusRow | undefined;
  readonly activeUnlinkedDoc: InvoiceDocument | undefined;
  readonly attachDocPick: string;
  readonly attachPaymentPick: string;
  readonly exceptionDraft: string;
  readonly filter: InvoiceFilter;
  readonly h: InvoicesHtml;
  readonly missingRows: readonly InvoiceStatusRow[];
  readonly proposals: readonly MatchProposal[];
  readonly unlinkedDocs: readonly InvoiceDocument[];
}

const renderRightPane = ({
  activeAttachedDoc,
  activeAttachedDocs,
  activeRow,
  activeUnlinkedDoc,
  attachDocPick,
  attachPaymentPick,
  exceptionDraft,
  filter,
  h,
  missingRows,
  proposals,
  unlinkedDocs,
}: RightPaneInput) => {
  if (filter === "Unlinked") {
    if (activeUnlinkedDoc === undefined) {
      return h.p
        .class(sx(pecuniaUiStyles.muted, pecuniaUiStyles.panelBody))
        .children("Select an unlinked PDF to preview or attach it.");
    }

    return renderDocumentViewer({
      attachPaymentPick,
      document: activeUnlinkedDoc,
      h,
      missingRows,
      proposals,
    });
  }

  if (activeRow === undefined) {
    return h.p
      .class(sx(pecuniaUiStyles.muted, pecuniaUiStyles.panelBody))
      .children("Select a payment on the left to inspect its invoice.");
  }

  if (activeAttachedDoc !== undefined) {
    return h.div.class(sx(pecuniaUiStyles.stackCol)).children(
      activeAttachedDocs.length > 1
        ? h.div
            .class(sx(pecuniaUiStyles.panelHead, pecuniaUiStyles.actionRow))
            .children(
              activeAttachedDocs.map((doc) =>
                h.button
                  .key(doc.id)
                  .attr("type", "button")
                  .class(
                    sx(
                      pecuniaUiStyles.segment,
                      activeAttachedDoc.id === doc.id &&
                        pecuniaUiStyles.segmentOn
                    )
                  )
                  .on(
                    "click",
                    InvoicesMessage.ClickedSelectDocumentTab({
                      documentId: doc.id,
                    })
                  )
                  .children(doc.originalFilename)
              )
            )
        : null,
      renderDocumentViewer({
        attachPaymentPick,
        document: activeAttachedDoc,
        h,
        missingRows,
        proposals,
      })
    );
  }

  return renderMissingOrExceptedPane({
    attachDocPick,
    exceptionDraft,
    h,
    proposals,
    row: activeRow,
    unlinkedDocs,
  });
};

const resolveActiveSelection = (
  filter: InvoiceFilter,
  selectedId: string | null,
  selectedDocId: string | null,
  filteredPayments: readonly InvoiceStatusRow[],
  filteredUnlinked: readonly InvoiceDocument[],
  documentsById: ReadonlyMap<string, InvoiceDocument>
) => {
  const activeRow =
    filter === "Unlinked"
      ? undefined
      : (filteredPayments.find((row) => row.transactionId === selectedId) ??
        filteredPayments[0]);

  const activeUnlinkedDoc =
    filter === "Unlinked"
      ? (filteredUnlinked.find((doc) => doc.id === selectedId) ??
        filteredUnlinked[0])
      : undefined;

  const activeAttachedDocs =
    activeRow === undefined
      ? []
      : attachedDocumentsFor(activeRow, documentsById);

  const activeAttachedDoc =
    activeAttachedDocs.find((doc) => doc.id === selectedDocId) ??
    activeAttachedDocs[0];

  return {
    activeAttachedDoc,
    activeAttachedDocs,
    activeRow,
    activeUnlinkedDoc,
  };
};

const uploadDrawerPanel = (
  h: InvoicesHtml,
  uploadDate: string,
  uploadTargetId: string,
  missingRows: readonly InvoiceStatusRow[]
) => {
  const resolvedTargetId =
    uploadTargetId.length > 0 &&
    missingRows.some((row) => row.transactionId === uploadTargetId)
      ? uploadTargetId
      : "";

  return h.div.class(sx(styles.card, pecuniaUiStyles.stackCol)).children(
    h.h2.class(sx(styles.sectionTitle)).children("Upload PDF to invoice vault"),
    h.div.class(sx(pecuniaUiStyles.formGrid)).children(
      h.label.class(sx(pecuniaUiStyles.field)).children(
        h.span
          .class(sx(pecuniaUiStyles.fieldLabel))
          .children("Document date (optional)"),
        h.input
          .attr("aria-label", "Upload document date")
          .attr("type", "date")
          .class(sx(pecuniaUiStyles.input))
          .value(uploadDate)
          .on("input", ({ value }) =>
            InvoicesMessage.ChangedUploadDate({ value })
          )
      ),
      h.label.class(sx(pecuniaUiStyles.field)).children(
        h.span
          .class(sx(pecuniaUiStyles.fieldLabel))
          .children("Link to payment (optional)"),
        h.select
          .attr("aria-label", "Attach upload to payment")
          .class(sx(pecuniaUiStyles.input))
          .value(resolvedTargetId)
          .on("change", ({ value }) =>
            InvoicesMessage.ChangedUploadTarget({ value })
          )
          .children(
            h.option.attr("value", "").children("Keep unlinked in vault"),
            ...missingRows.map((row) =>
              h.option
                .key(row.transactionId)
                .attr("value", row.transactionId)
                .children(`${row.merchant} · ${formatDay(row.paidOn)}`)
            )
          )
      ),
      h.label.class(sx(pecuniaUiStyles.field)).children(
        h.span.class(sx(pecuniaUiStyles.fieldLabel)).children("PDF file"),
        h.input
          .attr("accept", "application/pdf")
          .attr("aria-label", "Choose PDF to upload")
          .attr("type", "file")
          .class(sx(pecuniaUiStyles.input))
          .on("change", ({ files }) => {
            const [file] = files;

            return file === undefined
              ? undefined
              : InvoicesMessage.SelectedUploadFile({
                  documentDate: uploadDate,
                  file,
                  transactionId:
                    resolvedTargetId.length === 0 ? null : resolvedTargetId,
                });
          })
      )
    )
  );
};

export const InvoicesPage = Html.component({
  message: InvoicesMessage,
  model: Schema.Struct({
    attachDocPick: Schema.String,
    attachPaymentPick: Schema.String,
    exceptionDraft: Schema.String,
    feedback: Schema.NullOr(Schema.String),
    filter: InvoiceFilterSchema,
    month: Schema.NullOr(Schema.String),
    search: Schema.String,
    selectedDocId: Schema.NullOr(Schema.String),
    selectedId: Schema.NullOr(Schema.String),
    uploadDate: Schema.String,
    uploadOpen: Schema.Boolean,
    uploadTargetId: Schema.String,
  }),
  name: "InvoicesPage",
  props: Schema.Struct({
    profileId: Schema.String,
  }),
  queries: {
    coverage: {
      args: ({ props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId },
      query: CountInvoiceCoverageQuery,
    },
    documents: {
      args: ({ props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId },
      query: ListInvoiceDocumentsQuery,
    },
    matches: {
      args: ({ props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId },
      query: MatchInvoicesQuery,
    },
    places: {
      args: ({ props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId },
      query: ReadArchivePlacesQuery,
    },
    status: {
      args: ({ model, props }) =>
        props.profileId.length === 0
          ? undefined
          : { month: model.month, profileId: props.profileId },
      query: ListInvoiceStatusQuery,
    },
  },
}).make({
  head: () => [Head.title("Invoices")],
  init: () => ({
    attachDocPick: "",
    attachPaymentPick: "",
    exceptionDraft: "",
    feedback: null,
    filter: "All",
    month: null,
    search: "",
    selectedDocId: null,
    selectedId: null,
    uploadDate: "",
    uploadOpen: false,
    uploadTargetId: "",
  }),
  subscriptions: () => [
    HtmlSubscription.shortcuts([
      { key: "j", message: InvoicesMessage.PressedNext() },
      { key: "k", message: InvoicesMessage.PressedPrevious() },
    ]),
  ],
  update: ($, message) => {
    const moveSelection = (delta: -1 | 1) => {
      const rows = AsyncResult.isSuccess($.queries.status)
        ? $.queries.status.value.rows
        : [];

      const docs = AsyncResult.isSuccess($.queries.documents)
        ? $.queries.documents.value.documents
        : [];

      const ids = visibleIdsFrom(rows, docs, $.model.filter, $.model.search);

      return $.evolve({
        exceptionDraft: "",
        selectedDocId: null,
        selectedId: nextSelectedId(ids, $.model.selectedId, delta),
      });
    };

    return InvoicesMessage.match(message, {
      ChangedAttachDocPick: ({ value }) => $.evolve({ attachDocPick: value }),
      ChangedAttachPaymentPick: ({ value }) =>
        $.evolve({ attachPaymentPick: value }),
      ChangedMonth: ({ value }) =>
        $.evolve({
          feedback: null,
          month: value.length === 0 ? null : value,
          selectedDocId: null,
          selectedId: null,
        }),
      ChangedUploadDate: ({ value }) => $.evolve({ uploadDate: value }),
      ChangedUploadTarget: ({ value }) => $.evolve({ uploadTargetId: value }),
      ClickedAttach: ({ documentId, transactionId }) => {
        if (documentId.length === 0 || transactionId.length === 0) {
          return $.evolve({
            feedback: "Choose both a document and a payment before attaching.",
          });
        }

        return $.evolve({ feedback: null }).run(
          AttachInvoiceCommand.make({
            documentId,
            profileId: $.props.profileId,
            transactionId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                InvoicesMessage.FailedAction({ message: error.message }),
              onSuccess: (attached) =>
                InvoicesMessage.SucceededAttach({
                  filename: attached.originalFilename,
                }),
            })
          )
        );
      },
      ClickedFilter: ({ filter }) =>
        $.evolve({
          exceptionDraft: "",
          feedback: null,
          filter,
          selectedDocId: null,
          selectedId: null,
        }),
      ClickedQuickReason: ({ reason }) => $.evolve({ exceptionDraft: reason }),
      ClickedRemoveDocument: ({ documentId, filename }) =>
        $.evolve({ feedback: null }).run(
          RemoveInvoiceDocumentCommand.make({
            documentId,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                InvoicesMessage.FailedAction({ message: error.message }),
              onSuccess: () => InvoicesMessage.SucceededRemove({ filename }),
            })
          )
        ),
      ClickedSelectDocumentTab: ({ documentId }) =>
        $.evolve({ selectedDocId: documentId }),
      ClickedSelectRow: ({ id }) =>
        $.evolve({
          exceptionDraft: "",
          feedback: null,
          selectedDocId: null,
          selectedId: id,
        }),
      ClickedToggleUpload: () =>
        $.evolve({ feedback: null, uploadOpen: !$.model.uploadOpen }),
      FailedAction: ({ message: text }) => $.evolve({ feedback: text }),
      PressedNext: () => moveSelection(1),
      PressedPrevious: () => moveSelection(-1),
      SelectedUploadFile: ({ documentDate, file, transactionId }) =>
        $.evolve({ feedback: `Uploading ${file.name}…` }).run(
          UploadInvoiceFileCommand.make({
            documentDate,
            file,
            profileId: $.props.profileId,
            transactionId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                InvoicesMessage.FailedAction({ message: error.message }),
              onSuccess: (uploaded) =>
                InvoicesMessage.SucceededUpload({
                  filename: file.name,
                  status: uploaded.status,
                }),
            })
          )
        ),
      SubmittedException: ({ transactionId }) => {
        const trimmed = $.model.exceptionDraft.trim();

        if (trimmed.length === 0) {
          return $.evolve({
            feedback: "Write a short exception reason before saving.",
          });
        }

        return $.evolve({ feedback: null }).run(
          RecordInvoiceExceptionCommand.make({
            profileId: $.props.profileId,
            reason: trimmed,
            transactionId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                InvoicesMessage.FailedAction({ message: error.message }),
              onSuccess: () => InvoicesMessage.SucceededException(),
            })
          )
        );
      },
      SucceededAttach: ({ filename }) =>
        $.evolve({ feedback: `Attached ${filename} and saved to D1.` }),
      SucceededException: () =>
        $.evolve({
          exceptionDraft: "",
          feedback: "Exception saved to D1.",
        }),
      SucceededRemove: ({ filename }) =>
        $.evolve({
          feedback: `Removed ${filename} from D1.`,
          selectedDocId: null,
        }),
      SucceededUpload: ({ filename, status }) =>
        $.evolve({
          feedback:
            status === "existing"
              ? `${filename} was already stored in the vault.`
              : `Uploaded ${filename} and saved to D1.`,
          uploadOpen: false,
        }),
      UpdatedExceptionDraft: ({ value }) => $.evolve({ exceptionDraft: value }),
      UpdatedSearch: ({ value }) =>
        $.evolve({ search: value, selectedDocId: null }),
    });
  },
  view: (h, model) => {
    const coverageMonths = AsyncResult.isSuccess(h.queries.coverage)
      ? h.queries.coverage.value.months
      : [];

    const allDocuments = AsyncResult.isSuccess(h.queries.documents)
      ? h.queries.documents.value.documents
      : [];

    const documentsById = new Map(
      allDocuments.map((doc) => [doc.id, doc] as const)
    );

    const unlinkedDocs = allDocuments.filter((doc) =>
      Option.isNone(doc.transactionId)
    );

    const proposals = AsyncResult.isSuccess(h.queries.matches)
      ? h.queries.matches.value.proposals
      : [];

    const places = AsyncResult.isSuccess(h.queries.places)
      ? h.queries.places.value.places
      : [];

    const allRows = AsyncResult.isSuccess(h.queries.status)
      ? h.queries.status.value.rows
      : [];

    const missingRows = allRows.filter((row) =>
      Predicate.isTagged(row.status, "Missing")
    );

    const invoicedCount = allRows.filter(
      (row) =>
        Predicate.isTagged(row.status, "Archived") ||
        Predicate.isTagged(row.status, "Invoiced")
    ).length;

    const exceptedCount = allRows.filter((row) =>
      Predicate.isTagged(row.status, "Excepted")
    ).length;

    const missingCount = missingRows.length;

    const coveragePct =
      allRows.length === 0
        ? 0
        : Math.round((invoicedCount / allRows.length) * 100);

    const missingTone: MissingTone =
      missingCount > 0 ? pecuniaUiStyles.warning : false;

    const filteredPayments = filterPaymentRows(
      allRows,
      model.filter,
      model.search,
      documentsById
    );

    const filteredUnlinked = filterUnlinkedDocuments(
      allDocuments,
      model.search
    );

    const {
      activeAttachedDoc,
      activeAttachedDocs,
      activeRow,
      activeUnlinkedDoc,
    } = resolveActiveSelection(
      model.filter,
      model.selectedId,
      model.selectedDocId,
      filteredPayments,
      filteredUnlinked,
      documentsById
    );

    return h.section
      .attr("aria-label", "Invoices")
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(
        h.div.class(sx(pecuniaUiStyles.pageHeader)).children(
          h.h1.class(sx(styles.pageTitle)).children("Invoices"),
          h.div.class(sx(pecuniaUiStyles.actionRow)).children(
            h.select
              .attr("aria-label", "Filter month")
              .class(sx(pecuniaUiStyles.profileSelect))
              .value(model.month ?? "")
              .on("change", ({ value }) =>
                InvoicesMessage.ChangedMonth({ value })
              )
              .children(
                h.option.attr("value", "").children("All months"),
                ...coverageMonths.map((entry) =>
                  h.option
                    .key(entry.month)
                    .attr("value", entry.month)
                    .children(
                      `${entry.month} (${entry.invoiced}/${entry.payments})`
                    )
                )
              ),
            h.button
              .attr("type", "button")
              .class(sx(pecuniaUiStyles.button))
              .on("click", InvoicesMessage.PressedPrevious())
              .children("Prev (k)"),
            h.button
              .attr("type", "button")
              .class(sx(pecuniaUiStyles.button))
              .on("click", InvoicesMessage.PressedNext())
              .children("Next (j)"),
            h.button
              .attr("type", "button")
              .class(
                sx(
                  pecuniaUiStyles.button,
                  model.uploadOpen
                    ? pecuniaUiStyles.buttonActive
                    : pecuniaUiStyles.buttonPrimary
                )
              )
              .on("click", InvoicesMessage.ClickedToggleUpload())
              .children(model.uploadOpen ? "Close upload" : "Upload PDF")
          )
        ),
        model.feedback === null
          ? null
          : h.p
              .attr("role", "status")
              .class(sx(pecuniaUiStyles.feedback))
              .children(model.feedback),
        model.uploadOpen
          ? uploadDrawerPanel(
              h,
              model.uploadDate,
              model.uploadTargetId,
              missingRows
            )
          : null,
        AsyncResult.match(h.queries.status, {
          onFailure: ({ cause }) =>
            h.p
              .attr("role", "alert")
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Could not load invoices: ${String(cause)}`),
          onInitial: () =>
            h.p.class(sx(pecuniaUiStyles.muted)).children("Loading invoices…"),
          onSuccess: () =>
            h.div.class(sx(pecuniaUiStyles.stack)).children(
              h.ul.class(sx(styles.cardGrid)).children(
                h.li
                  .key("outgoing")
                  .class(sx(pecuniaUiStyles.kpi))
                  .children(
                    h.span.class(sx(styles.cardLabel)).children("Outgoing"),
                    h.p
                      .class(sx(styles.cardValue))
                      .children(String(allRows.length))
                  ),
                h.li
                  .key("invoiced")
                  .class(sx(pecuniaUiStyles.kpi))
                  .children(
                    h.span.class(sx(styles.cardLabel)).children("Invoiced"),
                    h.p
                      .class(sx(styles.cardValue))
                      .children(`${invoicedCount} (${coveragePct}%)`)
                  ),
                h.li
                  .key("missing")
                  .class(sx(pecuniaUiStyles.kpi))
                  .children(
                    h.span.class(sx(styles.cardLabel)).children("Missing"),
                    h.p
                      .class(sx(styles.cardValue, missingTone))
                      .children(String(missingCount))
                  ),
                h.li
                  .key("excepted")
                  .class(sx(pecuniaUiStyles.kpi))
                  .children(
                    h.span.class(sx(styles.cardLabel)).children("Excepted"),
                    h.p
                      .class(sx(styles.cardValue))
                      .children(String(exceptedCount))
                  ),
                h.li
                  .key("unlinked")
                  .class(sx(pecuniaUiStyles.kpi))
                  .children(
                    h.span
                      .class(sx(styles.cardLabel))
                      .children("Unlinked PDFs"),
                    h.p
                      .class(sx(styles.cardValue))
                      .children(String(unlinkedDocs.length))
                  ),
                h.li
                  .key("archive")
                  .class(sx(pecuniaUiStyles.kpi))
                  .children(
                    h.span.class(sx(styles.cardLabel)).children("Archive"),
                    h.p
                      .class(sx(styles.cardValue, pecuniaUiStyles.kpiValue))
                      .children(archiveSummaryOf(places))
                  )
              ),
              h.div.class(sx(pecuniaUiStyles.toolbar)).children(
                h.div
                  .attr("aria-label", "Filter invoices")
                  .attr("role", "group")
                  .class(sx(pecuniaUiStyles.segmented))
                  .children(
                    filterChoices.map((choice) =>
                      h.button
                        .key(choice.id)
                        .attr("type", "button")
                        .attr(
                          "aria-pressed",
                          String(model.filter === choice.id)
                        )
                        .class(
                          sx(
                            pecuniaUiStyles.segment,
                            model.filter === choice.id &&
                              pecuniaUiStyles.segmentOn
                          )
                        )
                        .on(
                          "click",
                          InvoicesMessage.ClickedFilter({ filter: choice.id })
                        )
                        .children(choice.label)
                    )
                  ),
                h.input
                  .attr("aria-label", "Search invoices")
                  .attr("placeholder", "Search merchant or filename…")
                  .attr("type", "search")
                  .class(sx(pecuniaUiStyles.input, pecuniaUiStyles.searchInput))
                  .value(model.search)
                  .on("input", ({ value }) =>
                    InvoicesMessage.UpdatedSearch({ value })
                  )
              ),
              h.div.class(sx(pecuniaUiStyles.invoiceSplit)).children(
                h.div
                  .class(
                    sx(pecuniaUiStyles.panel, pecuniaUiStyles.invoiceListPane)
                  )
                  .children(
                    renderLeftPane({
                      activeRow,
                      activeUnlinkedDoc,
                      filter: model.filter,
                      filteredPayments,
                      filteredUnlinked,
                      h,
                    })
                  ),
                h.div
                  .class(
                    sx(pecuniaUiStyles.panel, pecuniaUiStyles.invoiceViewerPane)
                  )
                  .children(
                    renderRightPane({
                      activeAttachedDoc,
                      activeAttachedDocs,
                      activeRow,
                      activeUnlinkedDoc,
                      attachDocPick: model.attachDocPick,
                      attachPaymentPick: model.attachPaymentPick,
                      exceptionDraft: model.exceptionDraft,
                      filter: model.filter,
                      h,
                      missingRows,
                      proposals,
                      unlinkedDocs,
                    })
                  )
              )
            ),
        })
      );
  },
});
