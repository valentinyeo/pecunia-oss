import type { PaymentProcessor } from "@pecunia/reporting";
import { parsePaymentProcessor, paymentProcessorOf } from "@pecunia/reporting";
import { Match } from "effect";

export interface VendorDisplayInput {
  readonly displayName: string;
  readonly rawDescription?: string | undefined;
  readonly rawMerchant?: string | undefined;
}

export interface VendorDisplay {
  readonly name: string;
  readonly processorBadge: string | null;
  readonly processorFact: string | null;
}

const normalized = (text: string): string =>
  text.replaceAll(/\s+/gu, " ").trim().toLowerCase();

const filledOr = (text: string | undefined, fallback: string): string =>
  text !== undefined && text.trim().length > 0 ? text : fallback;

const statementOf = (input: VendorDisplayInput): string =>
  filledOr(
    input.rawMerchant,
    filledOr(input.displayName, input.rawDescription ?? "")
  );

const namesSellerBehind = (
  displayName: string,
  statement: string,
  processor: PaymentProcessor
): boolean => {
  const name = normalized(displayName);

  return (
    name.length > 0 &&
    name !== normalized(statement) &&
    name !== normalized(processor) &&
    paymentProcessorOf(displayName) === null
  );
};

export const vendorDisplayOf = (input: VendorDisplayInput): VendorDisplay => {
  const statement = statementOf(input);

  const sellerVia = (processor: PaymentProcessor): VendorDisplay => ({
    name: input.displayName,
    processorBadge: `via ${processor}`,
    processorFact: `${processor} (raw: ${statement})`,
  });

  return Match.value(parsePaymentProcessor(statement)).pipe(
    Match.tagsExhaustive({
      Direct: (): VendorDisplay => ({
        name: input.displayName,
        processorBadge: null,
        processorFact: null,
      }),
      Opaque: ({ processor }): VendorDisplay =>
        namesSellerBehind(input.displayName, statement, processor)
          ? sellerVia(processor)
          : {
              name: input.displayName,
              processorBadge: `via ${processor} · service hidden`,
              processorFact: `${processor} (service hidden)`,
            },
      Resolved: ({ processor, serviceName }): VendorDisplay =>
        namesSellerBehind(input.displayName, statement, processor)
          ? sellerVia(processor)
          : {
              name: serviceName,
              processorBadge: `via ${processor}`,
              processorFact: `${processor} (raw: ${statement})`,
            },
    })
  );
};
