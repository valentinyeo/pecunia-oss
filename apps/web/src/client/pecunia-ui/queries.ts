// oxlint-disable eslint/max-classes-per-file -- Pecunia's Query and Command services share cache invalidation tags and RPC error handling in one client module.
import { Command, Query } from "@effect/ui";
import { HtmlFiles } from "@effect/ui/html";
import {
  ImportSummarySchema,
  ImportTargetSchema,
  ProviderAccountIdSchema,
} from "@pecunia/bank-import/contracts";
import type { BankLine, BankLineCursor } from "@pecunia/bank-lines/model";
import {
  AcceptAllSuggestionsResultSchema,
  AliasIdSchema,
  AliasItemSchema,
  AliasMatchTypeSchema,
  BankLineIdSchema,
  BankLinePageSchema,
  BankLineSchema,
  CategorizationStudioSchema,
  CategorizeAndRememberResultSchema,
  CategoryChangeSchema,
  CategoryFilterSchema,
  CategoryIdSchema as BankLineCategoryIdSchema,
  CategoryItemSchema,
  DeletedResultSchema,
  MatchFieldSchema,
  NoteChangeSchema,
  OccurredRangeSchema,
  ProfileIdSchema as BankLineProfileIdSchema,
  ReapplyRulesResultSchema,
  ReassignVendorResultSchema,
  ReviewFilterSchema,
  RuleDirectionSchema,
  RuleIdSchema,
  RuleItemSchema,
  RuleKindSchema,
  RuleMatchTypeSchema,
  SearchTextSchema,
  SpendingTypeSchema,
  StudioTextSchema,
} from "@pecunia/bank-lines/model";
import {
  AssetTypeSchema,
  CurrencyCodeSchema as InvestmentCurrencySchema,
  DateOnlySchema as InvestmentDateOnlySchema,
  HoldingIdSchema,
  HoldingNameSchema,
  HoldingSchema,
  HoldingSymbolSchema,
  MinorUnitsSchema as InvestmentMinorUnitsSchema,
  MoneySchema as InvestmentMoneySchema,
  PlatformIdSchema,
  PortfolioSchema,
  ProfileIdSchema as InvestmentProfileIdSchema,
  QuantitySchema,
  TimestampSchema as InvestmentTimestampSchema,
} from "@pecunia/investments/model";
import {
  ArchivePlaceSchema,
  ArchivePlacesSchema,
  ArchiveProviderSchema,
  DateOnlySchema as InvoiceDateOnlySchema,
  DocumentIdSchema as InvoiceDocumentIdSchema,
  ExceptionReasonSchema,
  InvoiceCoverageSchema,
  InvoiceDocumentSchema,
  InvoiceDocumentsSchema,
  InvoiceExceptionSchema,
  InvoiceStatusSchema,
  MatchProposalsSchema,
  MonthSchema as InvoiceMonthSchema,
  ProfileIdSchema as InvoiceProfileIdSchema,
  RemovedInvoiceDocumentSchema,
  SaveArchivePlaceRequestSchema,
  TransactionIdSchema as InvoiceTransactionIdSchema,
} from "@pecunia/invoices";
import {
  CategoryPaymentsSchema,
  CategoryReportSchema,
  ControlRoomSchema,
  DashboardSchema,
  DateOnlySchema as ReportDateOnlySchema,
  FixedCostsReportSchema,
  FixedCostsWindowSchema,
  IncomeReportSchema,
  MonthListSchema,
  MonthStatementSchema,
  PayeeIdSchema,
  PeriodChoiceSchema,
  ProfileIdSchema as ReportProfileIdSchema,
  SpendingReportSchema,
  YearMonthSchema,
  ordinalOf,
  resolveFixedCostsWindow,
} from "@pecunia/reporting";
import {
  CurrencyCodeSchema,
  LocaleSchema,
  ProfileIdSchema as SettingsProfileIdSchema,
  ProfileKindSchema,
  ProfileNameSchema,
  ProfileSchema,
  SetupSchema,
  TimeZoneSchema,
} from "@pecunia/settings/contracts";
import {
  ProfileIdSchema as SubProfileIdSchema,
  StatusChangeSchema,
  SubscriptionFilterSchema,
  SubscriptionIdSchema,
  SubscriptionPageSchema,
  SubscriptionViewSchema,
} from "@pecunia/subscriptions";
import { DateTime, Effect, Layer, Option, Predicate, Schema } from "effect";
import { Base64 } from "effect/encoding";

import { PecuniaApi } from "./api.js";
import {
  announceSnapshotRefresh,
  cachedRead,
  invalidateSnapshotTags,
} from "./snapshot-cache.js";
import type { SnapshotSchema } from "./snapshot-cache.js";
import { ukTaxYearStartOf } from "./tax-year.js";

export { SNAPSHOT_REFRESH_EVENT } from "./snapshot-cache.js";

export const SetupTag = Query.Tag("pecunia/Setup");

export const DashboardTag = Query.Tag("pecunia/Dashboard");

export const ControlRoomTag = Query.Tag("pecunia/ControlRoom");

export const CategoriesTag = Query.Tag("pecunia/Categories");

export const BankLinesTag = Query.Tag("pecunia/BankLines");

export const SubscriptionsTag = Query.Tag("pecunia/Subscriptions");

export const IncomeTag = Query.Tag("pecunia/Income");

export const MonthsTag = Query.Tag("pecunia/Months");

export const InvestmentsTag = Query.Tag("pecunia/Investments");

export const InvoicesTag = Query.Tag("pecunia/Invoices");

export const ImportTargetsTag = Query.Tag("pecunia/ImportTargets");

export const StudioTag = Query.Tag("pecunia/Studio");

export const TaxTag = Query.Tag("pecunia/Tax");

export const TodayTag = Query.Tag("pecunia/Today");

const queryTags = {
  BankLines: BankLinesTag,
  Categories: CategoriesTag,
  ControlRoom: ControlRoomTag,
  Dashboard: DashboardTag,
  ImportTargets: ImportTargetsTag,
  Income: IncomeTag,
  Investments: InvestmentsTag,
  Invoices: InvoicesTag,
  Months: MonthsTag,
  Setup: SetupTag,
  Studio: StudioTag,
  Subscriptions: SubscriptionsTag,
  Tax: TaxTag,
};

type QueryTagName = keyof typeof queryTags;

const tagsOf = (names: readonly QueryTagName[]) =>
  names.map((name) => queryTags[name]);

export const SnapshotQueryNameSchema = Schema.Literals([
  "ReadSetup",
  "ReadDashboard",
  "ReadControlRoom",
  "ReadCategories",
  "ReadSpending",
  "ReadFixedCosts",
  "ReadCategoryPayments",
  "ReadIncome",
  "ListMonths",
  "ReadMonth",
  "ReadPortfolio",
  "ListImportTargets",
  "ListBankLines",
  "ListVendorHistory",
  "ListSubscriptions",
  "ReadStudio",
  "ListInvoiceStatus",
  "CountInvoiceCoverage",
  "CountTaxYearInvoiceCoverage",
  "ListInvoiceDocuments",
  "MatchInvoices",
  "ReadArchivePlaces",
  "ReadTaxOverview",
]);

export type SnapshotQueryName = typeof SnapshotQueryNameSchema.Type;

export const decodeSnapshotQueryName = Schema.decodeUnknownOption(
  SnapshotQueryNameSchema
);

const cachedQueryRead = <S extends SnapshotSchema, E>(options: {
  readonly key: string;
  readonly load: () => Effect.Effect<S["Type"], E>;
  readonly queryName: SnapshotQueryName;
  readonly schema: S;
  readonly tags: readonly QueryTagName[];
}): Effect.Effect<S["Type"], E> =>
  cachedRead({
    key: options.key,
    load: options.load,
    onFresh: () => announceSnapshotRefresh(options.queryName),
    schema: options.schema,
    tags: options.tags,
  });

