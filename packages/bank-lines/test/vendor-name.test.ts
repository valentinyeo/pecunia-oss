import { expect, it } from "vitest";

import { canonicalVendorName } from "../src/vendor-name.js";

it("names the service behind a processor like the fixed costs report", () => {
  const names = [
    "SQ *Demo Dojo Academy",
    "Demo Dojo Academy",
    "Paddle.net* Demo Editor",
    "Paddle.net* Demo Tracker",
    "Stripe *Demo Tracker",
    "Zettle_*Demo Shop",
    "PAYPAL *",
    "Paddle.net* Paddle",
    "PayPro Global",
    "PPOINT_*Demo Parking",
  ].map((raw) => canonicalVendorName(raw));

  expect(names).toStrictEqual([
    "Demo Dojo Academy",
    "Demo Dojo Academy",
    "Demo Editor",
    "Demo Tracker",
    "Demo Tracker",
    "Demo Shop",
    "PAYPAL *",
    "Paddle.net* Paddle",
    "PayPro Global",
    "Demo Parking",
  ]);
});
