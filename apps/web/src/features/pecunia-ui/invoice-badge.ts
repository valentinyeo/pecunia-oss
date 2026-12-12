import type { Html } from "@effect/ui/html";
import type { BankLine, LineInvoiceStatus } from "@pecunia/bank-lines/model";

import { PecuniaRoute } from "../../client/pecunia-ui/route.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";

type InvoiceIcon = "alert" | "check" | "dash";

export interface InvoiceBadgeLook {
  readonly filter: "archived" | "excepted" | "invoiced" | "missing";
  readonly icon: InvoiceIcon;
  readonly label: string;
  readonly title: string;
  readonly tone: "muted" | "ok" | "warn";
}

export interface InvoiceBadgeOptions {
  readonly labelled?: boolean;
  readonly newTab?: boolean;
}

const looks: Readonly<Record<LineInvoiceStatus, InvoiceBadgeLook>> = {
  archived: {
    filter: "archived",
    icon: "check",
    label: "Invoice",
    title: "Invoice archived to Drive",
    tone: "ok",
  },
  attached: {
    filter: "invoiced",
    icon: "check",
    label: "Invoice",
    title: "Invoice attached, not yet archived",
    tone: "ok",
  },
  excepted: {
    filter: "excepted",
    icon: "dash",
    label: "No invoice needed",
    title: "No invoice needed for this payment",
    tone: "muted",
  },
  missing: {
    filter: "missing",
    icon: "alert",
    label: "Missing invoice",
    title: "Missing invoice: upload or resolve it on Invoices",
    tone: "warn",
  },
};

const toneStyles = {
  muted: pecuniaUiStyles.pillMuted,
  ok: pecuniaUiStyles.pillOk,
  warn: pecuniaUiStyles.pillWarn,
} as const;

const DOCUMENT_OUTLINE = "M4 1.75h5l3 3v9.5H4z";

const iconMarks: Readonly<Record<InvoiceIcon, readonly string[]>> = {
  alert: ["M8 7.5v2.5", "M8 12.25v.01"],
  check: ["M6 10.25l1.5 1.5 2.75-3"],
  dash: ["M6 10.5h4"],
};

export const invoiceBadgeOf = (status: LineInvoiceStatus): InvoiceBadgeLook =>
  looks[status];

const searchTextOf = ({ raw }: BankLine): string => {
  const merchant =
    raw.merchant.trim() || raw.description.trim() || raw.reference.trim();

  return merchant.slice(0, 200).trim();
};

export const invoiceHrefForLine = (
  line: BankLine,
  profileSlug: string | null
): string => {
  const params = new URLSearchParams();

  if (profileSlug !== null && profileSlug.length > 0) {
    params.set("profile", profileSlug);
  }

  const search = searchTextOf(line);

  if (search.length > 0) {
    params.set("q", search);
  }

  if (line.invoiceStatus !== undefined) {
    params.set("filter", invoiceBadgeOf(line.invoiceStatus).filter);
  }

  params.set("window", "all");

  return `${PecuniaRoute.print(PecuniaRoute.Invoices())}?${params.toString()}`;
};

export const invoiceFileHref = (line: BankLine): string | null =>
  line.invoiceDocumentId === undefined
    ? null
    : `/app/invoices/${encodeURIComponent(line.invoiceDocumentId)}/file`;

const renderIcon = <Msg>(h: Html.H<Msg>, icon: InvoiceIcon) =>
  h
    .el("svg")
    .attr("aria-hidden", "true")
    .attr("fill", "none")
    .attr("height", "14")
    .attr("stroke", "currentColor")
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round")
    .attr("stroke-width", "1.5")
    .attr("viewBox", "0 0 16 16")
    .attr("width", "14")
    .children(
      h.el("path").attr("d", DOCUMENT_OUTLINE),
      ...iconMarks[icon].map((mark) => h.el("path").attr("d", mark))
    );

export const renderInvoiceBadge = <Msg>(
  h: Html.H<Msg>,
  line: BankLine,
  profileSlug: string | null,
  options: InvoiceBadgeOptions = {}
) => {
  if (line.invoiceStatus === undefined) {
    return null;
  }

  const look = invoiceBadgeOf(line.invoiceStatus);
  const labelled = options.labelled === true;

  const badge = h.a
    .attr("aria-label", look.title)
    .attr("href", invoiceHrefForLine(line, profileSlug))
    .attr("title", look.title)
    .class(
      sx(
        toneStyles[look.tone],
        pecuniaUiStyles.invoiceBadge,
        !labelled && pecuniaUiStyles.invoiceBadgeCompact,
        styles.focus
      )
    );

  const target =
    options.newTab === true
      ? badge.attr("rel", "noopener noreferrer").attr("target", "_blank")
      : badge;

  return target.children(
    renderIcon(h, look.icon),
    labelled ? look.label : null
  );
};
