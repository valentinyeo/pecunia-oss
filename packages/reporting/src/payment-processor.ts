import { Match, Schema } from "effect";

export const PaymentProcessorSchema = Schema.Literals([
  "PayPal",
  "Square",
  "SumUp",
  "Zettle",
  "Paddle",
  "FastSpring",
  "PayPro Global",
  "Google Play",
  "Stripe",
  "GoCardless",
  "Apple Billing",
]);

export type PaymentProcessor = typeof PaymentProcessorSchema.Type;

export const ProcessorParseSchema = Schema.TaggedUnion({
  Direct: {},
  Opaque: { processor: PaymentProcessorSchema },
  Resolved: {
    processor: PaymentProcessorSchema,
    serviceName: Schema.NonEmptyString,
  },
});

export type ProcessorParse = typeof ProcessorParseSchema.Type;

interface ProcessorPattern {
  readonly pattern: RegExp;
  readonly processor: PaymentProcessor;
}

const PREFIXED_PROCESSORS: readonly ProcessorPattern[] = [
  { pattern: /^(?:paypal|pp)\s*\*(?<service>.*)$/iu, processor: "PayPal" },
  { pattern: /^sqr?\s*\*(?<service>.*)$/iu, processor: "Square" },
  { pattern: /^sumup\s*\*(?<service>.*)$/iu, processor: "SumUp" },
  { pattern: /^(?:iz|zettle_?)\s*\*(?<service>.*)$/iu, processor: "Zettle" },
  {
    pattern: /^paddle(?:\.com|\.net)?\s*\*(?<service>.*)$/iu,
    processor: "Paddle",
  },
  {
    pattern: /^(?:fs|fastspring)\s*\*(?<service>.*)$/iu,
    processor: "FastSpring",
  },
  {
    pattern: /^paypro(?:\s+global)?(?:\s+inc)?\.?\s*\*(?<service>.*)$/iu,
    processor: "PayPro Global",
  },
  { pattern: /^stripe\s*\*(?<service>.*)$/iu, processor: "Stripe" },
  {
    pattern: /^gocardless(?:\s+ltd)?\s*\*(?<service>.*)$/iu,
    processor: "GoCardless",
  },
];

const OPAQUE_PROCESSORS: readonly ProcessorPattern[] = [
  {
    pattern: /^paypal(?:\s+(?:europe|inc|ltd|uk))?\.?$/iu,
    processor: "PayPal",
  },
  { pattern: /^square(?:\s+inc)?\.?$/iu, processor: "Square" },
  { pattern: /^sumup$/iu, processor: "SumUp" },
  { pattern: /^i?zettle$/iu, processor: "Zettle" },
  { pattern: /^paddle(?:\.com|\.net)?$/iu, processor: "Paddle" },
  { pattern: /^fastspring$/iu, processor: "FastSpring" },
  { pattern: /^paypro(?:\s+global)?\b/iu, processor: "PayPro Global" },
  { pattern: /^google\s*\*?\s*play\b/iu, processor: "Google Play" },
  { pattern: /^stripe(?:\s+payments)?$/iu, processor: "Stripe" },
  { pattern: /^gocardless\b/iu, processor: "GoCardless" },
  { pattern: /^apple\.com\/(?:bill|uk)\b/iu, processor: "Apple Billing" },
];

const collapseSpaces = (text: string): string =>
  text.replaceAll(/\s+/gu, " ").trim();

const statementTextOf = (
  rawMerchant: string | null | undefined,
  rawDescription: string | null | undefined
): string => {
  const merchant = collapseSpaces(rawMerchant ?? "");

  return merchant === "" ? collapseSpaces(rawDescription ?? "") : merchant;
};

const fromPrefix = (
  processor: PaymentProcessor,
  suffix: string
): ProcessorParse => {
  const serviceName = collapseSpaces(suffix);

  const hidden =
    serviceName === "" || serviceName.toLowerCase() === processor.toLowerCase();

  return hidden
    ? ProcessorParseSchema.cases.Opaque.make({ processor })
    : ProcessorParseSchema.cases.Resolved.make({ processor, serviceName });
};

export const parsePaymentProcessor = (
  rawMerchant: string | null | undefined,
  rawDescription: string | null = null
): ProcessorParse => {
  const subject = statementTextOf(rawMerchant, rawDescription);

  for (const { pattern, processor } of PREFIXED_PROCESSORS) {
    const match = pattern.exec(subject);

    if (match !== null) {
      return fromPrefix(processor, match.groups?.service ?? "");
    }
  }

  const opaque = OPAQUE_PROCESSORS.find(({ pattern }) => pattern.test(subject));

  return opaque === undefined
    ? ProcessorParseSchema.cases.Direct.make({})
    : ProcessorParseSchema.cases.Opaque.make({ processor: opaque.processor });
};

export const paymentProcessorOf = (
  rawMerchant: string | null | undefined,
  rawDescription: string | null = null
): PaymentProcessor | null =>
  Match.value(parsePaymentProcessor(rawMerchant, rawDescription)).pipe(
    Match.tag("Direct", () => null),
    Match.tag("Opaque", ({ processor }) => processor),
    Match.tag("Resolved", ({ processor }) => processor),
    Match.exhaustive
  );
