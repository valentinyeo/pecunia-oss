import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import * as Arbitrary from "effect/Arbitrary";

import { vendorDisplayOf } from "../src/features/pecunia-ui/vendor-display.js";

describe("vendorDisplayOf", () => {
  it("names the resolved payee and the processor that took it", () => {
    expect(
      vendorDisplayOf({
        displayName: "Demo Lead Finder",
        rawMerchant: "PayPro Global",
      })
    ).toStrictEqual({
      name: "Demo Lead Finder",
      processorBadge: "via PayPro Global",
      processorFact: "PayPro Global (raw: PayPro Global)",
    });
  });

  it("reads the service out of a processor-prefixed statement", () => {
    expect(
      vendorDisplayOf({
        displayName: "PayPal *Demo Music",
        rawMerchant: "PayPal *Demo Music",
      })
    ).toStrictEqual({
      name: "Demo Music",
      processorBadge: "via PayPal",
      processorFact: "PayPal (raw: PayPal *Demo Music)",
    });
  });

  it("says the service is hidden when only the processor is known", () => {
    expect(
      vendorDisplayOf({
        displayName: "PayPro Global",
        rawMerchant: "PayPro Global",
      })
    ).toStrictEqual({
      name: "PayPro Global",
      processorBadge: "via PayPro Global · service hidden",
      processorFact: "PayPro Global (service hidden)",
    });
  });

  it("shows a direct merchant without a processor badge", () => {
    expect(
      vendorDisplayOf({
        displayName: "Demo Cloud Hosting",
        rawMerchant: "Demo Cloud Hosting",
      })
    ).toStrictEqual({
      name: "Demo Cloud Hosting",
      processorBadge: null,
      processorFact: null,
    });
  });

  it.prop(
    "a payee named only for the processor still hides the service",
    {
      processor: Arbitrary.schema(
        Schema.Literals(["PayPal", "PayPro Global", "Stripe", "Paddle"])
      ),
      spacing: Arbitrary.schema(Schema.Literals(["", " ", "  "])),
    },
    ({ processor, spacing }) => {
      const display = vendorDisplayOf({
        displayName: `${spacing}${processor}${spacing}`,
        rawMerchant: processor,
      });

      expect(display.processorBadge).toBe(`via ${processor} · service hidden`);
    }
  );

  it.prop(
    "a payee resolved behind a processor keeps its own name",
    {
      payee: Arbitrary.schema(
        Schema.Literals(["Demo Coffee", "Demo Design Tool", "Demo Gym"])
      ),
      statement: Arbitrary.schema(
        Schema.Literals([
          "PayPro Global",
          "PAYPAL",
          "Stripe *Demo Invoice 1042",
          "GoCardless Ltd *Demo Billing",
        ])
      ),
    },
    ({ payee, statement }) => {
      const display = vendorDisplayOf({
        displayName: payee,
        rawMerchant: statement,
      });

      expect(display.name).toBe(payee);
      expect(display.processorBadge?.startsWith("via ")).toBe(true);
      expect(display.processorBadge).not.toContain("service hidden");
    }
  );
});
