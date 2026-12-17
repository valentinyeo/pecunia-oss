import { Command, Head, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import type {
  ArchivePlace,
  InvoiceCoverageMonth,
  InvoiceDocument,
  InvoiceStatusRow,
  MatchProposal,
  NeedsHuman,
  NeedsHumanBlockerKind,
  PaymentInvoiceStatus,
} from "@pecunia/invoices";
import type { DateOnly } from "@pecunia/reporting";
import * as stylex from "@stylexjs/stylex";
import { Match, Option, Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  AttachInvoiceCommand,
  AutoMatchInvoicesCommand,
  CountInvoiceCoverageQuery,
  ListInvoiceDocumentsQuery,
  ListInvoiceStatusQuery,
  MatchInvoicesQuery,
  ReadArchivePlacesQuery,
  ReadSetupQuery,
  ReadTodayQuery,
  RecordInvoiceExceptionCommand,
  RemoveInvoiceDocumentCommand,
  SetArchivePlaceCommand,
  SyncDriveArchiveCommand,
  UploadInvoiceFileCommand,
} from "../../client/pecunia-ui/queries.js";
import {
  readSearchParams,
  replaceUrlParams,
} from "../../client/pecunia-ui/url-state.js";
import { formatDay } from "../pecunia/day-format.js";
import { formatMinor } from "../pecunia/money-format.js";
import { pecunia } from "../pecunia/tokens.stylex.js";
import { vendorHistoryHref, vendorNameOf } from "./entity-links.js";
import type { HmrcProfileKind } from "./hmrc.js";
import { hmrcProfileKindOf } from "./hmrc.js";
import type { HmrcVerdict } from "./hmrc-badge.js";
import { hmrcVerdictOf, renderHmrcBadge } from "./hmrc-badge.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";
import { timeframeControl } from "./timeframe-control.js";
import type { DateBounds, Timeframe } from "./timeframe.js";
import {
  DEFAULT_TIMEFRAME,
  TimeframeSchema,
  dateBoundsOf,
  isWithinBounds,
  statusMonthOf,
  timeframeOfParam,
  timeframeParamOf,
} from "./timeframe.js";
import { shortTransactionId, TxIdBadge } from "./tx-id-badge.js";
import type { VendorDisplay } from "./vendor-display.js";
import { vendorDisplayOf } from "./vendor-display.js";
import { workstation } from "./workstation.stylex.js";

const mobileSheetStyles = stylex.create({
  backdrop: {
    backgroundColor: "rgba(15, 23, 42, 0.52)",
    borderStyle: "none",
    borderWidth: 0,
    bottom: 0,
    cursor: "pointer",
    display: {
      default: "none",
      "@media (max-width: 960px)": "block",
    },
    left: 0,
    padding: 0,
    position: "fixed",
    right: 0,
    top: 0,
    zIndex: 60,
  },
  closeWrap: {
    justifySelf: "end",
  },
  handle: {
    backgroundColor: pecunia.rule,
    borderRadius: "999px",
    height: "4px",
    justifySelf: "center",
    width: "36px",
  },
  label: {
    color: pecunia.inkMuted,
    fontSize: "0.8125rem",
    fontWeight: 600,
    margin: 0,
  },
  sheetBase: {
    borderBottomLeftRadius: {
      default: null,
      "@media (max-width: 960px)": 0,
    },
    borderBottomRightRadius: {
      default: null,
      "@media (max-width: 960px)": 0,
    },
    borderTopLeftRadius: {
      default: null,
      "@media (max-width: 960px)": "16px",
    },
    borderTopRightRadius: {
      default: null,
      "@media (max-width: 960px)": "16px",
    },
    bottom: {
      default: null,
      "@media (max-width: 960px)": 0,
    },
    boxShadow: {
      default: null,
      "@media (max-width: 960px)": "0 -12px 40px rgba(0, 0, 0, 0.28)",
    },
    height: {
      default: null,
      "@media (max-width: 960px)": "88dvh",
    },
    left: {
      default: null,
      "@media (max-width: 960px)": 0,
    },
    maxHeight: {
      default: null,
      "@media (max-width: 960px)": "88dvh",
    },
    overflowY: {
      default: null,
      "@media (max-width: 960px)": "auto",
    },
    paddingBottom: {
      default: null,
      "@media (max-width: 960px)": "env(safe-area-inset-bottom, 0px)",
    },
    position: {
      default: null,
      "@media (max-width: 960px)": "fixed",
    },
    right: {
      default: null,
      "@media (max-width: 960px)": 0,
    },
    top: {
      default: null,
      "@media (max-width: 960px)": "auto",
    },
    transitionDuration: {
      default: null,
      "@media (max-width: 960px)": "250ms",
      "@media (prefers-reduced-motion: reduce)": "0ms",
    },
    transitionProperty: {
      default: null,
      "@media (max-width: 960px)": "transform, visibility",
    },
    transitionTimingFunction: {
      default: null,
      "@media (max-width: 960px)": "cubic-bezier(0.32, 0.72, 0, 1)",
    },
    zIndex: {
      default: null,
      "@media (max-width: 960px)": 70,
    },
  },
  sheetClosed: {
    pointerEvents: {
      default: null,
      "@media (max-width: 960px)": "none",
    },
    transform: {
      default: null,
      "@media (max-width: 960px)": "translateY(104%)",
    },
    visibility: {
      default: null,
      "@media (max-width: 960px)": "hidden",
    },
  },
  sheetOpen: {
    pointerEvents: {
      default: null,
      "@media (max-width: 960px)": "auto",
    },
    transform: {
      default: null,
      "@media (max-width: 960px)": "translateY(0)",
    },
    visibility: {
      default: null,
      "@media (max-width: 960px)": "visible",
    },
  },
  sheetTopBar: {
    alignItems: "center",
    backgroundColor: workstation.panel,
    borderBottomColor: pecunia.rule,
    borderBottomStyle: "solid",
    borderBottomWidth: "1px",
    display: {
      default: "none",
      "@media (max-width: 960px)": "grid",
    },
    gap: "0.5rem",
    gridTemplateColumns: "1fr auto 1fr",
    paddingBlock: "0.55rem",
    paddingInline: "0.85rem",
    position: "sticky",
    top: 0,
    zIndex: 2,
  },
});

const needsHumanStyles = stylex.create({
  badge: {
    backgroundColor: workstation.warningBg,
    borderColor: workstation.warning,
    borderRadius: "999px",
    borderStyle: "solid",
    borderWidth: "1px",
    color: workstation.warning,
    display: "inline-block",
    fontSize: "0.75rem",
    fontWeight: 700,
    paddingBlock: "0.1rem",
    paddingInline: "0.5rem",
    whiteSpace: "nowrap",
  },
  callout: {
    backgroundColor: workstation.warningBg,
    borderColor: workstation.warning,
    borderRadius: "8px",
    borderStyle: "solid",
    borderWidth: "1px",
    boxSizing: "border-box",
    color: pecunia.ink,
    display: "flex",
    flexDirection: "column",
    gap: "0.4rem",
    maxWidth: "100%",
    minWidth: 0,
    overflowWrap: "anywhere",
    paddingBlock: "0.75rem",
    paddingInline: "0.85rem",
  },
  kind: {
    fontWeight: 600,
    margin: 0,
  },
  note: {
    margin: 0,
  },
  title: {
    color: workstation.warning,
    fontSize: "0.75rem",
    fontWeight: 700,
    letterSpacing: "0.04em",
    margin: 0,
    textTransform: "uppercase",
  },
});

const needsHumanGroupStyles = stylex.create({
  card: {
    borderBottomColor: pecunia.rule,
    borderBottomStyle: "solid",
    borderBottomWidth: "1px",
    display: "flex",
    flexDirection: "column",
  },
  cardBody: {
    backgroundColor: workstation.navHover,
    borderTopColor: pecunia.rule,
    borderTopStyle: "solid",
    borderTopWidth: "1px",
    listStyle: "none",
    margin: 0,
    padding: 0,
    paddingLeft: "0.75rem",
  },
  cardFoot: {
    alignItems: "center",
    display: "flex",
    flexWrap: "wrap",
    gap: "0.45rem",
    justifyContent: "space-between",
    paddingBottom: "0.65rem",
    paddingInline: "0.85rem",
    paddingTop: "0.2rem",
  },
  cardHead: {
    alignItems: "flex-start",
    backgroundColor: "transparent",
    borderStyle: "none",
    borderWidth: 0,
    color: pecunia.ink,
    cursor: "pointer",
    display: "flex",
    flexDirection: "column",
    fontFamily: "inherit",
    gap: "0.3rem",
    paddingBottom: "0.25rem",
    paddingInline: "0.85rem",
    paddingTop: "0.65rem",
    textAlign: "left",
    width: "100%",
  },
  cardTop: {
    alignItems: "center",
    display: "flex",
    flexWrap: "wrap",
    gap: "0.45rem",
    justifyContent: "space-between",
    width: "100%",
  },
  chevron: {
    color: pecunia.inkMuted,
    display: "inline-block",
    fontSize: "0.75rem",
    width: "0.9rem",
  },
  controls: {
    borderBottomColor: pecunia.rule,
    borderBottomStyle: "solid",
    borderBottomWidth: "1px",
    display: "flex",
    flexDirection: "column",
    gap: "0.45rem",
    paddingBlock: "0.55rem",
    paddingInline: "0.85rem",
  },
  controlsTop: {
    alignItems: "center",
    display: "flex",
    flexWrap: "wrap",
    gap: "0.4rem",
    justifyContent: "space-between",
  },
  countBadge: {
    backgroundColor: workstation.warningBg,
    borderColor: workstation.warning,
    borderRadius: "999px",
    borderStyle: "solid",
    borderWidth: "1px",
    color: workstation.warning,
    fontSize: "0.75rem",
    fontWeight: 700,
    paddingBlock: "0.08rem",
    paddingInline: "0.45rem",
    whiteSpace: "nowrap",
  },
  noteSnippet: {
    color: pecunia.inkMuted,
    fontSize: "0.8125rem",
    margin: 0,
    maxWidth: "100%",
    overflowWrap: "anywhere",
  },
  pills: {
    display: "flex",
    flexWrap: "wrap",
    gap: "0.35rem",
  },
  portalLink: {
    color: pecunia.accentText,
    fontSize: "0.8125rem",
    fontWeight: 600,
    textDecoration: "none",
    whiteSpace: "nowrap",
  },
  vendorHeading: {
    alignItems: "center",
    display: "inline-flex",
    gap: "0.35rem",
    minWidth: 0,
  },
});

const BlockerKindSchema = Schema.Literals([
  "account_suspended",
  "ask_contractor",
  "captcha_gate",
  "in_store_or_rent",
  "login_missing",
  "sms_2fa",
  "tos_accept",
]);

const blockerOrder: readonly NeedsHumanBlockerKind[] = [
  "captcha_gate",
  "login_missing",
  "sms_2fa",
  "in_store_or_rent",
  "ask_contractor",
  "account_suspended",
  "tos_accept",
];

const blockerOfParam = (raw: string | null): NeedsHumanBlockerKind | null => {
  if (raw === null) {
    return null;
  }

  return blockerOrder.find((kind) => kind === raw) ?? null;
};

const blockerLabels: Readonly<Record<NeedsHumanBlockerKind, string>> = {
  account_suspended: "Account suspended",
  ask_contractor: "Ask contractor",
  captcha_gate: "CAPTCHA blocked",
  in_store_or_rent: "In-store / standing rent",
  login_missing: "Login missing",
  sms_2fa: "SMS 2FA required",
  tos_accept: "Accept terms",
};

const portalHrefOf = (portalUrl: string | null): string | null =>
  portalUrl !== null && /^https?:\/\/\S+$/iu.test(portalUrl) ? portalUrl : null;

const InvoiceFilterSchema = Schema.Literals([
  "All",
  "Archived",
  "Excepted",
  "Invoiced",
  "Missing",
  "NeedsHuman",
  "Unlinked",
]);

type InvoiceFilter = typeof InvoiceFilterSchema.Type;

const filterChoices: readonly {
  readonly id: InvoiceFilter;
  readonly label: string;
  readonly param: string;
}[] = [
  { id: "All", label: "All", param: "all" },
  { id: "Missing", label: "Missing", param: "missing" },
  { id: "Invoiced", label: "Invoiced", param: "invoiced" },
  { id: "Archived", label: "Archived", param: "archived" },
  { id: "Excepted", label: "Excepted", param: "excepted" },
  { id: "Unlinked", label: "Unlinked PDFs", param: "unlinked" },
  { id: "NeedsHuman", label: "Needs human", param: "needs-human" },
];

interface InvoiceUrlState {
  readonly blockerFilter: NeedsHumanBlockerKind | null;
  readonly filter: InvoiceFilter;
  readonly search: string;
  readonly showPersonal: boolean;
}

const filterOfParam = (raw: string | null): InvoiceFilter =>
  filterChoices.find((choice) => choice.param === raw)?.id ?? "All";

const filterParamOf = (filter: InvoiceFilter): string =>
  filterChoices.find((choice) => choice.id === filter)?.param ?? "all";

const syncInvoicesUrl = ({
  blockerFilter,
  filter,
  search,
  showPersonal,
}: InvoiceUrlState) =>
  replaceUrlParams({
    blocker: filter === "NeedsHuman" ? blockerFilter : null,
    filter: filterParamOf(filter),
    personal: showPersonal ? "1" : null,
    q: search,
  });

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

const ALL_MONTHS = "all";

interface MonthSummary {
  readonly invoiced: number;
  readonly month: string;
  readonly payments: number;
}

const rowDisplayOf = (row: InvoiceStatusRow): VendorDisplay =>
  vendorDisplayOf({
    displayName: row.payeeName ?? row.merchant,
    rawDescription: row.rawDescription,
    rawMerchant: row.merchant,
  });

const paymentLabelOf = (row: InvoiceStatusRow): string => {
  const display = rowDisplayOf(row);

  return display.processorBadge === null
    ? display.name
    : `${display.name} (${display.processorBadge})`;
};

const matchesVendorSearch = (
  row: InvoiceStatusRow,
  needle: string
): boolean => {
  const display = rowDisplayOf(row);

  return [
    display.name,
    display.processorBadge ?? "",
    row.merchant,
    row.transactionId,
  ].some((text) => text.toLowerCase().includes(needle));
};

const isPersonalOrTransfer = (row: InvoiceStatusRow): boolean =>
  row.spendingType === "personal" || row.spendingType === "transfer";

const isEligibleRow = (
  row: InvoiceStatusRow,
  showPersonal: boolean
): boolean => {
  if (showPersonal) {
    return true;
  }

  if (
    Predicate.isTagged(row.status, "Archived") ||
    Predicate.isTagged(row.status, "Invoiced")
  ) {
    return true;
  }

  return !isPersonalOrTransfer(row);
};

const eligibleRowsOf = (
  rows: readonly InvoiceStatusRow[],
  showPersonal: boolean
): readonly InvoiceStatusRow[] =>
  rows.filter((row) => isEligibleRow(row, showPersonal));

const hiddenPersonalCountOf = (rows: readonly InvoiceStatusRow[]): number =>
  rows.filter((row) => !isEligibleRow(row, false)).length;

const spendingTagLabelOf = (row: InvoiceStatusRow): string | null => {
  if (row.spendingType === "personal") {
    return "Personal";
  }

  if (row.spendingType === "transfer") {
    return "Transfer";
  }

  return null;
};

const isCoveredStatus = (status: PaymentInvoiceStatus): boolean =>
  Predicate.isTagged(status, "Archived") ||
  Predicate.isTagged(status, "Invoiced");

const compareMonthDesc = (left: MonthSummary, right: MonthSummary): number => {
  if (left.month === right.month) {
    return 0;
  }

  return left.month < right.month ? 1 : -1;
};

const monthSummariesOf = (
  rows: readonly InvoiceStatusRow[]
): readonly MonthSummary[] => {
  const counted = new Map<string, MonthSummary>();

  for (const row of rows) {
    const month = row.paidOn.slice(0, 7);

    const existing = counted.get(month) ?? {
      invoiced: 0,
      month,
      payments: 0,
    };

    counted.set(month, {
      invoiced: existing.invoiced + (isCoveredStatus(row.status) ? 1 : 0),
      month,
      payments: existing.payments + 1,
    });
  }

  return [...counted.values()].toSorted(compareMonthDesc);
};

const dropdownMonthsOf = (
  allRows: readonly InvoiceStatusRow[],
  statusLoaded: boolean,
  fallbackMonths: readonly InvoiceCoverageMonth[],
  showPersonal: boolean,
  monthChoice: string | null
): readonly MonthSummary[] => {
  if (!statusLoaded) {
    return fallbackMonths;
  }

  const summaries = monthSummariesOf(eligibleRowsOf(allRows, showPersonal));

  if (
    monthChoice === null ||
    monthChoice === ALL_MONTHS ||
    summaries.some((entry) => entry.month === monthChoice)
  ) {
    return summaries;
  }

  return [
    ...summaries,
    { invoiced: 0, month: monthChoice, payments: 0 },
  ].toSorted(compareMonthDesc);
};

const fileUrlOf = (documentId: string, download = false): string =>
  `/app/invoices/${encodeURIComponent(documentId)}/file${download ? "?download=1" : ""}`;

const viewerUrlOf = (documentId: string): string =>
  `${fileUrlOf(documentId)}#navpanes=0&view=FitH`;

const effectiveMonthOf = (
  monthChoice: string | null,
  coverageMonths: readonly { readonly month: string }[]
): string | null => {
  if (monthChoice === ALL_MONTHS) {
    return null;
  }

  return monthChoice ?? coverageMonths.at(0)?.month ?? null;
};

const rowsInTimeframeOf = (
  rows: readonly InvoiceStatusRow[],
  bounds: DateBounds | null
): readonly InvoiceStatusRow[] =>
  rows.filter((row) => isWithinBounds(bounds, row.paidOn));

const boundsOf = (timeframe: Timeframe, today: DateOnly | null) =>
  today === null ? null : dateBoundsOf(timeframe, today);

const monthChoiceOfTimeframe = (timeframe: Timeframe) =>
  timeframe === "All" ? null : ALL_MONTHS;

const rowsInMonthOf = (
  rows: readonly InvoiceStatusRow[],
  month: string | null
): readonly InvoiceStatusRow[] =>
  month === null ? rows : rows.filter((row) => row.paidOn.startsWith(month));

const countTagged = (
  rows: readonly InvoiceStatusRow[],
  tag: PaymentInvoiceStatus["_tag"]
): number => rows.filter((row) => Predicate.isTagged(row.status, tag)).length;

const countsOf = (
  rows: readonly InvoiceStatusRow[],
  unlinkedCount: number
): Readonly<Record<InvoiceFilter, number>> => ({
  All: rows.length,
  Archived: countTagged(rows, "Archived"),
  Excepted: countTagged(rows, "Excepted"),
  Invoiced: countTagged(rows, "Invoiced"),
  Missing: countTagged(rows, "Missing"),
  NeedsHuman: rows.filter((row) => row.needsHuman !== undefined).length,
  Unlinked: unlinkedCount,
});

const coveragePctOf = (counts: Readonly<Record<InvoiceFilter, number>>) =>
  counts.All === 0
    ? 0
    : Math.round(((counts.Archived + counts.Invoiced) / counts.All) * 100);

const formatKilobytes = (sizeBytes: number): string =>
  `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;

interface DriveArchiveStats {
  readonly archived: number;
  readonly failed: number;
  readonly total: number;
}

const DRIVE_FOLDERS_PATTERN = /\/folders\/(?<id>[A-Za-z0-9_-]+)/u;

const DRIVE_QUERY_ID_PATTERN = /[?&]id=(?<id>[A-Za-z0-9_-]+)/u;

const driveArchiveStatsOf = (
  documents: readonly InvoiceDocument[]
): DriveArchiveStats => {
  let archived = 0;
  let failed = 0;

  for (const doc of documents) {
    if (Predicate.isTagged(doc.archive, "Archived")) {
      archived += 1;
    } else if (Predicate.isTagged(doc.archive, "Failed")) {
      failed += 1;
    }
  }

  return { archived, failed, total: documents.length };
};

const drivePlaceOf = (
  places: readonly ArchivePlace[]
): ArchivePlace | undefined =>
  places.find((place) => place.provider === "drive");

const parseDriveFolderId = (raw: string): string | null => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return null;
  }

  const folderMatch = DRIVE_FOLDERS_PATTERN.exec(trimmed);

  if (folderMatch?.groups?.id !== undefined) {
    return folderMatch.groups.id;
  }

  const queryMatch = DRIVE_QUERY_ID_PATTERN.exec(trimmed);

  if (queryMatch?.groups?.id !== undefined) {
    return queryMatch.groups.id;
  }

  if (trimmed.includes("://") || trimmed.includes("/")) {
    return null;
  }

  return trimmed;
};

const pdfCount = (count: number): string =>
  `${count} PDF${count === 1 ? "" : "s"}`;

const formatDriveSyncNotice = (summary: {
  readonly alreadyOnDrive: number;
  readonly archived: number;
  readonly failed: number;
  readonly remaining: number;
  readonly skippedBlocked: number;
}): string => {
  const doneCount = summary.archived + summary.alreadyOnDrive;

  if (doneCount === 0 && summary.failed === 0 && summary.remaining === 0) {
    return summary.skippedBlocked > 0
      ? `Skipped ${pdfCount(summary.skippedBlocked)} blocked.`
      : "All PDFs already on Drive.";
  }

  const parts: string[] = [];

  if (summary.archived > 0) {
    parts.push(`Archived ${pdfCount(summary.archived)}`);
  } else if (summary.alreadyOnDrive > 0) {
    parts.push(`Linked ${pdfCount(summary.alreadyOnDrive)} already on Drive`);
  }

  if (summary.failed > 0) {
    parts.push(`${summary.failed} failed`);
  }

  const headline = parts.length > 0 ? parts.join(", ") : "Drive sync complete";

  return summary.remaining > 0
    ? `${headline} (${summary.remaining} remaining)`
    : headline;
};

const formatAutoMatchNotice = (summary: {
  readonly matched: number;
  readonly remainingUnlinked: number;
  readonly skippedAmbiguous: number;
}): string => {
  if (summary.matched === 0) {
    return summary.skippedAmbiguous > 0
      ? `Matched 0 PDFs (${summary.skippedAmbiguous} ambiguous skipped).`
      : "No unambiguous PDF matches found.";
  }

  const base = `Matched ${pdfCount(summary.matched)}`;

  return summary.remainingUnlinked > 0
    ? `${base} (${summary.remainingUnlinked} remaining)`
    : base;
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

  if (filter === "NeedsHuman") {
    return row.needsHuman !== undefined;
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

    if (matchesVendorSearch(row, needle)) {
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

interface NeedsHumanVendorGroup {
  readonly actionNote: string;
  readonly blockers: readonly NeedsHumanBlockerKind[];
  readonly earliestDate: string;
  readonly latestDate: string;
  readonly portalHref: string | null;
  readonly rows: readonly InvoiceStatusRow[];
  readonly totalsText: string;
  readonly vendor: string;
}

const blockerCountsOf = (
  rows: readonly InvoiceStatusRow[]
): ReadonlyMap<NeedsHumanBlockerKind, number> => {
  const counts = new Map<NeedsHumanBlockerKind, number>();

  for (const row of rows) {
    if (row.needsHuman !== undefined) {
      const kind = row.needsHuman.blockerKind;

      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
  }

  return counts;
};

const filterByBlockerOf = (
  rows: readonly InvoiceStatusRow[],
  blockerFilter: NeedsHumanBlockerKind | null
): readonly InvoiceStatusRow[] =>
  blockerFilter === null
    ? rows
    : rows.filter((row) => row.needsHuman?.blockerKind === blockerFilter);

const formatGroupTotals = (rows: readonly InvoiceStatusRow[]): string => {
  const totals = new Map<string, number>();

  for (const row of rows) {
    const { currency, minor } = row.amount;

    totals.set(currency, (totals.get(currency) ?? 0) + minor);
  }

  const currencies = [...totals.keys()].toSorted((left, right) =>
    left.localeCompare(right)
  );

  return currencies
    .map((currency) => formatMinor(totals.get(currency) ?? 0, currency))
    .join(" + ");
};

const compareVendorGroups = (
  left: NeedsHumanVendorGroup,
  right: NeedsHumanVendorGroup
): number => {
  if (left.rows.length !== right.rows.length) {
    return right.rows.length - left.rows.length;
  }

  if (left.latestDate !== right.latestDate) {
    return left.latestDate < right.latestDate ? 1 : -1;
  }

  return left.vendor.localeCompare(right.vendor);
};

const summarizeVendorGroup = (
  vendor: string,
  firstRow: InvoiceStatusRow,
  rows: readonly InvoiceStatusRow[]
): NeedsHumanVendorGroup => {
  let earliestDate = firstRow.paidOn;
  let latestDate = firstRow.paidOn;
  let portalHref: string | null = null;
  let actionNote = "";
  const seenBlockers = new Set<NeedsHumanBlockerKind>();

  for (const row of rows) {
    if (row.paidOn < earliestDate) {
      earliestDate = row.paidOn;
    }

    if (row.paidOn > latestDate) {
      latestDate = row.paidOn;
    }

    if (row.needsHuman !== undefined) {
      const { actionNote: rowNote, blockerKind, portalUrl } = row.needsHuman;

      seenBlockers.add(blockerKind);

      if (actionNote.length === 0) {
        actionNote = rowNote;
      }

      portalHref ??= portalHrefOf(portalUrl);
    }
  }

  const blockers = blockerOrder.filter((kind) => seenBlockers.has(kind));

  return {
    actionNote,
    blockers,
    earliestDate,
    latestDate,
    portalHref,
    rows,
    totalsText: formatGroupTotals(rows),
    vendor,
  };
};

const needsHumanGroupsOf = (
  rows: readonly InvoiceStatusRow[]
): readonly NeedsHumanVendorGroup[] => {
  const grouped = new Map<string, InvoiceStatusRow[]>();

  for (const row of rows) {
    const vendor = rowDisplayOf(row).name;
    const list = grouped.get(vendor);

    if (list === undefined) {
      grouped.set(vendor, [row]);
    } else {
      list.push(row);
    }
  }

  const summaries: NeedsHumanVendorGroup[] = [];

  for (const [vendor, vendorRows] of grouped) {
    const [firstRow] = vendorRows;

    if (firstRow !== undefined) {
      summaries.push(summarizeVendorGroup(vendor, firstRow, vendorRows));
    }
  }

  return summaries.toSorted(compareVendorGroups);
};

const dateSpanOf = (earliest: string, latest: string): string =>
  earliest === latest
    ? formatDay(latest)
    : `${formatDay(earliest)} to ${formatDay(latest)}`;

const visibleIdsFrom = (
  rows: readonly InvoiceStatusRow[],
  documents: readonly InvoiceDocument[],
  filter: InvoiceFilter,
  blockerFilter: NeedsHumanBlockerKind | null,
  search: string
): readonly string[] => {
  if (filter === "Unlinked") {
    return filterUnlinkedDocuments(documents, search).map((doc) => doc.id);
  }

  const documentsById = new Map(documents.map((doc) => [doc.id, doc] as const));
  const baseRows = filterPaymentRows(rows, filter, search, documentsById);

  const visibleRows =
    filter === "NeedsHuman"
      ? filterByBlockerOf(baseRows, blockerFilter)
      : baseRows;

  return visibleRows.map((row) => row.transactionId);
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
  ClickedAutoMatch: {},
  ClickedBlockerFilter: { blocker: Schema.NullOr(BlockerKindSchema) },
  ClickedCloseMobileSheet: {},
  ClickedFilter: { filter: InvoiceFilterSchema },
  ClickedNeedsHumanGrouping: { grouped: Schema.Boolean },
  ClickedQuickReason: { reason: Schema.String },
  ClickedRemoveDocument: {
    documentId: Schema.String,
    filename: Schema.String,
  },
  ClickedSelectDocumentTab: { documentId: Schema.String },
  ClickedSelectRow: { id: Schema.String },
  ClickedSyncDrive: {},
  ClickedTimeframe: { timeframe: TimeframeSchema },
  ClickedTogglePersonal: {},
  ClickedToggleUpload: {},
  ClickedToggleViewerExpanded: {},
  ClickedVendorGroup: { firstRowId: Schema.String, vendor: Schema.String },
  FailedAction: { message: Schema.String },
  PressedNext: {},
  PressedPrevious: {},
  SelectedUploadFile: {
    documentDate: Schema.String,
    file: Schema.instanceOf(File),
    transactionId: Schema.NullOr(Schema.String),
  },
  SubmittedDriveFolder: {},
  SubmittedException: { transactionId: Schema.String },
  SucceededAttach: { filename: Schema.String },
  SucceededAutoMatch: {
    matched: Schema.Int,
    remainingUnlinked: Schema.Int,
    skippedAmbiguous: Schema.Int,
  },
  SucceededDriveSync: {
    alreadyOnDrive: Schema.Int,
    archived: Schema.Int,
    failed: Schema.Int,
    remaining: Schema.Int,
    skippedBlocked: Schema.Int,
  },
  SucceededException: {},
  SucceededRemove: { filename: Schema.String },
  SucceededSaveDriveFolder: {},
  SucceededUpload: { filename: Schema.String, status: Schema.String },
  UpdatedDriveFolderDraft: { value: Schema.String },
  UpdatedExceptionDraft: { value: Schema.String },
  UpdatedSearch: { value: Schema.String },
});

type InvoicesHtml = Html.H<typeof InvoicesMessage.Type>;

const renderMobileSheetBackdrop = (h: InvoicesHtml, open: boolean) =>
  open
    ? h.button
        .attr("aria-label", "Close invoice preview")
        .attr("type", "button")
        .class(sx(mobileSheetStyles.backdrop))
        .on("click", InvoicesMessage.ClickedCloseMobileSheet())
    : null;

const renderMobileSheetBar = (h: InvoicesHtml) => {
  const label = h.span
    .class(sx(mobileSheetStyles.label))
    .children("Invoice preview");

  const handle = h.span
    .attr("aria-hidden", "true")
    .class(sx(mobileSheetStyles.handle));

  const closeButton = h.button
    .attr("aria-label", "Close invoice preview")
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.button))
    .on("click", InvoicesMessage.ClickedCloseMobileSheet())
    .children("Close");

  const closeWrap = h.div
    .class(sx(mobileSheetStyles.closeWrap))
    .children(closeButton);

  const bar = h.div.class(sx(mobileSheetStyles.sheetTopBar));

  return bar.children(label, handle, closeWrap);
};

const viewerToggle = (h: InvoicesHtml, expanded: boolean) =>
  h.button
    .attr("aria-label", expanded ? "Show invoice list" : "Expand PDF viewer")
    .attr("title", expanded ? "Show invoice list" : "Expand PDF viewer")
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.button))
    .on("click", InvoicesMessage.ClickedToggleViewerExpanded())
    .children(expanded ? "Split" : "Expand");

const renderViewerMessage = (
  h: InvoicesHtml,
  expanded: boolean,
  text: string
) =>
  h.div
    .class(sx(pecuniaUiStyles.viewerBody))
    .children(
      h.div
        .class(sx(pecuniaUiStyles.viewerHead))
        .children(
          h.span.class(sx(pecuniaUiStyles.muted)).children(text),
          viewerToggle(h, expanded)
        )
    );

interface UnlinkedAttachInput {
  readonly attachPaymentPick: string;
  readonly document: InvoiceDocument;
  readonly h: InvoicesHtml;
  readonly missingRows: readonly InvoiceStatusRow[];
  readonly proposals: readonly MatchProposal[];
}

const renderUnlinkedAttach = ({
  attachPaymentPick,
  document,
  h,
  missingRows,
  proposals,
}: UnlinkedAttachInput) => {
  const proposal = proposals.find((item) => item.documentId === document.id);

  const proposedRow =
    proposal === undefined
      ? undefined
      : missingRows.find((row) => row.transactionId === proposal.transactionId);

  const chosenPaymentId =
    attachPaymentPick.length > 0 &&
    missingRows.some((row) => row.transactionId === attachPaymentPick)
      ? attachPaymentPick
      : (missingRows[0]?.transactionId ?? "");

  return h.div.class(sx(pecuniaUiStyles.viewerHead)).children(
    proposal !== undefined && proposedRow !== undefined
      ? h.div.class(sx(pecuniaUiStyles.actionRow)).children(
          h.span
            .class(sx(pecuniaUiStyles.pillInfo))
            .children("Suggested match"),
          h.button
            .attr("type", "button")
            .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary))
            .on(
              "click",
              InvoicesMessage.ClickedAttach({
                documentId: document.id,
                transactionId: proposedRow.transactionId,
              })
            )
            .children(
              `Attach to ${paymentLabelOf(proposedRow)} (${formatDay(proposedRow.paidOn)})`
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
                    `${paymentLabelOf(row)} · ${formatDay(row.paidOn)} · ${formatMinor(row.amount.minor, row.amount.currency)}`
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
  );
};

interface DocumentViewerInput extends UnlinkedAttachInput {
  readonly expanded: boolean;
}

const renderDocumentViewer = (input: DocumentViewerInput) => {
  const { document, expanded, h } = input;
  const archiveBadge = archiveBadgeOf(document.archive);

  const amountText = document.amount.pipe(
    Option.map((amount) => formatMinor(amount.minor, amount.currency)),
    Option.getOrElse(() => "No amount stored")
  );

  return h.div.class(sx(pecuniaUiStyles.viewerBody)).children(
    h.div.class(sx(pecuniaUiStyles.viewerHead)).children(
      h.div.class(sx(pecuniaUiStyles.viewerTitle)).children(
        h.h2
          .class(sx(pecuniaUiStyles.viewerFilename))
          .children(document.originalFilename),
        h.span
          .class(sx(pecuniaUiStyles.rowMeta))
          .children(
            `${formatDay(document.documentDate)} · ${formatKilobytes(document.sizeBytes)} · ${amountText}`
          ),
        Option.isSome(document.transactionId)
          ? TxIdBadge(h, {
              key: `txid:${document.transactionId.value}`,
              props: { transactionId: document.transactionId.value },
            })
          : null
      ),
      h.div.class(sx(pecuniaUiStyles.actionRow)).children(
        h.span.class(sx(archiveBadge.style)).children(archiveBadge.label),
        viewerToggle(h, expanded),
        h.a
          .attr("href", `${fileUrlOf(document.id)}#view=FitH`)
          .attr("rel", "noopener noreferrer")
          .attr("target", "_blank")
          .class(sx(pecuniaUiStyles.headLink))
          .children("Open"),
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
    Option.isNone(document.transactionId) ? renderUnlinkedAttach(input) : null,
    h.iframe
      .attr("src", viewerUrlOf(document.id))
      .attr("title", document.originalFilename)
      .class(sx(pecuniaUiStyles.pdfFrame))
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
  readonly expanded: boolean;
  readonly h: InvoicesHtml;
  readonly profileKind: HmrcProfileKind | null;
  readonly proposals: readonly MatchProposal[];
  readonly row: InvoiceStatusRow;
  readonly unlinkedDocs: readonly InvoiceDocument[];
}

