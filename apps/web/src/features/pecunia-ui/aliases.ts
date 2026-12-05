import { Command, Head, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { AliasItem } from "@pecunia/bank-lines/model";
import { AliasMatchTypeSchema } from "@pecunia/bank-lines/model";
import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";

import {
  DeleteAliasCommand,
  ReadStudioQuery,
  SaveAliasCommand,
} from "../../client/pecunia-ui/queries.js";
import { pecuniaUiStyles, styles, sx } from "./styles.js";

const matchKinds: readonly {
  readonly id: typeof AliasMatchTypeSchema.Type;
  readonly label: string;
}[] = [
  { id: "contains", label: "Contains" },
  { id: "exact", label: "Exact" },
  { id: "prefix", label: "Prefix" },
];

export const AliasesMessage = UiSchema.TaggedEnum({
  ChangedMatchType: { value: Schema.String },
  ChangedPattern: { value: Schema.String },
  ChangedPayee: { value: Schema.String },
  ClickedDelete: { aliasId: Schema.String },
  ClickedNewAlias: {},
  FailedAction: { message: Schema.String },
  SubmittedAlias: {},
  SucceededDelete: {},
  SucceededSave: { pattern: Schema.String },
});

type AliasesHtml = Html.H<typeof AliasesMessage.Type>;

const aliasRow = (h: AliasesHtml, alias: AliasItem) =>
  h.tr.key(alias.id).children(
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(alias.pattern),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(alias.matchType),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(alias.payeeName),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children(
      h.button
        .attr("type", "button")
        .class(sx(pecuniaUiStyles.button))
        .on("click", AliasesMessage.ClickedDelete({ aliasId: alias.id }))
        .children("Delete")
    )
  );

const emptyRow = (h: AliasesHtml) =>
  h.tr.children(
    h.td.class(sx(pecuniaUiStyles.tableCell)),
    h.td.class(sx(pecuniaUiStyles.tableCell)).children("No aliases yet"),
    h.td.class(sx(pecuniaUiStyles.tableCell)),
    h.td.class(sx(pecuniaUiStyles.tableCell))
  );

export const AliasesPage = Html.component({
  message: AliasesMessage,
  model: Schema.Struct({
    feedback: Schema.NullOr(Schema.String),
    formOpen: Schema.Boolean,
    matchType: AliasMatchTypeSchema,
    pattern: Schema.String,
    payeeName: Schema.String,
  }),
  name: "AliasesPage",
  props: Schema.Struct({ profileId: Schema.String }),
  queries: {
    studio: {
      args: ({ props }) =>
        props.profileId.length === 0
          ? undefined
          : { profileId: props.profileId },
      query: ReadStudioQuery,
    },
  },
}).make({
  head: () => [Head.title("Aliases")],
  init: () => ({
    feedback: null,
    formOpen: false,
    matchType: "contains",
    pattern: "",
    payeeName: "",
  }),
  update: ($, message) =>
    AliasesMessage.match(message, {
      ChangedMatchType: ({ value }) =>
        $.evolve({
          matchType:
            matchKinds.find((kind) => kind.id === value)?.id ??
            $.model.matchType,
        }),
      ChangedPattern: ({ value }) => $.evolve({ pattern: value }),
      ChangedPayee: ({ value }) => $.evolve({ payeeName: value }),
      ClickedDelete: ({ aliasId }) =>
        $.evolve({ feedback: null }).run(
          DeleteAliasCommand.make({
            aliasId,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                AliasesMessage.FailedAction({ message: error.message }),
              onSuccess: () => AliasesMessage.SucceededDelete(),
            })
          )
        ),
      ClickedNewAlias: () =>
        $.evolve({ feedback: null, formOpen: !$.model.formOpen }),
      FailedAction: ({ message: text }) => $.evolve({ feedback: text }),
      SubmittedAlias: () => {
        const pattern = $.model.pattern.trim();
        const payeeName = $.model.payeeName.trim();

        if (pattern.length === 0 || payeeName.length === 0) {
          return $.evolve({
            feedback: "Enter the statement text and the payee name.",
          });
        }

        return $.evolve({ feedback: null }).run(
          SaveAliasCommand.make({
            matchType: $.model.matchType,
            pattern,
            payeeName,
            profileId: $.props.profileId,
          }).pipe(
            Command.match({
              onFailure: (error) =>
                AliasesMessage.FailedAction({ message: error.message }),
              onSuccess: (saved) =>
                AliasesMessage.SucceededSave({ pattern: saved.pattern }),
            })
          )
        );
      },
      SucceededDelete: () => $.evolve({ feedback: "Alias deleted." }),
      SucceededSave: ({ pattern }) =>
        $.evolve({
          feedback: `Saved alias for ${pattern}.`,
          formOpen: false,
          pattern: "",
          payeeName: "",
        }),
    }),
  view: (h, model) => {
    const loaded = AsyncResult.isSuccess(h.queries.studio);

    return h.section
      .attr("aria-label", "Aliases")
      .class(sx(styles.section, pecuniaUiStyles.stack))
      .children(
        h.div
          .class(sx(pecuniaUiStyles.pageHeader))
          .children(
            h.h1.class(sx(styles.pageTitle)).children("Merchant Aliases"),
            loaded
              ? h.button
                  .attr("type", "button")
                  .attr("aria-expanded", String(model.formOpen))
                  .class(
                    sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary)
                  )
                  .on("click", AliasesMessage.ClickedNewAlias())
                  .children("New alias")
              : null
          ),
        model.feedback === null
          ? null
          : h.p
              .attr("role", "status")
              .class(sx(pecuniaUiStyles.feedback))
              .children(model.feedback),
        loaded && model.formOpen
          ? h.form
              .attr("aria-label", "New alias")
              .class(sx(styles.card))
              .on("submit", AliasesMessage.SubmittedAlias())
              .children(
                h.div.class(sx(pecuniaUiStyles.formGrid)).children(
                  h.label.class(sx(pecuniaUiStyles.field)).children(
                    h.span
                      .class(sx(pecuniaUiStyles.fieldLabel))
                      .children("Text on the statement"),
                    h.input
                      .attr("type", "text")
                      .class(sx(pecuniaUiStyles.input))
                      .value(model.pattern)
                      .on("input", ({ value }) =>
                        AliasesMessage.ChangedPattern({ value })
                      )
                  ),
                  h.label.class(sx(pecuniaUiStyles.field)).children(
                    h.span
                      .class(sx(pecuniaUiStyles.fieldLabel))
                      .children("Match kind"),
                    h.select
                      .class(sx(pecuniaUiStyles.input))
                      .value(model.matchType)
                      .on("change", ({ value }) =>
                        AliasesMessage.ChangedMatchType({ value })
                      )
                      .children(
                        matchKinds.map((kind) =>
                          h.option
                            .key(kind.id)
                            .attr("value", kind.id)
                            .children(kind.label)
                        )
                      )
                  ),
                  h.label.class(sx(pecuniaUiStyles.field)).children(
                    h.span
                      .class(sx(pecuniaUiStyles.fieldLabel))
                      .children("Payee name"),
                    h.input
                      .attr("type", "text")
                      .class(sx(pecuniaUiStyles.input))
                      .value(model.payeeName)
                      .on("input", ({ value }) =>
                        AliasesMessage.ChangedPayee({ value })
                      )
                  )
                ),
                h.button
                  .attr("type", "submit")
                  .class(
                    sx(pecuniaUiStyles.button, pecuniaUiStyles.buttonPrimary)
                  )
                  .children("Save alias")
              )
          : null,
        AsyncResult.match(h.queries.studio, {
          onFailure: ({ cause }) =>
            h.p
              .attr("role", "alert")
              .class(sx(pecuniaUiStyles.feedback))
              .children(`Could not load aliases: ${String(cause)}`),
          onInitial: () =>
            h.p.class(sx(pecuniaUiStyles.muted)).children("Loading aliases…"),
          onSuccess: ({ value }) =>
            h.div
              .class(sx(pecuniaUiStyles.tableCard))
              .children(
                h.div
                  .class(sx(pecuniaUiStyles.tableWrap))
                  .children(
                    h.table
                      .class(sx(pecuniaUiStyles.table))
                      .children(
                        h.thead.children(
                          h.tr.children(
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("Text on the statement"),
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("Match kind"),
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("Payee"),
                            h.th
                              .class(sx(pecuniaUiStyles.tableHeader))
                              .children("Delete")
                          )
                        ),
                        h.tbody.children(
                          value.aliases.length === 0
                            ? emptyRow(h)
                            : value.aliases.map((alias) => aliasRow(h, alias))
                        )
                      )
                  )
              ),
        })
      );
  },
});
