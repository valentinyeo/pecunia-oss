export {
  addDays,
  boundOf,
  dateOf,
  dayCountOf,
  daysBetween,
  daysOfBound,
  endOfMonth,
  monthBound,
  monthLength,
  monthOfDate,
  monthsBetween,
  monthsOfBound,
  ordinalOf,
  resolveFixedCostsWindow,
  resolvePeriod,
  startOfMonth,
  startOfWeek,
  withinBound,
} from "./date.js";

export {
  AmountNotRepresentable,
  CategoryCycle,
  MixedCurrency,
  RateMissing,
  ReportContractFailureSchema,
  ReportFailureSchema,
  ReportOverflow,
  ReportSourceError,
  UnknownCategory,
  UnknownClient,
} from "./errors.js";

export type { ReportContractFailure, ReportFailure } from "./errors.js";

export {
  baseOf,
  categoryReferenceOf,
  countedFlows,
  dailySpend,
  flowKindOf,
  flowsIn,
  flowsOf,
  merchantOf,
  monthTotalsOf,
  monthsHeld,
  paymentOf,
  paymentsOf,
  spendByCurrency,
  spendFlows,
  spanOf,
  totalsOf,
} from "./flows.js";

export type { Flow, FlowKind } from "./flows.js";

export {
  categorisedIdOf,
  categoryCountOf,
  categoryRowsOf,
  categoryTreeOf,
  descendantsOf,
  namesOf,
  rolledSpendOf,
  spendSplitOf,
  stackedMonthsOf,
  uncategorisedOf,
} from "./categories.js";

export type { CategoryTree } from "./categories.js";

export {
  fixedCostsOf,
  recurringVendorKeysOf,
  UNKNOWN_VENDOR,
  vendorNameOf,
} from "./fixed-costs.js";

export type { FixedCostsInput } from "./fixed-costs.js";

export {
  canonicalVendorName,
  compileMerchantAliases,
  resolveAliasPayeeId,
  resolveCompiledAliasPayeeId,
} from "./vendor-canonical.js";

export type {
  CompiledAliasEntry,
  CompiledMerchantAliases,
  MerchantAliasMatchType,
  MerchantAliasRule,
} from "./vendor-canonical.js";

export {
  parsePaymentProcessor,
  paymentProcessorOf,
  PaymentProcessorSchema,
  ProcessorParseSchema,
} from "./payment-processor.js";

export type { PaymentProcessor, ProcessorParse } from "./payment-processor.js";

export { incomeClientIdOf, incomeRowsOf } from "./income.js";

export {
  merchantRowsOf,
  repeatPaymentsOf,
  TOP_MERCHANT_LIMIT,
} from "./merchants.js";

export { forecastOf } from "./forecast.js";

export {
  BASELINE_MONTHS,
  baselineMonthsOf,
  controlRoomOf,
  entityOf,
  inboxOf,
  investedOf,
  MOVER_LIMIT,
  recurringOf,
  savingsRateOf,
  spendMoversOf,
} from "./control-room.js";

export type {
  ControlRoomInput,
  EntityBook,
  EntitySummary,
  Invested,
} from "./control-room.js";

export { taxOwedOf, totalBalanceOf } from "./balance.js";

export type { BalanceFailure } from "./balance.js";

export { allocateShares } from "./shares.js";

export type { Share, ShareTarget } from "./shares.js";

export {
  minorOf,
  minorOrOverflow,
  moneyOf,
  roundHalfAwayFromZero,
  shareOf,
  sumOf,
  zeroShare,
} from "./money.js";

