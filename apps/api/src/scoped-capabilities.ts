import {
  CurrentPerson,
  MembershipDirectory,
  MembershipGrantSchema,
} from "@pecunia/access";
import type { Person } from "@pecunia/access";
import { ImportLedger, runImportMachine } from "@pecunia/bank-import";
import { implement } from "@pecunia/capability/implement";
import {
  ImportAccountNotFound,
  importBankFileContract,
  listImportTargetsContract,
} from "@pecunia/core/bank-import";
import {
  createProfileContract,
  readSetupContract,
  saveSettingsContract,
  SettingsUnavailable,
  UnknownProfile,
} from "@pecunia/core/settings";
import type { Setup } from "@pecunia/core/settings";
import { SettingsStore } from "@pecunia/settings";
import { Effect, Schema } from "effect";

const membershipOf = (person: Person, profileId: string) =>
  person.memberships.find((membership) => membership.profileId === profileId);

const canReadProfile = (person: Person, profileId: string): boolean =>
  membershipOf(person, profileId) !== undefined;

const canWriteProfile = (person: Person, profileId: string): boolean =>
  membershipOf(person, profileId)?.role === "owner";

const ownsAnyProfile = (person: Person): boolean =>
  person.memberships.some((membership) => membership.role === "owner");

const createProfileUnavailable = <Cause>(cause: Cause) =>
  new SettingsUnavailable({ cause, operation: "createProfile" });

const grantCreatorOwnership = (person: Person, profileId: string) =>
  Effect.gen(function* grantCreator() {
    const directory = yield* MembershipDirectory;

    const grant = yield* Schema.decodeEffect(MembershipGrantSchema)({
      email: person.email,
      profileId,
      role: "owner",
    });

    return yield* directory.grant(grant);
  });

const visibleSetupOf = (person: Person, setup: Setup): Setup => {
  const profiles = setup.profiles.filter((profile) =>
    canReadProfile(person, profile.id)
  );

  const { setting } = setup;

  if (setting === null || !canReadProfile(person, setting.primaryProfileId)) {
    return { profiles, setting: null };
  }

  return { profiles, setting };
};

export const readSetup = implement(readSetupContract, () =>
  Effect.gen(function* readMemberSetup() {
    const person = yield* CurrentPerson;

    const setup = yield* SettingsStore.use((store) => store.readSetup());

    return visibleSetupOf(person, setup);
  })
);

export const saveSettings = implement(saveSettingsContract, (settings) =>
  Effect.gen(function* saveOwnerSettings() {
    const person = yield* CurrentPerson;

    if (!canWriteProfile(person, settings.primaryProfileId)) {
      return yield* new UnknownProfile({
        profileId: settings.primaryProfileId,
      });
    }

    return yield* SettingsStore.use((store) => store.saveSetting(settings));
  })
);

export const createProfile = implement(createProfileContract, (profile) =>
  Effect.gen(function* createOwnerProfile() {
    const person = yield* CurrentPerson;
    const directory = yield* MembershipDirectory;

    const members = yield* directory
      .countMembers()
      .pipe(Effect.mapError(createProfileUnavailable));

    if (members === 0) {
      return yield* SettingsStore.use((store) => store.createProfile(profile));
    }

    if (!ownsAnyProfile(person)) {
      return yield* createProfileUnavailable(
        "Only an owner of a profile can create another profile"
      );
    }

    const created = yield* SettingsStore.use((store) =>
      store.createProfile(profile)
    );

    yield* grantCreatorOwnership(person, created.id).pipe(
      Effect.mapError(createProfileUnavailable)
    );

    return created;
  })
);

export const listImportTargets = implement(
  listImportTargetsContract,
  ({ profileId }) =>
    Effect.gen(function* listMemberImportTargets() {
      const person = yield* CurrentPerson;

      if (!canReadProfile(person, profileId)) {
        return [];
      }

      return yield* ImportLedger.use((ledger) => ledger.listTargets(profileId));
    })
);

export const importBankFile = implement(importBankFileContract, (input) =>
  Effect.gen(function* importOwnerBankFile() {
    const person = yield* CurrentPerson;

    if (!canWriteProfile(person, input.profileId)) {
      return yield* new ImportAccountNotFound({
        accountId: input.accountId,
        profileId: input.profileId,
      });
    }

    return yield* runImportMachine(input);
  })
);

export const scopedSettingsCapabilities = [
  readSetup,
  saveSettings,
  createProfile,
] as const;

export const scopedBankImportCapabilities = [
  listImportTargets,
  importBankFile,
] as const;
