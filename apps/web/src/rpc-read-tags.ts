import { Option, Predicate, Schema } from "effect";

export const readRpcTags = new Set([
  "readSetup",
  "readDashboard",
  "readControlRoom",
  "readCategories",
  "readSpending",
  "readFixedCosts",
  "readCategoryPayments",
  "readIncome",
  "listMonths",
  "readMonth",
  "readInvestmentPortfolio",
  "listImportTargets",
  "listBankLines",
  "listSubscriptions",
  "readCategorizationStudio",
  "listInvoiceStatus",
  "countInvoiceCoverage",
  "listInvoiceDocuments",
  "matchInvoices",
  "readArchivePlaces",
]);

const RpcRequestSchema = Schema.TaggedStruct("Request", {
  tag: Schema.optional(Schema.String),
});

const RpcControlSchema = Schema.Union([
  Schema.TaggedStruct("Ack", {}),
  Schema.TaggedStruct("Eof", {}),
  Schema.TaggedStruct("Interrupt", {}),
  Schema.TaggedStruct("Ping", {}),
  Schema.TaggedStruct("Pong", {}),
]);

const RpcMessageSchema = Schema.Union([RpcRequestSchema, RpcControlSchema]);

type RpcMessage = typeof RpcMessageSchema.Type;

const decodeRpcBatch = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(RpcMessageSchema))
);

const decodeRpcSingle = Schema.decodeUnknownOption(
  Schema.fromJsonString(RpcMessageSchema)
);

const rpcMessagesOf = (
  bodyText: string
): Option.Option<readonly RpcMessage[]> =>
  Option.match(decodeRpcBatch(bodyText), {
    onNone: () => Option.map(decodeRpcSingle(bodyText), (message) => [message]),
    onSome: (messages) => Option.some(messages),
  });

const readsOnly = (message: RpcMessage): boolean => {
  if (!Predicate.isTagged(message, "Request")) {
    return true;
  }

  return message.tag !== undefined && readRpcTags.has(message.tag);
};

export const isReadOnlyRpcBody = (bodyText: string): boolean =>
  Option.match(rpcMessagesOf(bodyText), {
    onNone: () => false,
    onSome: (messages) => messages.length > 0 && messages.every(readsOnly),
  });
