import { Schema } from "effect";

import {
  AmountSchema,
  BankLineIdSchema,
  CategoryIdSchema,
  CurrencyCodeSchema,
  DateOnlySchema,
  DirectionSchema,
  MinorUnitsSchema,
  ProfileIdSchema,
  ProviderAccountIdSchema,
  StatusSchema,
  TimestampMillisSchema,
} from "./primitives.js";
import type {
  Amount,
  BankLineId,
  CategoryId,
  CurrencyCode,
  DateOnly,
  Direction,
  MinorUnits,
  ProfileId,
  ProviderAccountId,
  Status,
  TimestampMillis,
} from "./primitives.js";

export {
  AmountSchema,
  BankLineIdSchema,
  CategoryIdSchema,
  CurrencyCodeSchema,
  DateOnlySchema,
  DirectionSchema,
  MinorUnitsSchema,
  ProfileIdSchema,
  ProviderAccountIdSchema,
  StatusSchema,
  TimestampMillisSchema,
};

export type {
  Amount,
  BankLineId,
  CategoryId,
  CurrencyCode,
  DateOnly,
  Direction,
  MinorUnits,
  ProfileId,
  ProviderAccountId,
  Status,
  TimestampMillis,
};

export const NOTE_MAX_LENGTH = 500;

export const NoteTextSchema = Schema.String.check(
  Schema.isMaxLength(NOTE_MAX_LENGTH)
);

export type NoteText = typeof NoteTextSchema.Type;

export const ReviewSchema = Schema.TaggedUnion({
  Awaiting: {},
  Reviewed: { at: TimestampMillisSchema },
});

export type Review = typeof ReviewSchema.Type;

export const LineInvoiceStatusSchema = Schema.Literals([
  "archived",
  "attached",
  "excepted",
  "missing",
]);

export type LineInvoiceStatus = typeof LineInvoiceStatusSchema.Type;

export const SpendingOverrideSchema = Schema.Literals(["business", "personal"]);

export const BankLineSchema = Schema.Struct({
  accountId: ProviderAccountIdSchema,
  amount: AmountSchema,
  baseAmount: AmountSchema,
  category: Schema.OptionFromNullishOr(CategoryIdSchema),
  direction: DirectionSchema,
  id: BankLineIdSchema,
  invoiceDocumentId: Schema.optionalKey(Schema.String),
  invoiceStatus: Schema.optionalKey(LineInvoiceStatusSchema),
  merchantUrl: Schema.optionalKey(Schema.String),
  note: NoteTextSchema,
  occurredAt: TimestampMillisSchema,
  payeeName: Schema.optionalKey(Schema.String),
  payeeWebsiteUrl: Schema.optionalKey(Schema.String),
  profileId: ProfileIdSchema,
  raw: Schema.Struct({
    description: Schema.String.check(Schema.isMaxLength(NOTE_MAX_LENGTH)),
    merchant: Schema.String.check(Schema.isMaxLength(NOTE_MAX_LENGTH)),
    reference: Schema.String.check(Schema.isMaxLength(NOTE_MAX_LENGTH)),
  }),
  researchStatus: Schema.optionalKey(
    Schema.Literals(["none", "requested", "resolved"])
  ),
  researchSummary: Schema.optionalKey(Schema.String),
  review: ReviewSchema,
  spendingOverride: Schema.optionalKey(SpendingOverrideSchema),
  status: StatusSchema,
  valueDate: DateOnlySchema,
});

export type BankLine = typeof BankLineSchema.Type;

export const PositionSchema = Schema.Struct({
  id: BankLineIdSchema,
  occurredAt: TimestampMillisSchema,
});

export type Position = typeof PositionSchema.Type;

export const CursorFingerprintSchema = Schema.String.check(
  Schema.isPattern(/^[0-9a-z]{1,6}$/u)
);

export type CursorFingerprint = typeof CursorFingerprintSchema.Type;

export const BankLineCursorSchema = Schema.Struct({
  fingerprint: CursorFingerprintSchema,
  id: BankLineIdSchema,
  occurredAt: TimestampMillisSchema,
});

export type BankLineCursor = typeof BankLineCursorSchema.Type;

const withinRange = (value: { readonly max: number; readonly min: number }) =>
  value.min <= value.max;

export const AmountRangeSchema = Schema.Struct({
  currency: CurrencyCodeSchema,
  max: MinorUnitsSchema,
  min: MinorUnitsSchema,
}).check(
  Schema.makeFilter(withinRange, {
    expected: "a minimum no greater than the maximum",
  })
);

export type AmountRange = typeof AmountRangeSchema.Type;

export const OccurredRangeSchema = Schema.Struct({
  from: TimestampMillisSchema,
  to: TimestampMillisSchema,
}).check(
  Schema.makeFilter((range) => range.from <= range.to, {
    expected: "a start no later than the end",
  })
);

export type OccurredRange = typeof OccurredRangeSchema.Type;

export const CategoryFilterSchema = Schema.TaggedUnion({
  Any: {},
  Uncategorised: {},
  Of: { categoryId: CategoryIdSchema },
});

export type CategoryFilter = typeof CategoryFilterSchema.Type;

export const ReviewFilterSchema = Schema.TaggedUnion({
  Any: {},
  Awaiting: {},
  Reviewed: {},
});

export type ReviewFilter = typeof ReviewFilterSchema.Type;

export const BankLineFilterSchema = Schema.Struct({
  account: Schema.OptionFromNullishOr(ProviderAccountIdSchema),
  amount: Schema.OptionFromNullishOr(AmountRangeSchema),
  category: CategoryFilterSchema,
  direction: Schema.OptionFromNullishOr(DirectionSchema),
  occurred: Schema.OptionFromNullishOr(OccurredRangeSchema),
  review: ReviewFilterSchema,
});

