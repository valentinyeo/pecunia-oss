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
  StatusSchema,
  TimestampMillisSchema,
} from "./primitives.js";

export const STUDIO_TEXT_MAX_LENGTH = 200;

export const INBOX_LIMIT = 100;

export const REMEMBERED_RULE_PRIORITY = 100;

export const DEFAULT_CATEGORY_COLOR = "ink";

export const RuleIdSchema = Schema.NonEmptyString.check(
  Schema.isMaxLength(64)
).pipe(Schema.brand("RuleId"));

export type RuleId = typeof RuleIdSchema.Type;

export const AliasIdSchema = Schema.NonEmptyString.check(
  Schema.isMaxLength(64)
).pipe(Schema.brand("AliasId"));

export type AliasId = typeof AliasIdSchema.Type;

export const PayeeIdSchema = Schema.NonEmptyString.check(
  Schema.isMaxLength(64)
).pipe(Schema.brand("PayeeId"));

export type PayeeId = typeof PayeeIdSchema.Type;

export const StudioTextSchema = Schema.Trim.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(STUDIO_TEXT_MAX_LENGTH)
);

export const SpendingTypeSchema = Schema.Literals([
  "business",
  "mixed",
  "personal",
]);

export type SpendingType = typeof SpendingTypeSchema.Type;

export const RuleKindSchema = Schema.Literals([
  "categorize",
  "exclude",
  "income_client",
  "internal_transfer",
  "refund",
  "self_transfer",
  "tax_payment",
]);

export type RuleKind = typeof RuleKindSchema.Type;

export const MatchFieldSchema = Schema.Literals([
  "description",
  "merchant",
  "reference",
]);

export type MatchField = typeof MatchFieldSchema.Type;

export const RuleMatchTypeSchema = Schema.Literals([
  "contains",
  "digits_only",
  "exact",
  "prefix",
]);

export type RuleMatchType = typeof RuleMatchTypeSchema.Type;

export const AliasMatchTypeSchema = Schema.Literals([
  "contains",
  "exact",
  "prefix",
]);

export type AliasMatchType = typeof AliasMatchTypeSchema.Type;

export const RuleDirectionSchema = Schema.Literals(["any", "in", "out"]);

export type RuleDirection = typeof RuleDirectionSchema.Type;

export const CategorizationSchema = Schema.Literals([
  "applied",
  "confirmed",
  "none",
  "suggested",
]);

export type Categorization = typeof CategorizationSchema.Type;

export const ClassificationSchema = Schema.Literals([
  "excluded",
  "income",
  "internal_transfer",
  "none",
  "refund",
  "self_transfer",
  "tax_payment",
]);

export type Classification = typeof ClassificationSchema.Type;

export const CategoryRowSchema = Schema.Struct({
  archived: Schema.Boolean,
  color: Schema.String,
  createdAt: TimestampMillisSchema,
  id: CategoryIdSchema,
  name: Schema.String,
  parentId: Schema.NullOr(CategoryIdSchema),
  profileId: ProfileIdSchema,
  spendingType: SpendingTypeSchema,
});

export type CategoryRow = typeof CategoryRowSchema.Type;

export const RuleRowSchema = Schema.Struct({
  categoryId: Schema.NullOr(CategoryIdSchema),
  clientPayeeId: Schema.NullOr(PayeeIdSchema),
  counterpartProfileId: Schema.NullOr(ProfileIdSchema),
  createdAt: TimestampMillisSchema,
  direction: RuleDirectionSchema,
  enabled: Schema.Boolean,
  id: RuleIdSchema,
  kind: RuleKindSchema,
  matchField: MatchFieldSchema,
  matchType: RuleMatchTypeSchema,
  maxAmountMinor: Schema.NullOr(MinorUnitsSchema),
  minAmountMinor: Schema.NullOr(MinorUnitsSchema),
  obligationKind: Schema.NullOr(Schema.String),
  pattern: Schema.String,
  priority: Schema.Int,
  profileId: ProfileIdSchema,
  updatedAt: TimestampMillisSchema,
});

export type RuleRow = typeof RuleRowSchema.Type;

export const PayeeRowSchema = Schema.Struct({
  createdAt: TimestampMillisSchema,
  id: PayeeIdSchema,
  name: Schema.String,
  normalizedName: Schema.String,
  profileId: ProfileIdSchema,
});

export type PayeeRow = typeof PayeeRowSchema.Type;

