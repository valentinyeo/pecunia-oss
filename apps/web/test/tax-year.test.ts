import { describe, expect, it } from "@effect/vitest";

import { ukTaxYearStartOf } from "../src/client/pecunia-ui/tax-year.js";

describe("ukTaxYearStartOf", () => {
  it.each([
    { start: "2025-04-06", today: "2026-01-15" },
    { start: "2025-04-06", today: "2026-04-01" },
    { start: "2025-04-06", today: "2026-04-05" },
    { start: "2026-04-06", today: "2026-04-06" },
    { start: "2026-04-06", today: "2026-12-31" },
  ])(
    "starts the UK tax year on 6 April, so $today falls in the year from $start",
    ({ start, today }) => {
      expect(ukTaxYearStartOf(today)).toBe(start);
    }
  );
});
