export { BankLineStoreError } from "./bank-line-store-error.js";

export { CursorFilterMismatch } from "./cursor-filter-mismatch.js";

export {
  acceptAllSuggestions,
  categorizeAndRemember,
  deleteAlias,
  deleteRule,
  editBankLine,
  bankLineCapabilities,
  listBankLines,
  readCategorizationStudio,
  reapplyRules,
  reassignVendorCategory,
  reviewBankLine,
  saveAlias,
  saveCategory,
  saveRule,
  studioCapabilities,
} from "./capabilities.js";

export {
  acceptAllSuggestionsContract,
  bankLineContracts,
  categorizeAndRememberContract,
  deleteAliasContract,
  deleteRuleContract,
  editBankLineContract,
  listBankLinesContract,
  readCategorizationStudioContract,
  reapplyRulesContract,
  reassignVendorCategoryContract,
  reviewBankLineContract,
  saveAliasContract,
  saveCategoryContract,
  saveRuleContract,
  studioContracts,
} from "./contracts.js";

export {
  filterFingerprint,
  matchesFilter,
  matchesSearch,
  orderBankLines,
  searchableText,
  selectBankLines,
} from "./query.js";

export { applyLinePatch } from "./patch.js";

export {
  BankLineFilterSchema,
  BankLinePageSchema,
  BankLineQuerySchema,
  BankLineSchema,
  CategoryChangeSchema,
  CursorFingerprintSchema,
  EditBankLineRequestSchema,
  LineEditSchema,
  LinePatchSchema,
  LineReviewSchema,
  ListBankLinesRequestSchema,
  NoteChangeSchema,
  ReviewBankLineRequestSchema,
  ReviewChangeSchema,
  ReviewSchema,
  SEARCH_LIMIT_MAX,
  SEARCH_MAX_LENGTH,
  NOTE_MAX_LENGTH,
} from "./model.js";

export type {
  Amount,
  BankLine,
  BankLineCursor,
  BankLineFilter,
  BankLineId,
  BankLinePage,
  BankLineQuery,
  CategoryChange,
  CategoryFilter,
  CategoryId,
  CursorFingerprint,
  DateOnly,
  Direction,
  EditBankLineRequest,
  LineEdit,
  LinePatch,
  LineReview,
  ListBankLinesRequest,
  NoteChange,
  OccurredRange,
  Position,
  ProfileId,
  ProviderAccountId,
  Review,
  ReviewBankLineRequest,
  ReviewChange,
  Status,
  TimestampMillis,
} from "./model.js";

export { normalizeName } from "./rule-match.js";

export {
  readScopeOf,
  ReadScopeSchema,
  writeScopeOf,
  WriteScopeSchema,
} from "./scope.js";

export type { ReadScope, WriteScope } from "./scope.js";

export { BankLineService } from "./service.js";

export { BankLineStore } from "./store.js";

export { isInboxLine, rulePassOf, studioOf } from "./studio.js";

export type { RulePass } from "./studio.js";

export { StudioInputRejected } from "./studio-input-rejected.js";

export { UnknownAlias } from "./unknown-alias.js";

export { UnknownBankLine } from "./unknown-bank-line.js";

export { UnknownCategory } from "./unknown-category.js";

export { UnknownRule } from "./unknown-rule.js";
