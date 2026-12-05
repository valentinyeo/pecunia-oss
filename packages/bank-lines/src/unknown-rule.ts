import { Schema } from "effect";

import { ProfileIdSchema } from "./model.js";
import { RuleIdSchema } from "./studio-model.js";

export class UnknownRule extends Schema.TaggedError<
  UnknownRule,
  { readonly brand: unique symbol }
>()("UnknownRule", {
  message: Schema.String,
  profileId: ProfileIdSchema,
  repair: Schema.String,
  ruleId: RuleIdSchema,
}) {}
