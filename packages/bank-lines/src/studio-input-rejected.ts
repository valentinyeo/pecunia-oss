import { Schema } from "effect";

import { ProfileIdSchema } from "./model.js";

export class StudioInputRejected extends Schema.TaggedError<
  StudioInputRejected,
  { readonly brand: unique symbol }
>()("StudioInputRejected", {
  message: Schema.String,
  profileId: ProfileIdSchema,
  repair: Schema.String,
}) {}
