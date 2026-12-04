import { Schema } from "effect";

export class FreeAgentLiveError extends Schema.TaggedError<
  FreeAgentLiveError,
  { readonly brand: unique symbol }
>()("FreeAgentLiveError", {
  message: Schema.String,
  reason: Schema.String,
}) {}