export type BankLineFilter = typeof BankLineFilterSchema.Type;

export const SEARCH_MAX_LENGTH = 200;

export const SEARCH_LIMIT_MAX = 200;

export const SearchTextSchema = Schema.String.check(
  Schema.isMaxLength(SEARCH_MAX_LENGTH)
);

export type SearchText = typeof SearchTextSchema.Type;

export const PageLimitSchema = Schema.Int.check(
  Schema.isBetween({ maximum: SEARCH_LIMIT_MAX, minimum: 1 })
);

export type PageLimit = typeof PageLimitSchema.Type;

export const BankLineQuerySchema = Schema.Struct({
  cursor: Schema.OptionFromNullishOr(BankLineCursorSchema),
  filter: BankLineFilterSchema,
  limit: PageLimitSchema,
  search: SearchTextSchema,
});

export type BankLineQuery = typeof BankLineQuerySchema.Type;

export const ListBankLinesRequestSchema = Schema.Struct({
  ...BankLineQuerySchema.fields,
  profileId: ProfileIdSchema,
});

export type ListBankLinesRequest = typeof ListBankLinesRequestSchema.Type;

export const BankLinePageSchema = Schema.Struct({
  lines: Schema.Array(BankLineSchema),
  next: Schema.OptionFromNullishOr(BankLineCursorSchema),
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export type BankLinePage = typeof BankLinePageSchema.Type;

export const CategoryChangeSchema = Schema.TaggedUnion({
  Assigned: { categoryId: CategoryIdSchema },
  Cleared: {},
  Unchanged: {},
});

export type CategoryChange = typeof CategoryChangeSchema.Type;

export const NoteChangeSchema = Schema.TaggedUnion({
  Set: { text: NoteTextSchema },
  Unchanged: {},
});

export type NoteChange = typeof NoteChangeSchema.Type;

export const LineEditSchema = Schema.Struct({
  category: CategoryChangeSchema,
  lineId: BankLineIdSchema,
  note: NoteChangeSchema,
});

export type LineEdit = typeof LineEditSchema.Type;

export const ReviewChangeSchema = Schema.TaggedUnion({
  Mark: { at: TimestampMillisSchema },
  Unchanged: {},
});

export type ReviewChange = typeof ReviewChangeSchema.Type;

export const LinePatchSchema = Schema.Struct({
  category: CategoryChangeSchema,
  note: NoteChangeSchema,
  review: ReviewChangeSchema,
});

export type LinePatch = typeof LinePatchSchema.Type;

export const EditBankLineRequestSchema = Schema.Struct({
  ...LineEditSchema.fields,
  profileId: ProfileIdSchema,
});

export type EditBankLineRequest = typeof EditBankLineRequestSchema.Type;

export const LineReviewSchema = Schema.Struct({
  lineId: BankLineIdSchema,
});

export type LineReview = typeof LineReviewSchema.Type;

export const ReviewBankLineRequestSchema = Schema.Struct({
  ...LineReviewSchema.fields,
  profileId: ProfileIdSchema,
});

export type ReviewBankLineRequest = typeof ReviewBankLineRequestSchema.Type;

export {
  AcceptAllSuggestionsRequestSchema,
  AcceptAllSuggestionsResultSchema,
  AliasIdSchema,
  AliasItemSchema,
  AliasMatchTypeSchema,
  AliasRowSchema,
  CategorizationSchema,
  CategorizationStudioSchema,
  CategorizeAndRememberRequestSchema,
  CategorizeAndRememberResultSchema,
  CategoryItemSchema,
  CategoryRowSchema,
  ClassificationSchema,
  DEFAULT_CATEGORY_COLOR,
  DeleteAliasRequestSchema,
  DeleteRuleRequestSchema,
  DeletedResultSchema,
  INBOX_LIMIT,
  InboxItemSchema,
  InboxStateSchema,
  MatchFieldSchema,
  PayeeIdSchema,
  PayeeRowSchema,
  REMEMBERED_RULE_PRIORITY,
  ReadCategorizationStudioRequestSchema,
  ReapplyRulesRequestSchema,
  ReapplyRulesResultSchema,
  ReassignVendorRequestSchema,
  ReassignVendorResultSchema,
  RuleDirectionSchema,
  RuleIdSchema,
  RuleItemSchema,
  RuleKindSchema,
  RuleMatchTypeSchema,
  RuleRowSchema,
  STUDIO_TEXT_MAX_LENGTH,
  SaveAliasRequestSchema,
  SaveCategoryRequestSchema,
  SaveRuleRequestSchema,
  SpendingTypeSchema,
  StudioInboxCountsSchema,
  StudioLineSchema,
  StudioTextSchema,
  StudioWriteSchema,
} from "./studio-model.js";

export type {
  AliasId,
  AliasItem,
  AliasMatchType,
  AliasRow,
  Categorization,
  CategorizationStudio,
  CategorizeAndRememberRequest,
  CategorizeAndRememberResult,
  CategoryItem,
  CategoryRow,
  Classification,
  InboxItem,
  InboxState,
  MatchField,
  PayeeId,
  PayeeRow,
  ReassignVendorRequest,
  ReassignVendorResult,
  RuleDirection,
  RuleId,
  RuleItem,
  RuleKind,
  RuleMatchType,
  RuleRow,
  SaveAliasRequest,
  SaveCategoryRequest,
  SaveRuleRequest,
  SpendingType,
  StudioBook,
  StudioInboxCounts,
  StudioLine,
  StudioWrite,
} from "./studio-model.js";
