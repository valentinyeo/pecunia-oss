import { Context } from "effect";
import type { Effect, Option } from "effect";

import type { BankLineStoreError } from "./bank-line-store-error.js";
import type { CursorFilterMismatch } from "./cursor-filter-mismatch.js";
import type {
  BankLine,
  BankLineId,
  BankLinePage,
  CategoryId,
  LinePatch,
  ListBankLinesRequest,
  ProfileId,
  TimestampMillis,
} from "./model.js";
import type { StudioBook, StudioWrite } from "./studio-model.js";

export class BankLineStore extends Context.Service<
  BankLineStore,
  {
    readonly categories: (
      profileId: ProfileId
    ) => Effect.Effect<readonly CategoryId[], BankLineStoreError>;
    readonly commit: (
      profileId: ProfileId,
      writes: readonly StudioWrite[],
      at: TimestampMillis
    ) => Effect.Effect<void, BankLineStoreError>;
    readonly lines: (
      profileId: ProfileId
    ) => Effect.Effect<readonly BankLine[], BankLineStoreError>;
    readonly page?: (
      request: ListBankLinesRequest
    ) => Effect.Effect<BankLinePage, BankLineStoreError | CursorFilterMismatch>;
    readonly patch: (
      profileId: ProfileId,
      lineId: BankLineId,
      patch: LinePatch
    ) => Effect.Effect<Option.Option<BankLine>, BankLineStoreError>;
    readonly studio: (
      profileId: ProfileId
    ) => Effect.Effect<StudioBook, BankLineStoreError>;
  }
>()("@pecunia/bank-lines/BankLineStore") {}
