import type {
  Category,
  Payee,
  RateLookup,
  TaxObligation,
  Transaction,
} from "@pecunia/core/model";
import { Context } from "effect";
import type { Effect, Option } from "effect";

import type { ReportSourceError } from "./errors.js";
import type {
  AccountBalance,
  Bound,
  CancelledRebill,
  CurrencyCode,
  DateOnly,
  EntityProfile,
  HoldingPosition,
  InboxCounts,
  PayeeId,
  ProfileId,
  RecurringCharge,
  StaleFeedAccount,
  YearMonth,
} from "./model.js";
import type { MerchantAliasRule } from "./vendor-canonical.js";

export interface ControlRoomLedgerSummary {
  readonly inbox: InboxCounts;
  readonly periodIncomeMinor: bigint;
  readonly periodSpendMinor: bigint;
  readonly rolling12mIncomeMinor: bigint;
}

export interface EntityComplianceSnapshot {
  readonly cancelledRebills: readonly CancelledRebill[];
  readonly missingInvoices90dCount: number;
  readonly missingInvoicesMonthCount: number;
  readonly staleAccounts: readonly StaleFeedAccount[];
}

export interface SpendVendorMonth {
  readonly month: YearMonth;
  readonly payeeId: Option.Option<PayeeId>;
  readonly rawDescription: string;
  readonly rawMerchant: string;
}

export class ReportSource extends Context.Service<
  ReportSource,
  {
    readonly accounts: (
      profileId: ProfileId
    ) => Effect.Effect<readonly AccountBalance[], ReportSourceError>;
    readonly baseCurrency: (
      profileId: ProfileId
    ) => Effect.Effect<CurrencyCode, ReportSourceError>;
    readonly categories: (
      profileId: ProfileId
    ) => Effect.Effect<readonly Category[], ReportSourceError>;
    readonly compliance?: (
      profileId: ProfileId
    ) => Effect.Effect<EntityComplianceSnapshot, ReportSourceError>;
    // Must be `Option.none()` when any line's base currency differs from
    // the profile's, so the caller falls back to the refusing whole-book read.
    readonly controlRoomSummary?: (
      profileId: ProfileId,
      today: DateOnly,
      bound: Bound
    ) => Effect.Effect<
      Option.Option<ControlRoomLedgerSummary>,
      ReportSourceError
    >;
    readonly holdings: (
      profileId: ProfileId
    ) => Effect.Effect<readonly HoldingPosition[], ReportSourceError>;
    readonly merchantAliases?: (
      profileId: ProfileId
    ) => Effect.Effect<readonly MerchantAliasRule[], ReportSourceError>;
    readonly mixesBaseCurrency?: (
      profileId: ProfileId
    ) => Effect.Effect<boolean, ReportSourceError>;
    readonly months?: (
      profileId: ProfileId
    ) => Effect.Effect<readonly YearMonth[], ReportSourceError>;
    readonly obligations: (
      profileId: ProfileId
    ) => Effect.Effect<readonly TaxObligation[], ReportSourceError>;
    readonly payees: (
      profileId: ProfileId
    ) => Effect.Effect<readonly Payee[], ReportSourceError>;
    readonly profile: (
      profileId: ProfileId
    ) => Effect.Effect<EntityProfile, ReportSourceError>;
    readonly rates: (profileId: ProfileId) => RateLookup;
    readonly recurring: (
      profileId: ProfileId
    ) => Effect.Effect<readonly RecurringCharge[], ReportSourceError>;
    readonly spendVendorMonths?: (
      profileId: ProfileId
    ) => Effect.Effect<readonly SpendVendorMonth[], ReportSourceError>;
    readonly today: (
      profileId: ProfileId
    ) => Effect.Effect<DateOnly, ReportSourceError>;
    readonly transactions: (
      profileId: ProfileId,
      bound: Bound
    ) => Effect.Effect<readonly Transaction[], ReportSourceError>;
  }
>()("@pecunia/reporting/ReportSource") {}
