import { describe, expect, it } from "@effect/vitest";
import { Predicate, Schema } from "effect";
import * as Arbitrary from "effect/Arbitrary";

import type {
  PaymentProcessor,
  ProcessorParse,
} from "../src/payment-processor.js";
import {
  parsePaymentProcessor,
  paymentProcessorOf,
  ProcessorParseSchema,
} from "../src/payment-processor.js";
import { canonicalVendorName } from "../src/vendor-canonical.js";

const resolved = (
  processor: PaymentProcessor,
  serviceName: string
): ProcessorParse =>
  ProcessorParseSchema.cases.Resolved.make({ processor, serviceName });

const opaque = (processor: PaymentProcessor): ProcessorParse =>
  ProcessorParseSchema.cases.Opaque.make({ processor });

const direct: ProcessorParse = ProcessorParseSchema.cases.Direct.make({});

const resolvedCases: readonly (readonly [string, ProcessorParse])[] = [
  ["PayPal *Demo Music", resolved("PayPal", "Demo Music")],
  ["PP*Demo Studio", resolved("PayPal", "Demo Studio")],
  ["SQ *Demo Dojo Academy", resolved("Square", "Demo Dojo Academy")],
  ["SQR*Demo Bakery", resolved("Square", "Demo Bakery")],
  ["SumUp *Demo Deli", resolved("SumUp", "Demo Deli")],
  ["IZ *Cafe", resolved("Zettle", "Cafe")],
  ["Zettle_*Shop", resolved("Zettle", "Shop")],
  ["Paddle.net* Demo Editor", resolved("Paddle", "Demo Editor")],
  ["FS *Demo Cleaner", resolved("FastSpring", "Demo Cleaner")],
  ["Stripe *Demo Tracker", resolved("Stripe", "Demo Tracker")],
  ["PayPro Global* Demo Utility", resolved("PayPro Global", "Demo Utility")],
  ["GoCardless *Demo Gym", resolved("GoCardless", "Demo Gym")],
];

const opaqueCases: readonly (readonly [string, ProcessorParse])[] = [
  ["Paypro", opaque("PayPro Global")],
  ["PayPro Global", opaque("PayPro Global")],
  ["PAYPRO GLOBAL INC", opaque("PayPro Global")],
  ["Google Play", opaque("Google Play")],
  ["GOOGLE *Play", opaque("Google Play")],
  ["GoCardless Ltd", opaque("GoCardless")],
  ["Apple.com/bill", opaque("Apple Billing")],
  ["APPLE.COM/BILL LONDON", opaque("Apple Billing")],
  ["PayPal", opaque("PayPal")],
  ["PAYPAL *", opaque("PayPal")],
  ["Paddle.net* Paddle", opaque("Paddle")],
  ["Stripe", opaque("Stripe")],
  ["Square", opaque("Square")],
];

const directCases: readonly string[] = [
  "Hetzner",
  "OpenAI",
  "Demo Cloud Hosting",
  "Example Ltd",
  "Square Demo Bistro",
  "Paddle Boards Ltd",
  "Striped Co",
  "Google *Google One",
  "PPOINT_*Demo Parking",
  "XAI*GROK SUBSCRIPTION",
];

describe("parsePaymentProcessor", () => {
  it("names the service when the processor's descriptor shows it", () => {
    for (const [raw, expected] of resolvedCases) {
      expect(parsePaymentProcessor(raw)).toStrictEqual(expected);
    }
  });

  it("marks a processor that hides the service, never inventing one", () => {
    for (const [raw, expected] of opaqueCases) {
      expect(parsePaymentProcessor(raw)).toStrictEqual(expected);
    }
  });

  it("leaves a merchant that only looks like a processor alone", () => {
    for (const raw of directCases) {
      expect(parsePaymentProcessor(raw)).toStrictEqual(direct);
    }
  });

  it("reads the description only when the line has no merchant", () => {
    const described = "SQ *Demo Coffee";
    const fromDescription = parsePaymentProcessor("  ", described);
    const fromMerchant = parsePaymentProcessor("Demo Coffee", described);

    expect(fromDescription).toStrictEqual(resolved("Square", "Demo Coffee"));
    expect(fromMerchant).toStrictEqual(direct);
    expect(parsePaymentProcessor(null, null)).toStrictEqual(direct);
  });

  it("gives the processor for a badge, or none for a direct payment", () => {
    expect(paymentProcessorOf("Paddle.net* Demo Editor")).toBe("Paddle");
    expect(paymentProcessorOf("Google Play")).toBe("Google Play");
    expect(paymentProcessorOf("Demo Cloud Hosting")).toBeNull();
  });

  it.prop(
    "a prefixed charge names its service and joins that service's vendor",
    {
      body: Arbitrary.schema(
        Schema.Literals([
          "Demo Cloud Hosting",
          "Demo Coffee",
          "Demo Dojo Academy",
          "Demo Editor",
          "fireflies",
        ])
      ),
      prefix: Arbitrary.schema(
        Schema.Literals([
          "PAYPAL *",
          "pp*",
          "SQ *",
          "Sqr*",
          "SumUp *",
          "IZ *",
          "Zettle_*",
          "Paddle.net* ",
          "FS *",
          "Stripe *",
        ])
      ),
      spacing: Arbitrary.schema(Schema.Literals(["", " ", "  "])),
    },
    ({ body, prefix, spacing }) => {
      const raw = `${prefix}${spacing}${body}${spacing}`;
      const parsed = parsePaymentProcessor(raw);

      const service = Predicate.isTagged(parsed, "Resolved")
        ? parsed.serviceName
        : "";

      expect(service).toBe(body);
      expect(parsePaymentProcessor(body)).toStrictEqual(direct);
      expect(canonicalVendorName(raw)).toBe(canonicalVendorName(body));
    }
  );
});
