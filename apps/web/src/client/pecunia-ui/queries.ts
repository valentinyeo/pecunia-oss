// oxlint-disable eslint/max-classes-per-file -- Pecunia's Query and Command services share cache invalidation tags and RPC error handling in one client module.
import { Command, Query } from "@effect/ui";
import { HtmlFiles } from "@effect/ui/html";
import {
  ImportSummarySchema,
  ImportTargetSchema,
  ProviderAccountIdSchema,
} from "@pecunia/bank-import/contracts";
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
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { Base64 } from "effect/encoding";

import { PecuniaApi } from "./api.js";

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

export const TodayTag = Query.Tag("pecunia/Today");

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
    staleTime: "30 seconds",
    success: SetupSchema,
    tags: [SetupTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadSetup() {
      const api = yield* PecuniaApi;

      return () => api.readSetup({}).pipe(Effect.mapError(toUiError));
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
    staleTime: "15 seconds",
    success: DashboardSchema,
    tags: [DashboardTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadDashboard() {
      const api = yield* PecuniaApi;

      return ({ period, profileId }) =>
        Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.readDashboard({ period, profileId: id })),
          Effect.mapError(toUiError)
        );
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
    staleTime: "15 seconds",
    success: ControlRoomSchema,
    tags: [ControlRoomTag, DashboardTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadControlRoom() {
      const api = yield* PecuniaApi;

      return ({ period, profileIds }) =>
        decodeProfileIds(profileIds.split(",")).pipe(
          Effect.flatMap((ids) =>
            api.readControlRoom({ period, profileIds: ids })
          ),
          Effect.mapError(toUiError)
        );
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
    staleTime: "15 seconds",
    success: CategoryReportSchema,
    tags: [CategoriesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadCategories() {
      const api = yield* PecuniaApi;

      return ({ period, profileId }) =>
        Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.readCategories({ period, profileId: id })),
          Effect.mapError(toUiError)
        );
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
    staleTime: "15 seconds",
    success: SpendingReportSchema,
    tags: [CategoriesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadSpending() {
      const api = yield* PecuniaApi;

      return ({ period, profileId }) =>
        Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.readSpending({ period, profileId: id })),
          Effect.mapError(toUiError)
        );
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
    staleTime: "15 seconds",
    success: FixedCostsReportSchema,
    tags: [CategoriesTag, BankLinesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadFixedCosts() {
      const api = yield* PecuniaApi;

      return ({ profileId, window }) =>
        Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.readFixedCosts({ profileId: id, window })),
          Effect.mapError(toUiError)
        );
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
    staleTime: "15 seconds",
    success: CategoryPaymentsSchema,
    tags: [CategoriesTag, BankLinesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadCategoryPayments() {
      const api = yield* PecuniaApi;

      return ({ categoryId, period, profileId }) =>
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
        }).pipe(Effect.mapError(toUiError));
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
    staleTime: "15 seconds",
    success: IncomeReportSchema,
    tags: [IncomeTag, DashboardTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadIncome() {
      const api = yield* PecuniaApi;

      return ({ clientId, period, profileId }) =>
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
        }).pipe(Effect.mapError(toUiError));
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
    staleTime: "30 seconds",
    success: MonthListSchema,
    tags: [MonthsTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListMonths() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(ReportProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.listMonths({ profileId: id })),
          Effect.mapError(toUiError)
        );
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
    staleTime: "15 seconds",
    success: MonthStatementSchema,
    tags: [MonthsTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadMonth() {
      const api = yield* PecuniaApi;

      return ({ month, profileId }) =>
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
        }).pipe(Effect.mapError(toUiError));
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
    staleTime: "15 seconds",
    success: PortfolioSchema,
    tags: [InvestmentsTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadPortfolio() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(InvestmentProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) =>
            api.readInvestmentPortfolio({ profileId: id })
          ),
          Effect.mapError(toUiError)
        );
    })
  );
}

export class ListImportTargetsQuery extends Query.Service<ListImportTargetsQuery>()(
  "pecunia/ListImportTargets",
  {
    args: {
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "30 seconds",
    success: Schema.Array(ImportTargetSchema),
    tags: [ImportTargetsTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListImportTargets() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(SettingsProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.listImportTargets({ profileId: id })),
          Effect.mapError(toUiError)
        );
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

    if (bound._tag === "All") {
      return Option.none();
    }

    const range = yield* Schema.decodeEffect(OccurredRangeSchema)({
      from: ordinalOf(bound.from) * DAY_MILLIS,
      to: (ordinalOf(bound.to) + 1) * DAY_MILLIS - 1,
    });

    return Option.some(range);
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
    staleTime: "15 seconds",
    success: BankLinePageSchema,
    tags: [BankLinesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListBankLines() {
      const api = yield* PecuniaApi;

      return ({ direction, profileId, review, search, window }) =>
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
                direction === "Any" ? Option.none() : Option.some(direction),
              occurred,
              review: reviewFilterOf(review),
            },
            limit: 50,
            profileId: decodedProfile,
            search: decodedSearch,
          });
        }).pipe(Effect.mapError(toUiError));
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
    staleTime: "15 seconds",
    success: SubscriptionPageSchema,
    tags: [SubscriptionsTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListSubscriptions() {
      const api = yield* PecuniaApi;

      return ({ filter, profileId }) =>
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
        );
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
    staleTime: "15 seconds",
    success: CategorizationStudioSchema,
    tags: [StudioTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadStudio() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(BankLineProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) =>
            api.readCategorizationStudio({ profileId: id })
          ),
          Effect.mapError(toUiError)
        );
    })
  );
}