const afterWrite =
  (names: readonly QueryTagName[]) =>
  <A, E, R>(write: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    write.pipe(Effect.ensuring(invalidateSnapshotTags(names)));

const setupReads: readonly QueryTagName[] = ["Setup"];

const dashboardReads: readonly QueryTagName[] = ["Dashboard"];

const controlRoomReads: readonly QueryTagName[] = ["ControlRoom", "Dashboard"];

const categoryReads: readonly QueryTagName[] = ["Categories"];

const categoryLineReads: readonly QueryTagName[] = ["Categories", "BankLines"];

const incomeReads: readonly QueryTagName[] = ["Income", "Dashboard"];

const monthReads: readonly QueryTagName[] = ["Months"];

const investmentReads: readonly QueryTagName[] = ["Investments"];

const importTargetReads: readonly QueryTagName[] = ["ImportTargets"];

const bankLineReads: readonly QueryTagName[] = ["BankLines"];

const subscriptionReads: readonly QueryTagName[] = ["Subscriptions"];

const studioReads: readonly QueryTagName[] = ["Studio"];

const invoiceReads: readonly QueryTagName[] = ["Invoices"];

const taxReads: readonly QueryTagName[] = ["Tax"];

const lineWrites: readonly QueryTagName[] = [
  "BankLines",
  "Dashboard",
  "Categories",
];

const lineCategoryWrites: readonly QueryTagName[] = [
  "BankLines",
  "Dashboard",
  "Categories",
  "Months",
];

const subscriptionWrites: readonly QueryTagName[] = [
  "Subscriptions",
  "Categories",
  "ControlRoom",
  "Dashboard",
];

const studioWrites: readonly QueryTagName[] = [
  "Studio",
  "ControlRoom",
  "Dashboard",
  "BankLines",
  "Categories",
  "Months",
  "Income",
];

const holdingWrites: readonly QueryTagName[] = ["Investments", "Dashboard"];

const importWrites: readonly QueryTagName[] = [
  "BankLines",
  "Dashboard",
  "Categories",
  "Income",
  "Months",
  "Studio",
  "Subscriptions",
  "Invoices",
];

const settingsWrites: readonly QueryTagName[] = ["Setup", "Dashboard"];

const profileWrites: readonly QueryTagName[] = ["Setup"];

const invoiceWrites: readonly QueryTagName[] = ["Invoices", "BankLines"];

const taxWrites: readonly QueryTagName[] = ["Tax", "Dashboard", "ControlRoom"];

const spendingOverrideWrites: readonly QueryTagName[] = [
  "BankLines",
  "Categories",
  "ControlRoom",
  "Dashboard",
  "Invoices",
  "Months",
];

export const PecuniaUiError = Schema.Struct({
  message: Schema.String,
});

export type PecuniaUiErrorType = typeof PecuniaUiError.Type;

const toUiError = (error: {
  readonly message?: string;
}): PecuniaUiErrorType => ({
  message:
    error.message !== undefined && error.message.length > 0
      ? error.message
      : "The Pecunia RPC request failed. Reload and try again.",
});

export class ReadSetupQuery extends Query.Service<ReadSetupQuery>()(
  "pecunia/ReadSetup",
  {
    args: {},
    error: PecuniaUiError,
    staleTime: "10 minutes",
    success: SetupSchema,
    tags: tagsOf(setupReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadSetup() {
      const api = yield* PecuniaApi;

      return () =>
        cachedQueryRead({
          key: "ReadSetup",
          load: () => api.readSetup({}).pipe(Effect.mapError(toUiError)),
          queryName: "ReadSetup",
          schema: SetupSchema,
          tags: setupReads,
        });
    })
  );
}

export class ReadDashboardQuery extends Query.Service<ReadDashboardQuery>()(
  "pecunia/ReadDashboard",
  {
    args: {
      period: PeriodChoiceSchema,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: DashboardSchema,
    tags: tagsOf(dashboardReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadDashboard() {
      const api = yield* PecuniaApi;

      return ({ period, profileId }) =>
        cachedQueryRead({
          key: `ReadDashboard:${profileId}:${JSON.stringify(period)}`,
          load: () =>
            Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) =>
                api.readDashboard({ period, profileId: id })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "ReadDashboard",
          schema: DashboardSchema,
          tags: dashboardReads,
        });
    })
  );
}

const decodeProfileIds = Schema.decodeEffect(
  Schema.Array(ReportProfileIdSchema)
);

export class ReadControlRoomQuery extends Query.Service<ReadControlRoomQuery>()(
  "pecunia/ReadControlRoom",
  {
    args: {
      period: PeriodChoiceSchema,
      profileIds: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: ControlRoomSchema,
    tags: tagsOf(controlRoomReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadControlRoom() {
      const api = yield* PecuniaApi;

      return ({ period, profileIds }) =>
        cachedQueryRead({
          key: `ReadControlRoom:${profileIds}:${JSON.stringify(period)}`,
          load: () =>
            decodeProfileIds(profileIds.split(",")).pipe(
              Effect.flatMap((ids) =>
                api.readControlRoom({ period, profileIds: ids })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "ReadControlRoom",
          schema: ControlRoomSchema,
          tags: controlRoomReads,
        });
    })
  );
}

export class ReadCategoriesQuery extends Query.Service<ReadCategoriesQuery>()(
  "pecunia/ReadCategories",
  {
    args: {
      period: PeriodChoiceSchema,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: CategoryReportSchema,
    tags: tagsOf(categoryReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadCategories() {
      const api = yield* PecuniaApi;

      return ({ period, profileId }) =>
        cachedQueryRead({
          key: `ReadCategories:${profileId}:${JSON.stringify(period)}`,
          load: () =>
            Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) =>
                api.readCategories({ period, profileId: id })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "ReadCategories",
          schema: CategoryReportSchema,
          tags: categoryReads,
        });
    })
  );
}

export class ReadSpendingQuery extends Query.Service<ReadSpendingQuery>()(
  "pecunia/ReadSpending",
  {
    args: {
      period: PeriodChoiceSchema,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: SpendingReportSchema,
    tags: tagsOf(categoryReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadSpending() {
      const api = yield* PecuniaApi;

      return ({ period, profileId }) =>
        cachedQueryRead({
          key: `ReadSpending:${profileId}:${JSON.stringify(period)}`,
          load: () =>
            Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) =>
                api.readSpending({ period, profileId: id })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "ReadSpending",
          schema: SpendingReportSchema,
          tags: categoryReads,
        });
    })
  );
}

export class ReadFixedCostsQuery extends Query.Service<ReadFixedCostsQuery>()(
  "pecunia/ReadFixedCosts",
  {
    args: {
      profileId: Schema.String,
      window: FixedCostsWindowSchema,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: FixedCostsReportSchema,
    tags: tagsOf(categoryLineReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadFixedCosts() {
      const api = yield* PecuniaApi;

      return ({ profileId, window }) =>
        cachedQueryRead({
          key: `ReadFixedCosts:${profileId}:${JSON.stringify(window)}`,
          load: () =>
            Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) =>
                api.readFixedCosts({ profileId: id, window })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "ReadFixedCosts",
          schema: FixedCostsReportSchema,
          tags: categoryLineReads,
        });
    })
  );
}

export class ReadCategoryPaymentsQuery extends Query.Service<ReadCategoryPaymentsQuery>()(
  "pecunia/ReadCategoryPayments",
  {
    args: {
      categoryId: Schema.String,
      period: PeriodChoiceSchema,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: CategoryPaymentsSchema,
    tags: tagsOf(categoryLineReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadCategoryPayments() {
      const api = yield* PecuniaApi;

      return ({ categoryId, period, profileId }) =>
        cachedQueryRead({
          key: `ReadCategoryPayments:${profileId}:${categoryId}:${JSON.stringify(period)}`,
          load: () =>
            Effect.gen(function* runReadCategoryPayments() {
              const decodedProfile = yield* Schema.decodeEffect(
                ReportProfileIdSchema
              )(profileId);

              const decodedCategory = yield* Schema.decodeEffect(
                Schema.NonEmptyString.pipe(Schema.brand("CategoryId"))
              )(categoryId);

              return yield* api.readCategoryPayments({
                categoryId: decodedCategory,
                period,
                profileId: decodedProfile,
              });
            }).pipe(Effect.mapError(toUiError)),
          queryName: "ReadCategoryPayments",
          schema: CategoryPaymentsSchema,
          tags: categoryLineReads,
        });
    })
  );
}

export class ReadIncomeQuery extends Query.Service<ReadIncomeQuery>()(
  "pecunia/ReadIncome",
  {
    args: {
      clientId: Schema.String,
      period: PeriodChoiceSchema,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: IncomeReportSchema,
    tags: tagsOf(incomeReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadIncome() {
      const api = yield* PecuniaApi;

      return ({ clientId, period, profileId }) =>
        cachedQueryRead({
          key: `ReadIncome:${profileId}:${clientId}:${JSON.stringify(period)}`,
          load: () =>
            Effect.gen(function* runReadIncome() {
              const decodedProfile = yield* Schema.decodeEffect(
                ReportProfileIdSchema
              )(profileId);

              const decodedClient =
                clientId.length === 0
                  ? Option.none()
                  : Option.some(
                      yield* Schema.decodeEffect(PayeeIdSchema)(clientId)
                    );

              return yield* api.readIncome({
                clientId: decodedClient,
                period,
                profileId: decodedProfile,
              });
            }).pipe(Effect.mapError(toUiError)),
          queryName: "ReadIncome",
          schema: IncomeReportSchema,
          tags: incomeReads,
        });
    })
  );
}

export class ListMonthsQuery extends Query.Service<ListMonthsQuery>()(
  "pecunia/ListMonths",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "10 minutes",
    success: MonthListSchema,
    tags: tagsOf(monthReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListMonths() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        cachedQueryRead({
          key: `ListMonths:${profileId}`,
          load: () =>
            Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) => api.listMonths({ profileId: id })),
              Effect.mapError(toUiError)
            ),
          queryName: "ListMonths",
          schema: MonthListSchema,
          tags: monthReads,
        });
    })
  );
}

export class ReadMonthQuery extends Query.Service<ReadMonthQuery>()(
  "pecunia/ReadMonth",
  {
    args: {
      month: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: MonthStatementSchema,
    tags: tagsOf(monthReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadMonth() {
      const api = yield* PecuniaApi;

      return ({ month, profileId }) =>
        cachedQueryRead({
          key: `ReadMonth:${profileId}:${month}`,
          load: () =>
            Effect.gen(function* runReadMonth() {
              const decodedProfile = yield* Schema.decodeEffect(
                ReportProfileIdSchema
              )(profileId);

              const decodedMonth =
                yield* Schema.decodeEffect(YearMonthSchema)(month);

              return yield* api.readMonth({
                month: decodedMonth,
                profileId: decodedProfile,
              });
            }).pipe(Effect.mapError(toUiError)),
          queryName: "ReadMonth",
          schema: MonthStatementSchema,
          tags: monthReads,
        });
    })
  );
}

export class ReadPortfolioQuery extends Query.Service<ReadPortfolioQuery>()(
  "pecunia/ReadPortfolio",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: PortfolioSchema,
    tags: tagsOf(investmentReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadPortfolio() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        cachedQueryRead({
          key: `ReadPortfolio:${profileId}`,
          load: () =>
            Schema.decodeEffect(InvestmentProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) =>
                api.readInvestmentPortfolio({ profileId: id })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "ReadPortfolio",
          schema: PortfolioSchema,
          tags: investmentReads,
        });
    })
  );
}

const ImportTargetsSchema = Schema.Array(ImportTargetSchema);

export class ListImportTargetsQuery extends Query.Service<ListImportTargetsQuery>()(
  "pecunia/ListImportTargets",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "10 minutes",
    success: ImportTargetsSchema,
    tags: tagsOf(importTargetReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListImportTargets() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        cachedQueryRead({
          key: `ListImportTargets:${profileId}`,
          load: () =>
            Schema.decodeEffect(SettingsProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) => api.listImportTargets({ profileId: id })),
              Effect.mapError(toUiError)
            ),
          queryName: "ListImportTargets",
          schema: ImportTargetsSchema,
          tags: importTargetReads,
        });
    })
  );
}

export const ReviewFilterName = Schema.Literals([
  "Any",
  "Awaiting",
  "Reviewed",
]);

export type ReviewFilterNameType = typeof ReviewFilterName.Type;

export const DirectionFilterName = Schema.Literals(["Any", "in", "out"]);

export type DirectionFilterNameType = typeof DirectionFilterName.Type;

const reviewFilterOf = (filter: ReviewFilterNameType) => {
  if (filter === "Awaiting") {
    return ReviewFilterSchema.cases.Awaiting.make({});
  }

  if (filter === "Reviewed") {
    return ReviewFilterSchema.cases.Reviewed.make({});
  }

  return ReviewFilterSchema.cases.Any.make({});
};

const DAY_MILLIS = 86_400_000;

const readToday = DateTime.now.pipe(
  Effect.flatMap((now) =>
    Schema.decodeEffect(ReportDateOnlySchema)(
      DateTime.formatIso(now).slice(0, 10)
    )
  )
);

export class ReadTodayQuery extends Query.Service<ReadTodayQuery>()(
  "pecunia/ReadToday",
  {
    args: {},
    error: PecuniaUiError,
    staleTime: "1 minute",
    success: ReportDateOnlySchema,
    tags: [TodayTag],
  }
) {
  static readonly layer = this.toLayer(() =>
    readToday.pipe(Effect.mapError(toUiError))
  );
}

const occurredRangeOf = (window: typeof FixedCostsWindowSchema.Type) =>
  Effect.gen(function* resolveOccurredRange() {
    const bound = resolveFixedCostsWindow(window, yield* readToday);

    if (Predicate.isTagged(bound, "Between")) {
      const range = yield* Schema.decodeEffect(OccurredRangeSchema)({
        from: ordinalOf(bound.from) * DAY_MILLIS,
        to: (ordinalOf(bound.to) + 1) * DAY_MILLIS - 1,
      });

      return Option.some(range);
    }

    return Option.none();
  });

