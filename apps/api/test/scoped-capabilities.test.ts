import { describe, expect, it } from "@effect/vitest";
import { CurrentPerson, PersonSchema } from "@pecunia/access";
import type { Person } from "@pecunia/access";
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

const viewer = Schema.decodeSync(PersonSchema)({
  email: "finance@example.com",
  memberships: [{ profileId: sharedProfileId, role: "viewer" }],
  personId: "person-viewer",
});

const demoBookAs = (person: Person) =>
  Layer.mergeAll(
    d1SettingsLayer,
    d1ImportLedgerLayer,
    Digest.layerWebCrypto.pipe(
      Layer.provide(WebCrypto.layer(globalThis.crypto))
    ),
    Layer.succeed(CurrentPerson, person)
  ).pipe(Layer.provideMerge(openDemoSqliteLayer()));

const writeInputs = Effect.gen(function* decodeWriteInputs() {
  const profileId = yield* Schema.decodeEffect(ProfileIdSchema)(
    sharedProfileId
  );

  const accountId = yield* Schema.decodeEffect(ProviderAccountIdSchema)(
    demoBankAccountId
  );

  const settings = yield* Schema.decodeEffect(SettingsSaveSchema)({
    baseCurrency: "EUR",
    locale: "en-GB",
    primaryProfileId: sharedProfileId,
    timezone: "Europe/London",
  });

  const newProfile = yield* Schema.decodeEffect(NewProfileSchema)({
    baseCurrency: "EUR",
    kind: "business",
    name: "Example Ltd",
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
});
