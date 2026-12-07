import { describe, expect, it } from "@effect/vitest";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { SqliteClient } from "@pecunia/database/sqlite-client";
import { Effect, Layer, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { demoProfileId } from "../src/demo.js";
import {
  driveFolderSegmentsOf,
  mirrorInvoicesToDrive,
  ukFinancialYearOf,
} from "../src/drive-mirror.js";
import type { DriveOAuthConfig } from "../src/drive-mirror.js";

const demoConfig: DriveOAuthConfig = {
  clientId: Redacted.make("demo-drive-client-id"),
  clientSecret: Redacted.make("demo-drive-client-secret"),
  refreshToken: Redacted.make("demo-drive-refresh-token"),
};

const samplePdfBytes = new TextEncoder().encode("%PDF-1.4\n%demo-invoice\n");

interface DriveNode {
  readonly id: string;
  readonly isFolder: boolean;
  readonly name: string;
  readonly parentId: string;
}

const CreateFolderSchema = Schema.Struct({
  mimeType: Schema.String,
  name: Schema.String,
  parents: Schema.Array(Schema.String),
});

const decodeFolderBody = Schema.decodeUnknownSync(
  Schema.fromJsonString(CreateFolderSchema)
);

const ArchiveRowSchema = Schema.Struct({
  archive_failure_reason: Schema.NullOr(Schema.String),
  archive_file_id: Schema.NullOr(Schema.String),
  archive_state: Schema.String,
  archive_target_id: Schema.NullOr(Schema.String),
  id: Schema.String,
});

const parseDriveQuery = (
  query: string
): {
  readonly isFolder: boolean;
  readonly name: string | undefined;
  readonly parentId: string | undefined;
} => {
  const nameMatch = /name = '(?<name>(?:\\.|[^'])*)'/u.exec(query);
  const parentMatch = /'(?<parent>(?:\\.|[^'])*)' in parents/u.exec(query);

  return {
    isFolder: query.includes("application/vnd.google-apps.folder"),
    name: nameMatch?.groups?.name
      ?.replaceAll("\\'", "'")
      .replaceAll("\\\\", "\\"),
    parentId: parentMatch?.groups?.parent
      ?.replaceAll("\\'", "'")
      .replaceAll("\\\\", "\\"),
  };
};

const parseMultipartName = (
  body: Uint8Array
): { readonly name: string; readonly parentId: string } => {
  const text = new TextDecoder().decode(body);

  const match =
    /\{"name":"(?<name>[^"]+)","parents":\["(?<parent>[^"]+)"\]\}/u.exec(text);

  return {
    name: match?.groups?.name ?? "unknown.pdf",
    parentId: match?.groups?.parent ?? "unknown-parent",
  };
};

const makeMockDrive = (initialFiles: readonly DriveNode[] = []) => {
  const nodes: DriveNode[] = [...initialFiles];
  let nextId = 1;
  let uploadCount = 0;
  let folderCreateCount = 0;

  const clientLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      const url = new URL(request.url);

      if (
        request.method === "POST" &&
        url.hostname === "oauth2.googleapis.com" &&
        url.pathname === "/token"
      ) {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ access_token: "demo-access-token" })
          )
        );
      }

      if (request.method === "GET" && url.pathname === "/drive/v3/files") {
        const parsed = parseDriveQuery(url.searchParams.get("q") ?? "");

        const matches = nodes.filter(
          (node) =>
            node.name === parsed.name &&
            node.parentId === parsed.parentId &&
            (!parsed.isFolder || node.isFolder)
        );

        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({
              files: matches.map((match) => ({
                id: match.id,
                name: match.name,
              })),
            })
          )
        );
      }

      if (
        request.method === "POST" &&
        url.pathname === "/drive/v3/files" &&
        Predicate.isTagged(request.body, "Uint8Array")
      ) {
        const payload = decodeFolderBody(
          new TextDecoder().decode(request.body.body)
        );

        const id = `drive-folder-${nextId}`;

        nextId += 1;
        folderCreateCount += 1;
        nodes.push({
          id,
          isFolder: payload.mimeType === "application/vnd.google-apps.folder",
          name: payload.name,
          parentId: payload.parents.at(0) ?? "",
        });

        return Effect.succeed(
          HttpClientResponse.fromWeb(request, Response.json({ id }))
        );
      }

      if (
        request.method === "POST" &&
        url.pathname === "/upload/drive/v3/files" &&
        Predicate.isTagged(request.body, "Uint8Array")
      ) {
        const parsed = parseMultipartName(request.body.body);
        const id = `drive-file-${nextId}`;

        nextId += 1;
        uploadCount += 1;
        nodes.push({
          id,
          isFolder: false,
          name: parsed.name,
          parentId: parsed.parentId,
        });

        return Effect.succeed(
          HttpClientResponse.fromWeb(request, Response.json({ id }))
        );
      }

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response("Not found", { status: 404 })
        )
      );
    })
  );

  return {
    clientLayer,
    folderCreateCount: () => folderCreateCount,
    nodes,
    uploadCount: () => uploadCount,
  };
};