export class ListBankLinesQuery extends Query.Service<ListBankLinesQuery>()(
  "pecunia/ListBankLines",
  {
    args: {
      direction: DirectionFilterName,
      profileId: Schema.String,
      review: ReviewFilterName,
      search: Schema.String,
      window: FixedCostsWindowSchema,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: BankLinePageSchema,
    tags: tagsOf(bankLineReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListBankLines() {
      const api = yield* PecuniaApi;

      return ({ direction, profileId, review, search, window }) =>
        cachedQueryRead({
          key: `ListBankLines:${profileId}:${JSON.stringify([direction, review, search, window])}`,
          load: () =>
            Effect.gen(function* runListBankLines() {
              const decodedProfile = yield* Schema.decodeEffect(
                BankLineProfileIdSchema
              )(profileId);

              const decodedSearch =
                yield* Schema.decodeEffect(SearchTextSchema)(search);

              const occurred = yield* occurredRangeOf(window);

              return yield* api.listBankLines({
                cursor: Option.none(),
                filter: {
                  account: Option.none(),
                  amount: Option.none(),
                  category: CategoryFilterSchema.cases.Any.make({}),
                  direction:
                    direction === "Any"
                      ? Option.none()
                      : Option.some(direction),
                  occurred,
                  review: reviewFilterOf(review),
                },
                limit: 50,
                profileId: decodedProfile,
                search: decodedSearch,
              });
            }).pipe(Effect.mapError(toUiError)),
          queryName: "ListBankLines",
          schema: BankLinePageSchema,
          tags: bankLineReads,
        });
    })
  );
}

export class ListVendorHistoryQuery extends Query.Service<ListVendorHistoryQuery>()(
  "pecunia/ListVendorHistory",
  {
    args: {
      profileId: Schema.String,
      search: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: BankLinePageSchema,
    tags: tagsOf(bankLineReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListVendorHistory() {
      const api = yield* PecuniaApi;

      return ({ profileId, search }) =>
        cachedQueryRead({
          key: `ListVendorHistory:${profileId}:${JSON.stringify(search)}`,
          load: () =>
            Effect.gen(function* runListVendorHistory() {
              const decodedProfile = yield* Schema.decodeEffect(
                BankLineProfileIdSchema
              )(profileId);

              const decodedSearch =
                yield* Schema.decodeEffect(SearchTextSchema)(search);

              const allLines: BankLine[] = [];
              let cursor: Option.Option<BankLineCursor> = Option.none();
              let next: Option.Option<BankLineCursor> = Option.none();
              let total = 0;

              for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
                const page = yield* api.listBankLines({
                  cursor,
                  filter: {
                    account: Option.none(),
                    amount: Option.none(),
                    category: CategoryFilterSchema.cases.Any.make({}),
                    direction: Option.some("out"),
                    occurred: Option.none(),
                    review: reviewFilterOf("Any"),
                  },
                  limit: 200,
                  profileId: decodedProfile,
                  search: decodedSearch,
                });

                allLines.push(...page.lines);
                ({ next, total } = page);

                if (Option.isNone(page.next) || page.lines.length === 0) {
                  break;
                }

                cursor = page.next;
              }

              return { lines: allLines, next, total };
            }).pipe(Effect.mapError(toUiError)),
          queryName: "ListVendorHistory",
          schema: BankLinePageSchema,
          tags: bankLineReads,
        });
    })
  );
}

export const SubscriptionFilterName = Schema.Literals(["Active", "All"]);

export type SubscriptionFilterNameType = typeof SubscriptionFilterName.Type;

export class ListSubscriptionsQuery extends Query.Service<ListSubscriptionsQuery>()(
  "pecunia/ListSubscriptions",
  {
    args: {
      filter: SubscriptionFilterName,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: SubscriptionPageSchema,
    tags: tagsOf(subscriptionReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListSubscriptions() {
      const api = yield* PecuniaApi;

      return ({ filter, profileId }) =>
        cachedQueryRead({
          key: `ListSubscriptions:${profileId}:${filter}`,
          load: () =>
            Schema.decodeEffect(SubProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) =>
                api.listSubscriptions({
                  filter:
                    filter === "Active"
                      ? SubscriptionFilterSchema.cases.Active.make({})
                      : SubscriptionFilterSchema.cases.All.make({}),
                  profileId: id,
                })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "ListSubscriptions",
          schema: SubscriptionPageSchema,
          tags: subscriptionReads,
        });
    })
  );
}

export class ReadStudioQuery extends Query.Service<ReadStudioQuery>()(
  "pecunia/ReadStudio",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: CategorizationStudioSchema,
    tags: tagsOf(studioReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadStudio() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        cachedQueryRead({
          key: `ReadStudio:${profileId}`,
          load: () =>
            Schema.decodeEffect(BankLineProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) =>
                api.readCategorizationStudio({ profileId: id })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "ReadStudio",
          schema: CategorizationStudioSchema,
          tags: studioReads,
        });
    })
  );
}