const hmrcVerdictOfRow = (
  row: InvoiceStatusRow,
  profileKind: HmrcProfileKind | null
): HmrcVerdict => {
  if (row.spendingType === "transfer") {
    return hmrcVerdictOf({
      categoryName: "Transfer",
      profileKind,
      spendingType: null,
    });
  }

  return hmrcVerdictOf({
    categoryName: row.spendingType === "business" ? "Business expense" : null,
    profileKind,
    spendingType: row.spendingType ?? null,
  });
};

const renderNeedsHumanCallout = (h: InvoicesHtml, needsHuman: NeedsHuman) => {
  const portalHref = portalHrefOf(needsHuman.portalUrl);

  return h.div
    .attr("role", "note")
    .class(sx(needsHumanStyles.callout))
    .children(
      h.p.class(sx(needsHumanStyles.title)).children("Human action needed"),
      h.p
        .class(sx(needsHumanStyles.kind))
        .children(blockerLabels[needsHuman.blockerKind]),
      h.p.class(sx(needsHumanStyles.note)).children(needsHuman.actionNote),
      portalHref === null
        ? null
        : h.a
            .attr("href", portalHref)
            .attr("rel", "noopener noreferrer")
            .attr("target", "_blank")
            .class(sx(pecuniaUiStyles.linkButton, styles.focus))
            .children("Open portal")
    );
};

