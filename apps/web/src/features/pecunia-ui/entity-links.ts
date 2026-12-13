import type { CategoryReference, Direction, Payment } from "@pecunia/reporting";
import { canonicalVendorName } from "@pecunia/reporting";
import { Match, Option } from "effect";

import { PecuniaRoute } from "../../client/pecunia-ui/route.js";
import { readSearchParams } from "../../client/pecunia-ui/url-state.js";

export interface EntityLinkOptions {
  readonly profile?: string | null;
}

export interface VendorLinkOptions extends EntityLinkOptions {
  readonly lineId?: string;
}

type QueryEntry = readonly [string, string | null];

const profileOf = (options: EntityLinkOptions): string | null =>
  options.profile === undefined
    ? readSearchParams().get("profile")
    : options.profile;

const hrefOf = (path: string, entries: readonly QueryEntry[]): string => {
  const params = new URLSearchParams();

  for (const [key, value] of entries) {
    if (value !== null && value.length > 0) {
      params.set(key, value);
    }
  }

  return `${path}?${params.toString()}`;
};

export const vendorNameOf = (
  merchant: string,
  payeeName: string | null = null
): string =>
  payeeName !== null && payeeName.trim().length > 0
    ? payeeName
    : canonicalVendorName(merchant);

export const vendorHistoryHref = (
  vendor: string,
  options: VendorLinkOptions = {}
): string =>
  hrefOf(PecuniaRoute.print(PecuniaRoute.FixedCosts()), [
    ["profile", profileOf(options)],
    ["vendor", vendor],
    ["history", "all-dates"],
    ["line", options.lineId ?? null],
  ]);

export const categoryOverviewHref = (
  categoryId: string,
  categoryName: string,
  options: EntityLinkOptions = {}
): string =>
  hrefOf(PecuniaRoute.print(PecuniaRoute.Spending()), [
    ["profile", profileOf(options)],
    ["category", categoryId],
    ["categoryName", categoryName],
  ]);

export const transactionsSearchHref = (
  query: string,
  options: EntityLinkOptions = {}
): string =>
  hrefOf(PecuniaRoute.print(PecuniaRoute.Transactions()), [
    ["profile", profileOf(options)],
    ["q", query],
    ["window", "all"],
  ]);

export const counterpartyHref = (
  name: string,
  direction: Direction,
  options: VendorLinkOptions = {}
): string =>
  direction === "out"
    ? vendorHistoryHref(name, options)
    : transactionsSearchHref(name, options);

export const paymentHref = (
  payment: Payment,
  options: EntityLinkOptions = {}
): string | null => {
  const vendor = vendorNameOf(
    payment.merchant,
    Option.getOrNull(payment.payeeName)
  );

  return vendor.length === 0
    ? null
    : counterpartyHref(vendor, payment.direction, {
        ...options,
        lineId: payment.id,
      });
};

export const externalHrefOf = (url: string | undefined): string | null =>
  url !== undefined && /^https?:\/\/\S+$/iu.test(url) ? url : null;

export const categoryReferenceHref = (
  category: CategoryReference,
  options: EntityLinkOptions = {}
): string | null =>
  Match.value(category).pipe(
    Match.tags({
      Categorised: ({ categoryId, name }) =>
        categoryOverviewHref(categoryId, name, options),
      Uncategorised: () => null,
    }),
    Match.exhaustive
  );
