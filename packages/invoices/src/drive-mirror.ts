import { SqliteClient } from "@pecunia/database/sqlite-client";
import type { SqliteClientError } from "@pecunia/database/sqlite-client";
import { Clock, Effect, Option, Redacted, Result, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import {
  archiveFilenameOf,
  pathBlockedBy,
  segmentsOf,
} from "./archive-path.js";
import { BlocklistSchema, FilenameSchema, Sha256Schema } from "./model.js";

export class DriveMirrorError extends Schema.TaggedError<
  DriveMirrorError,
  { readonly brand: unique symbol }
>()("DriveMirrorError", {
  message: Schema.String,
  reason: Schema.String,
}) {}

export interface DriveOAuthConfig {
  readonly clientId: Redacted.Redacted;
  readonly clientSecret: Redacted.Redacted;
  readonly refreshToken: Redacted.Redacted;
}

export interface DriveMirrorOptions {
  readonly config: DriveOAuthConfig;
  readonly limit?: number | undefined;
  readonly profileId?: string | undefined;
  readonly readObject: (
    r2Key: string
  ) => Effect.Effect<Uint8Array | null, DriveMirrorError>;
}

export interface DriveMirrorSummary {
  readonly alreadyOnDrive: number;
  readonly archived: number;
  readonly failed: number;
  readonly remaining: number;
  readonly skippedBlocked: number;
}

const DEFAULT_LIMIT = 50;

const MAX_LIMIT = 200;

const FOLDER_MIME = "application/vnd.google-apps.folder";

const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";

const DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files";

const DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

const MULTIPART_BOUNDARY = "pecunia-drive-upload-boundary-7f3a9c";

const SEPARATORS = /[\\/]+/gu;

const CONTROL = /\p{Cc}/gu;

const SPACES = /\s+/gu;

const LEADING_DOTS = /^\.+/u;

const TRAILING_DOTS = /\.+$/u;

const DriveTargetRowSchema = Schema.Struct({
  blocklist: Schema.String,
  id: Schema.String,
  profile_id: Schema.String,
  profile_name: Schema.String,
  root_ref: Schema.String,
});

type DriveTargetRow = typeof DriveTargetRowSchema.Type;

const PendingDocumentRowSchema = Schema.Struct({
  content_type: Schema.String,
  document_date: Schema.String,
  id: Schema.String,
  original_filename: FilenameSchema,
  profile_id: Schema.String,
  r2_key: Schema.String,
  sha256: Sha256Schema,
});

type PendingDocumentRow = typeof PendingDocumentRowSchema.Type;

const CountRowSchema = Schema.Struct({
  count: Schema.Int,
});

const TokenResponseSchema = Schema.Struct({
  access_token: Schema.NonEmptyString,
});

const DriveFileListSchema = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      id: Schema.NonEmptyString,
      name: Schema.optional(Schema.String),
    })
  ),
});

const DriveCreatedFileSchema = Schema.Struct({
  id: Schema.NonEmptyString,
});

const BlocklistJsonSchema = Schema.fromJsonString(BlocklistSchema);

const decodeTokenResponse =
  HttpClientResponse.schemaBodyJson(TokenResponseSchema);

const decodeFileList = HttpClientResponse.schemaBodyJson(DriveFileListSchema);

const decodeCreatedFile = HttpClientResponse.schemaBodyJson(
  DriveCreatedFileSchema
);

const textEncoder = new TextEncoder();

const mirrorError = (reason: string, message: string): DriveMirrorError =>
  new DriveMirrorError({ message, reason });

const sqlError =
  (action: string) =>
  (cause: SqliteClientError): DriveMirrorError =>
    mirrorError(
      "StoreUnavailable",
      `Drive mirror could not ${action}: ${cause.message}`
    );

export const cleanFolderName = (name: string): string => {
  const cleaned = name
    .replaceAll(SEPARATORS, "-")
    .replaceAll(CONTROL, "-")
    .replaceAll(SPACES, " ")
    .trim()
    .replace(LEADING_DOTS, "")
    .replace(TRAILING_DOTS, "")
    .trim()
    .slice(0, 120)
    .trim();

  return cleaned.length > 0 ? cleaned : "Entity";
};