const renderMissingOrExceptedPane = ({
  attachDocPick,
  exceptionDraft,
  expanded,
  h,
  profileKind,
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

  const display = rowDisplayOf(row);
  const vendorOfRow = vendorNameOf(row.merchant, row.payeeName ?? null);

  return h.div.class(sx(pecuniaUiStyles.viewerBody)).children(
    h.div.class(sx(pecuniaUiStyles.viewerHead)).children(
      h.div.class(sx(pecuniaUiStyles.viewerTitle)).children(
        h.h2.class(sx(pecuniaUiStyles.viewerFilename)).children(
          vendorOfRow.length === 0
            ? display.name
            : h.a
                .attr(
                  "href",
                  vendorHistoryHref(vendorOfRow, {
                    lineId: row.transactionId,
                  })
                )
                .attr("title", row.merchant)
                .class(sx(pecuniaUiStyles.linkButton, styles.focus))
                .children(display.name)
        ),
        display.processorBadge === null
          ? null
          : h.span
              .attr("title", "Payment processor")
              .class(sx(pecuniaUiStyles.badge))
              .children(display.processorBadge),
        h.span
          .class(sx(pecuniaUiStyles.rowMeta))
          .children(
            `${formatDay(row.paidOn)} · ${formatMinor(row.amount.minor, row.amount.currency)}`
          ),
        TxIdBadge(h, {
          key: `txid:${row.transactionId}`,
          props: { transactionId: row.transactionId },
        })
      ),
      h.div
        .class(sx(pecuniaUiStyles.actionRow))
        .children(
          h.span
            .class(sx(statusPillStyleOf(row.status)))
            .children(statusLabelOf(row.status)),
          renderHmrcBadge(h, hmrcVerdictOfRow(row, profileKind)),
          viewerToggle(h, expanded)
        )
    ),
    h.div
      .class(sx(pecuniaUiStyles.panelBody, pecuniaUiStyles.stackCol))
      .children(
        row.needsHuman === undefined
          ? null
          : renderNeedsHumanCallout(h, row.needsHuman),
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
                .attr("src", viewerUrlOf(proposedDoc.id))
                .attr("title", proposedDoc.originalFilename)
                .class(
                  sx(pecuniaUiStyles.pdfFrame, pecuniaUiStyles.pdfFramePreview)
                )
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
  readonly expandedVendorGroup: string | null;
  readonly filter: InvoiceFilter;
  readonly filteredPayments: readonly InvoiceStatusRow[];
  readonly filteredUnlinked: readonly InvoiceDocument[];
  readonly h: InvoicesHtml;
  readonly needsHumanGrouped: boolean;
  readonly needsHumanGroups: readonly NeedsHumanVendorGroup[];
  readonly showPersonal: boolean;
}

const renderSpendingTag = (h: InvoicesHtml, label: string | null) =>
  label === null
    ? null
    : h.span.class(sx(pecuniaUiStyles.pillMuted)).children(label);

const renderPaymentRow = (
  h: InvoicesHtml,
  row: InvoiceStatusRow,
  selected: boolean,
  showPersonal: boolean
) => {
  const spendingTag = showPersonal ? spendingTagLabelOf(row) : null;
  const display = rowDisplayOf(row);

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
      .on("click", InvoicesMessage.ClickedSelectRow({ id: row.transactionId }))
      .children(
        h.div.children(
          h.span
            .attr("title", row.merchant)
            .class(sx(pecuniaUiStyles.rowTitle))
            .children(display.name),
          display.processorBadge === null
            ? null
            : h.span
                .attr("title", "Payment processor")
                .class(sx(pecuniaUiStyles.badge))
                .children(display.processorBadge),
          h.span
            .class(sx(pecuniaUiStyles.rowMeta))
            .children(
              `${formatDay(row.paidOn)} · ${formatMinor(row.amount.minor, row.amount.currency)} · #${shortTransactionId(row.transactionId)}`
            )
        ),
        h.div
          .class(sx(pecuniaUiStyles.invoiceRowBadges))
          .children(
            renderSpendingTag(h, spendingTag),
            row.needsHuman === undefined
              ? null
              : h.span
                  .attr("title", blockerLabels[row.needsHuman.blockerKind])
                  .class(sx(needsHumanStyles.badge))
                  .children("Needs human"),
            h.span
              .class(sx(statusPillStyleOf(row.status)))
              .children(statusLabelOf(row.status))
          )
      )
  );
};

interface NeedsHumanControlsInput {
  readonly blockerCounts: ReadonlyMap<NeedsHumanBlockerKind, number>;
  readonly blockerFilter: NeedsHumanBlockerKind | null;
  readonly groupCount: number;
  readonly grouped: boolean;
  readonly h: InvoicesHtml;
  readonly totalNeedsHuman: number;
  readonly visibleRows: number;
}

const renderNeedsHumanControls = ({
  blockerCounts,
  blockerFilter,
  groupCount,
  grouped,
  h,
  totalNeedsHuman,
  visibleRows,
}: NeedsHumanControlsInput) => {
  const byVendorBtn = h.button
    .attr("aria-pressed", String(grouped))
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.segment, grouped && pecuniaUiStyles.segmentOn))
    .on("click", InvoicesMessage.ClickedNeedsHumanGrouping({ grouped: true }))
    .children(`By vendor (${groupCount})`);

  const flatBtn = h.button
    .attr("aria-pressed", String(!grouped))
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.segment, !grouped && pecuniaUiStyles.segmentOn))
    .on("click", InvoicesMessage.ClickedNeedsHumanGrouping({ grouped: false }))
    .children(`Flat list (${visibleRows})`);

  const modeGroup = h.div
    .attr("aria-label", "Needs human layout")
    .attr("role", "group")
    .class(sx(needsHumanGroupStyles.pills))
    .children(byVendorBtn, flatBtn);

  const summary = h.span
    .class(sx(pecuniaUiStyles.rowMeta))
    .children(`${groupCount} vendors · ${visibleRows} payments`);

  const topRow = h.div
    .class(sx(needsHumanGroupStyles.controlsTop))
    .children(modeGroup, summary);

  const allActive = blockerFilter === null;

  const allBlockersBtn = h.button
    .attr("aria-pressed", String(allActive))
    .attr("type", "button")
    .class(sx(pecuniaUiStyles.segment, allActive && pecuniaUiStyles.segmentOn))
    .on("click", InvoicesMessage.ClickedBlockerFilter({ blocker: null }))
    .children(`All blockers ${totalNeedsHuman}`);

  const blockerButtons = blockerOrder.flatMap((kind) => {
    const count = blockerCounts.get(kind) ?? 0;

    if (count === 0) {
      return [];
    }

    const active = blockerFilter === kind;

    const btn = h.button
      .key(kind)
      .attr("aria-pressed", String(active))
      .attr("type", "button")
      .class(sx(pecuniaUiStyles.segment, active && pecuniaUiStyles.segmentOn))
      .on("click", InvoicesMessage.ClickedBlockerFilter({ blocker: kind }))
      .children(`${blockerLabels[kind]} ${count}`);

    return [btn];
  });

  const blockerRow = h.div
    .attr("aria-label", "Filter by blocker")
    .attr("role", "group")
    .class(sx(needsHumanGroupStyles.pills))
    .children(allBlockersBtn, ...blockerButtons);

  return h.div
    .class(sx(needsHumanGroupStyles.controls))
    .children(topRow, blockerRow);
};

