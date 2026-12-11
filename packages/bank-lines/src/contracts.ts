import { Forbidden } from "@pecunia/access";
import { defineContract } from "@pecunia/capability/contract";
import { Schema } from "effect";

import { BankLineStoreError } from "./bank-line-store-error.js";
import { CursorFilterMismatch } from "./cursor-filter-mismatch.js";
import {
  BankLinePageSchema,
  BankLineSchema,
  EditBankLineRequestSchema,
  ListBankLinesRequestSchema,
  ReviewBankLineRequestSchema,
} from "./model.js";
import { StudioInputRejected } from "./studio-input-rejected.js";
import {
  AcceptAllSuggestionsRequestSchema,
  AcceptAllSuggestionsResultSchema,
  AliasItemSchema,
  CategorizationStudioSchema,
  CategorizeAndRememberRequestSchema,
  CategorizeAndRememberResultSchema,
  CategoryItemSchema,
  DeleteAliasRequestSchema,
  DeletedResultSchema,
  DeleteRuleRequestSchema,
  ReadCategorizationStudioRequestSchema,
  ReapplyRulesRequestSchema,
  ReapplyRulesResultSchema,
  ReassignVendorRequestSchema,
  ReassignVendorResultSchema,
  RuleItemSchema,
  SaveAliasRequestSchema,
  SaveCategoryRequestSchema,
  SaveRuleRequestSchema,
} from "./studio-model.js";
import { UnknownAlias } from "./unknown-alias.js";
import { UnknownBankLine } from "./unknown-bank-line.js";
import { UnknownCategory } from "./unknown-category.js";
import { UnknownRule } from "./unknown-rule.js";

export const listBankLinesContract = defineContract("listBankLines", {
  annotations: { idempotent: true, readOnly: true },
  description:
    "List a profile's bank lines newest first, with a keyset cursor. Filters cover account, direction, amount in one currency, category, review state and the occurred range. Search matches merchant, description, reference and note text, ignoring case. A cursor carries a fingerprint of the profile, filter and search that made it, so it is refused by name under a different one. Amounts are integer minor units.",
  failure: Schema.Union([BankLineStoreError, CursorFilterMismatch, Forbidden]),
  input: ListBankLinesRequestSchema,
  output: BankLinePageSchema,
});

export const editBankLineContract = defineContract("editBankLine", {
  annotations: { idempotent: true },
  description:
    "Edit one bank line's category and note. Category and note are explicit changes, so an absent edit is impossible. A cleared category removes it, and an assigned category must be live in the same profile. The store applies the change to the line as it stands, so a concurrent edit to another field survives.",
  failure: Schema.Union([
    BankLineStoreError,
    Forbidden,
    UnknownBankLine,
    UnknownCategory,
  ]),
  input: EditBankLineRequestSchema,
  output: BankLineSchema,
});

export const reviewBankLineContract = defineContract("reviewBankLine", {
  annotations: { idempotent: true },
  description:
    "Mark one bank line reviewed. Reviewing an already reviewed line keeps the first review time.",
  failure: Schema.Union([BankLineStoreError, Forbidden, UnknownBankLine]),
  input: ReviewBankLineRequestSchema,
  output: BankLineSchema,
});

export const readCategorizationStudioContract = defineContract(
  "readCategorizationStudio",
  {
    annotations: { idempotent: true, readOnly: true },
    description:
      "Read one profile's categorization studio: every category, rule and merchant alias, and the inbox of up to 100 posted outgoing lines that still need a category, newest first. An inbox line has no category or only a suggestion, and is not classified as a transfer, an exclusion, a refund or a tax payment. Each inbox line counts the other inbox lines with the same merchant text, ignoring case and spacing. Amounts are integer minor units. Confidence is null because no stored suggestion carries one yet.",
    failure: Schema.Union([BankLineStoreError, Forbidden]),
    input: ReadCategorizationStudioRequestSchema,
    output: CategorizationStudioSchema,
  }
);

export const categorizeAndRememberContract = defineContract(
  "categorizeAndRemember",
  {
    annotations: { idempotent: false },
    description:
      "Confirm one bank line's category and, when asked, remember it as a merchant contains-rule for outgoing lines at priority 100. The pattern is the given text or the line's merchant, trimmed. A rule with the same match is reused and pointed at the category instead of duplicated. The rule then sorts every other posted outgoing line in the profile that has no category or only a suggestion. A confirmed line is never changed. Everything happens in one write. Only an owner may do this.",
    failure: Schema.Union([
      BankLineStoreError,
      Forbidden,
      StudioInputRejected,
      UnknownBankLine,
      UnknownCategory,
    ]),
    input: CategorizeAndRememberRequestSchema,
    output: CategorizeAndRememberResultSchema,
  }
);