export const AliasRowSchema = Schema.Struct({
  createdAt: TimestampMillisSchema,
  id: AliasIdSchema,
  matchType: AliasMatchTypeSchema,
  pattern: Schema.String,
  payeeId: PayeeIdSchema,
  profileId: ProfileIdSchema,
});

export type AliasRow = typeof AliasRowSchema.Type;

export const StudioLineSchema = Schema.Struct({
  amount: AmountSchema,
  appliedRuleId: Schema.NullOr(RuleIdSchema),
  baseAmount: AmountSchema,
  categorization: CategorizationSchema,
  categoryId: Schema.NullOr(CategoryIdSchema),
  classification: ClassificationSchema,
  classificationRuleId: Schema.NullOr(RuleIdSchema),
  description: Schema.String,
  direction: DirectionSchema,
  id: BankLineIdSchema,
  merchant: Schema.String,
  occurredAt: TimestampMillisSchema,
  payeeId: Schema.NullOr(PayeeIdSchema),
  profileId: ProfileIdSchema,
  reference: Schema.String,
  status: StatusSchema,
  valueDate: DateOnlySchema,
});

export type StudioLine = typeof StudioLineSchema.Type;

export interface StudioBook {
  readonly aliases: readonly AliasRow[];
  readonly categories: readonly CategoryRow[];
  readonly lines: readonly StudioLine[];
  readonly payees: readonly PayeeRow[];
  readonly rules: readonly RuleRow[];
}

export const StudioWriteSchema = Schema.TaggedUnion({
  Applied: {
    categoryId: CategoryIdSchema,
    lineId: BankLineIdSchema,
    ruleId: RuleIdSchema,
  },
  Classified: {
    classification: ClassificationSchema,
    clientPayeeId: Schema.NullOr(PayeeIdSchema),
    counterpartProfileId: Schema.NullOr(ProfileIdSchema),
    lineId: BankLineIdSchema,
    ruleId: Schema.NullOr(RuleIdSchema),
  },
  Confirmed: {
    at: TimestampMillisSchema,
    categoryId: CategoryIdSchema,
    lineId: BankLineIdSchema,
  },
  DeleteAlias: { aliasId: AliasIdSchema },
  DeleteRule: { ruleId: RuleIdSchema },
  PutAlias: { alias: AliasRowSchema },
  PutCategory: { category: CategoryRowSchema },
  PutPayee: { payee: PayeeRowSchema },
  PutRule: { rule: RuleRowSchema },
});

export type StudioWrite = typeof StudioWriteSchema.Type;

export const CategoryItemSchema = Schema.Struct({
  archived: Schema.Boolean,
  color: Schema.NullOr(Schema.String),
  id: CategoryIdSchema,
  name: Schema.String,
  parentId: Schema.NullOr(CategoryIdSchema),
  spendingType: SpendingTypeSchema,
});

export type CategoryItem = typeof CategoryItemSchema.Type;

export const RuleItemSchema = Schema.Struct({
  categoryId: Schema.NullOr(CategoryIdSchema),
  direction: RuleDirectionSchema,
  enabled: Schema.Boolean,
  id: RuleIdSchema,
  kind: RuleKindSchema,
  matchField: MatchFieldSchema,
  matchType: RuleMatchTypeSchema,
  pattern: Schema.String,
  priority: Schema.Int,
});

export type RuleItem = typeof RuleItemSchema.Type;

export const AliasItemSchema = Schema.Struct({
  id: AliasIdSchema,
  matchType: AliasMatchTypeSchema,
  pattern: Schema.String,
  payeeId: PayeeIdSchema,
  payeeName: Schema.String,
});

export type AliasItem = typeof AliasItemSchema.Type;

export const InboxStateSchema = Schema.Literals(["none", "suggested"]);

export type InboxState = typeof InboxStateSchema.Type;

const CountSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const InboxItemSchema = Schema.Struct({
  amountMinor: MinorUnitsSchema,
  baseAmountMinor: MinorUnitsSchema,
  baseCurrency: CurrencyCodeSchema,
  categorizationState: InboxStateSchema,
  confidence: Schema.NullOr(Schema.Finite),
  currency: CurrencyCodeSchema,
  description: Schema.String,
  id: BankLineIdSchema,
  merchant: Schema.String,
  occurredOn: DateOnlySchema,
  similarUncategorizedCount: CountSchema,
  suggestedCategoryId: Schema.NullOr(CategoryIdSchema),
  suggestedCategoryName: Schema.NullOr(Schema.String),
});

export type InboxItem = typeof InboxItemSchema.Type;