export const ukFinancialYearOf = (documentDate: string): string => {
  const [yearText = "0", monthText = "1", dayText = "1"] =
    documentDate.split("-");

  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);

  if (month > 4 || (month === 4 && day >= 6)) {
    return `FY${year}-${String((year + 1) % 100).padStart(2, "0")}`;
  }

  return `FY${year - 1}-${String(year % 100).padStart(2, "0")}`;
};

export const driveFolderSegmentsOf = (
  entityName: string,
  documentDate: string
): readonly [string, string, string] => [
  cleanFolderName(entityName),
  ukFinancialYearOf(documentDate),
  documentDate.slice(0, 7),
];

const escapeDriveQuery = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll("'", "\\'");

const buildMultipartRelatedBody = (
  metadata: {
    readonly name: string;
    readonly parents: readonly string[];
  },
  contentType: string,
  bytes: Uint8Array,
  boundary: string
): Uint8Array => {
  const preamble = textEncoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`
  );

  const epilogue = textEncoder.encode(`\r\n--${boundary}--\r\n`);

  const body = new Uint8Array(
    preamble.byteLength + bytes.byteLength + epilogue.byteLength
  );

  body.set(preamble, 0);
  body.set(bytes, preamble.byteLength);
  body.set(epilogue, preamble.byteLength + bytes.byteLength);

  return body;
};

const sendDrive = <A, E>(
  step: string,
  request: HttpClientRequest.HttpClientRequest,
  decode: (
    response: HttpClientResponse.HttpClientResponse
  ) => Effect.Effect<A, E>
): Effect.Effect<A, DriveMirrorError, HttpClient.HttpClient> =>
  Effect.gen(function* executeDriveRequest() {
    const http = yield* HttpClient.HttpClient;

    const response = yield* http
      .execute(request)
      .pipe(
        Effect.mapError(() =>
          mirrorError(
            "Unreachable",
            `Google Drive ${step} failed: network error.`
          )
        )
      );

    if (response.status < 200 || response.status > 299) {
      return yield* mirrorError(
        `HTTP${response.status}`,
        `Google Drive ${step} answered HTTP ${response.status}.`
      );
    }

    return yield* decode(response).pipe(
      Effect.mapError(() =>
        mirrorError(
          "UnexpectedBody",
          `Google Drive ${step} returned an unexpected response shape.`
        )
      )
    );
  });

const exchangeRefreshToken = (
  config: DriveOAuthConfig
): Effect.Effect<string, DriveMirrorError, HttpClient.HttpClient> =>
  Effect.gen(function* refreshDriveToken() {
    const form = new URLSearchParams({
      client_id: Redacted.value(config.clientId),
      client_secret: Redacted.value(config.clientSecret),
      grant_type: "refresh_token",
      refresh_token: Redacted.value(config.refreshToken),
    }).toString();

    const request = HttpClientRequest.post(OAUTH_TOKEN_URL).pipe(
      HttpClientRequest.setHeader("Accept", "application/json"),
      HttpClientRequest.bodyText(form, "application/x-www-form-urlencoded")
    );

    const token = yield* sendDrive(
      "token refresh",
      request,
      decodeTokenResponse
    );

    return token.access_token;
  });

const findDriveItem = (
  accessToken: string,
  query: string
): Effect.Effect<
  Option.Option<string>,
  DriveMirrorError,
  HttpClient.HttpClient
> =>
  Effect.gen(function* searchDriveItem() {
    const url = `${DRIVE_FILES_URL}?q=${encodeURIComponent(query)}&fields=${encodeURIComponent("files(id,name)")}&supportsAllDrives=true&includeItemsFromAllDrives=true`;

    const request = HttpClientRequest.get(url).pipe(
      HttpClientRequest.bearerToken(accessToken),
      HttpClientRequest.setHeader("Accept", "application/json")
    );

    const listed = yield* sendDrive("file lookup", request, decodeFileList);
    const first = listed.files.at(0);

    return first === undefined ? Option.none() : Option.some(first.id);
  });

const ensureFolder = (
  accessToken: string,
  cache: Map<string, string>,
  parentId: string,
  name: string
): Effect.Effect<string, DriveMirrorError, HttpClient.HttpClient> =>
  Effect.gen(function* ensureDriveFolder() {
    const key = `${parentId}\u0000${name}`;
    const cached = cache.get(key);

    if (cached !== undefined) {
      return cached;
    }

    const query = `mimeType = '${FOLDER_MIME}' and name = '${escapeDriveQuery(name)}' and '${escapeDriveQuery(parentId)}' in parents and trashed = false`;

    const existing = yield* findDriveItem(accessToken, query);

    if (Option.isSome(existing)) {
      cache.set(key, existing.value);

      return existing.value;
    }

    const request = HttpClientRequest.post(
      `${DRIVE_FILES_URL}?supportsAllDrives=true&fields=id`
    ).pipe(
      HttpClientRequest.bearerToken(accessToken),
      HttpClientRequest.setHeader("Accept", "application/json"),
      HttpClientRequest.bodyText(
        JSON.stringify({
          mimeType: FOLDER_MIME,
          name,
          parents: [parentId],
        }),
        "application/json"
      )
    );

    const created = yield* sendDrive(
      "folder create",
      request,
      decodeCreatedFile
    );

    cache.set(key, created.id);

    return created.id;
  });

const ensureFolderChain = (
  accessToken: string,
  cache: Map<string, string>,
  rootId: string,
  segments: readonly [string, string, string]
): Effect.Effect<string, DriveMirrorError, HttpClient.HttpClient> =>
  Effect.gen(function* walkFolders() {
    let parentId = rootId;

    for (const segment of segments) {
      parentId = yield* ensureFolder(accessToken, cache, parentId, segment);
    }

    return parentId;
  });

const uploadFileToDrive = (
  accessToken: string,
  monthFolderId: string,
  filename: string,
  contentType: string,
  bytes: Uint8Array
): Effect.Effect<string, DriveMirrorError, HttpClient.HttpClient> => {
  const safeContentType =
    contentType.trim().length > 0 ? contentType.trim() : "application/pdf";

  const body = buildMultipartRelatedBody(
    { name: filename, parents: [monthFolderId] },
    safeContentType,
    bytes,
    MULTIPART_BOUNDARY
  );

  const request = HttpClientRequest.post(
    `${DRIVE_UPLOAD_URL}?uploadType=multipart&supportsAllDrives=true&fields=id`
  ).pipe(
    HttpClientRequest.bearerToken(accessToken),
    HttpClientRequest.setHeader("Accept", "application/json"),
    HttpClientRequest.bodyUint8Array(
      body,
      `multipart/related; boundary=${MULTIPART_BOUNDARY}`
    )
  );

  return sendDrive("file upload", request, decodeCreatedFile).pipe(
    Effect.map((created) => created.id)
  );
};

const markArchived = (
  profileId: string,
  documentId: string,
  targetId: string,
  fileId: string
): Effect.Effect<void, DriveMirrorError, SqliteClient> =>
  Effect.gen(function* updateArchivedDoc() {
    const sql = yield* SqliteClient;
    const now = yield* Clock.currentTimeMillis;

    yield* sql
      .execute(
        "UPDATE invoice_documents SET archive_state = 'archived', archive_target_id = ?, archive_file_id = ?, archived_at = ?, archive_failure_reason = NULL WHERE profile_id = ? AND id = ?",
        [targetId, fileId, now, profileId, documentId]
      )
      .pipe(Effect.mapError(sqlError("mark document archived")));
  });

const markFailed = (
  profileId: string,
  documentId: string,
  reason: string
): Effect.Effect<void, DriveMirrorError, SqliteClient> =>
  Effect.gen(function* updateFailedDoc() {
    const sql = yield* SqliteClient;
    const safeReason = reason.trim().slice(0, 500) || "Drive mirror failed";

    yield* sql
      .execute(
        "UPDATE invoice_documents SET archive_state = 'failed', archive_target_id = NULL, archive_file_id = NULL, archived_at = NULL, archive_failure_reason = ? WHERE profile_id = ? AND id = ?",
        [safeReason, profileId, documentId]
      )
      .pipe(Effect.mapError(sqlError("mark document failed")));
  });

const emptyBlocklist: readonly string[] = [];

const parseBlocklist = (raw: string): Effect.Effect<readonly string[]> =>
  Schema.decodeEffect(BlocklistJsonSchema)(raw).pipe(
    Effect.orElseSucceed(() => emptyBlocklist)
  );

const clampLimit = (raw: number | undefined): number => {
  if (raw === undefined || !Number.isFinite(raw)) {
    return DEFAULT_LIMIT;
  }

  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(raw)));
};

const loadDriveTargets = (
  profileId: string | undefined
): Effect.Effect<readonly DriveTargetRow[], DriveMirrorError, SqliteClient> =>
  Effect.gen(function* queryTargets() {
    const sql = yield* SqliteClient;

    if (profileId !== undefined) {
      return yield* sql
        .query(
          "SELECT t.id, t.profile_id, t.root_ref, t.blocklist, p.name AS profile_name FROM archive_targets t INNER JOIN profiles p ON p.id = t.profile_id WHERE t.provider = 'drive' AND t.profile_id = ? ORDER BY t.profile_id ASC, t.id ASC",
          [profileId],
          DriveTargetRowSchema
        )
        .pipe(Effect.mapError(sqlError("read Drive archive targets")));
    }

    return yield* sql
      .query(
        "SELECT t.id, t.profile_id, t.root_ref, t.blocklist, p.name AS profile_name FROM archive_targets t INNER JOIN profiles p ON p.id = t.profile_id WHERE t.provider = 'drive' ORDER BY t.profile_id ASC, t.id ASC",
        [],
        DriveTargetRowSchema
      )
      .pipe(Effect.mapError(sqlError("read Drive archive targets")));
  });

interface TargetBatch {
  readonly blocklist: readonly string[];
  readonly docs: readonly PendingDocumentRow[];
  readonly pendingCount: number;
  readonly target: DriveTargetRow;
}

const loadTargetBatches = (
  targets: readonly DriveTargetRow[],
  limit: number
): Effect.Effect<readonly TargetBatch[], DriveMirrorError, SqliteClient> =>
  Effect.gen(function* queryBatches() {
    const sql = yield* SqliteClient;
    const batches: TargetBatch[] = [];
    let budget = limit;

    for (const target of targets) {
      const countRows = yield* sql
        .query(
          "SELECT COUNT(*) AS count FROM invoice_documents WHERE profile_id = ? AND archive_state IN ('unarchived', 'failed')",
          [target.profile_id],
          CountRowSchema
        )
        .pipe(Effect.mapError(sqlError("count pending invoice documents")));

      const pendingCount = countRows.at(0)?.count ?? 0;

      const docs =
        pendingCount > 0 && budget > 0
          ? yield* sql
              .query(
                "SELECT id, profile_id, document_date, original_filename, content_type, sha256, r2_key FROM invoice_documents WHERE profile_id = ? AND archive_state IN ('unarchived', 'failed') ORDER BY document_date DESC, id ASC LIMIT ?",
                [target.profile_id, budget],
                PendingDocumentRowSchema
              )
              .pipe(Effect.mapError(sqlError("read pending invoice documents")))
          : [];

      budget = Math.max(0, budget - docs.length);

      batches.push({
        blocklist: yield* parseBlocklist(target.blocklist),
        docs,
        pendingCount,
        target,
      });
    }

    return batches;
  });

type MirrorOutcome =
  | "alreadyOnDrive"
  | "archived"
  | "failed"
  | "skippedBlocked";

const mirrorSingleDocument = (
  accessToken: string,
  folderCache: Map<string, string>,
  target: DriveTargetRow,
  blocklist: readonly string[],
  doc: PendingDocumentRow,
  readObject: DriveMirrorOptions["readObject"]
): Effect.Effect<
  MirrorOutcome,
  DriveMirrorError,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* processOneDocument() {
    const segments = driveFolderSegmentsOf(
      target.profile_name,
      doc.document_date
    );

    const filename = archiveFilenameOf({
      originalFilename: doc.original_filename,
      sha256: doc.sha256,
    });

    const fullPath = [
      ...segmentsOf(target.root_ref),
      ...segments,
      filename,
    ].join("/");

    if (Option.isSome(pathBlockedBy(fullPath, blocklist))) {
      return "skippedBlocked";
    }

    const folderResult = yield* ensureFolderChain(
      accessToken,
      folderCache,
      target.root_ref.trim(),
      segments
    ).pipe(Effect.result);

    if (Result.isFailure(folderResult)) {
      yield* markFailed(doc.profile_id, doc.id, folderResult.failure.reason);

      return "failed";
    }

    const monthFolderId = folderResult.success;

    const existingQuery = `name = '${escapeDriveQuery(filename)}' and '${escapeDriveQuery(monthFolderId)}' in parents and trashed = false`;

    const existingResult = yield* findDriveItem(
      accessToken,
      existingQuery
    ).pipe(Effect.result);

    if (Result.isFailure(existingResult)) {
      yield* markFailed(doc.profile_id, doc.id, existingResult.failure.reason);

      return "failed";
    }

    if (Option.isSome(existingResult.success)) {
      yield* markArchived(
        doc.profile_id,
        doc.id,
        target.id,
        existingResult.success.value
      );

      return "alreadyOnDrive";
    }

    const bytesResult = yield* readObject(doc.r2_key).pipe(Effect.result);

    if (Result.isFailure(bytesResult)) {
      yield* markFailed(doc.profile_id, doc.id, bytesResult.failure.reason);

      return "failed";
    }

    if (bytesResult.success === null) {
      yield* markFailed(doc.profile_id, doc.id, "Object missing from R2");

      return "failed";
    }

    const uploadResult = yield* uploadFileToDrive(
      accessToken,
      monthFolderId,
      filename,
      doc.content_type,
      bytesResult.success
    ).pipe(Effect.result);

    if (Result.isFailure(uploadResult)) {
      yield* markFailed(doc.profile_id, doc.id, uploadResult.failure.reason);

      return "failed";
    }

    yield* markArchived(
      doc.profile_id,
      doc.id,
      target.id,
      uploadResult.success
    );

    return "archived";
  });

export const mirrorInvoicesToDrive = (
  options: DriveMirrorOptions
): Effect.Effect<
  DriveMirrorSummary,
  DriveMirrorError,
  HttpClient.HttpClient | SqliteClient
> =>
  Effect.gen(function* runDriveMirror() {
    const limit = clampLimit(options.limit);
    const targets = yield* loadDriveTargets(options.profileId);

    if (targets.length === 0) {
      return {
        alreadyOnDrive: 0,
        archived: 0,
        failed: 0,
        remaining: 0,
        skippedBlocked: 0,
      };
    }

    const batches = yield* loadTargetBatches(targets, limit);

    let totalPending = 0;
    let totalBatch = 0;

    for (const batch of batches) {
      totalPending += batch.pendingCount;
      totalBatch += batch.docs.length;
    }

    if (totalBatch === 0) {
      return {
        alreadyOnDrive: 0,
        archived: 0,
        failed: 0,
        remaining: Math.max(0, totalPending - totalBatch),
        skippedBlocked: 0,
      };
    }

    const accessToken = yield* exchangeRefreshToken(options.config);
    const folderCache = new Map<string, string>();

    let alreadyOnDrive = 0;
    let archived = 0;
    let failed = 0;
    let skippedBlocked = 0;

    for (const batch of batches) {
      for (const doc of batch.docs) {
        const outcome = yield* mirrorSingleDocument(
          accessToken,
          folderCache,
          batch.target,
          batch.blocklist,
          doc,
          options.readObject
        );

        if (outcome === "archived") {
          archived += 1;
        } else if (outcome === "alreadyOnDrive") {
          alreadyOnDrive += 1;
        } else if (outcome === "skippedBlocked") {
          skippedBlocked += 1;
        } else {
          failed += 1;
        }
      }
    }

    return {
      alreadyOnDrive,
      archived,
      failed,
      remaining: Math.max(0, totalPending - totalBatch),
      skippedBlocked,
    };
  });