export class ReviewBankLineCommand extends Command.Service<ReviewBankLineCommand>()(
  "pecunia/ReviewBankLine",
  {
    args: {
      lineId: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(lineWrites),
    mode: "queue",
    success: BankLineSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReviewBankLine() {
      const api = yield* PecuniaApi;

      return ({ lineId, profileId }) =>
        Effect.gen(function* runReview() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedLine =
            yield* Schema.decodeEffect(BankLineIdSchema)(lineId);

          return yield* api.reviewBankLine({
            lineId: decodedLine,
            profileId: decodedProfile,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(lineWrites));
    })
  );
}

export class EditBankLineNoteCommand extends Command.Service<EditBankLineNoteCommand>()(
  "pecunia/EditBankLineNote",
  {
    args: {
      lineId: Schema.String,
      note: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(lineWrites),
    mode: "queue",
    success: BankLineSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeEditBankLineNote() {
      const api = yield* PecuniaApi;

      return ({ lineId, note, profileId }) =>
        Effect.gen(function* runEditNote() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedLine =
            yield* Schema.decodeEffect(BankLineIdSchema)(lineId);

          return yield* api.editBankLine({
            category: CategoryChangeSchema.cases.Unchanged.make({}),
            lineId: decodedLine,
            note: NoteChangeSchema.cases.Set.make({ text: note }),
            profileId: decodedProfile,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(lineWrites));
    })
  );
}

export class EditBankLineCategoryCommand extends Command.Service<EditBankLineCategoryCommand>()(
  "pecunia/EditBankLineCategory",
  {
    args: {
      categoryId: Schema.String,
      lineId: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(lineCategoryWrites),
    mode: "queue",
    success: BankLineSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeEditBankLineCategory() {
      const api = yield* PecuniaApi;

      return ({ categoryId, lineId, profileId }) =>
        Effect.gen(function* runEditCategory() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedLine =
            yield* Schema.decodeEffect(BankLineIdSchema)(lineId);

          const category =
            categoryId.length === 0
              ? CategoryChangeSchema.cases.Cleared.make({})
              : CategoryChangeSchema.cases.Assigned.make({
                  categoryId: yield* Schema.decodeEffect(
                    BankLineCategoryIdSchema
                  )(categoryId),
                });

          return yield* api.editBankLine({
            category,
            lineId: decodedLine,
            note: NoteChangeSchema.cases.Unchanged.make({}),
            profileId: decodedProfile,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(lineCategoryWrites));
    })
  );
}

export class ChangeSubscriptionStatusCommand extends Command.Service<ChangeSubscriptionStatusCommand>()(
  "pecunia/ChangeSubscriptionStatus",
  {
    args: {
      action: Schema.Literals(["Cancel", "RestoreConfirmed"]),
      profileId: Schema.String,
      subscriptionId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(subscriptionWrites),
    mode: "queue",
    success: SubscriptionViewSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeChangeSubStatus() {
      const api = yield* PecuniaApi;

      return ({ action, profileId, subscriptionId }) =>
        Effect.gen(function* runChangeStatus() {
          const decodedProfile =
            yield* Schema.decodeEffect(SubProfileIdSchema)(profileId);

          const decodedSub =
            yield* Schema.decodeEffect(SubscriptionIdSchema)(subscriptionId);

          const change =
            action === "Cancel"
              ? StatusChangeSchema.cases.Cancel.make({})
              : StatusChangeSchema.cases.Restore.make({ to: "Confirmed" });

          return yield* api.changeSubscriptionStatus({
            change,
            profileId: decodedProfile,
            subscriptionId: decodedSub,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(subscriptionWrites));
    })
  );
}

export class CategorizeAndRememberCommand extends Command.Service<CategorizeAndRememberCommand>()(
  "pecunia/CategorizeAndRemember",
  {
    args: {
      bankLineId: Schema.String,
      categoryId: Schema.String,
      createRule: Schema.Boolean,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(studioWrites),
    mode: "queue",
    success: CategorizeAndRememberResultSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeCategorizeAndRemember() {
      const api = yield* PecuniaApi;

      return ({ bankLineId, categoryId, createRule, profileId }) =>
        Effect.gen(function* runCategorizeAndRemember() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedLine =
            yield* Schema.decodeEffect(BankLineIdSchema)(bankLineId);

          const decodedCategory = yield* Schema.decodeEffect(
            BankLineCategoryIdSchema
          )(categoryId);

          return yield* api.categorizeAndRemember({
            bankLineId: decodedLine,
            categoryId: decodedCategory,
            createRule,
            matchPattern: null,
            profileId: decodedProfile,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(studioWrites));
    })
  );
}

export class ReassignVendorCategoryCommand extends Command.Service<ReassignVendorCategoryCommand>()(
  "pecunia/ReassignVendorCategory",
  {
    args: {
      categoryId: Schema.String,
      profileId: Schema.String,
      vendor: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(studioWrites),
    mode: "queue",
    success: ReassignVendorResultSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReassignVendorCategory() {
      const api = yield* PecuniaApi;

      return ({ categoryId, profileId, vendor }) =>
        Effect.gen(function* runReassignVendorCategory() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedCategory = yield* Schema.decodeEffect(
            BankLineCategoryIdSchema
          )(categoryId);

          const decodedVendor =
            yield* Schema.decodeEffect(StudioTextSchema)(vendor);

          return yield* api.reassignVendorCategory({
            categoryId: decodedCategory,
            profileId: decodedProfile,
            vendor: decodedVendor,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(studioWrites));
    })
  );
}

export class AcceptAllSuggestionsCommand extends Command.Service<AcceptAllSuggestionsCommand>()(
  "pecunia/AcceptAllSuggestions",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(studioWrites),
    mode: "queue",
    success: AcceptAllSuggestionsResultSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeAcceptAllSuggestions() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(BankLineProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.acceptAllSuggestions({ profileId: id })),
          Effect.mapError(toUiError),
          afterWrite(studioWrites)
        );
    })
  );
}

export class ReapplyRulesCommand extends Command.Service<ReapplyRulesCommand>()(
  "pecunia/ReapplyRules",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(studioWrites),
    mode: "queue",
    success: ReapplyRulesResultSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReapplyRules() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(BankLineProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.reapplyRules({ profileId: id })),
          Effect.mapError(toUiError),
          afterWrite(studioWrites)
        );
    })
  );
}

export class SaveRuleCommand extends Command.Service<SaveRuleCommand>()(
  "pecunia/SaveRule",
  {
    args: {
      categoryId: Schema.String,
      direction: RuleDirectionSchema,
      enabled: Schema.Boolean,
      kind: RuleKindSchema,
      matchField: MatchFieldSchema,
      matchType: RuleMatchTypeSchema,
      pattern: Schema.String,
      priority: Schema.Int,
      profileId: Schema.String,
      ruleId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(studioWrites),
    mode: "queue",
    success: RuleItemSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeSaveRule() {
      const api = yield* PecuniaApi;

      return ({
        categoryId,
        direction,
        enabled,
        kind,
        matchField,
        matchType,
        pattern,
        priority,
        profileId,
        ruleId,
      }) =>
        Effect.gen(function* runSaveRule() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedPattern =
            yield* Schema.decodeEffect(StudioTextSchema)(pattern);

          const decodedCategory =
            categoryId.length === 0
              ? null
              : yield* Schema.decodeEffect(BankLineCategoryIdSchema)(
                  categoryId
                );

          const decodedRule =
            ruleId.length === 0
              ? null
              : yield* Schema.decodeEffect(RuleIdSchema)(ruleId);

          return yield* api.saveRule({
            categoryId: decodedCategory,
            direction,
            enabled,
            kind,
            matchField,
            matchType,
            pattern: decodedPattern,
            priority,
            profileId: decodedProfile,
            ruleId: decodedRule,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(studioWrites));
    })
  );
}

export class DeleteRuleCommand extends Command.Service<DeleteRuleCommand>()(
  "pecunia/DeleteRule",
  {
    args: {
      profileId: Schema.String,
      ruleId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(studioWrites),
    mode: "queue",
    success: DeletedResultSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeDeleteRule() {
      const api = yield* PecuniaApi;

      return ({ profileId, ruleId }) =>
        Effect.gen(function* runDeleteRule() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedRule = yield* Schema.decodeEffect(RuleIdSchema)(ruleId);

          return yield* api.deleteRule({
            profileId: decodedProfile,
            ruleId: decodedRule,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(studioWrites));
    })
  );
}

export class SaveCategoryCommand extends Command.Service<SaveCategoryCommand>()(
  "pecunia/SaveCategory",
  {
    args: {
      archived: Schema.Boolean,
      categoryId: Schema.String,
      color: Schema.String,
      name: Schema.String,
      parentId: Schema.String,
      profileId: Schema.String,
      spendingType: SpendingTypeSchema,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(studioWrites),
    mode: "queue",
    success: CategoryItemSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeSaveCategory() {
      const api = yield* PecuniaApi;

      return ({
        archived,
        categoryId,
        color,
        name,
        parentId,
        profileId,
        spendingType,
      }) =>
        Effect.gen(function* runSaveCategory() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedName =
            yield* Schema.decodeEffect(StudioTextSchema)(name);

          const decodedCategory =
            categoryId.length === 0
              ? null
              : yield* Schema.decodeEffect(BankLineCategoryIdSchema)(
                  categoryId
                );

          const decodedParent =
            parentId.length === 0
              ? null
              : yield* Schema.decodeEffect(BankLineCategoryIdSchema)(parentId);

          const decodedColor =
            color.length === 0
              ? null
              : yield* Schema.decodeEffect(StudioTextSchema)(color);

          return yield* api.saveCategory({
            archived,
            categoryId: decodedCategory,
            color: decodedColor,
            name: decodedName,
            parentId: decodedParent,
            profileId: decodedProfile,
            spendingType,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(studioWrites));
    })
  );
}

export class SaveAliasCommand extends Command.Service<SaveAliasCommand>()(
  "pecunia/SaveAlias",
  {
    args: {
      matchType: AliasMatchTypeSchema,
      pattern: Schema.String,
      payeeName: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(studioWrites),
    mode: "queue",
    success: AliasItemSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeSaveAlias() {
      const api = yield* PecuniaApi;

      return ({ matchType, pattern, payeeName, profileId }) =>
        Effect.gen(function* runSaveAlias() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedPattern =
            yield* Schema.decodeEffect(StudioTextSchema)(pattern);

          const decodedPayee =
            yield* Schema.decodeEffect(StudioTextSchema)(payeeName);

          return yield* api.saveAlias({
            aliasId: null,
            matchType,
            pattern: decodedPattern,
            payeeName: decodedPayee,
            profileId: decodedProfile,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(studioWrites));
    })
  );
}

export class DeleteAliasCommand extends Command.Service<DeleteAliasCommand>()(
  "pecunia/DeleteAlias",
  {
    args: {
      aliasId: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(studioWrites),
    mode: "queue",
    success: DeletedResultSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeDeleteAlias() {
      const api = yield* PecuniaApi;

      return ({ aliasId, profileId }) =>
        Effect.gen(function* runDeleteAlias() {
          const decodedProfile = yield* Schema.decodeEffect(
            BankLineProfileIdSchema
          )(profileId);

          const decodedAlias =
            yield* Schema.decodeEffect(AliasIdSchema)(aliasId);

          return yield* api.deleteAlias({
            aliasId: decodedAlias,
            profileId: decodedProfile,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(studioWrites));
    })
  );
}

export class AddHoldingCommand extends Command.Service<AddHoldingCommand>()(
  "pecunia/AddHolding",
  {
    args: {
      assetType: AssetTypeSchema,
      costBasisMinor: Schema.NullOr(Schema.Int),
      currency: Schema.String,
      name: Schema.String,
      platformId: Schema.String,
      priceMinor: Schema.NullOr(Schema.Int),
      profileId: Schema.String,
      quantityMicros: Schema.Int,
      symbol: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(holdingWrites),
    mode: "queue",
    success: HoldingSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeAddHolding() {
      const api = yield* PecuniaApi;

      return ({
        assetType,
        costBasisMinor,
        currency,
        name,
        platformId,
        priceMinor,
        profileId,
        quantityMicros,
        symbol,
      }) =>
        Effect.gen(function* runAddHolding() {
          const decodedProfile = yield* Schema.decodeEffect(
            InvestmentProfileIdSchema
          )(profileId);

          const decodedCurrency = yield* Schema.decodeEffect(
            InvestmentCurrencySchema
          )(currency);

          const decodedPlatform =
            yield* Schema.decodeEffect(PlatformIdSchema)(platformId);

          const decodedName =
            yield* Schema.decodeEffect(HoldingNameSchema)(name);

          const decodedSymbol =
            yield* Schema.decodeEffect(HoldingSymbolSchema)(symbol);

          const decodedQuantity =
            yield* Schema.decodeEffect(QuantitySchema)(quantityMicros);

          const now = yield* DateTime.now;

          const isoNow = DateTime.formatIso(now);

          const openedOn = yield* Schema.decodeEffect(InvestmentDateOnlySchema)(
            isoNow.slice(0, 10)
          );

          const costBasis =
            costBasisMinor === null
              ? Option.none()
              : Option.some(
                  yield* Schema.decodeEffect(InvestmentMoneySchema)({
                    currency: decodedCurrency,
                    minor: yield* Schema.decodeEffect(
                      InvestmentMinorUnitsSchema
                    )(costBasisMinor),
                  })
                );

          const price =
            priceMinor === null
              ? Option.none()
              : Option.some(
                  yield* Schema.decodeEffect(InvestmentMoneySchema)({
                    currency: decodedCurrency,
                    minor: yield* Schema.decodeEffect(
                      InvestmentMinorUnitsSchema
                    )(priceMinor),
                  })
                );

          const pricedAt =
            priceMinor === null
              ? Option.none()
              : Option.some(
                  yield* Schema.decodeEffect(InvestmentTimestampSchema)(isoNow)
                );

          return yield* api.addHolding({
            assetType,
            costBasis,
            currency: decodedCurrency,
            name: decodedName,
            openedOn,
            platformId: decodedPlatform,
            price,
            pricedAt,
            profileId: decodedProfile,
            quantity: decodedQuantity,
            state: "active",
            symbol: decodedSymbol,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(holdingWrites));
    })
  );
}

export class DeleteHoldingCommand extends Command.Service<DeleteHoldingCommand>()(
  "pecunia/DeleteHolding",
  {
    args: {
      holdingId: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(holdingWrites),
    mode: "queue",
    success: HoldingSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeDeleteHolding() {
      const api = yield* PecuniaApi;

      return ({ holdingId, profileId }) =>
        Effect.gen(function* runDeleteHolding() {
          const decodedProfile = yield* Schema.decodeEffect(
            InvestmentProfileIdSchema
          )(profileId);

          const decodedHolding =
            yield* Schema.decodeEffect(HoldingIdSchema)(holdingId);

          return yield* api.deleteHolding({
            holdingId: decodedHolding,
            profileId: decodedProfile,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(holdingWrites));
    })
  );
}

export class ImportBankFileCommand extends Command.Service<ImportBankFileCommand>()(
  "pecunia/ImportBankFile",
  {
    args: {
      accountId: Schema.String,
      content: Schema.String,
      fileName: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(importWrites),
    mode: "queue",
    success: ImportSummarySchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeImportBankFile() {
      const api = yield* PecuniaApi;

      return ({ accountId, content, fileName, profileId }) =>
        Effect.gen(function* runImportBankFile() {
          const decodedProfile = yield* Schema.decodeEffect(
            SettingsProfileIdSchema
          )(profileId);

          const decodedAccount = yield* Schema.decodeEffect(
            ProviderAccountIdSchema
          )(accountId);

          return yield* api.importBankFile({
            accountId: decodedAccount,
            content,
            fileName:
              fileName.trim().length > 0 ? fileName.trim() : "import.csv",
            profileId: decodedProfile,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(importWrites));
    })
  );
}

export class SaveSettingsCommand extends Command.Service<SaveSettingsCommand>()(
  "pecunia/SaveSettings",
  {
    args: {
      baseCurrency: Schema.String,
      locale: Schema.String,
      primaryProfileId: Schema.String,
      timezone: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(settingsWrites),
    mode: "queue",
    success: SetupSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeSaveSettings() {
      const api = yield* PecuniaApi;

      return ({ baseCurrency, locale, primaryProfileId, timezone }) =>
        Effect.gen(function* runSaveSettings() {
          const decodedCurrency =
            yield* Schema.decodeEffect(CurrencyCodeSchema)(baseCurrency);

          const decodedLocale =
            yield* Schema.decodeEffect(LocaleSchema)(locale);

          const decodedProfile = yield* Schema.decodeEffect(
            SettingsProfileIdSchema
          )(primaryProfileId);

          const decodedTz =
            yield* Schema.decodeEffect(TimeZoneSchema)(timezone);

          return yield* api.saveSettings({
            baseCurrency: decodedCurrency,
            locale: decodedLocale,
            primaryProfileId: decodedProfile,
            timezone: decodedTz,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(settingsWrites));
    })
  );
}

export class CreateProfileCommand extends Command.Service<CreateProfileCommand>()(
  "pecunia/CreateProfile",
  {
    args: {
      baseCurrency: Schema.String,
      kind: ProfileKindSchema,
      name: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(profileWrites),
    mode: "queue",
    success: ProfileSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeCreateProfile() {
      const api = yield* PecuniaApi;

      return ({ baseCurrency, kind, name }) =>
        Effect.gen(function* runCreateProfile() {
          const decodedCurrency =
            yield* Schema.decodeEffect(CurrencyCodeSchema)(baseCurrency);

          const decodedName =
            yield* Schema.decodeEffect(ProfileNameSchema)(name);

          return yield* api.createProfile({
            baseCurrency: decodedCurrency,
            kind,
            name: decodedName,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(profileWrites));
    })
  );
}

const ACTIVE_PROFILE_STORAGE_KEY = "pecunia.activeProfileId";

export const SavedProfileTag = Query.Tag("pecunia/SavedProfile");

export const readStoredProfileId = (): string | null => {
  try {
    if (globalThis.localStorage === undefined) {
      return null;
    }

    const stored = globalThis.localStorage.getItem(ACTIVE_PROFILE_STORAGE_KEY);

    return stored !== null && stored.length > 0 ? stored : null;
  } catch {
    return null;
  }
};

const writeStoredProfileId = (profileId: string): string => {
  try {
    if (globalThis.localStorage !== undefined) {
      globalThis.localStorage.setItem(ACTIVE_PROFILE_STORAGE_KEY, profileId);
    }
  } catch {
    return profileId;
  }

  return profileId;
};

export class ReadSavedProfileQuery extends Query.Service<ReadSavedProfileQuery>()(
  "pecunia/ReadSavedProfile",
  {
    args: {},
    error: PecuniaUiError,
    staleTime: "0 millis",
    success: Schema.NullOr(Schema.String),
    tags: [SavedProfileTag],
  }
) {
  static readonly layer = this.toLayer(() => Effect.sync(readStoredProfileId));
}

export class SaveActiveProfileCommand extends Command.Service<SaveActiveProfileCommand>()(
  "pecunia/SaveActiveProfile",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => [SavedProfileTag],
    mode: "queue",
    success: Schema.String,
  }
) {
  static readonly layer = this.toLayer(({ profileId }) =>
    Effect.sync(() => writeStoredProfileId(profileId))
  );
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = "pecunia.sidebarCollapsed";

export const SidebarCollapsedTag = Query.Tag("pecunia/SidebarCollapsed");

const readStoredSidebarCollapsed = (): boolean => {
  try {
    if (globalThis.localStorage === undefined) {
      return false;
    }

    return (
      globalThis.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1"
    );
  } catch {
    return false;
  }
};

const writeStoredSidebarCollapsed = (collapsed: boolean): boolean => {
  try {
    if (globalThis.localStorage !== undefined) {
      globalThis.localStorage.setItem(
        SIDEBAR_COLLAPSED_STORAGE_KEY,
        collapsed ? "1" : "0"
      );
    }
  } catch {
    return collapsed;
  }

  return collapsed;
};

export class ReadSidebarCollapsedQuery extends Query.Service<ReadSidebarCollapsedQuery>()(
  "pecunia/ReadSidebarCollapsed",
  {
    args: {},
    error: PecuniaUiError,
    staleTime: "Infinity",
    success: Schema.Boolean,
    tags: [SidebarCollapsedTag],
  }
) {
  static readonly layer = this.toLayer(() =>
    Effect.sync(readStoredSidebarCollapsed)
  );
}

export class SaveSidebarCollapsedCommand extends Command.Service<SaveSidebarCollapsedCommand>()(
  "pecunia/SaveSidebarCollapsed",
  {
    args: {
      collapsed: Schema.Boolean,
    },
    error: PecuniaUiError,
    invalidates: () => [SidebarCollapsedTag],
    mode: "queue",
    success: Schema.Boolean,
  }
) {
  static readonly layer = this.toLayer(({ collapsed }) =>
    Effect.sync(() => writeStoredSidebarCollapsed(collapsed))
  );
}

export class CopyTransactionIdCommand extends Command.Service<CopyTransactionIdCommand>()(
  "pecunia/CopyTransactionId",
  {
    args: {
      transactionId: Schema.String,
    },
    error: PecuniaUiError,
    mode: "switch",
    success: Schema.Boolean,
  }
) {
  static readonly layer = this.toLayer(({ transactionId }) =>
    Effect.gen(function* copyTransactionId() {
      if (
        typeof navigator === "undefined" ||
        navigator.clipboard === undefined
      ) {
        return false;
      }

      yield* Effect.tryPromise({
        catch: () => ({ message: "Could not copy transaction ID." }),
        try: () => navigator.clipboard.writeText(transactionId),
      });

      return true;
    })
  );
}

export class ListInvoiceStatusQuery extends Query.Service<ListInvoiceStatusQuery>()(
  "pecunia/ListInvoiceStatus",
  {
    args: {
      month: Schema.NullOr(Schema.String),
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: InvoiceStatusSchema,
    tags: tagsOf(invoiceReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListInvoiceStatus() {
      const api = yield* PecuniaApi;

      return ({ month, profileId }) =>
        cachedQueryRead({
          key: `ListInvoiceStatus:${profileId}:${month ?? ""}`,
          load: () =>
            Effect.gen(function* runListInvoiceStatus() {
              const decodedProfile = yield* Schema.decodeEffect(
                InvoiceProfileIdSchema
              )(profileId);

              const decodedMonth =
                month === null || month.length === 0
                  ? Option.none()
                  : Option.some(
                      yield* Schema.decodeEffect(InvoiceMonthSchema)(month)
                    );

              return yield* api.listInvoiceStatus({
                month: decodedMonth,
                profileId: decodedProfile,
              });
            }).pipe(Effect.mapError(toUiError)),
          queryName: "ListInvoiceStatus",
          schema: InvoiceStatusSchema,
          tags: invoiceReads,
        });
    })
  );
}

export class CountInvoiceCoverageQuery extends Query.Service<CountInvoiceCoverageQuery>()(
  "pecunia/CountInvoiceCoverage",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: InvoiceCoverageSchema,
    tags: tagsOf(invoiceReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeCountInvoiceCoverage() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        cachedQueryRead({
          key: `CountInvoiceCoverage:${profileId}`,
          load: () =>
            Schema.decodeEffect(InvoiceProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) =>
                api.countInvoiceCoverage({ profileId: id })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "CountInvoiceCoverage",
          schema: InvoiceCoverageSchema,
          tags: invoiceReads,
        });
    })
  );
}

const decodeInvoiceProfileId = Schema.decodeEffect(InvoiceProfileIdSchema);

const decodeInvoiceDate = Schema.decodeEffect(InvoiceDateOnlySchema);

export class CountTaxYearInvoiceCoverageQuery extends Query.Service<CountTaxYearInvoiceCoverageQuery>()(
  "pecunia/CountTaxYearInvoiceCoverage",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: InvoiceCoverageSchema,
    tags: tagsOf(invoiceReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeCountTaxYearInvoiceCoverage() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        cachedQueryRead({
          key: `CountTaxYearInvoiceCoverage:${profileId}`,
          load: () =>
            Effect.gen(function* runCountTaxYearInvoiceCoverage() {
              const today = yield* readToday;

              const start = ukTaxYearStartOf(today);

              const fromDate = yield* decodeInvoiceDate(start);

              const decodedProfile = yield* decodeInvoiceProfileId(profileId);

              return yield* api.countInvoiceCoverage({
                fromDate,
                profileId: decodedProfile,
              });
            }).pipe(Effect.mapError(toUiError)),
          queryName: "CountTaxYearInvoiceCoverage",
          schema: InvoiceCoverageSchema,
          tags: invoiceReads,
        });
    })
  );
}

export class ListInvoiceDocumentsQuery extends Query.Service<ListInvoiceDocumentsQuery>()(
  "pecunia/ListInvoiceDocuments",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: InvoiceDocumentsSchema,
    tags: tagsOf(invoiceReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListInvoiceDocuments() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        cachedQueryRead({
          key: `ListInvoiceDocuments:${profileId}`,
          load: () =>
            Schema.decodeEffect(InvoiceProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) =>
                api.listInvoiceDocuments({ profileId: id })
              ),
              Effect.mapError(toUiError)
            ),
          queryName: "ListInvoiceDocuments",
          schema: InvoiceDocumentsSchema,
          tags: invoiceReads,
        });
    })
  );
}

export class MatchInvoicesQuery extends Query.Service<MatchInvoicesQuery>()(
  "pecunia/MatchInvoices",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "5 minutes",
    success: MatchProposalsSchema,
    tags: tagsOf(invoiceReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeMatchInvoices() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        cachedQueryRead({
          key: `MatchInvoices:${profileId}`,
          load: () =>
            Schema.decodeEffect(InvoiceProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) => api.matchInvoices({ profileId: id })),
              Effect.mapError(toUiError)
            ),
          queryName: "MatchInvoices",
          schema: MatchProposalsSchema,
          tags: invoiceReads,
        });
    })
  );
}

export class ReadArchivePlacesQuery extends Query.Service<ReadArchivePlacesQuery>()(
  "pecunia/ReadArchivePlaces",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "10 minutes",
    success: ArchivePlacesSchema,
    tags: tagsOf(invoiceReads),
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadArchivePlaces() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        cachedQueryRead({
          key: `ReadArchivePlaces:${profileId}`,
          load: () =>
            Schema.decodeEffect(InvoiceProfileIdSchema)(profileId).pipe(
              Effect.flatMap((id) => api.readArchivePlaces({ profileId: id })),
              Effect.mapError(toUiError)
            ),
          queryName: "ReadArchivePlaces",
          schema: ArchivePlacesSchema,
          tags: invoiceReads,
        });
    })
  );
}

export class AttachInvoiceCommand extends Command.Service<AttachInvoiceCommand>()(
  "pecunia/AttachInvoice",
  {
    args: {
      documentId: Schema.String,
      profileId: Schema.String,
      transactionId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(invoiceWrites),
    mode: "queue",
    success: InvoiceDocumentSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeAttachInvoice() {
      const api = yield* PecuniaApi;

      return ({ documentId, profileId, transactionId }) =>
        Effect.gen(function* runAttachInvoice() {
          const decodedProfile = yield* Schema.decodeEffect(
            InvoiceProfileIdSchema
          )(profileId);

          const decodedDocument = yield* Schema.decodeEffect(
            InvoiceDocumentIdSchema
          )(documentId);

          const decodedTransaction = yield* Schema.decodeEffect(
            InvoiceTransactionIdSchema
          )(transactionId);

          return yield* api.attachInvoice({
            documentId: decodedDocument,
            profileId: decodedProfile,
            transactionId: decodedTransaction,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(invoiceWrites));
    })
  );
}

export class RecordInvoiceExceptionCommand extends Command.Service<RecordInvoiceExceptionCommand>()(
  "pecunia/RecordInvoiceException",
  {
    args: {
      profileId: Schema.String,
      reason: Schema.String,
      transactionId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(invoiceWrites),
    mode: "queue",
    success: InvoiceExceptionSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeRecordInvoiceException() {
      const api = yield* PecuniaApi;

      return ({ profileId, reason, transactionId }) =>
        Effect.gen(function* runRecordInvoiceException() {
          const decodedProfile = yield* Schema.decodeEffect(
            InvoiceProfileIdSchema
          )(profileId);

          const decodedTransaction = yield* Schema.decodeEffect(
            InvoiceTransactionIdSchema
          )(transactionId);

          const decodedReason = yield* Schema.decodeEffect(
            ExceptionReasonSchema
          )(reason);

          return yield* api.recordInvoiceException({
            profileId: decodedProfile,
            reason: decodedReason,
            transactionId: decodedTransaction,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(invoiceWrites));
    })
  );
}

export class RemoveInvoiceDocumentCommand extends Command.Service<RemoveInvoiceDocumentCommand>()(
  "pecunia/RemoveInvoiceDocument",
  {
    args: {
      documentId: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(invoiceWrites),
    mode: "queue",
    success: RemovedInvoiceDocumentSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeRemoveInvoiceDocument() {
      const api = yield* PecuniaApi;

      return ({ documentId, profileId }) =>
        Effect.gen(function* runRemoveInvoiceDocument() {
          const decodedProfile = yield* Schema.decodeEffect(
            InvoiceProfileIdSchema
          )(profileId);

          const decodedDocument = yield* Schema.decodeEffect(
            InvoiceDocumentIdSchema
          )(documentId);

          return yield* api.removeInvoiceDocument({
            documentId: decodedDocument,
            profileId: decodedProfile,
          });
        }).pipe(Effect.mapError(toUiError), afterWrite(invoiceWrites));
    })
  );
}

export const UploadInvoiceResponseSchema = Schema.Struct({
  documentId: Schema.String,
  r2Key: Schema.String,
  sha256: Schema.String,
  status: Schema.Literals(["existing", "stored"]),
});

export class UploadInvoiceFileCommand extends Command.Service<UploadInvoiceFileCommand>()(
  "pecunia/UploadInvoiceFile",
  {
    args: {
      documentDate: Schema.String,
      file: Schema.instanceOf(File),
      profileId: Schema.String,
      transactionId: Schema.NullOr(Schema.String),
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(invoiceWrites),
    mode: "queue",
    success: UploadInvoiceResponseSchema,
  }
) {
  static readonly layer = this.toLayer(
    ({ documentDate, file, profileId, transactionId }) =>
      Effect.gen(function* runUploadInvoiceFile() {
        const bytes = yield* HtmlFiles.readAsBytes(file).pipe(
          Effect.mapError(() => ({
            message: `Could not read ${file.name}. Choose a readable PDF file and try again.`,
          }))
        );

        const now = yield* DateTime.now;
        const fallbackDate = DateTime.formatIso(now).slice(0, 10);

        const resolvedDate = /^\d{4}-\d{2}-\d{2}$/u.test(documentDate.trim())
          ? documentDate.trim()
          : fallbackDate;

        const response = yield* Effect.tryPromise({
          catch: () => ({
            message:
              "Could not reach /app/invoices/upload. Reload and try again.",
          }),
          try: () =>
            // @effect-diagnostics-next-line globalFetchInEffect:off -- browser upload posts directly to the same-origin Worker endpoint.
            globalThis.fetch("/app/invoices/upload", {
              body: JSON.stringify({
                contentType:
                  file.type.length > 0 ? file.type : "application/pdf",
                dataBase64: Base64.encode(bytes),
                documentDate: resolvedDate,
                documentType: "invoice",
                filename: file.name.length > 0 ? file.name : "invoice.pdf",
                profileId,
                transactionId,
              }),
              headers: { "Content-Type": "application/json" },
              method: "POST",
            }),
        });

        const text = yield* Effect.tryPromise({
          catch: () => ({
            message: "Could not read the upload response from the server.",
          }),
          try: () => response.text(),
        });

        if (!response.ok) {
          return yield* Effect.fail({
            message:
              text.length > 0
                ? `Invoice upload failed (${response.status}): ${text}`
                : `Invoice upload failed with HTTP ${response.status}.`,
          });
        }

        return yield* Schema.decodeEffect(
          Schema.fromJsonString(UploadInvoiceResponseSchema)
        )(text).pipe(Effect.mapError(toUiError));
      }).pipe(afterWrite(invoiceWrites))
  );
}

export class SetArchivePlaceCommand extends Command.Service<SetArchivePlaceCommand>()(
  "pecunia/SetArchivePlace",
  {
    args: {
      blocklist: Schema.Array(Schema.String),
      profileId: Schema.String,
      provider: ArchiveProviderSchema,
      rootRef: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(invoiceWrites),
    mode: "queue",
    success: ArchivePlaceSchema,
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeSetArchivePlace() {
      const api = yield* PecuniaApi;

      return ({ blocklist, profileId, provider, rootRef }) =>
        Schema.decodeEffect(SaveArchivePlaceRequestSchema)({
          blocklist,
          profileId,
          provider,
          rootRef,
        }).pipe(
          Effect.flatMap((request) => api.saveArchivePlace(request)),
          Effect.mapError(toUiError),
          afterWrite(invoiceWrites)
        );
    })
  );
}

const WorkerErrorResponseSchema = Schema.Struct({
  error: Schema.String,
  reason: Schema.optional(Schema.String),
});

const decodeWorkerError = Schema.decodeOption(
  Schema.fromJsonString(WorkerErrorResponseSchema)
);

export const SyncDriveArchiveResponseSchema = Schema.Struct({
  alreadyOnDrive: Schema.Int,
  archived: Schema.Int,
  failed: Schema.Int,
  remaining: Schema.Int,
  skippedBlocked: Schema.Int,
});

export class SyncDriveArchiveCommand extends Command.Service<SyncDriveArchiveCommand>()(
  "pecunia/SyncDriveArchive",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(invoiceWrites),
    mode: "queue",
    success: SyncDriveArchiveResponseSchema,
  }
) {
  static readonly layer = this.toLayer(({ profileId }) =>
    Effect.gen(function* runSyncDriveArchive() {
      const response = yield* Effect.tryPromise({
        catch: () => ({
          message:
            "Could not reach /app/sync/invoices/drive. Reload and try again.",
        }),
        try: () =>
          // @effect-diagnostics-next-line globalFetchInEffect:off -- browser Drive sync posts directly to the same-origin Worker endpoint.
          globalThis.fetch("/app/sync/invoices/drive", {
            body: JSON.stringify({ limit: 20, profileId }),
            headers: { "Content-Type": "application/json" },
            method: "POST",
          }),
      });

      const text = yield* Effect.tryPromise({
        catch: () => ({
          message: "Could not read the Drive archive sync response.",
        }),
        try: () => response.text(),
      });

      if (!response.ok) {
        const parsedError = decodeWorkerError(text);

        if (
          response.status === 503 &&
          Option.isSome(parsedError) &&
          parsedError.value.error === "DriveNotConfigured"
        ) {
          return yield* Effect.fail({
            message:
              "Google Drive OAuth is not connected yet. Add the Drive secrets to start archiving.",
          });
        }

        return yield* Effect.fail({
          message:
            text.length > 0
              ? `Drive archive sync failed (${response.status}): ${text}`
              : `Drive archive sync failed with HTTP ${response.status}.`,
        });
      }

      return yield* Schema.decodeEffect(
        Schema.fromJsonString(SyncDriveArchiveResponseSchema)
      )(text).pipe(Effect.mapError(toUiError));
    }).pipe(afterWrite(invoiceWrites))
  );
}

export const AutoMatchInvoicesResponseSchema = Schema.Struct({
  matched: Schema.Int,
  remainingUnlinked: Schema.Int,
  skippedAmbiguous: Schema.Int,
});

export class AutoMatchInvoicesCommand extends Command.Service<AutoMatchInvoicesCommand>()(
  "pecunia/AutoMatchInvoices",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(invoiceWrites),
    mode: "queue",
    success: AutoMatchInvoicesResponseSchema,
  }
) {
  static readonly layer = this.toLayer(({ profileId }) =>
    Effect.gen(function* runAutoMatchInvoices() {
      const response = yield* Effect.tryPromise({
        catch: () => ({
          message:
            "Could not reach /app/sync/invoices/auto-match. Reload and try again.",
        }),
        try: () =>
          // @effect-diagnostics-next-line globalFetchInEffect:off -- browser auto-match posts directly to the same-origin Worker endpoint.
          globalThis.fetch("/app/sync/invoices/auto-match", {
            body: JSON.stringify({ profileId }),
            headers: { "Content-Type": "application/json" },
            method: "POST",
          }),
      });

      const text = yield* Effect.tryPromise({
        catch: () => ({
          message: "Could not read the auto-match response from the server.",
        }),
        try: () => response.text(),
      });

      if (!response.ok) {
        return yield* Effect.fail({
          message:
            text.length > 0
              ? `Auto-match failed (${response.status}): ${text}`
              : `Auto-match failed with HTTP ${response.status}.`,
        });
      }

      return yield* Schema.decodeEffect(
        Schema.fromJsonString(AutoMatchInvoicesResponseSchema)
      )(text).pipe(Effect.mapError(toUiError));
    }).pipe(afterWrite(invoiceWrites))
  );
}

export const FlagResearchResponseSchema = Schema.Struct({
  ok: Schema.Boolean,
  researchStatus: Schema.Literals(["none", "requested"]),
  transactionId: Schema.String,
});

export class FlagResearchCommand extends Command.Service<FlagResearchCommand>()(
  "pecunia/FlagResearch",
  {
    args: {
      flag: Schema.Boolean,
      lineId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(bankLineReads),
    mode: "queue",
    success: FlagResearchResponseSchema,
  }
) {
  static readonly layer = this.toLayer(({ flag, lineId }) =>
    Effect.gen(function* runFlagResearch() {
      const response = yield* Effect.tryPromise({
        catch: () => ({
          message: "Could not reach /app/research/flag. Reload and try again.",
        }),
        try: () =>
          // @effect-diagnostics-next-line globalFetchInEffect:off -- browser research flag posts directly to the same-origin Worker endpoint.
          globalThis.fetch("/app/research/flag", {
            body: JSON.stringify({ flag, transactionId: lineId }),
            headers: { "Content-Type": "application/json" },
            method: "POST",
          }),
      });

      const text = yield* Effect.tryPromise({
        catch: () => ({
          message: "Could not read the research flag response.",
        }),
        try: () => response.text(),
      });

      if (!response.ok) {
        return yield* Effect.fail({
          message:
            text.length > 0
              ? `Research flag failed (${response.status}): ${text}`
              : `Research flag failed with HTTP ${response.status}.`,
        });
      }

      return yield* Schema.decodeEffect(
        Schema.fromJsonString(FlagResearchResponseSchema)
      )(text).pipe(Effect.mapError(toUiError));
    }).pipe(afterWrite(bankLineReads))
  );
}

export const SpendingOverrideChoiceSchema = Schema.NullOr(
  Schema.Literals(["business", "personal"])
);

export type SpendingOverrideChoice = typeof SpendingOverrideChoiceSchema.Type;

export const SetSpendingOverrideResponseSchema = Schema.Struct({
  ok: Schema.Boolean,
  spendingOverride: SpendingOverrideChoiceSchema,
  transactionId: Schema.String,
});

export class SetSpendingOverrideCommand extends Command.Service<SetSpendingOverrideCommand>()(
  "pecunia/SetSpendingOverride",
  {
    args: {
      lineId: Schema.String,
      spendingOverride: SpendingOverrideChoiceSchema,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(spendingOverrideWrites),
    mode: "queue",
    success: SetSpendingOverrideResponseSchema,
  }
) {
  static readonly layer = this.toLayer(({ lineId, spendingOverride }) =>
    Effect.gen(function* runSetSpendingOverride() {
      const response = yield* Effect.tryPromise({
        catch: () => ({
          message:
            "Could not reach /app/transactions/spending-override. Reload and try again.",
        }),
        try: () =>
          // @effect-diagnostics-next-line globalFetchInEffect:off -- browser spending override posts directly to the same-origin Worker endpoint.
          globalThis.fetch("/app/transactions/spending-override", {
            body: JSON.stringify({ spendingOverride, transactionId: lineId }),
            headers: { "Content-Type": "application/json" },
            method: "POST",
          }),
      });

      const text = yield* Effect.tryPromise({
        catch: () => ({
          message: "Could not read the spending override response.",
        }),
        try: () => response.text(),
      });

      if (!response.ok) {
        return yield* Effect.fail({
          message:
            text.length > 0
              ? `Spending override failed (${response.status}): ${text}`
              : `Spending override failed with HTTP ${response.status}.`,
        });
      }

      return yield* Schema.decodeEffect(
        Schema.fromJsonString(SetSpendingOverrideResponseSchema)
      )(text).pipe(Effect.mapError(toUiError));
    }).pipe(afterWrite(spendingOverrideWrites))
  );
}

export const UpsertSubscriptionStatusSchema = Schema.Literals([
  "cancelled",
  "confirmed",
]);

export const UpsertSubscriptionArgsSchema = Schema.Struct({
  baseCurrency: Schema.String,
  categoryId: Schema.optional(Schema.String),
  lastChargedOn: Schema.optional(Schema.String),
  notes: Schema.optional(Schema.String),
  payeeName: Schema.String,
  profileId: Schema.String,
  status: UpsertSubscriptionStatusSchema,
  typicalBaseMinor: Schema.Int,
  typicalCurrency: Schema.String,
  typicalMinor: Schema.Int,
});

export type UpsertSubscriptionArgs = typeof UpsertSubscriptionArgsSchema.Type;

export const UpsertSubscriptionResponseSchema = Schema.Struct({
  action: Schema.Literals(["created", "updated"]),
  ok: Schema.Boolean,
  payeeId: Schema.String,
  subscriptionId: Schema.String,
});

const subscriptionUpsertWrites: readonly QueryTagName[] = [
  "Subscriptions",
  "Categories",
  "BankLines",
  "ControlRoom",
  "Dashboard",
];

export class UpsertSubscriptionCommand extends Command.Service<UpsertSubscriptionCommand>()(
  "pecunia/UpsertSubscription",
  {
    args: UpsertSubscriptionArgsSchema.fields,
    error: PecuniaUiError,
    invalidates: () => tagsOf(subscriptionUpsertWrites),
    mode: "queue",
    success: UpsertSubscriptionResponseSchema,
  }
) {
  static readonly layer = this.toLayer((args) =>
    Effect.gen(function* runUpsertSubscription() {
      const response = yield* Effect.tryPromise({
        catch: () => ({
          message:
            "Could not reach /app/subscriptions/upsert. Reload and try again.",
        }),
        try: () =>
          // @effect-diagnostics-next-line globalFetchInEffect:off -- browser subscription upsert posts directly to the same-origin Worker endpoint.
          globalThis.fetch("/app/subscriptions/upsert", {
            body: JSON.stringify(args),
            headers: { "Content-Type": "application/json" },
            method: "POST",
          }),
      });

      const text = yield* Effect.tryPromise({
        catch: () => ({
          message: "Could not read the subscription update response.",
        }),
        try: () => response.text(),
      });

      if (!response.ok) {
        return yield* Effect.fail({
          message:
            text.length > 0
              ? `Subscription update failed (${response.status}): ${text}`
              : `Subscription update failed with HTTP ${response.status}.`,
        });
      }

      return yield* Schema.decodeEffect(
        Schema.fromJsonString(UpsertSubscriptionResponseSchema)
      )(text).pipe(Effect.mapError(toUiError));
    }).pipe(afterWrite(subscriptionUpsertWrites))
  );
}

export const TaxObligationKindSchema = Schema.Literals([
  "SelfAssessment",
  "CorporationTax",
  "VAT",
  "PAYE",
  "Other",
]);

export type TaxObligationKind = typeof TaxObligationKindSchema.Type;

export const TaxObligationAllocationSchema = Schema.Struct({
  allocatedCurrency: Schema.String,
  allocatedMinor: Schema.Int,
  id: Schema.String,
  merchant: Schema.String,
  note: Schema.String,
  transactionId: Schema.String,
  valueDate: Schema.String,
});

export const TaxObligationViewSchema = Schema.Struct({
  allocations: Schema.Array(TaxObligationAllocationSchema),
  amountCurrency: Schema.String,
  booksStatus: Schema.String,
  dueOn: Schema.String,
  effectiveStatus: Schema.Literals([
    "estimated",
    "paid",
    "partial",
    "written_off",
  ]),
  grossMinor: Schema.Int,
  id: Schema.String,
  kind: Schema.String,
  label: Schema.String,
  paidMinor: Schema.Int,
  periodEndsOn: Schema.String,
  remainingMinor: Schema.Int,
  status: Schema.String,
});

export type TaxObligationViewType = typeof TaxObligationViewSchema.Type;

export const HmrcPaymentAllocationSchema = Schema.Struct({
  allocatedCurrency: Schema.String,
  allocatedMinor: Schema.Int,
  id: Schema.String,
  obligationId: Schema.String,
  obligationLabel: Schema.String,
});

export const HmrcPaymentViewSchema = Schema.Struct({
  allocatedMinor: Schema.Int,
  allocations: Schema.Array(HmrcPaymentAllocationSchema),
  id: Schema.String,
  merchant: Schema.String,
  sourceCurrency: Schema.String,
  sourceMinor: Schema.Int,
  unallocatedMinor: Schema.Int,
  valueDate: Schema.String,
});

export type HmrcPaymentViewType = typeof HmrcPaymentViewSchema.Type;

export const TaxOverviewSchema = Schema.Struct({
  hmrcPayments: Schema.Array(HmrcPaymentViewSchema),
  obligations: Schema.Array(TaxObligationViewSchema),
  profileId: Schema.String,
  summary: Schema.Struct({
    currency: Schema.String,
    grossDueMinor: Schema.Int,
    nextDueAmountMinor: Schema.Int,
    nextDueOn: Schema.NullOr(Schema.String),
    paidTowardObligationsMinor: Schema.Int,
    remainingDueMinor: Schema.Int,
    totalHmrcPaidThisTaxYearMinor: Schema.Int,
    unallocatedHmrcMinor: Schema.Int,
  }),
  taxProfiles: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      jurisdiction: Schema.String,
      primary: Schema.Boolean,
      yearStartDay: Schema.Int,
      yearStartMonth: Schema.Int,
    })
  ),
});

export const TaxObligationCreatedSchema = Schema.Struct({
  id: Schema.String,
  ok: Schema.Boolean,
});

export const TaxObligationDeletedSchema = Schema.Struct({
  ok: Schema.Boolean,
});

export const TaxPaymentAllocatedSchema = Schema.Struct({
  allocatedMinor: Schema.Int,
  id: Schema.String,
  obligationId: Schema.String,
  ok: Schema.Boolean,
  transactionId: Schema.String,
});

export const TaxAllocationDeletedSchema = Schema.Struct({
  ok: Schema.Boolean,
});

export const FreeAgentSyncResultSchema = Schema.Struct({
  inserted: Schema.Int,
  profileKind: Schema.String,
  removed: Schema.Int,
  returnsCount: Schema.Int,
  totalObligations: Schema.Int,
  unchanged: Schema.Int,
  updated: Schema.Int,
});

const taxRequest = <S extends SnapshotSchema>(options: {
  readonly body: string | undefined;
  readonly label: string;
  readonly method: "DELETE" | "GET" | "POST";
  readonly path: string;
  readonly schema: S;
}): Effect.Effect<S["Type"], PecuniaUiErrorType> =>
  Effect.gen(function* runTaxRequest() {
    const response = yield* Effect.tryPromise({
      catch: () => ({
        message: `Could not reach ${options.path}. Reload and try again.`,
      }),
      try: () =>
        // @effect-diagnostics-next-line globalFetchInEffect:off -- browser tax requests go directly to the same-origin Worker endpoint.
        globalThis.fetch(
          options.path,
          options.body === undefined
            ? { method: options.method }
            : {
                body: options.body,
                headers: { "Content-Type": "application/json" },
                method: options.method,
              }
        ),
    });

    const text = yield* Effect.tryPromise({
      catch: () => ({
        message: `Could not read the ${options.label} response.`,
      }),
      try: () => response.text(),
    });

    if (!response.ok) {
      return yield* Effect.fail({
        message:
          text.length > 0
            ? `${options.label} failed (${response.status}): ${text}`
            : `${options.label} failed with HTTP ${response.status}.`,
      });
    }

    const decode = Schema.decodeEffect(Schema.fromJsonString(options.schema));

    return yield* decode(text).pipe(Effect.mapError(toUiError));
  });

export class ReadTaxOverviewQuery extends Query.Service<ReadTaxOverviewQuery>()(
  "pecunia/ReadTaxOverview",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "1 minute",
    success: TaxOverviewSchema,
    tags: tagsOf(taxReads),
  }
) {
  static readonly layer = this.toLayer(({ profileId }) =>
    cachedQueryRead({
      key: `ReadTaxOverview:${profileId}`,
      load: () =>
        taxRequest({
          body: undefined,
          label: "Tax overview",
          method: "GET",
          path: `/app/tax/overview?profileId=${encodeURIComponent(profileId)}`,
          schema: TaxOverviewSchema,
        }),
      queryName: "ReadTaxOverview",
      schema: TaxOverviewSchema,
      tags: taxReads,
    })
  );
}

export class CreateManualTaxObligationCommand extends Command.Service<CreateManualTaxObligationCommand>()(
  "pecunia/CreateManualTaxObligation",
  {
    args: {
      amountCurrency: Schema.String,
      amountMinor: Schema.Int,
      dueOn: Schema.String,
      kind: TaxObligationKindSchema,
      label: Schema.String,
      periodEndsOn: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(taxWrites),
    mode: "queue",
    success: TaxObligationCreatedSchema,
  }
) {
  static readonly layer = this.toLayer((args) =>
    taxRequest({
      body: JSON.stringify(args),
      label: "Add obligation",
      method: "POST",
      path: "/app/tax/obligations",
      schema: TaxObligationCreatedSchema,
    }).pipe(afterWrite(taxWrites))
  );
}

export class DeleteManualTaxObligationCommand extends Command.Service<DeleteManualTaxObligationCommand>()(
  "pecunia/DeleteManualTaxObligation",
  {
    args: {
      obligationId: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(taxWrites),
    mode: "queue",
    success: TaxObligationDeletedSchema,
  }
) {
  static readonly layer = this.toLayer(({ obligationId, profileId }) =>
    taxRequest({
      body: undefined,
      label: "Delete obligation",
      method: "DELETE",
      path: `/app/tax/obligations/${encodeURIComponent(obligationId)}?profileId=${encodeURIComponent(profileId)}`,
      schema: TaxObligationDeletedSchema,
    }).pipe(afterWrite(taxWrites))
  );
}

export class AllocateTaxPaymentCommand extends Command.Service<AllocateTaxPaymentCommand>()(
  "pecunia/AllocateTaxPayment",
  {
    args: {
      allocatedMinor: Schema.Int,
      obligationId: Schema.String,
      profileId: Schema.String,
      transactionId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(taxWrites),
    mode: "queue",
    success: TaxPaymentAllocatedSchema,
  }
) {
  static readonly layer = this.toLayer((args) =>
    taxRequest({
      body: JSON.stringify(args),
      label: "Allocate payment",
      method: "POST",
      path: "/app/tax/allocations",
      schema: TaxPaymentAllocatedSchema,
    }).pipe(afterWrite(taxWrites))
  );
}

export class DeleteTaxAllocationCommand extends Command.Service<DeleteTaxAllocationCommand>()(
  "pecunia/DeleteTaxAllocation",
  {
    args: {
      allocationId: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => tagsOf(taxWrites),
    mode: "queue",
    success: TaxAllocationDeletedSchema,
  }
) {
  static readonly layer = this.toLayer(({ allocationId, profileId }) =>
    taxRequest({
      body: undefined,
      label: "Remove allocation",
      method: "DELETE",
      path: `/app/tax/allocations/${encodeURIComponent(allocationId)}?profileId=${encodeURIComponent(profileId)}`,
      schema: TaxAllocationDeletedSchema,
    }).pipe(afterWrite(taxWrites))
  );
}

export class SyncFreeAgentTaxCommand extends Command.Service<SyncFreeAgentTaxCommand>()(
  "pecunia/SyncFreeAgentTax",
  {
    args: {},
    error: PecuniaUiError,
    invalidates: () => tagsOf(taxWrites),
    mode: "queue",
    success: FreeAgentSyncResultSchema,
  }
) {
  static readonly layer = this.toLayer(() =>
    taxRequest({
      body: "{}",
      label: "FreeAgent sync",
      method: "POST",
      path: "/app/sync/freeagent",
      schema: FreeAgentSyncResultSchema,
    }).pipe(afterWrite(taxWrites))
  );
}

const snapshotQueryInvalidators: Readonly<
  Record<SnapshotQueryName, () => Effect.Effect<void, never, Query.Cache>>
> = {
  CountInvoiceCoverage: () => CountInvoiceCoverageQuery.invalidate(),
  CountTaxYearInvoiceCoverage: () =>
    CountTaxYearInvoiceCoverageQuery.invalidate(),
  ListBankLines: () => ListBankLinesQuery.invalidate(),
  ListImportTargets: () => ListImportTargetsQuery.invalidate(),
  ListInvoiceDocuments: () => ListInvoiceDocumentsQuery.invalidate(),
  ListInvoiceStatus: () => ListInvoiceStatusQuery.invalidate(),
  ListMonths: () => ListMonthsQuery.invalidate(),
  ListSubscriptions: () => ListSubscriptionsQuery.invalidate(),
  ListVendorHistory: () => ListVendorHistoryQuery.invalidate(),
  MatchInvoices: () => MatchInvoicesQuery.invalidate(),
  ReadArchivePlaces: () => ReadArchivePlacesQuery.invalidate(),
  ReadCategories: () => ReadCategoriesQuery.invalidate(),
  ReadCategoryPayments: () => ReadCategoryPaymentsQuery.invalidate(),
  ReadControlRoom: () => ReadControlRoomQuery.invalidate(),
  ReadDashboard: () => ReadDashboardQuery.invalidate(),
  ReadFixedCosts: () => ReadFixedCostsQuery.invalidate(),
  ReadIncome: () => ReadIncomeQuery.invalidate(),
  ReadMonth: () => ReadMonthQuery.invalidate(),
  ReadPortfolio: () => ReadPortfolioQuery.invalidate(),
  ReadSetup: () => ReadSetupQuery.invalidate(),
  ReadSpending: () => ReadSpendingQuery.invalidate(),
  ReadStudio: () => ReadStudioQuery.invalidate(),
  ReadTaxOverview: () => ReadTaxOverviewQuery.invalidate(),
};

const InvalidateSnapshotQuery = Command.make(
  "InvalidateSnapshotQuery",
  {
    args: {
      queryName: SnapshotQueryNameSchema,
    },
  },
  ({ queryName }) => snapshotQueryInvalidators[queryName]()
);

export const invalidateSnapshotQuery = (queryName: SnapshotQueryName) =>
  InvalidateSnapshotQuery.make({ queryName }).pipe(Command.asNoop);

export const pecuniaQueryLayer = Layer.mergeAll(
  ReadSetupQuery.layer,
  ReadTodayQuery.layer,
  ReadSavedProfileQuery.layer,
  ReadSidebarCollapsedQuery.layer,
  ReadDashboardQuery.layer,
  ReadControlRoomQuery.layer,
  ReadCategoriesQuery.layer,
  ReadSpendingQuery.layer,
  ReadFixedCostsQuery.layer,
  ReadCategoryPaymentsQuery.layer,
  ReadIncomeQuery.layer,
  ListMonthsQuery.layer,
  ReadMonthQuery.layer,
  ReadPortfolioQuery.layer,
  ListImportTargetsQuery.layer,
  ListBankLinesQuery.layer,
  ListVendorHistoryQuery.layer,
  ListSubscriptionsQuery.layer,
  ReadStudioQuery.layer,
  ListInvoiceStatusQuery.layer,
  CountInvoiceCoverageQuery.layer,
  CountTaxYearInvoiceCoverageQuery.layer,
  ListInvoiceDocumentsQuery.layer,
  MatchInvoicesQuery.layer,
  ReadArchivePlacesQuery.layer,
  ReadTaxOverviewQuery.layer,
  ReviewBankLineCommand.layer,
  EditBankLineNoteCommand.layer,
  EditBankLineCategoryCommand.layer,
  ChangeSubscriptionStatusCommand.layer,
  CategorizeAndRememberCommand.layer,
  ReassignVendorCategoryCommand.layer,
  AcceptAllSuggestionsCommand.layer,
  ReapplyRulesCommand.layer,
  SaveRuleCommand.layer,
  DeleteRuleCommand.layer,
  SaveCategoryCommand.layer,
  SaveAliasCommand.layer,
  DeleteAliasCommand.layer,
  AddHoldingCommand.layer,
  DeleteHoldingCommand.layer,
  ImportBankFileCommand.layer,
  SaveSettingsCommand.layer,
  CreateProfileCommand.layer,
  SaveActiveProfileCommand.layer,
  SaveSidebarCollapsedCommand.layer,
  CopyTransactionIdCommand.layer,
  AttachInvoiceCommand.layer,
  AutoMatchInvoicesCommand.layer,
  RecordInvoiceExceptionCommand.layer,
  RemoveInvoiceDocumentCommand.layer,
  SetArchivePlaceCommand.layer,
  SyncDriveArchiveCommand.layer,
  FlagResearchCommand.layer,
  SetSpendingOverrideCommand.layer,
  UpsertSubscriptionCommand.layer,
  UploadInvoiceFileCommand.layer,
  CreateManualTaxObligationCommand.layer,
  DeleteManualTaxObligationCommand.layer,
  AllocateTaxPaymentCommand.layer,
  DeleteTaxAllocationCommand.layer,
  SyncFreeAgentTaxCommand.layer
);

export const pecuniaDeferredPrerenderLayer = Layer.mergeAll(
  ReadSetupQuery.toLayer(() => Effect.never),
  ReadTodayQuery.toLayer(() => Effect.never),
  ReadSavedProfileQuery.toLayer(() => Effect.succeed(null)),
  ReadSidebarCollapsedQuery.toLayer(() => Effect.succeed(false)),
  ReadDashboardQuery.toLayer(() => Effect.never),
  ReadControlRoomQuery.toLayer(() => Effect.never),
  ReadCategoriesQuery.toLayer(() => Effect.never),
  ReadSpendingQuery.toLayer(() => Effect.never),
  ReadFixedCostsQuery.toLayer(() => Effect.never),
  ReadCategoryPaymentsQuery.toLayer(() => Effect.never),
  ReadIncomeQuery.toLayer(() => Effect.never),
  ListMonthsQuery.toLayer(() => Effect.never),
  ReadMonthQuery.toLayer(() => Effect.never),
  ReadPortfolioQuery.toLayer(() => Effect.never),
  ListImportTargetsQuery.toLayer(() => Effect.never),
  ListBankLinesQuery.toLayer(() => Effect.never),
  ListVendorHistoryQuery.toLayer(() => Effect.never),
  ListSubscriptionsQuery.toLayer(() => Effect.never),
  ReadStudioQuery.toLayer(() => Effect.never),
  ListInvoiceStatusQuery.toLayer(() => Effect.never),
  CountInvoiceCoverageQuery.toLayer(() => Effect.never),
  CountTaxYearInvoiceCoverageQuery.toLayer(() => Effect.never),
  ListInvoiceDocumentsQuery.toLayer(() => Effect.never),
  MatchInvoicesQuery.toLayer(() => Effect.never),
  ReadArchivePlacesQuery.toLayer(() => Effect.never),
  ReadTaxOverviewQuery.toLayer(() => Effect.never),
  ReviewBankLineCommand.toLayer(() => Effect.never),
  EditBankLineNoteCommand.toLayer(() => Effect.never),
  EditBankLineCategoryCommand.toLayer(() => Effect.never),
  ChangeSubscriptionStatusCommand.toLayer(() => Effect.never),
  CategorizeAndRememberCommand.toLayer(() => Effect.never),
  ReassignVendorCategoryCommand.toLayer(() => Effect.never),
  AcceptAllSuggestionsCommand.toLayer(() => Effect.never),
  ReapplyRulesCommand.toLayer(() => Effect.never),
  SaveRuleCommand.toLayer(() => Effect.never),
  DeleteRuleCommand.toLayer(() => Effect.never),
  SaveCategoryCommand.toLayer(() => Effect.never),
  SaveAliasCommand.toLayer(() => Effect.never),
  DeleteAliasCommand.toLayer(() => Effect.never),
  AddHoldingCommand.toLayer(() => Effect.never),
  DeleteHoldingCommand.toLayer(() => Effect.never),
  ImportBankFileCommand.toLayer(() => Effect.never),
  SaveSettingsCommand.toLayer(() => Effect.never),
  CreateProfileCommand.toLayer(() => Effect.never),
  SaveActiveProfileCommand.toLayer(() => Effect.never),
  SaveSidebarCollapsedCommand.toLayer(() => Effect.never),
  CopyTransactionIdCommand.toLayer(() => Effect.never),
  AttachInvoiceCommand.toLayer(() => Effect.never),
  AutoMatchInvoicesCommand.toLayer(() => Effect.never),
  RecordInvoiceExceptionCommand.toLayer(() => Effect.never),
  RemoveInvoiceDocumentCommand.toLayer(() => Effect.never),
  SetArchivePlaceCommand.toLayer(() => Effect.never),
  SyncDriveArchiveCommand.toLayer(() => Effect.never),
  FlagResearchCommand.toLayer(() => Effect.never),
  SetSpendingOverrideCommand.toLayer(() => Effect.never),
  UpsertSubscriptionCommand.toLayer(() => Effect.never),
  UploadInvoiceFileCommand.toLayer(() => Effect.never),
  CreateManualTaxObligationCommand.toLayer(() => Effect.never),
  DeleteManualTaxObligationCommand.toLayer(() => Effect.never),
  AllocateTaxPaymentCommand.toLayer(() => Effect.never),
  DeleteTaxAllocationCommand.toLayer(() => Effect.never),
  SyncFreeAgentTaxCommand.toLayer(() => Effect.never)
);