describe("Google Drive invoice mirror", () => {
  it("computes UK financial year boundaries around 6 April", () => {
    expect(ukFinancialYearOf("2026-04-05")).toBe("FY2025-26");
    expect(ukFinancialYearOf("2026-04-06")).toBe("FY2026-27");
    expect(ukFinancialYearOf("2026-12-07")).toBe("FY2026-27");
    expect(ukFinancialYearOf("2025-03-14")).toBe("FY2024-25");

    expect(driveFolderSegmentsOf("Example Ltd", "2026-04-06")).toEqual([
      "Example Ltd",
      "FY2026-27",
      "2026-04",
    ]);
  });

  it.effect(
    "uploads unarchived docs into Entity/FY/YYYY-MM folders and is idempotent on rerun",
    () =>
      Effect.gen(function* testMirrorAndRerun() {
        const sql = yield* SqliteClient;

        yield* sql.execute(
          "INSERT INTO archive_targets (id, profile_id, provider, root_ref, blocklist, created_at) VALUES (?, ?, 'drive', ?, '[]', ?)",
          [
            "place-drive-demo",
            demoProfileId,
            "root-drive-folder",
            1_740_000_000_000,
          ]
        );

        const drive = makeMockDrive();

        const first = yield* mirrorInvoicesToDrive({
          config: demoConfig,
          readObject: () => Effect.succeed(samplePdfBytes),
        }).pipe(Effect.provide(drive.clientLayer));

        expect(first).toEqual({
          alreadyOnDrive: 0,
          archived: 1,
          failed: 0,
          remaining: 0,
          skippedBlocked: 0,
        });
        expect(drive.uploadCount()).toBe(1);
        expect(drive.folderCreateCount()).toBe(3);

        const folderNames: string[] = [];

        for (const node of drive.nodes) {
          if (node.isFolder) {
            folderNames.push(node.name);
          }
        }

        expect(folderNames).toEqual(["Example Ltd", "FY2024-25", "2025-03"]);

        const rows = yield* sql.query(
          "SELECT id, archive_state, archive_target_id, archive_file_id, archive_failure_reason FROM invoice_documents WHERE id = ?",
          ["0192f0c1-0038-7d36-85ce-5ceb83cb9775"],
          ArchiveRowSchema
        );

        expect(rows.at(0)?.archive_state).toBe("archived");
        expect(rows.at(0)?.archive_target_id).toBe("place-drive-demo");
        expect(rows.at(0)?.archive_file_id).toBe("drive-file-4");
        expect(rows.at(0)?.archive_failure_reason).toBeNull();

        const second = yield* mirrorInvoicesToDrive({
          config: demoConfig,
          readObject: () => Effect.succeed(samplePdfBytes),
        }).pipe(Effect.provide(drive.clientLayer));

        expect(second).toEqual({
          alreadyOnDrive: 0,
          archived: 0,
          failed: 0,
          remaining: 0,
          skippedBlocked: 0,
        });
        expect(drive.uploadCount()).toBe(1);
      }).pipe(Effect.provide(openDemoSqliteLayer()))
  );

  it.effect(
    "adopts a pre-existing Drive file with matching hash12-filename without re-uploading",
    () =>
      Effect.gen(function* testAdoptPreExisting() {
        const sql = yield* SqliteClient;

        yield* sql.execute(
          "INSERT INTO archive_targets (id, profile_id, provider, root_ref, blocklist, created_at) VALUES (?, ?, 'drive', ?, '[]', ?)",
          [
            "place-drive-adopt",
            demoProfileId,
            "root-drive-folder",
            1_740_000_000_000,
          ]
        );

        const existingName = "555555555555-demo-design-tool-2025-03.pdf";

        const drive = makeMockDrive([
          {
            id: "f-entity",
            isFolder: true,
            name: "Example Ltd",
            parentId: "root-drive-folder",
          },
          {
            id: "f-fy",
            isFolder: true,
            name: "FY2024-25",
            parentId: "f-entity",
          },
          {
            id: "f-month",
            isFolder: true,
            name: "2025-03",
            parentId: "f-fy",
          },
          {
            id: "pre-existing-drive-file-99",
            isFolder: false,
            name: existingName,
            parentId: "f-month",
          },
        ]);

        const summary = yield* mirrorInvoicesToDrive({
          config: demoConfig,
          readObject: () => Effect.succeed(samplePdfBytes),
        }).pipe(Effect.provide(drive.clientLayer));

        expect(summary).toEqual({
          alreadyOnDrive: 1,
          archived: 0,
          failed: 0,
          remaining: 0,
          skippedBlocked: 0,
        });
        expect(drive.uploadCount()).toBe(0);

        const rows = yield* sql.query(
          "SELECT id, archive_state, archive_target_id, archive_file_id, archive_failure_reason FROM invoice_documents WHERE id = ?",
          ["0192f0c1-0038-7d36-85ce-5ceb83cb9775"],
          ArchiveRowSchema
        );

        expect(rows.at(0)?.archive_state).toBe("archived");
        expect(rows.at(0)?.archive_file_id).toBe("pre-existing-drive-file-99");
      }).pipe(Effect.provide(openDemoSqliteLayer()))
  );

  it.effect("skips files matched by the Drive archive target blocklist", () =>
    Effect.gen(function* testBlocklistSkip() {
      const sql = yield* SqliteClient;

      yield* sql.execute(
        "INSERT INTO archive_targets (id, profile_id, provider, root_ref, blocklist, created_at) VALUES (?, ?, 'drive', ?, ?, ?)",
        [
          "place-drive-blocked",
          demoProfileId,
          "root-drive-folder",
          JSON.stringify(["*.pdf"]),
          1_740_000_000_000,
        ]
      );

      const drive = makeMockDrive();

      const summary = yield* mirrorInvoicesToDrive({
        config: demoConfig,
        readObject: () => Effect.succeed(samplePdfBytes),
      }).pipe(Effect.provide(drive.clientLayer));

      expect(summary).toEqual({
        alreadyOnDrive: 0,
        archived: 0,
        failed: 0,
        remaining: 0,
        skippedBlocked: 1,
      });
      expect(drive.uploadCount()).toBe(0);
    }).pipe(Effect.provide(openDemoSqliteLayer()))
  );
});