export const reassignVendorCategoryContract = defineContract(
  "reassignVendorCategory",
  {
    annotations: { idempotent: true },
    description:
      "Move every outgoing line of one vendor into a live category and remember the move. The vendor is the name `readFixedCosts` shows or statement text. A line belongs to it when its vendor name is that name, ignoring case and spacing: the payee a merchant alias maps the line to, or else the merchant with payment prefixes, domain endings and known brand variants folded into one name. A line also belongs when its merchant contains the text, or, when no merchant does, when it has no merchant and its description does, unless its vendor name leaves the text out. Every such line is confirmed in the category, including a line confirmed in another category before. A categorize contains-rule for that text on outgoing lines is saved, or for the most common statement text of those lines when no line carries the text, or the same rule is pointed at the category, at priority 100 or one above any other categorize rule that matches those lines, so later syncs sort the vendor the same way. A vendor no outgoing line matches is refused. Everything happens in one write. Only an owner may do this.",
    failure: Schema.Union([
      BankLineStoreError,
      Forbidden,
      StudioInputRejected,
      UnknownCategory,
    ]),
    input: ReassignVendorRequestSchema,
    output: ReassignVendorResultSchema,
  }
);

export const acceptAllSuggestionsContract = defineContract(
  "acceptAllSuggestions",
  {
    annotations: { idempotent: true },
    description:
      "Confirm every suggested category in one profile and return how many lines were confirmed. Running it again confirms nothing more. Only an owner may do this.",
    failure: Schema.Union([BankLineStoreError, Forbidden]),
    input: AcceptAllSuggestionsRequestSchema,
    output: AcceptAllSuggestionsResultSchema,
  }
);

export const saveRuleContract = defineContract("saveRule", {
  annotations: { idempotent: true },
  description:
    "Create a rule, or update one by id, and return it. A categorize rule needs a live category of the same profile; every other kind takes none. A new income_client or tax_payment rule needs a client or an obligation this form does not carry, so only an existing one of the same kind can be edited. Two rules with the same kind, field, match type, pattern, direction and amount band are refused. A higher priority wins. Only an owner may do this.",
  failure: Schema.Union([
    BankLineStoreError,
    Forbidden,
    StudioInputRejected,
    UnknownCategory,
    UnknownRule,
  ]),
  input: SaveRuleRequestSchema,
  output: RuleItemSchema,
});

export const deleteRuleContract = defineContract("deleteRule", {
  annotations: { idempotent: true },
  description:
    "Delete one rule of the profile. Lines the rule categorized keep their category as confirmed; lines it classified go back to unclassified. Returns deleted false when the profile holds no such rule. Only an owner may do this.",
  failure: Schema.Union([BankLineStoreError, Forbidden]),
  input: DeleteRuleRequestSchema,
  output: DeletedResultSchema,
});

export const reapplyRulesContract = defineContract("reapplyRules", {
  annotations: { idempotent: true },
  description:
    "Run the profile's enabled rules over its posted lines, highest priority first and then by id. The first matching categorize rule sets the category of a line with no category or only a suggestion; the first matching classification rule classifies an unclassified line. Confirmed categories are never overwritten. Returns how many lines changed. Only an owner may do this.",
  failure: Schema.Union([BankLineStoreError, Forbidden]),
  input: ReapplyRulesRequestSchema,
  output: ReapplyRulesResultSchema,
});

export const saveCategoryContract = defineContract("saveCategory", {
  annotations: { idempotent: true },
  description:
    "Create a category, or update one by id, and return it. A name is unique per profile. A parent must be a live category of the same profile and must not make a loop. A null colour keeps the stored one, or uses ink for a new category. Only an owner may do this.",
  failure: Schema.Union([
    BankLineStoreError,
    Forbidden,
    StudioInputRejected,
    UnknownCategory,
  ]),
  input: SaveCategoryRequestSchema,
  output: CategoryItemSchema,
});

export const saveAliasContract = defineContract("saveAlias", {
  annotations: { idempotent: true },
  description:
    "Map statement text to a payee by contains, exact or prefix match, creating the payee by name when the profile has none, and return the alias. One match kind and pattern maps to one payee per profile. Only an owner may do this.",
  failure: Schema.Union([
    BankLineStoreError,
    Forbidden,
    StudioInputRejected,
    UnknownAlias,
  ]),
  input: SaveAliasRequestSchema,
  output: AliasItemSchema,
});

export const deleteAliasContract = defineContract("deleteAlias", {
  annotations: { idempotent: true },
  description:
    "Delete one merchant alias of the profile. Returns deleted false when the profile holds no such alias. Only an owner may do this.",
  failure: Schema.Union([BankLineStoreError, Forbidden]),
  input: DeleteAliasRequestSchema,
  output: DeletedResultSchema,
});

export const studioContracts = [
  readCategorizationStudioContract,
  categorizeAndRememberContract,
  reassignVendorCategoryContract,
  acceptAllSuggestionsContract,
  saveRuleContract,
  deleteRuleContract,
  reapplyRulesContract,
  saveCategoryContract,
  saveAliasContract,
  deleteAliasContract,
] as const;

export const bankLineContracts = [
  listBankLinesContract,
  editBankLineContract,
  reviewBankLineContract,
  ...studioContracts,
] as const;