export {
  AccountBalanceSchema,
  AccountKindSchema,
  BankFeedsWatchdogSchema,
  BoundSchema,
  BurnPaceSchema,
  CancelledRebillSchema,
  CategoryPaymentsSchema,
  CategoryReferenceSchema,
  CategoryReportSchema,
  CategorySpendSchema,
  ChargeFrequencySchema,
  ChargeStatusSchema,
  ClientIncomeSchema,
  ClientRecordSchema,
  ComplianceWatchdogsSchema,
  ControlRoomRequestSchema,
  ControlRoomSchema,
  CurrencyCodeSchema,
  CurrencySpendSchema,
  DailySpendSchema,
  DashboardSchema,
  DateOnlySchema,
  EntityCardSchema,
  EntityKindSchema,
  EntityProfileSchema,
  FixedCostCategorySchema,
  FixedCostsReportSchema,
  FixedCostsRequestSchema,
  FixedCostsWindowSchema,
  FixedCostVendorSchema,
  ForecastSchema,
  HoldingPositionSchema,
  HoldingStateSchema,
  InboxCountsSchema,
  IncomeReportSchema,
  IncomeSummarySchema,
  MerchantSpendSchema,
  MinorUnitsSchema,
  MissingInvoicesWatchdogSchema,
  MoneySchema,
  MonthListSchema,
  MonthStatementSchema,
  MonthTotalsSchema,
  MonthlyTotalsSchema,
  PayeeIdSchema,
  PaymentSchema,
  PeriodChoiceSchema,
  PeriodSchema,
  ProfileIdSchema,
  RecurringChargeSchema,
  RecurringDrainSchema,
  RepeatPaymentSchema,
  SavingsRateSchema,
  ShareBasisPointsSchema,
  SpendBaselineSchema,
  SpendBucketSchema,
  SpendMoverSchema,
  SpendingTypeSchema,
  SpendingReportSchema,
  SpendingSummarySchema,
  SpendSplitSchema,
  StackedMonthSchema,
  StaleFeedAccountSchema,
  TimestampSchema,
  TotalsSchema,
  VatThresholdWatchdogSchema,
  WatchdogSeveritySchema,
  YearMonthSchema,
} from "./model.js";

export type {
  AccountBalance,
  AccountKind,
  BalanceRow,
  BankFeedsWatchdog,
  Bound,
  BurnPace,
  CancelledRebill,
  CategoryId,
  CategoryPayments,
  CategoryReference,
  CategoryReport,
  CategorySpend,
  ChargeFrequency,
  ChargeStatus,
  ClientIncome,
  ClientMonth,
  ClientRecord,
  ComplianceWatchdogs,
  ControlRoom,
  ControlRoomRequest,
  CurrencyCode,
  CurrencySpend,
  DailySpend,
  Dashboard,
  DateOnly,
  Direction,
  EntityCard,
  EntityKind,
  EntityProfile,
  FixedCostCategory,
  FixedCostsReport,
  FixedCostsRequest,
  FixedCostsWindow,
  FixedCostVendor,
  Forecast,
  HoldingPosition,
  HoldingState,
  InboxCounts,
  IncomeReport,
  IncomeSummary,
  MerchantSpend,
  MinorUnits,
  MissingInvoicesWatchdog,
  Money,
  MonthList,
  MonthStatement,
  MonthTotals,
  MonthlyTotals,
  PayeeId,
  Payment,
  Period,
  PeriodChoice,
  ProfileId,
  ProviderAccountId,
  RecurringCharge,
  RecurringDrain,
  RepeatPayment,
  SavingsRate,
  ShareBasisPoints,
  SpendBaseline,
  SpendBucket,
  SpendMover,
  SpendingReport,
  SpendingSummary,
  SpendingType,
  SpendSplit,
  StackedMonth,
  StaleFeedAccount,
  Timestamp,
  TotalBalance,
  Totals,
  TransactionId,
  VatThresholdWatchdog,
  WatchdogSeverity,
  YearMonth,
} from "./model.js";

export { ReportSource } from "./source.js";

export type { EntityComplianceSnapshot } from "./source.js";

export { readScopeOf, ReadScopeSchema } from "./scope.js";

export type { ReadScope } from "./scope.js";

export { RECENT_PAYMENT_LIMIT, ReportService } from "./service.js";

export {
  incomeSummaryContract,
  listMonthsContract,
  monthlyTotalsContract,
  readCategoriesContract,
  readCategoryPaymentsContract,
  readControlRoomContract,
  readDashboardContract,
  readFixedCostsContract,
  readIncomeContract,
  readMonthContract,
  readSpendingContract,
  reportContracts,
  spendingSummaryContract,
  toolContracts,
} from "./contracts.js";

export {
  incomeSummary,
  listMonths,
  monthlyTotals,
  readCategories,
  readCategoryPayments,
  readControlRoom,
  readDashboard,
  readFixedCosts,
  readIncome,
  readMonth,
  readSpending,
  reportCapabilities,
  reportToolCapabilities,
  spendingSummary,
} from "./capabilities.js";

export { memoryReportSourceLayer } from "./memory.js";

export type {
  MemoryRate,
  MemoryReportBook,
  MemoryReportSeed,
} from "./memory.js";
