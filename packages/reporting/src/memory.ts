import type {
  Category,
  Payee,
  Rate,
  TaxObligation,
  Transaction,
} from "@pecunia/core/model";
import { Effect, Layer, Option } from "effect";

import { withinBound } from "./date.js";
import type {
  AccountBalance,
  CurrencyCode,
  DateOnly,
  EntityKind,
  HoldingPosition,
  ProfileId,
  RecurringCharge,
} from "./model.js";
import { ReportSource } from "./source.js";
import type { EntityComplianceSnapshot } from "./source.js";
import type { MerchantAliasRule } from "./vendor-canonical.js";

const emptyCompliance: EntityComplianceSnapshot = {
  cancelledRebills: [],
  missingInvoices90dCount: 0,
  missingInvoicesMonthCount: 0,
  staleAccounts: [],
};

export interface MemoryRate {
  readonly from: CurrencyCode;
  readonly rate: Rate;
  readonly to: CurrencyCode;
}

export interface MemoryReportBook {
  readonly accounts: readonly AccountBalance[];
  readonly baseCurrency: CurrencyCode;
  readonly categories: readonly Category[];
  readonly compliance?: EntityComplianceSnapshot;
  readonly holdings?: readonly HoldingPosition[];
  readonly merchantAliases?: readonly MerchantAliasRule[];
  readonly obligations: readonly TaxObligation[];
  readonly payees: readonly Payee[];
  readonly profileId: ProfileId;
  readonly profileKind?: EntityKind;
  readonly profileName?: string;
  readonly rates: readonly MemoryRate[];
  readonly recurring?: readonly RecurringCharge[];
  readonly today: DateOnly;
  readonly transactions: readonly Transaction[];
}

export interface MemoryReportSeed {
  readonly books: readonly MemoryReportBook[];
  readonly emptyBaseCurrency: CurrencyCode;
  readonly emptyToday: DateOnly;
}

const emptyBookOf = (
  seed: MemoryReportSeed,
  profileId: ProfileId
): MemoryReportBook => ({
  accounts: [],
  baseCurrency: seed.emptyBaseCurrency,
  categories: [],
  obligations: [],
  payees: [],
  profileId,
  rates: [],
  today: seed.emptyToday,
  transactions: [],
});

export const memoryReportSourceLayer = (seed: MemoryReportSeed) => {
  const books = new Map<ProfileId, MemoryReportBook>(
    seed.books.map((book) => [book.profileId, book])
  );

  const bookOf = (profileId: ProfileId): MemoryReportBook =>
    books.get(profileId) ?? emptyBookOf(seed, profileId);

  return Layer.succeed(ReportSource, {
    accounts: (profileId) => Effect.succeed(bookOf(profileId).accounts),
    baseCurrency: (profileId) => Effect.succeed(bookOf(profileId).baseCurrency),
    categories: (profileId) => Effect.succeed(bookOf(profileId).categories),
    compliance: (profileId) =>
      Effect.succeed(bookOf(profileId).compliance ?? emptyCompliance),
    holdings: (profileId) => Effect.succeed(bookOf(profileId).holdings ?? []),
    merchantAliases: (profileId) =>
      Effect.succeed(bookOf(profileId).merchantAliases ?? []),
    obligations: (profileId) => Effect.succeed(bookOf(profileId).obligations),
    payees: (profileId) => Effect.succeed(bookOf(profileId).payees),
    profile: (profileId) =>
      Effect.succeed({
        kind: bookOf(profileId).profileKind ?? "personal",
        name: bookOf(profileId).profileName ?? profileId,
      }),
    rates: (profileId) => (query) =>
      Option.fromNullishOr(
        bookOf(profileId).rates.find(
          (rate) => rate.from === query.from && rate.to === query.to
        )?.rate
      ),
    recurring: (profileId) => Effect.succeed(bookOf(profileId).recurring ?? []),
    today: (profileId) => Effect.succeed(bookOf(profileId).today),
    transactions: (profileId, bound) =>
      Effect.succeed(
        bookOf(profileId).transactions.filter((transaction) =>
          withinBound(bound, transaction.valueDate)
        )
      ),
  });
};