interface VendorGroupRowInput {
  readonly activeRow: InvoiceStatusRow | undefined;
  readonly expanded: boolean;
  readonly group: NeedsHumanVendorGroup;
  readonly h: InvoicesHtml;
  readonly showPersonal: boolean;
}

const renderNeedsHumanVendorGroup = ({
  activeRow,
  expanded,
  group,
  h,
  showPersonal,
}: VendorGroupRowInput) => {
  const firstRowId = group.rows[0]?.transactionId ?? "";

  const chevron = h.span
    .attr("aria-hidden", "true")
    .class(sx(needsHumanGroupStyles.chevron))
    .children(expanded ? "▾" : "▸");

  const vendorTitle = h.span
    .class(sx(pecuniaUiStyles.rowTitle))
    .children(group.vendor);

  const countPill = h.span
    .class(sx(needsHumanGroupStyles.countBadge))
    .children(`${group.rows.length}×`);

  const heading = h.span
    .class(sx(needsHumanGroupStyles.vendorHeading))
    .children(chevron, vendorTitle, countPill);

  const badgeItems = group.blockers.map((kind) =>
    h.span
      .key(kind)
      .class(sx(needsHumanStyles.badge))
      .children(blockerLabels[kind])
  );

  const blockerBadges = h.div
    .class(sx(needsHumanGroupStyles.pills))
    .children(badgeItems);

  const topLine = h.div
    .class(sx(needsHumanGroupStyles.cardTop))
    .children(heading, blockerBadges);

  const span = dateSpanOf(group.earliestDate, group.latestDate);

  const metaLine = h.span
    .class(sx(pecuniaUiStyles.rowMeta))
    .children(`${span} · ${group.totalsText}`);

  const noteLine =
    group.actionNote.length > 0
      ? h.p
          .class(sx(needsHumanGroupStyles.noteSnippet))
          .children(group.actionNote)
      : null;

  const clickGroup = InvoicesMessage.ClickedVendorGroup({
    firstRowId,
    vendor: group.vendor,
  });

  const toggleBtn = h.button
    .attr("aria-expanded", String(expanded))
    .attr("type", "button")
    .class(sx(needsHumanGroupStyles.cardHead))
    .on("click", clickGroup)
    .children(topLine, metaLine, noteLine);

  const portalLink =
    group.portalHref === null
      ? null
      : h.a
          .attr("href", group.portalHref)
          .attr("rel", "noopener noreferrer")
          .attr("target", "_blank")
          .class(sx(needsHumanGroupStyles.portalLink))
          .children("Open portal ↗");

  const hint = h.span
    .class(sx(pecuniaUiStyles.rowMeta))
    .children(expanded ? "Hide payments" : "Show payments");

  const footer = h.div
    .class(sx(needsHumanGroupStyles.cardFoot))
    .children(portalLink, hint);

  const rowItems = expanded
    ? group.rows.map((row) =>
        renderPaymentRow(
          h,
          row,
          activeRow?.transactionId === row.transactionId,
          showPersonal
        )
      )
    : [];

  const nestedRows = expanded
    ? h.ul.class(sx(needsHumanGroupStyles.cardBody)).children(rowItems)
    : null;

  return h.li
    .key(group.vendor)
    .class(sx(needsHumanGroupStyles.card))
    .children(toggleBtn, footer, nestedRows);
};