const studioInvalidations = () => [
  StudioTag,
  ControlRoomTag,
  DashboardTag,
  BankLinesTag,
  CategoriesTag,
];

export class ReviewBankLineCommand extends Command.Service<ReviewBankLineCommand>()(
  "pecunia/ReviewBankLine",
  {
    args: {
      lineId: Schema.String,
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    invalidates: () => [BankLinesTag, DashboardTag, CategoriesTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [BankLinesTag, DashboardTag, CategoriesTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [BankLinesTag, DashboardTag, CategoriesTag, MonthsTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [SubscriptionsTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: studioInvalidations,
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: studioInvalidations,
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: studioInvalidations,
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
          Effect.mapError(toUiError)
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
    invalidates: studioInvalidations,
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
          Effect.mapError(toUiError)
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
    invalidates: studioInvalidations,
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: studioInvalidations,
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: studioInvalidations,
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: studioInvalidations,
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: studioInvalidations,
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [InvestmentsTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [InvestmentsTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [
      BankLinesTag,
      DashboardTag,
      CategoriesTag,
      IncomeTag,
      MonthsTag,
    ],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [SetupTag, DashboardTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [SetupTag],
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
        }).pipe(Effect.mapError(toUiError));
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

export class ListInvoiceStatusQuery extends Query.Service<ListInvoiceStatusQuery>()(
  "pecunia/ListInvoiceStatus",
  {
    args: {
      month: Schema.NullOr(Schema.String),
      profileId: Schema.String,
    },
    error: PecuniaUiError,
    staleTime: "15 seconds",
    success: InvoiceStatusSchema,
    tags: [InvoicesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListInvoiceStatus() {
      const api = yield* PecuniaApi;

      return ({ month, profileId }) =>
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
        }).pipe(Effect.mapError(toUiError));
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
    staleTime: "15 seconds",
    success: InvoiceCoverageSchema,
    tags: [InvoicesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeCountInvoiceCoverage() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(InvoiceProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.countInvoiceCoverage({ profileId: id })),
          Effect.mapError(toUiError)
        );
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
    staleTime: "15 seconds",
    success: InvoiceDocumentsSchema,
    tags: [InvoicesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeListInvoiceDocuments() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(InvoiceProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.listInvoiceDocuments({ profileId: id })),
          Effect.mapError(toUiError)
        );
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
    staleTime: "15 seconds",
    success: MatchProposalsSchema,
    tags: [InvoicesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeMatchInvoices() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(InvoiceProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.matchInvoices({ profileId: id })),
          Effect.mapError(toUiError)
        );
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
    staleTime: "30 seconds",
    success: ArchivePlacesSchema,
    tags: [InvoicesTag],
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* makeReadArchivePlaces() {
      const api = yield* PecuniaApi;

      return ({ profileId }) =>
        Schema.decodeEffect(InvoiceProfileIdSchema)(profileId).pipe(
          Effect.flatMap((id) => api.readArchivePlaces({ profileId: id })),
          Effect.mapError(toUiError)
        );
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
    invalidates: () => [InvoicesTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [InvoicesTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [InvoicesTag],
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
        }).pipe(Effect.mapError(toUiError));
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
    invalidates: () => [InvoicesTag],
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
      })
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
    invalidates: () => [InvoicesTag],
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
          Effect.mapError(toUiError)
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
    invalidates: () => [InvoicesTag],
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
    })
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
    invalidates: () => [InvoicesTag],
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
    })
  );
}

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
  ListSubscriptionsQuery.layer,
  ReadStudioQuery.layer,
  ListInvoiceStatusQuery.layer,
  CountInvoiceCoverageQuery.layer,
  ListInvoiceDocumentsQuery.layer,
  MatchInvoicesQuery.layer,
  ReadArchivePlacesQuery.layer,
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
  AttachInvoiceCommand.layer,
  AutoMatchInvoicesCommand.layer,
  RecordInvoiceExceptionCommand.layer,
  RemoveInvoiceDocumentCommand.layer,
  SetArchivePlaceCommand.layer,
  SyncDriveArchiveCommand.layer,
  UploadInvoiceFileCommand.layer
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
  ListSubscriptionsQuery.toLayer(() => Effect.never),
  ReadStudioQuery.toLayer(() => Effect.never),
  ListInvoiceStatusQuery.toLayer(() => Effect.never),
  CountInvoiceCoverageQuery.toLayer(() => Effect.never),
  ListInvoiceDocumentsQuery.toLayer(() => Effect.never),
  MatchInvoicesQuery.toLayer(() => Effect.never),
  ReadArchivePlacesQuery.toLayer(() => Effect.never),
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
  AttachInvoiceCommand.toLayer(() => Effect.never),
  AutoMatchInvoicesCommand.toLayer(() => Effect.never),
  RecordInvoiceExceptionCommand.toLayer(() => Effect.never),
  RemoveInvoiceDocumentCommand.toLayer(() => Effect.never),
  SetArchivePlaceCommand.toLayer(() => Effect.never),
  SyncDriveArchiveCommand.toLayer(() => Effect.never),
  UploadInvoiceFileCommand.toLayer(() => Effect.never)
);
