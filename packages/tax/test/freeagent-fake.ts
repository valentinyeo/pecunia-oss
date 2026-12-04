import { Effect, Redacted, Ref } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import type { FreeAgentLiveConfig } from "../src/freeagent-live.js";

export const demoConfig: FreeAgentLiveConfig = {
  baseUrl: "https://freeagent.test/",
  clientId: Redacted.make("demo-client-id"),
  clientSecret: Redacted.make("demo-client-secret-not-a-real-credential"),
  refreshToken: Redacted.make("demo-refresh-token-not-a-real-credential"),
};

export const demoAccessToken = "demo-access-token-not-a-real-credential";

export const tokenRoute = "POST /v2/token_endpoint";

export const companyRoute = "GET /v2/company";

export const usersRoute = "GET /v2/users";

export const returnsRoute = "GET /v2/users/42/self_assessment_returns";

export interface DemoPayment {
  readonly amount_due: string;
  readonly due_on: string;
  readonly label?: string;
  readonly status?: string | null;
}

export interface DemoUser {
  readonly hidden?: boolean;
  readonly role: string;
  readonly url: string;
}

export const demoUsers: readonly DemoUser[] = [
  {
    hidden: false,
    role: "Accountant",
    url: "https://freeagent.test/v2/users/7",
  },
  { role: "Owner", url: "https://freeagent.test/v2/users/42/" },
];

export const firstOnAccount: DemoPayment = {
  amount_due: "1234.56",
  due_on: "2027-01-31",
  label: "Payment on Account",
  status: "unpaid",
};

export const secondOnAccount: DemoPayment = {
  amount_due: "1234.56",
  due_on: "2027-07-31",
  label: "Payment on Account",
  status: "marked_as_paid",
};

export const balancingPayment: DemoPayment = {
  amount_due: "0.00",
  due_on: "2028-01-31",
  label: "Balancing Payment",
  status: null,
};

export const earlierBalancing: DemoPayment = {
  amount_due: "250.10",
  due_on: "2027-01-31",
  label: " ",
};

export const demoReturns = (
  current: readonly DemoPayment[],
  earlier: readonly DemoPayment[]
) => ({
  self_assessment_returns: [
    {
      filing_status: "draft",
      payments: current,
      period_ends_on: "2027-04-05",
      period_starts_on: "2026-04-06",
    },
    {
      filing_status: "filed",
      payments: earlier,
      period_ends_on: "2026-04-05",
      period_starts_on: "2025-04-06",
    },
  ],
});

export const standardReturns = demoReturns(
  [firstOnAccount, secondOnAccount, balancingPayment],
  [earlierBalancing]
);

export interface FreeAgentScript {
  readonly returns: ReturnType<typeof demoReturns>;
  readonly tokenStatus?: number;
  readonly users?: readonly DemoUser[];
}

export const freeAgentAnswer =
  (script: FreeAgentScript) =>
  (route: string): Response => {
    if (route === tokenRoute) {
      return script.tokenStatus === undefined
        ? Response.json({ access_token: demoAccessToken, expires_in: 3600 })
        : Response.json(
            { error: "invalid_grant" },
            { status: script.tokenStatus }
          );
    }

    if (route === companyRoute) {
      return Response.json({
        company: {
          country: "United Kingdom",
          currency: "GBP",
          type: "SoleTrader",
        },
      });
    }

    if (route === usersRoute) {
      return Response.json({ users: script.users ?? demoUsers });
    }

    if (route === returnsRoute) {
      return Response.json(script.returns);
    }

    return Response.json(
      { errors: [{ message: "not found" }] },
      { status: 404 }
    );
  };

export interface SeenRequest {
  readonly authorization: string | undefined;
  readonly route: string;
}

export interface FakeFreeAgent {
  readonly client: HttpClient.HttpClient;
  readonly seen: Effect.Effect<readonly SeenRequest[]>;
}

export const fakeFreeAgent = (
  answer: (route: string) => Response
): Effect.Effect<FakeFreeAgent> =>
  Effect.gen(function* fakeFreeAgentServer() {
    const seen = yield* Ref.make<readonly SeenRequest[]>([]);

    const client = HttpClient.make((request, url) =>
      Effect.gen(function* serve() {
        const route = `${request.method} ${url.pathname}`;

        yield* Ref.update(seen, (all) => [
          ...all,
          { authorization: request.headers.authorization, route },
        ]);

        return HttpClientResponse.fromWeb(request, answer(route));
      })
    );

    return { client, seen: Ref.get(seen) };
  });

export const served = <A, E, R>(
  fake: FakeFreeAgent,
  effect: Effect.Effect<A, E, R>
) => Effect.provideService(effect, HttpClient.HttpClient, fake.client);
