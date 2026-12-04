import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { fetchLiveFreeAgentDues } from "../src/freeagent-live.js";
import { TaxObligationStatusSchema } from "../src/model.js";
import {
  balancingPayment,
  companyRoute,
  demoAccessToken,
  demoConfig,
  demoReturns,
  earlierBalancing,
  fakeFreeAgent,
  firstOnAccount,
  freeAgentAnswer,
  returnsRoute,
  secondOnAccount,
  served,
  standardReturns,
  tokenRoute,
  usersRoute,
} from "./freeagent-fake.js";
import type { FreeAgentScript } from "./freeagent-fake.js";

const fetchWith = (script: FreeAgentScript) =>
  Effect.gen(function* fetchFromFake() {
    const fake = yield* fakeFreeAgent(freeAgentAnswer(script));

    const snapshot = yield* served(fake, fetchLiveFreeAgentDues(demoConfig));

    return { seen: yield* fake.seen, snapshot };
  });

const failureOf = (script: FreeAgentScript) =>
  Effect.gen(function* failFromFake() {
    const fake = yield* fakeFreeAgent(freeAgentAnswer(script));

    const failure = yield* Effect.flip(
      served(fake, fetchLiveFreeAgentDues(demoConfig))
    );

    return { failure, seen: yield* fake.seen };
  });

const bearer = `Bearer ${demoAccessToken}`;

describe("@pecunia/tax FreeAgent live source", () => {
  it.effect(
    "reads every Self Assessment payment as exact minor units with the status FreeAgent shows",
    () =>
      Effect.gen(function* readDues() {
        const { seen, snapshot } = yield* fetchWith({
          returns: standardReturns,
        });

        expect(seen).toEqual([
          { authorization: undefined, route: tokenRoute },
          { authorization: bearer, route: companyRoute },
          { authorization: bearer, route: usersRoute },
          { authorization: bearer, route: returnsRoute },
        ]);

        expect(snapshot).toEqual({
          companyCurrency: "GBP",
          declarations: [
            {
              amount: { currency: "GBP", minor: 123_456 },
              dueOn: "2027-01-31",
              kind: "SelfAssessment",
              label: "Payment on Account",
              periodEndsOn: "2027-04-05",
              status: TaxObligationStatusSchema.cases.Estimated.make({
                booksStatus: "unpaid",
              }),
            },
            {
              amount: { currency: "GBP", minor: 123_456 },
              dueOn: "2027-07-31",
              kind: "SelfAssessment",
              label: "Payment on Account",
              periodEndsOn: "2027-04-05",
              status: TaxObligationStatusSchema.cases.WrittenOff.make({
                reason: "Marked as paid in FreeAgent",
              }),
            },
            {
              amount: { currency: "GBP", minor: 0 },
              dueOn: "2028-01-31",
              kind: "SelfAssessment",
              label: "Balancing Payment",
              periodEndsOn: "2027-04-05",
              status: TaxObligationStatusSchema.cases.Estimated.make({
                booksStatus: "estimated",
              }),
            },
            {
              amount: { currency: "GBP", minor: 25_010 },
              dueOn: "2027-01-31",
              kind: "SelfAssessment",
              label: "Self Assessment",
              periodEndsOn: "2026-04-05",
              status: TaxObligationStatusSchema.cases.Estimated.make({
                booksStatus: "estimated",
              }),
            },
          ],
          jurisdiction: "UK",
          reportedKinds: ["SelfAssessment"],
          returnsCount: 2,
          yearStart: { day: 6, month: 4 },
        });
      })
  );

  it.effect(
    "fails by name when FreeAgent refuses the refresh token and asks for nothing else",
    () =>
      Effect.gen(function* refusedToken() {
        const { failure, seen } = yield* failureOf({
          returns: standardReturns,
          tokenStatus: 401,
        });

        expect(failure._tag).toBe("FreeAgentLiveError");
        expect(failure.reason).toBe("HTTP401");
        expect(failure.message).not.toContain("demo-refresh-token");
        expect(seen.map((request) => request.route)).toEqual([tokenRoute]);
      })
  );

  it.effect(
    "fails when no visible user owns the company, so dues never land on the wrong person",
    () =>
      Effect.gen(function* noOwner() {
        const { failure, seen } = yield* failureOf({
          returns: standardReturns,
          users: [
            {
              hidden: true,
              role: "Owner",
              url: "https://freeagent.test/v2/users/42",
            },
          ],
        });

        expect(failure.reason).toBe("NoOwner");
        expect(seen.map((request) => request.route)).not.toContain(
          returnsRoute
        );
      })
  );

  it.effect(
    "refuses an amount it cannot read exactly instead of rounding it",
    () =>
      Effect.gen(function* inexactAmount() {
        const { failure } = yield* failureOf({
          returns: demoReturns(
            [firstOnAccount, { ...secondOnAccount, amount_due: "1234.567" }],
            []
          ),
        });

        expect(failure.reason).toBe("PaymentRejected");
        expect(failure.message).toContain("return 1 payment 2");
        expect(failure.message).toContain("TooManyFractionDigits");
      })
  );

  it.effect(
    "refuses two payments that would collapse into one stored due",
    () =>
      Effect.gen(function* duplicateDue() {
        const { failure } = yield* failureOf({
          returns: demoReturns(
            [balancingPayment, { ...balancingPayment, amount_due: "10.00" }],
            [earlierBalancing]
          ),
        });

        expect(failure.reason).toBe("PaymentRejected");
        expect(failure.message).toContain("repeats");
      })
  );
});
