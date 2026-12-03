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

const rewriteAppRpc = (request: Request): Request => {
  const url = new URL(request.url);

  url.pathname = url.pathname.replace(/^\/app\/rpc(?=\/|$)/u, "/rpc");

  return new Request(url, request);
};

export default {
  fetch(request: Request, env: DemoEnv): Promise<Response> {
    const decoded = decodeDemoEnv(env);

    if (Option.isNone(decoded)) {
      return Promise.resolve(
        new Response("Demo Worker bindings missing", { status: 500 })
      );
    }

    const bindings = decoded.value;
    const url = new URL(request.url);

    if (url.pathname === "/") {
      return Promise.resolve(Response.redirect(new URL("/app", url), 302));
    }

    if (url.pathname === "/app/rpc" || url.pathname.startsWith("/app/rpc/")) {
      const rpc = pecuniaRpcWebHandler(
        d1SqliteClientLayer(bindings.DB),
        Flags.defaults(eventFlags)
      );

      return rpc.handler(rewriteAppRpc(request)).then(
        (response) => rpc.dispose().then(() => response),
        (reason: unknown) =>
          rpc
            .dispose()
            .then(() =>
              Promise.reject(
                reason instanceof Error ? reason : new Error(String(reason))
              )
            )
      );
    }

    return bindings.ASSETS.fetch(request);
  },
};