const renderLeftPane = ({
  activeRow,
  activeUnlinkedDoc,
  expandedVendorGroup,
  filter,
  filteredPayments,
  filteredUnlinked,
  h,
  needsHumanGrouped,
  needsHumanGroups,
  showPersonal,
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

  if (filter === "NeedsHuman" && needsHumanGrouped) {
    const items = needsHumanGroups.map((group) =>
      renderNeedsHumanVendorGroup({
        activeRow,
        expanded: expandedVendorGroup === group.vendor,
        group,
        h,
        showPersonal,
      })
    );

    const list = h.ul.class(sx(pecuniaUiStyles.invoiceList));

    return list.children(items);
  }

  return h.ul
    .class(sx(pecuniaUiStyles.invoiceList))
    .children(
      filteredPayments.map((row) =>
        renderPaymentRow(
          h,
          row,
          activeRow?.transactionId === row.transactionId,
          showPersonal
        )
      )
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
  readonly expanded: boolean;
  readonly filter: InvoiceFilter;
  readonly h: InvoicesHtml;
  readonly missingRows: readonly InvoiceStatusRow[];
  readonly profileKind: HmrcProfileKind | null;
  readonly proposals: readonly MatchProposal[];
  readonly unlinkedDocs: readonly InvoiceDocument[];
}

const renderAttachedViewer = (
  input: RightPaneInput,
  document: InvoiceDocument
) => {
  const { activeAttachedDocs, h } = input;

  return h.div.class(sx(pecuniaUiStyles.viewerBody)).children(
    activeAttachedDocs.length > 1
      ? h.div
          .class(sx(pecuniaUiStyles.viewerHead, pecuniaUiStyles.actionRow))
          .children(
            activeAttachedDocs.map((doc) =>
              h.button
                .key(doc.id)
                .attr("type", "button")
                .class(
                  sx(
                    pecuniaUiStyles.segment,
                    document.id === doc.id && pecuniaUiStyles.segmentOn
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
      attachPaymentPick: input.attachPaymentPick,
      document,
      expanded: input.expanded,
      h,
      missingRows: input.missingRows,
      proposals: input.proposals,
    })
  );
};

const renderRightPane = (input: RightPaneInput) => {
  const { activeRow, activeUnlinkedDoc, expanded, h } = input;

  if (input.filter === "Unlinked") {
    return activeUnlinkedDoc === undefined
      ? renderViewerMessage(
          h,
          expanded,
          "Select an unlinked PDF to preview or attach it."
        )
      : renderDocumentViewer({
          attachPaymentPick: input.attachPaymentPick,
          document: activeUnlinkedDoc,
          expanded,
          h,
          missingRows: input.missingRows,
          proposals: input.proposals,
        });
  }

  if (activeRow === undefined) {
    return renderViewerMessage(
      h,
      expanded,
      "Select a payment on the left to inspect its invoice."
    );
  }

  if (input.activeAttachedDoc !== undefined) {
    return renderAttachedViewer(input, input.activeAttachedDoc);
  }

  return renderMissingOrExceptedPane({
    attachDocPick: input.attachDocPick,
    exceptionDraft: input.exceptionDraft,
    expanded,
    h,
    profileKind: input.profileKind,
    proposals: input.proposals,
    row: activeRow,
    unlinkedDocs: input.unlinkedDocs,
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
                .children(`${paymentLabelOf(row)} · ${formatDay(row.paidOn)}`)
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

interface RailHeaderInput {
  readonly coverageMonths: readonly MonthSummary[];
  readonly effectiveMonth: string | null;
  readonly h: InvoicesHtml;
  readonly uploadOpen: boolean;
}

const renderRailHeader = ({
  coverageMonths,
  effectiveMonth,
  h,
  uploadOpen,
}: RailHeaderInput) =>
  h.div.class(sx(pecuniaUiStyles.invoiceRailTop)).children(
    h.h1.class(sx(styles.pageTitle)).children("Invoices"),
    h.div.class(sx(pecuniaUiStyles.actionRow)).children(
      h.select
        .attr("aria-label", "Filter month")
        .class(sx(pecuniaUiStyles.profileSelect))
        .value(effectiveMonth ?? ALL_MONTHS)
        .on("change", ({ value }) => InvoicesMessage.ChangedMonth({ value }))
        .children(
          h.option.attr("value", ALL_MONTHS).children("All months"),
          ...coverageMonths.map((entry) =>
            h.option
              .key(entry.month)
              .attr("value", entry.month)
              .children(`${entry.month} (${entry.invoiced}/${entry.payments})`)
          )
        ),
      h.button
        .attr("type", "button")
        .class(
          sx(
            pecuniaUiStyles.button,
            uploadOpen
              ? pecuniaUiStyles.buttonActive
              : pecuniaUiStyles.buttonPrimary
          )
        )
        .on("click", InvoicesMessage.ClickedToggleUpload())
        .children(uploadOpen ? "Close upload" : "Upload PDF")
    )
  );

const renderFilterPills = (
  h: InvoicesHtml,
  filter: InvoiceFilter,
  counts: Readonly<Record<InvoiceFilter, number>>
) =>
  h.div
    .attr("aria-label", "Filter invoices")
    .attr("role", "group")
    .class(sx(pecuniaUiStyles.invoicePills))
    .children(
      filterChoices.map((choice) =>
        h.button
          .key(choice.id)
          .attr("type", "button")
          .attr("aria-pressed", String(filter === choice.id))
          .class(
            sx(
              pecuniaUiStyles.segment,
              filter === choice.id && pecuniaUiStyles.segmentOn
            )
          )
          .on("click", InvoicesMessage.ClickedFilter({ filter: choice.id }))
          .children(`${choice.label} ${counts[choice.id]}`)
      )
    );

const renderSearchRow = (h: InvoicesHtml, search: string) =>
  h.div.class(sx(pecuniaUiStyles.invoiceSearchRow)).children(
    h.input
      .attr("aria-label", "Search invoices")
      .attr("placeholder", "Search merchant or filename…")
      .attr("type", "search")
      .class(sx(pecuniaUiStyles.input, pecuniaUiStyles.invoiceSearch))
      .value(search)
      .on("input", ({ value }) => InvoicesMessage.UpdatedSearch({ value })),
    h.button
      .attr("aria-label", "Previous invoice")
      .attr("title", "Previous invoice (k)")
      .attr("type", "button")
      .class(sx(pecuniaUiStyles.button))
      .on("click", InvoicesMessage.PressedPrevious())
      .children("k"),
    h.button
      .attr("aria-label", "Next invoice")
      .attr("title", "Next invoice (j)")
      .attr("type", "button")
      .class(sx(pecuniaUiStyles.button))
      .on("click", InvoicesMessage.PressedNext())
      .children("j")
  );

const renderFeedback = (h: InvoicesHtml, feedback: string | null) =>
  feedback === null
    ? null
    : h.p
        .attr("role", "status")
        .class(sx(pecuniaUiStyles.feedback))
        .children(feedback);

interface StatusNotice {
  readonly alert: boolean;
  readonly text: string;
}

const renderRailList = (
  h: InvoicesHtml,
  notice: StatusNotice | null,
  list: LeftPaneInput
) => {
  if (notice === null) {
    return renderLeftPane(list);
  }

  return notice.alert
    ? h.p
        .attr("role", "alert")
        .class(sx(pecuniaUiStyles.feedback, pecuniaUiStyles.panelBody))
        .children(notice.text)
    : h.p
        .class(sx(pecuniaUiStyles.muted, pecuniaUiStyles.panelBody))
        .children(notice.text);
};

interface SummaryRowInput {
  readonly coveragePct: number;
  readonly h: InvoicesHtml;
  readonly hiddenPersonalCount: number;
  readonly showPersonal: boolean;
}

const renderSummaryRow = ({
  coveragePct,
  h,
  hiddenPersonalCount,
  showPersonal,
}: SummaryRowInput) =>
  h.div.class(sx(pecuniaUiStyles.invoiceSummaryRow)).children(
    h.p
      .class(sx(pecuniaUiStyles.invoiceSummary))
      .children(`${coveragePct}% covered`),
    hiddenPersonalCount > 0 || showPersonal
      ? h.button
          .attr("aria-pressed", String(showPersonal))
          .attr("type", "button")
          .class(
            sx(
              pecuniaUiStyles.invoicePersonalToggle,
              showPersonal && pecuniaUiStyles.segmentOn
            )
          )
          .on("click", InvoicesMessage.ClickedTogglePersonal())
          .children(
            showPersonal
              ? `Hide personal (${hiddenPersonalCount})`
              : `Show personal (${hiddenPersonalCount})`
          )
      : null
  );

interface DriveArchiveBarInput {
  readonly driveFolderDraft: string;
  readonly drivePlace: ArchivePlace | undefined;
  readonly h: InvoicesHtml;
  readonly placesLoaded: boolean;
  readonly stats: DriveArchiveStats;
  readonly unlinkedCount: number;
}

const renderDriveFolderForm = (h: InvoicesHtml, driveFolderDraft: string) =>
  h.div.class(sx(pecuniaUiStyles.invoiceArchiveForm)).children(
    h.input
      .attr("aria-label", "Google Drive folder ID or URL")
      .attr("placeholder", "Google Drive folder ID or URL")
      .attr("type", "text")
      .class(sx(pecuniaUiStyles.input, pecuniaUiStyles.invoiceArchiveInput))
      .value(driveFolderDraft)
      .on("input", ({ value }) =>
        InvoicesMessage.UpdatedDriveFolderDraft({ value })
      ),
    h.button
      .attr("type", "button")
      .class(
        sx(
          pecuniaUiStyles.button,
          pecuniaUiStyles.buttonPrimary,
          pecuniaUiStyles.invoiceCompactBtn
        )
      )
      .on("click", InvoicesMessage.SubmittedDriveFolder())
      .children("Save Drive folder")
  );

const renderDriveFolderActions = (h: InvoicesHtml, drivePlace: ArchivePlace) =>
  h.div.class(sx(pecuniaUiStyles.actionRow)).children(
    h.a
      .attr(
        "href",
        `https://drive.google.com/drive/folders/${encodeURIComponent(drivePlace.rootRef)}`
      )
      .attr("rel", "noopener noreferrer")
      .attr("target", "_blank")
      .class(sx(pecuniaUiStyles.headLink, pecuniaUiStyles.invoiceCompactLink))
      .children("Open Drive folder"),
    h.button
      .attr("type", "button")
      .class(sx(pecuniaUiStyles.button, pecuniaUiStyles.invoiceCompactBtn))
      .on("click", InvoicesMessage.ClickedSyncDrive())
      .children("Sync to Drive")
  );

const renderDriveFolderControls = ({
  driveFolderDraft,
  drivePlace,
  h,
  placesLoaded,
}: DriveArchiveBarInput) => {
  if (!placesLoaded) {
    return null;
  }

  return drivePlace === undefined
    ? renderDriveFolderForm(h, driveFolderDraft)
    : renderDriveFolderActions(h, drivePlace);
};

const renderDriveArchiveBar = (input: DriveArchiveBarInput) =>
  input.h.div
    .class(sx(pecuniaUiStyles.invoiceArchiveBar))
    .children(
      input.h.span
        .class(sx(pecuniaUiStyles.invoiceSummary))
        .children(
          `Drive archive: ${input.stats.archived}/${input.stats.total} archived`
        ),
      input.stats.failed > 0
        ? input.h.span
            .class(sx(pecuniaUiStyles.pillWarn))
            .children(`${input.stats.failed} failed`)
        : null,
      renderDriveFolderControls(input),
      input.unlinkedCount > 0
        ? input.h.button
            .attr("type", "button")
            .class(
              sx(pecuniaUiStyles.button, pecuniaUiStyles.invoiceCompactBtn)
            )
            .on("click", InvoicesMessage.ClickedAutoMatch())
            .children(`Auto-match PDFs (${input.unlinkedCount})`)
        : null
    );

interface DetailQueryFailures {
  readonly coverage: boolean;
  readonly documents: boolean;
  readonly matches: boolean;
  readonly places: boolean;
}

const detailFailureTextOf = (failures: DetailQueryFailures): string | null => {
  const failed = [
    failures.documents ? "invoice documents" : null,
    failures.coverage ? "coverage months" : null,
    failures.matches ? "match suggestions" : null,
    failures.places ? "Drive archive settings" : null,
  ].filter(Predicate.isNotNull);

  return failed.length === 0
    ? null
    : `Could not load ${failed.join(", ")}. Reload the page to try again.`;
};

const renderDetailAlert = (h: InvoicesHtml, text: string | null) =>
  text === null
    ? null
    : h.p
        .attr("role", "alert")
        .class(sx(pecuniaUiStyles.feedback, pecuniaUiStyles.panelBody))
        .children(text);

interface SelectionMoveInput {
  readonly allRows: readonly InvoiceStatusRow[];
  readonly blockerFilter: NeedsHumanBlockerKind | null;
  readonly coverageMonths: readonly InvoiceCoverageMonth[];
  readonly currentId: string | null;
  readonly delta: -1 | 1;
  readonly documents: readonly InvoiceDocument[];
  readonly filter: InvoiceFilter;
  readonly monthChoice: string | null;
  readonly search: string;
  readonly showPersonal: boolean;
  readonly statusLoaded: boolean;
}

const movedSelectionIdOf = ({
  allRows,
  blockerFilter,
  coverageMonths,
  currentId,
  delta,
  documents,
  filter,
  monthChoice,
  search,
  showPersonal,
  statusLoaded,
}: SelectionMoveInput): string | null => {
  const visibleMonths = dropdownMonthsOf(
    allRows,
    statusLoaded,
    coverageMonths,
    showPersonal,
    monthChoice
  );

  const monthScopedRows = rowsInMonthOf(
    allRows,
    effectiveMonthOf(monthChoice, visibleMonths)
  );

  const eligibleMonthRows = eligibleRowsOf(monthScopedRows, showPersonal);

  const ids = visibleIdsFrom(
    eligibleMonthRows,
    documents,
    filter,
    blockerFilter,
    search
  );

  return nextSelectedId(ids, currentId, delta);
};

interface DerivedViewInput {
  readonly allDocuments: readonly InvoiceDocument[];
  readonly allRows: readonly InvoiceStatusRow[];
  readonly blockerFilter: NeedsHumanBlockerKind | null;
  readonly fallbackMonths: readonly InvoiceCoverageMonth[];
  readonly filter: InvoiceFilter;
  readonly monthChoice: string | null;
  readonly search: string;
  readonly selectedDocId: string | null;
  readonly selectedId: string | null;
  readonly showPersonal: boolean;
  readonly statusLoaded: boolean;
}

const deriveInvoicesViewData = ({
  allDocuments,
  allRows,
  blockerFilter,
  fallbackMonths,
  filter,
  monthChoice,
  search,
  selectedDocId,
  selectedId,
  showPersonal,
  statusLoaded,
}: DerivedViewInput) => {
  const documentsById = new Map(
    allDocuments.map((doc) => [doc.id, doc] as const)
  );

  const unlinkedDocs = allDocuments.filter((doc) =>
    Option.isNone(doc.transactionId)
  );

  const visibleMonths = dropdownMonthsOf(
    allRows,
    statusLoaded,
    fallbackMonths,
    showPersonal,
    monthChoice
  );

  const effectiveMonth = effectiveMonthOf(monthChoice, visibleMonths);
  const monthScopedRows = rowsInMonthOf(allRows, effectiveMonth);
  const eligibleMonthRows = eligibleRowsOf(monthScopedRows, showPersonal);
  const hiddenPersonalCount = hiddenPersonalCountOf(monthScopedRows);

  const missingRows = eligibleRowsOf(allRows, showPersonal).filter((row) =>
    Predicate.isTagged(row.status, "Missing")
  );

  const counts = countsOf(eligibleMonthRows, unlinkedDocs.length);

  const baseFilteredPayments = filterPaymentRows(
    eligibleMonthRows,
    filter,
    search,
    documentsById
  );

  const needsHumanBlockerCounts =
    filter === "NeedsHuman"
      ? blockerCountsOf(baseFilteredPayments)
      : new Map<NeedsHumanBlockerKind, number>();

  const filteredPayments =
    filter === "NeedsHuman"
      ? filterByBlockerOf(baseFilteredPayments, blockerFilter)
      : baseFilteredPayments;

  const needsHumanGroups =
    filter === "NeedsHuman" ? needsHumanGroupsOf(filteredPayments) : [];

  const filteredUnlinked = filterUnlinkedDocuments(allDocuments, search);

  const selection = resolveActiveSelection(
    filter,
    selectedId,
    selectedDocId,
    filteredPayments,
    filteredUnlinked,
    documentsById
  );

  return {
    ...selection,
    counts,
    effectiveMonth,
    filteredPayments,
    filteredUnlinked,
    hiddenPersonalCount,
    missingRows,
    needsHumanBlockerCounts,
    needsHumanGroups,
    needsHumanTotal: baseFilteredPayments.length,
    unlinkedDocs,
    visibleMonths,
  };
};

export const InvoicesPage = Html.component({
  message: InvoicesMessage,
  model: Schema.Struct({
    attachDocPick: Schema.String,
    attachPaymentPick: Schema.String,
    blockerFilter: Schema.NullOr(BlockerKindSchema),
    driveFolderDraft: Schema.String,
    exceptionDraft: Schema.String,
    expandedVendorGroup: Schema.NullOr(Schema.String),
    feedback: Schema.NullOr(Schema.String),
    filter: InvoiceFilterSchema,
    mobileSheetOpen: Schema.Boolean,
    monthChoice: Schema.NullOr(Schema.String),
    needsHumanGrouped: Schema.Boolean,
    search: Schema.String,
    selectedDocId: Schema.NullOr(Schema.String),
    selectedId: Schema.NullOr(Schema.String),
    showPersonal: Schema.Boolean,
    timeframe: TimeframeSchema,
    uploadDate: Schema.String,
    uploadOpen: Schema.Boolean,
    uploadTargetId: Schema.String,
    viewerExpanded: Schema.Boolean,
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
    setup: {
      args: () => ({}),
      query: ReadSetupQuery,
    },
    status: {
      args: ({ model, props, queries }) =>
        props.profileId.length === 0 || !AsyncResult.isSuccess(queries.today)
          ? undefined
          : {
              month: statusMonthOf(model.timeframe, queries.today.value),
              profileId: props.profileId,
            },
      query: ListInvoiceStatusQuery,
    },
    today: {
      args: () => ({}),
      query: ReadTodayQuery,
    },
  },
}).make({
  head: () => [Head.title("Invoices")],
  init: () => {
    const params = readSearchParams();
    const filter = filterOfParam(params.get("filter"));
    const windowParam = timeframeOfParam(params.get("window"));

    const timeframe =
      windowParam ?? (filter === "NeedsHuman" ? "All" : DEFAULT_TIMEFRAME);

    const monthChoice =
      filter === "NeedsHuman" && windowParam === null
        ? ALL_MONTHS
        : monthChoiceOfTimeframe(timeframe);

    return {
      attachDocPick: "",
      attachPaymentPick: "",
      blockerFilter:
        filter === "NeedsHuman" ? blockerOfParam(params.get("blocker")) : null,
      driveFolderDraft: "",
      exceptionDraft: "",
      expandedVendorGroup: null,
      feedback: null,
      filter,
      mobileSheetOpen: false,
      monthChoice,
      needsHumanGrouped: true,
      search: params.get("q") ?? "",
      selectedDocId: null,
      selectedId: null,
      showPersonal: params.get("personal") === "1",
      timeframe,
      uploadDate: "",
      uploadOpen: false,
      uploadTargetId: "",
      viewerExpanded: false,
    };
  },
  subscriptions: () => [
    HtmlSubscription.shortcuts([
      { key: "Escape", message: InvoicesMessage.ClickedCloseMobileSheet() },
      { key: "j", message: InvoicesMessage.PressedNext() },
      { key: "k", message: InvoicesMessage.PressedPrevious() },
    ]),
  ],
  update: ($, message) => {
    const moveSelection = (delta: -1 | 1) => {
      const statusLoaded = AsyncResult.isSuccess($.queries.status);

      const today = AsyncResult.isSuccess($.queries.today)
        ? $.queries.today.value
        : null;

      const selectedId = movedSelectionIdOf({
        allRows: rowsInTimeframeOf(
          statusLoaded ? $.queries.status.value.rows : [],
          boundsOf($.model.timeframe, today)
        ),
        blockerFilter: $.model.blockerFilter,
        coverageMonths: AsyncResult.isSuccess($.queries.coverage)
          ? $.queries.coverage.value.months
          : [],
        currentId: $.model.selectedId,
        delta,
        documents: AsyncResult.isSuccess($.queries.documents)
          ? $.queries.documents.value.documents
          : [],
        filter: $.model.filter,
        monthChoice: $.model.monthChoice,
        search: $.model.search,
        showPersonal: $.model.showPersonal,
        statusLoaded,
      });

      return $.evolve({
        exceptionDraft: "",
        selectedDocId: null,
        selectedId,
      });
    };

    return InvoicesMessage.match(message, {
      ChangedAttachDocPick: ({ value }) => $.evolve({ attachDocPick: value }),
      ChangedAttachPaymentPick: ({ value }) =>
        $.evolve({ attachPaymentPick: value }),
      ChangedMonth: ({ value }) =>
        $.evolve({
          feedback: null,
          mobileSheetOpen: false,
          monthChoice: value.length === 0 ? ALL_MONTHS : value,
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
      ClickedAutoMatch: () =>
        $.evolve({ feedback: "Matching unlinked PDFs…" }).run(
          AutoMatchInvoicesCommand.make({ profileId: $.props.profileId }).pipe(
            Command.match({
              onFailure: (error) =>
                InvoicesMessage.FailedAction({ message: error.message }),
              onSuccess: (summary) =>
                InvoicesMessage.SucceededAutoMatch(summary),
            })
          )
        ),
      ClickedBlockerFilter: ({ blocker }) =>
        $.evolve({
          blockerFilter: blocker,
          exceptionDraft: "",
          expandedVendorGroup: null,
          feedback: null,
          mobileSheetOpen: false,
          selectedDocId: null,
          selectedId: null,
        }).run(syncInvoicesUrl({ ...$.model, blockerFilter: blocker })),
      ClickedCloseMobileSheet: () => $.evolve({ mobileSheetOpen: false }),
      ClickedFilter: ({ filter }) => {
        const expandForNeedsHuman = filter === "NeedsHuman";
        const nextBlocker = expandForNeedsHuman ? $.model.blockerFilter : null;
        const nextTimeframe = expandForNeedsHuman ? "All" : $.model.timeframe;

        const nextMonthChoice = expandForNeedsHuman
          ? ALL_MONTHS
          : $.model.monthChoice;

        return $.evolve({
          blockerFilter: nextBlocker,
          exceptionDraft: "",
          expandedVendorGroup: null,
          feedback: null,
          filter,
          mobileSheetOpen: false,
          monthChoice: nextMonthChoice,
          selectedDocId: null,
          selectedId: null,
          timeframe: nextTimeframe,
        }).run(
          replaceUrlParams({
            blocker: expandForNeedsHuman ? nextBlocker : null,
            filter: filterParamOf(filter),
            personal: $.model.showPersonal ? "1" : null,
            q: $.model.search,
            window: timeframeParamOf(nextTimeframe),
          })
        );
      },
      ClickedNeedsHumanGrouping: ({ grouped }) =>
        $.evolve({ expandedVendorGroup: null, needsHumanGrouped: grouped }),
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
          mobileSheetOpen: true,
          selectedDocId: null,
          selectedId: id,
        }),
      ClickedSyncDrive: () =>
        $.evolve({ feedback: "Syncing PDFs to Google Drive…" }).run(
          SyncDriveArchiveCommand.make({ profileId: $.props.profileId }).pipe(
            Command.match({
              onFailure: (error) =>
                InvoicesMessage.FailedAction({ message: error.message }),
              onSuccess: (summary) =>
                InvoicesMessage.SucceededDriveSync(summary),
            })
          )
        ),
      ClickedTimeframe: ({ timeframe }) =>
        $.evolve({
          exceptionDraft: "",
          feedback: null,
          mobileSheetOpen: false,
          monthChoice: monthChoiceOfTimeframe(timeframe),
          selectedDocId: null,
          selectedId: null,
          timeframe,
        }).run(replaceUrlParams({ window: timeframeParamOf(timeframe) })),
      ClickedTogglePersonal: () => {
        const showPersonal = !$.model.showPersonal;

        return $.evolve({ showPersonal }).run(
          syncInvoicesUrl({ ...$.model, showPersonal })
        );
      },
      ClickedToggleUpload: () =>
        $.evolve({ feedback: null, uploadOpen: !$.model.uploadOpen }),
      ClickedToggleViewerExpanded: () =>
        $.evolve({ viewerExpanded: !$.model.viewerExpanded }),
      ClickedVendorGroup: ({ firstRowId, vendor }) =>
        $.evolve({
          exceptionDraft: "",
          expandedVendorGroup:
            $.model.expandedVendorGroup === vendor ? null : vendor,
          feedback: null,
          selectedDocId: null,
          selectedId: firstRowId.length > 0 ? firstRowId : $.model.selectedId,
        }),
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
      SubmittedDriveFolder: () => {
        const rootRef = parseDriveFolderId($.model.driveFolderDraft);

        if (rootRef === null) {
          return $.evolve({
            feedback:
              "Paste a Google Drive folder URL or folder ID before saving.",
          });
        }

        return $.evolve({ feedback: "Saving Google Drive folder…" }).run(
          SetArchivePlaceCommand.make({
            blocklist: [],
            profileId: $.props.profileId,
            provider: "drive",
            rootRef,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                InvoicesMessage.FailedAction({ message: error.message }),
              onSuccess: () => InvoicesMessage.SucceededSaveDriveFolder(),
            })
          )
        );
      },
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
      SucceededAutoMatch: (summary) =>
        $.evolve({ feedback: formatAutoMatchNotice(summary) }),
      SucceededDriveSync: (summary) =>
        $.evolve({ feedback: formatDriveSyncNotice(summary) }),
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
      SucceededSaveDriveFolder: () =>
        $.evolve({
          driveFolderDraft: "",
          feedback: "Google Drive archive folder saved to D1.",
        }),
      SucceededUpload: ({ filename, status }) =>
        $.evolve({
          feedback:
            status === "existing"
              ? `${filename} was already stored in the vault.`
              : `Uploaded ${filename} and saved to D1.`,
          uploadOpen: false,
        }),
      UpdatedDriveFolderDraft: ({ value }) =>
        $.evolve({ driveFolderDraft: value }),
      UpdatedExceptionDraft: ({ value }) => $.evolve({ exceptionDraft: value }),
      UpdatedSearch: ({ value }) =>
        $.evolve({ search: value, selectedDocId: null }).run(
          syncInvoicesUrl({ ...$.model, search: value })
        ),
    });
  },
  view: (h, model) => {
    const statusLoaded = AsyncResult.isSuccess(h.queries.status);

    const profileKind = hmrcProfileKindOf(
      AsyncResult.isSuccess(h.queries.setup)
        ? h.queries.setup.value.profiles.find(
            (profile) => profile.id === h.props.profileId
          )
        : undefined
    );

    const today = AsyncResult.isSuccess(h.queries.today)
      ? h.queries.today.value
      : null;

    const allDocuments = AsyncResult.isSuccess(h.queries.documents)
      ? h.queries.documents.value.documents
      : [];

    const {
      activeAttachedDoc,
      activeAttachedDocs,
      activeRow,
      activeUnlinkedDoc,
      counts,
      effectiveMonth,
      filteredPayments,
      filteredUnlinked,
      hiddenPersonalCount,
      missingRows,
      needsHumanBlockerCounts,
      needsHumanGroups,
      needsHumanTotal,
      unlinkedDocs,
      visibleMonths,
    } = deriveInvoicesViewData({
      allDocuments,
      allRows: rowsInTimeframeOf(
        statusLoaded ? h.queries.status.value.rows : [],
        boundsOf(model.timeframe, today)
      ),
      blockerFilter: model.blockerFilter,
      fallbackMonths: AsyncResult.isSuccess(h.queries.coverage)
        ? h.queries.coverage.value.months
        : [],
      filter: model.filter,
      monthChoice: model.monthChoice,
      search: model.search,
      selectedDocId: model.selectedDocId,
      selectedId: model.selectedId,
      showPersonal: model.showPersonal,
      statusLoaded,
    });

    const proposals = AsyncResult.isSuccess(h.queries.matches)
      ? h.queries.matches.value.proposals
      : [];

    const placesLoaded = AsyncResult.isSuccess(h.queries.places);

    const places = AsyncResult.isSuccess(h.queries.places)
      ? h.queries.places.value.places
      : [];

    const detailFailure = detailFailureTextOf({
      coverage: AsyncResult.isFailure(h.queries.coverage),
      documents: AsyncResult.isFailure(h.queries.documents),
      matches: AsyncResult.isFailure(h.queries.matches),
      places: AsyncResult.isFailure(h.queries.places),
    });

    const drivePlace = drivePlaceOf(places);
    const driveStats = driveArchiveStatsOf(allDocuments);

    const statusNotice = AsyncResult.match(h.queries.status, {
      onFailure: ({ cause }) => ({
        alert: true,
        text: `Could not load invoices: ${String(cause)}`,
      }),
      onInitial: () => ({ alert: false, text: "Loading invoices…" }),
      onSuccess: () => null,
    });

    const rail = model.viewerExpanded
      ? null
      : h.div
          .class(sx(pecuniaUiStyles.panel, pecuniaUiStyles.invoiceRail))
          .children(
            renderRailHeader({
              coverageMonths: visibleMonths,
              effectiveMonth,
              h,
              uploadOpen: model.uploadOpen,
            }),
            timeframeControl(h, model.timeframe, (timeframe) =>
              InvoicesMessage.ClickedTimeframe({ timeframe })
            ),
            renderFilterPills(h, model.filter, counts),
            renderSummaryRow({
              coveragePct: coveragePctOf(counts),
              h,
              hiddenPersonalCount,
              showPersonal: model.showPersonal,
            }),
            renderDriveArchiveBar({
              driveFolderDraft: model.driveFolderDraft,
              drivePlace,
              h,
              placesLoaded,
              stats: driveStats,
              unlinkedCount: unlinkedDocs.length,
            }),
            renderDetailAlert(h, detailFailure),
            renderSearchRow(h, model.search),
            model.uploadOpen
              ? uploadDrawerPanel(
                  h,
                  model.uploadDate,
                  model.uploadTargetId,
                  missingRows
                )
              : null,
            renderFeedback(h, model.feedback),
            model.filter === "NeedsHuman" && statusNotice === null
              ? renderNeedsHumanControls({
                  blockerCounts: needsHumanBlockerCounts,
                  blockerFilter: model.blockerFilter,
                  groupCount: needsHumanGroups.length,
                  grouped: model.needsHumanGrouped,
                  h,
                  totalNeedsHuman: needsHumanTotal,
                  visibleRows: filteredPayments.length,
                })
              : null,
            h.div.class(sx(pecuniaUiStyles.invoiceRailList)).children(
              renderRailList(h, statusNotice, {
                activeRow,
                activeUnlinkedDoc,
                expandedVendorGroup: model.expandedVendorGroup,
                filter: model.filter,
                filteredPayments,
                filteredUnlinked,
                h,
                needsHumanGrouped: model.needsHumanGrouped,
                needsHumanGroups,
                showPersonal: model.showPersonal,
              })
            )
          );

    return h.section
      .attr("aria-label", "Invoices")
      .class(
        sx(
          pecuniaUiStyles.invoiceWorkspace,
          model.viewerExpanded && pecuniaUiStyles.invoiceWorkspaceExpanded
        )
      )
      .children(
        rail,
        renderMobileSheetBackdrop(h, model.mobileSheetOpen),
        h.div
          .class(
            sx(
              pecuniaUiStyles.panel,
              pecuniaUiStyles.invoiceViewerPane,
              mobileSheetStyles.sheetBase,
              model.mobileSheetOpen
                ? mobileSheetStyles.sheetOpen
                : mobileSheetStyles.sheetClosed
            )
          )
          .children(
            renderMobileSheetBar(h),
            model.viewerExpanded ? renderFeedback(h, model.feedback) : null,
            renderRightPane({
              activeAttachedDoc,
              activeAttachedDocs,
              activeRow,
              activeUnlinkedDoc,
              attachDocPick: model.attachDocPick,
              attachPaymentPick: model.attachPaymentPick,
              exceptionDraft: model.exceptionDraft,
              expanded: model.viewerExpanded,
              filter: model.filter,
              h,
              missingRows,
              profileKind,
              proposals,
              unlinkedDocs,
            })
          )
      );
  },
});
