import { describe, expect, it } from "@effect/vitest";
import {
  CurrentPerson,
  MembershipDirectory,
  PersonSchema,
} from "@pecunia/access";
import type { Person } from "@pecunia/access";
import { d1MembershipLayer } from "@pecunia/access/d1";
import { d1ImportLedgerLayer } from "@pecunia/bank-import/d1";
import {
  ImportAccountNotFound,
  ProviderAccountIdSchema,
} from "@pecunia/core/bank-import";
import {
  NewProfileSchema,
  ProfileIdSchema,
  SettingsSaveSchema,
  SettingsUnavailable,
  UnknownProfile,
} from "@pecunia/core/settings";
import { openDemoSqliteLayer } from "@pecunia/database/node-sqlite";
import { d1SettingsLayer } from "@pecunia/settings/d1";
import { Effect, Layer, Schema } from "effect";
import { Digest, WebCrypto } from "effect/crypto";

import {
  createProfile,
  importBankFile,
  listImportTargets,
  readSetup,
  saveSettings,
} from "../src/scoped-capabilities.js";

const sharedProfileId = "0192f0c1-0001-702d-8484-48490b729601";

const demoBankAccountId = "0192f0c1-0006-7b7b-8ffd-ffde623dd8df";

const outsider = Schema.decodeSync(PersonSchema)({
  email: "outsider@example.com",
  memberships: [],
  personId: "person-outsider",
});

const owner = Schema.decodeSync(PersonSchema)({
  email: "demo@example.com",
  memberships: [{ profileId: sharedProfileId, role: "owner" }],
  personId: "person-owner",
});

const viewer = Schema.decodeSync(PersonSchema)({
  email: "finance@example.com",
  memberships: [{ profileId: sharedProfileId, role: "viewer" }],
  personId: "person-viewer",
});

const demoBookAs = (person: Person) =>
  Layer.mergeAll(
    d1SettingsLayer,
    d1ImportLedgerLayer,
    d1MembershipLayer,
    Digest.layerWebCrypto.pipe(
      Layer.provide(WebCrypto.layer(globalThis.crypto))
    ),
    Layer.succeed(CurrentPerson, person)
  ).pipe(Layer.provideMerge(openDemoSqliteLayer()));

const decodeProfileId = Schema.decodeEffect(ProfileIdSchema);

const decodeAccountId = Schema.decodeEffect(ProviderAccountIdSchema);

const writeInputs = Effect.gen(function* decodeWriteInputs() {
  const profileId = yield* decodeProfileId(sharedProfileId);

  const accountId = yield* decodeAccountId(demoBankAccountId);

  const settings = yield* Schema.decodeEffect(SettingsSaveSchema)({
    baseCurrency: "EUR",
    locale: "en-GB",
    primaryProfileId: sharedProfileId,
    timezone: "Europe/London",
  });

  const newProfile = yield* Schema.decodeEffect(NewProfileSchema)({
    baseCurrency: "EUR",
    kind: "business",
    name: "Example Studio",
  });

  return {
    bankFile: {
      accountId,
      content: [
        "date,description,amount_minor,currency,reference",
        "2025-11-18,Demo Stationery,-1950,EUR,INV-101",
      ].join("\n"),
      fileName: "outsider.csv",
      profileId,
    },
    newProfile,
    profileId,
    settings,
  };
});

describe("profile scoping on the settings and bank-import capabilities", () => {
  it.effect(
    "shows a signed-in stranger no profiles and refuses every write, so Access alone never grants a book",
    () =>
      Effect.gen(function* strangerSeesNothing() {
        const inputs = yield* writeInputs;

        const setup = yield* readSetup.handler({});

        expect(setup.profiles).toEqual([]);
        expect(setup.setting).toBeNull();

        const targets = yield* listImportTargets.handler({
          profileId: inputs.profileId,
        });

        expect(targets).toEqual([]);

        const saveRefusal = yield* Effect.flip(
          saveSettings.handler(inputs.settings)
        );

        expect(saveRefusal).toBeInstanceOf(UnknownProfile);

        const createRefusal = yield* Effect.flip(
          createProfile.handler(inputs.newProfile)
        );

        expect(createRefusal).toBeInstanceOf(SettingsUnavailable);

        const importRefusal = yield* Effect.flip(
          importBankFile.handler(inputs.bankFile)
        );

        expect(importRefusal).toBeInstanceOf(ImportAccountNotFound);
      }).pipe(Effect.provide(demoBookAs(outsider)))
  );

  it.effect(
    "lets a viewer read the shared profile but not change settings or import into it",
    () =>
      Effect.gen(function* viewerReadsOnly() {
        const inputs = yield* writeInputs;

        const setup = yield* readSetup.handler({});

        expect(setup.profiles.map((profile) => profile.id)).toEqual([
          sharedProfileId,
        ]);

        const targets = yield* listImportTargets.handler({
          profileId: inputs.profileId,
        });

        expect(targets.length).toBeGreaterThan(0);

        const saveRefusal = yield* Effect.flip(
          saveSettings.handler(inputs.settings)
        );

        expect(saveRefusal).toBeInstanceOf(UnknownProfile);

        const importRefusal = yield* Effect.flip(
          importBankFile.handler(inputs.bankFile)
        );

        expect(importRefusal).toBeInstanceOf(ImportAccountNotFound);
      }).pipe(Effect.provide(demoBookAs(viewer)))
  );

  it.effect(
    "records the creator as owner of a new profile, so it stays in their list",
    () =>
      Effect.gen(function* ownerKeepsNewProfile() {
        const inputs = yield* writeInputs;

        const created = yield* createProfile.handler(inputs.newProfile);

        const directory = yield* MembershipDirectory;
        const members = yield* directory.findByEmail(owner.email);

        expect(
          members.map((member) => `${member.role}:${member.profileId}`)
        ).toContain(`owner:${created.id}`);
      }).pipe(Effect.provide(demoBookAs(owner)))
  );
});
