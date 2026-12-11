import { CurrentPerson } from "@pecunia/access";
import { implement } from "@pecunia/capability/implement";
import { Effect } from "effect";

import {
  acceptAllSuggestionsContract,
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
} from "./contracts.js";
import { readScopeOf, writeScopeOf } from "./scope.js";
import { BankLineService } from "./service.js";

export const listBankLines = implement(
  listBankLinesContract,
  ({ cursor, filter, limit, profileId, search }) =>
    Effect.gen(function* listProfileBankLines() {
      const person = yield* CurrentPerson;

      const scope = yield* readScopeOf(person, profileId);

      const service = yield* BankLineService;

      return yield* service.list(scope, { cursor, filter, limit, search });
    })
);

export const editBankLine = implement(
  editBankLineContract,
  ({ category, lineId, note, profileId }) =>
    Effect.gen(function* editProfileBankLine() {
      const person = yield* CurrentPerson;

      const scope = yield* writeScopeOf(person, profileId);

      const service = yield* BankLineService;

      return yield* service.edit(scope, { category, lineId, note });
    })
);

export const reviewBankLine = implement(
  reviewBankLineContract,
  ({ lineId, profileId }) =>
    Effect.gen(function* reviewProfileBankLine() {
      const person = yield* CurrentPerson;

      const scope = yield* writeScopeOf(person, profileId);

      const service = yield* BankLineService;

      return yield* service.review(scope, { lineId });
    })
);

export const readCategorizationStudio = implement(
  readCategorizationStudioContract,
  ({ profileId }) =>
    Effect.gen(function* readProfileStudio() {
      const person = yield* CurrentPerson;

      const scope = yield* readScopeOf(person, profileId);

      const service = yield* BankLineService;

      return yield* service.readStudio(scope);
    })
);

export const categorizeAndRemember = implement(
  categorizeAndRememberContract,
  ({ bankLineId, categoryId, createRule, matchPattern, profileId }) =>
    Effect.gen(function* categorizeProfileLine() {
      const person = yield* CurrentPerson;

      const scope = yield* writeScopeOf(person, profileId);

      const service = yield* BankLineService;

      return yield* service.categorizeAndRemember(scope, {
        bankLineId,
        categoryId,
        createRule,
        matchPattern,
      });
    })
);

export const reassignVendorCategory = implement(
  reassignVendorCategoryContract,
  ({ categoryId, profileId, vendor }) =>
    Effect.gen(function* reassignProfileVendor() {
      const person = yield* CurrentPerson;

      const scope = yield* writeScopeOf(person, profileId);

      const service = yield* BankLineService;

      return yield* service.reassignVendorCategory(scope, {
        categoryId,
        vendor,
      });
    })
);

export const acceptAllSuggestions = implement(
  acceptAllSuggestionsContract,
  ({ profileId }) =>
    Effect.gen(function* acceptProfileSuggestions() {
      const person = yield* CurrentPerson;

      const scope = yield* writeScopeOf(person, profileId);

      const service = yield* BankLineService;

      return yield* service.acceptAllSuggestions(scope);
    })
);

export const saveRule = implement(saveRuleContract, (request) =>
  Effect.gen(function* saveProfileRule() {
    const person = yield* CurrentPerson;

    const scope = yield* writeScopeOf(person, request.profileId);

    const service = yield* BankLineService;

    return yield* service.saveRule(scope, request);
  })
);

export const deleteRule = implement(
  deleteRuleContract,
  ({ profileId, ruleId }) =>
    Effect.gen(function* deleteProfileRule() {
      const person = yield* CurrentPerson;

      const scope = yield* writeScopeOf(person, profileId);

      const service = yield* BankLineService;

      return yield* service.deleteRule(scope, ruleId);
    })
);

export const reapplyRules = implement(reapplyRulesContract, ({ profileId }) =>
  Effect.gen(function* reapplyProfileRules() {
    const person = yield* CurrentPerson;

    const scope = yield* writeScopeOf(person, profileId);

    const service = yield* BankLineService;

    return yield* service.reapplyRules(scope);
  })
);

export const saveCategory = implement(saveCategoryContract, (request) =>
  Effect.gen(function* saveProfileCategory() {
    const person = yield* CurrentPerson;

    const scope = yield* writeScopeOf(person, request.profileId);

    const service = yield* BankLineService;

    return yield* service.saveCategory(scope, request);
  })
);

export const saveAlias = implement(saveAliasContract, (request) =>
  Effect.gen(function* saveProfileAlias() {
    const person = yield* CurrentPerson;

    const scope = yield* writeScopeOf(person, request.profileId);

    const service = yield* BankLineService;

    return yield* service.saveAlias(scope, request);
  })
);

export const deleteAlias = implement(
  deleteAliasContract,
  ({ aliasId, profileId }) =>
    Effect.gen(function* deleteProfileAlias() {
      const person = yield* CurrentPerson;

      const scope = yield* writeScopeOf(person, profileId);

      const service = yield* BankLineService;

      return yield* service.deleteAlias(scope, aliasId);
    })
);

export const studioCapabilities = [
  readCategorizationStudio,
  categorizeAndRemember,
  reassignVendorCategory,
  acceptAllSuggestions,
  saveRule,
  deleteRule,
  reapplyRules,
  saveCategory,
  saveAlias,
  deleteAlias,
] as const;

export const bankLineCapabilities = [
  listBankLines,
  editBankLine,
  reviewBankLine,
  ...studioCapabilities,
] as const;