export const StudioInboxCountsSchema = Schema.Struct({
  suggestedCount: CountSchema,
  totalNeedsAction: CountSchema,
  uncategorizedCount: CountSchema,
});

export type StudioInboxCounts = typeof StudioInboxCountsSchema.Type;

export const CategorizationStudioSchema = Schema.Struct({
  aliases: Schema.Array(AliasItemSchema),
  categories: Schema.Array(CategoryItemSchema),
  inbox: Schema.Array(InboxItemSchema),
  inboxCounts: StudioInboxCountsSchema,
  profileId: ProfileIdSchema,
  rules: Schema.Array(RuleItemSchema),
});

export type CategorizationStudio = typeof CategorizationStudioSchema.Type;

export const ReadCategorizationStudioRequestSchema = Schema.Struct({
  profileId: ProfileIdSchema,
});

export const CategorizeAndRememberRequestSchema = Schema.Struct({
  bankLineId: BankLineIdSchema,
  categoryId: CategoryIdSchema,
  createRule: Schema.Boolean,
  matchPattern: Schema.NullOr(StudioTextSchema),
  profileId: ProfileIdSchema,
});

export type CategorizeAndRememberRequest =
  typeof CategorizeAndRememberRequestSchema.Type;

export const CategorizeAndRememberResultSchema = Schema.Struct({
  backfilledCount: CountSchema,
  createdRuleId: Schema.NullOr(RuleIdSchema),
  updatedLineId: BankLineIdSchema,
});

export type CategorizeAndRememberResult =
  typeof CategorizeAndRememberResultSchema.Type;

export const ReassignVendorRequestSchema = Schema.Struct({
  categoryId: CategoryIdSchema,
  profileId: ProfileIdSchema,
  vendor: StudioTextSchema,
});

export type ReassignVendorRequest = typeof ReassignVendorRequestSchema.Type;

export const ReassignVendorResultSchema = Schema.Struct({
  movedCount: CountSchema,
  ruleId: RuleIdSchema,
});

export type ReassignVendorResult = typeof ReassignVendorResultSchema.Type;

export const AcceptAllSuggestionsRequestSchema = Schema.Struct({
  profileId: ProfileIdSchema,
});

export const AcceptAllSuggestionsResultSchema = Schema.Struct({
  acceptedCount: CountSchema,
});

export const SaveRuleRequestSchema = Schema.Struct({
  categoryId: Schema.NullOr(CategoryIdSchema),
  direction: RuleDirectionSchema,
  enabled: Schema.Boolean,
  kind: RuleKindSchema,
  matchField: MatchFieldSchema,
  matchType: RuleMatchTypeSchema,
  pattern: StudioTextSchema,
  priority: Schema.Int.check(
    Schema.isBetween({ maximum: 1_000_000, minimum: -1_000_000 })
  ),
  profileId: ProfileIdSchema,
  ruleId: Schema.NullOr(RuleIdSchema),
});

export type SaveRuleRequest = typeof SaveRuleRequestSchema.Type;

export const DeleteRuleRequestSchema = Schema.Struct({
  profileId: ProfileIdSchema,
  ruleId: RuleIdSchema,
});

export const DeletedResultSchema = Schema.Struct({ deleted: Schema.Boolean });

export const ReapplyRulesRequestSchema = Schema.Struct({
  profileId: ProfileIdSchema,
});

export const ReapplyRulesResultSchema = Schema.Struct({
  matchedCount: CountSchema,
});

export const SaveCategoryRequestSchema = Schema.Struct({
  archived: Schema.Boolean,
  categoryId: Schema.NullOr(CategoryIdSchema),
  color: Schema.NullOr(StudioTextSchema),
  name: StudioTextSchema,
  parentId: Schema.NullOr(CategoryIdSchema),
  profileId: ProfileIdSchema,
  spendingType: SpendingTypeSchema,
});

export type SaveCategoryRequest = typeof SaveCategoryRequestSchema.Type;

export const SaveAliasRequestSchema = Schema.Struct({
  aliasId: Schema.NullOr(AliasIdSchema),
  matchType: AliasMatchTypeSchema,
  pattern: StudioTextSchema,
  payeeName: StudioTextSchema,
  profileId: ProfileIdSchema,
});

export type SaveAliasRequest = typeof SaveAliasRequestSchema.Type;

export const DeleteAliasRequestSchema = Schema.Struct({
  aliasId: AliasIdSchema,
  profileId: ProfileIdSchema,
});
