import { pecuniaRpcWebHandler } from "@pecunia/api/rpc-handler";
import { eventFlags, Flags } from "@pecunia/core/flags";
import { d1SqliteClientLayer } from "@pecunia/database/sqlite-client";
import type { D1DatabaseLike } from "@pecunia/database/sqlite-client";
import { Option, Predicate, Schema } from "effect";

interface FetcherLike {
  readonly fetch: (request: Request) => Promise<Response>;
}

interface DemoEnv {
  readonly ASSETS: FetcherLike;
  readonly DB: D1DatabaseLike;
}

const isFetcher = (input: unknown): input is FetcherLike =>
  Predicate.isObject(input) &&
  Predicate.hasProperty(input, "fetch") &&
  Predicate.isFunction(input.fetch);

const isD1Database = (input: unknown): input is D1DatabaseLike =>
  Predicate.isObject(input) &&
  Predicate.hasProperty(input, "prepare") &&
  Predicate.isFunction(input.prepare) &&
  Predicate.hasProperty(input, "batch") &&
  Predicate.isFunction(input.batch);

const decodeDemoEnv = Schema.decodeUnknownOption(
  Schema.Struct({
    ASSETS: Schema.declare<FetcherLike>(isFetcher),
    DB: Schema.declare<D1DatabaseLike>(isD1Database),
  })
);

const decodeDemoResearchFlag = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      flag: Schema.optional(Schema.Boolean),
      transactionId: Schema.NonEmptyString,
    })
  )
);

const decodeDemoSpendingOverride = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      spendingOverride: Schema.NullOr(
        Schema.Literals(["business", "personal"])
      ),
      transactionId: Schema.NonEmptyString,
    })
  )
);

const rewriteAppRpc = (request: Request): Request => {
  const url = new URL(request.url);

  url.pathname = url.pathname.replace(/^\/app\/rpc(?=\/|$)/u, "/rpc");

  return new Request(url, request);
};

const invoiceFileIdFrom = (pathname: string): string | null => {
  const match = /^\/app\/invoices\/(?<id>[^/]+)\/file$/u.exec(pathname);

  return match?.groups?.id ?? null;
};

const buildDemoPdf = (label: string): string => {
  const safeLabel = label
    .replaceAll(/[^A-Za-z0-9 ._-]+/gu, " ")
    .trim()
    .slice(0, 60);

  const stream = `BT /F1 14 Tf 54 720 Td (Pecunia Demo Invoice) Tj 0 -24 Td (Document: ${safeLabel.length > 0 ? safeLabel : "demo-invoice"}) Tj ET`;

  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  const header = "%PDF-1.4\n";
  const offsets: number[] = [];
  let cursor = header.length;

  for (const obj of objects) {
    offsets.push(cursor);
    cursor += obj.length;
  }

  const xrefOffset = cursor;

  const xrefRows = [
    "0000000000 65535 f \n",
    ...offsets.map(
      (offset) => `${String(offset).padStart(10, "0")} 00000 n \n`
    ),
  ].join("");

  return `${header}${objects.join("")}xref\n0 ${objects.length + 1}\n${xrefRows}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
};

export default {
  // @effect-diagnostics-next-line asyncFunction:off -- Cloudflare Worker fetch boundary returns a Promise.
  async fetch(request: Request, env: DemoEnv): Promise<Response> {
    const decoded = decodeDemoEnv(env);

    if (Option.isNone(decoded)) {
      return new Response("Demo Worker bindings missing", { status: 500 });
    }

    const bindings = decoded.value;
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return Response.redirect(new URL("/app", url), 302);
    }

    if (url.pathname === "/app/rpc" || url.pathname.startsWith("/app/rpc/")) {
      const rpc = pecuniaRpcWebHandler(
        d1SqliteClientLayer(bindings.DB),
        Flags.defaults(eventFlags)
      );

      try {
        return await rpc.handler(rewriteAppRpc(request));
      } finally {
        await rpc.dispose();
      }
    }

    if (url.pathname === "/app/invoices/upload" && request.method === "POST") {
      return Response.json(
        {
          documentId: "doc-demo-upload",
          r2Key: "demo/upload.pdf",
          sha256: "0".repeat(64),
          status: "stored",
        },
        { status: 200 }
      );
    }

    if (
      url.pathname === "/app/sync/invoices/drive" &&
      request.method === "POST"
    ) {
      return Response.json(
        {
          alreadyOnDrive: 0,
          archived: 0,
          failed: 0,
          remaining: 0,
          skippedBlocked: 0,
        },
        { status: 200 }
      );
    }

    if (
      url.pathname === "/app/sync/invoices/auto-match" &&
      request.method === "POST"
    ) {
      return Response.json(
        {
          matched: 0,
          remainingUnlinked: 0,
          skippedAmbiguous: 0,
        },
        { status: 200 }
      );
    }

    if (url.pathname === "/app/research/flag" && request.method === "POST") {
      const flagged = decodeDemoResearchFlag(await request.text());

      if (Option.isNone(flagged)) {
        return Response.json({ error: "InvalidRequest" }, { status: 400 });
      }

      return Response.json(
        {
          ok: true,
          researchStatus: flagged.value.flag === false ? "none" : "requested",
          transactionId: flagged.value.transactionId,
        },
        { status: 200 }
      );
    }

    if (
      url.pathname === "/app/transactions/spending-override" &&
      request.method === "POST"
    ) {
      const override = decodeDemoSpendingOverride(await request.text());

      if (Option.isNone(override)) {
        return Response.json({ error: "InvalidRequest" }, { status: 400 });
      }

      return Response.json(
        {
          ok: true,
          spendingOverride: override.value.spendingOverride,
          transactionId: override.value.transactionId,
        },
        { status: 200 }
      );
    }

    if (
      url.pathname === "/app/subscriptions/upsert" &&
      request.method === "POST"
    ) {
      return Response.json(
        {
          action: "updated",
          ok: true,
          payeeId: "payee-demo",
          subscriptionId: "subscription-demo",
        },
        { status: 200 }
      );
    }

    const invoiceFileId = invoiceFileIdFrom(url.pathname);

    if (invoiceFileId !== null && request.method === "GET") {
      const disposition =
        url.searchParams.get("download") === "1"
          ? 'attachment; filename="demo-invoice.pdf"'
          : 'inline; filename="demo-invoice.pdf"';

      return new Response(buildDemoPdf(invoiceFileId), {
        headers: {
          "Cache-Control": "public, max-age=300",
          "Content-Disposition": disposition,
          "Content-Type": "application/pdf",
          "X-Content-Type-Options": "nosniff",
        },
        status: 200,
      });
    }

    return await bindings.ASSETS.fetch(request);
  },
};
