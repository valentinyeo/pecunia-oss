import { Schema } from "effect";

import { ProfileIdSchema } from "./model.js";
import { AliasIdSchema } from "./studio-model.js";

export class UnknownAlias extends Schema.TaggedError<
  UnknownAlias,
  { readonly brand: unique symbol }
>()("UnknownAlias", {
  aliasId: AliasIdSchema,
  message: Schema.String,
  profileId: ProfileIdSchema,
  repair: Schema.String,
}) {}
