import { Command, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import * as stylex from "@stylexjs/stylex";
import { Schema } from "effect";

import { CopyTransactionIdCommand } from "../../client/pecunia-ui/queries.js";
import { fonts, pecunia } from "../pecunia/tokens.stylex.js";
import { styles, sx } from "./styles.js";
import { workstation } from "./workstation.stylex.js";

const txIdStyles = stylex.create({
  badge: {
    alignItems: "center",
    backgroundColor: {
      default: "transparent",
      ":hover": workstation.navHover,
    },
    borderColor: pecunia.rule,
    borderRadius: "999px",
    borderStyle: "solid",
    borderWidth: "1px",
    color: pecunia.inkMuted,
    cursor: "pointer",
    display: "inline-flex",
    fontFamily: fonts.mono,
    fontSize: "0.72rem",
    lineHeight: 1.4,
    paddingBlock: "0.05rem",
    paddingInline: "0.45rem",
    whiteSpace: "nowrap",
  },
  copied: {
    borderColor: pecunia.positive,
    color: pecunia.positive,
  },
});

export const shortTransactionId = (transactionId: string): string =>
  transactionId.slice(0, 8);

const TxIdBadgeMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  FinishedCopy: { copied: Schema.Boolean },
});

export const TxIdBadge = Html.component({
  message: TxIdBadgeMessage,
  model: Schema.Struct({ copied: Schema.Boolean }),
  name: "TxIdBadge",
  props: Schema.Struct({ transactionId: Schema.String }),
}).make({
  init: () => ({ copied: false }),
  update: ($, message) =>
    TxIdBadgeMessage.match(message, {
      ClickedCopy: () =>
        $.run(
          CopyTransactionIdCommand.make({
            transactionId: $.props.transactionId,
          }).pipe(
            Command.match({
              onFailure: () => TxIdBadgeMessage.FinishedCopy({ copied: false }),
              onSuccess: (copied) => TxIdBadgeMessage.FinishedCopy({ copied }),
            })
          )
        ),
      FinishedCopy: ({ copied }) => $.evolve({ copied }),
    }),
  view: (h, model) => {
    const { transactionId } = h.props;
    const shortId = shortTransactionId(transactionId);

    return h.button
      .attr("type", "button")
      .attr("aria-label", `Copy transaction ID ${transactionId}`)
      .attr("title", `Transaction ID: ${transactionId} (click to copy)`)
      .class(
        sx(txIdStyles.badge, model.copied && txIdStyles.copied, styles.focus)
      )
      .on("click", TxIdBadgeMessage.ClickedCopy())
      .children(model.copied ? `Copied ${shortId}` : `tx:${shortId}`);
  },
});
