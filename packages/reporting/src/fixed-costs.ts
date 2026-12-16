import type { Category, Transaction } from "@pecunia/core/model";
import { Effect, Option } from "effect";

import type { CategoryTree } from "./categories.js";
import { categorisedIdOf, effectiveSpendingTypeOf } from "./categories.js";
import { monthOfDate } from "./date.js";
import type { ReportOverflow } from "./errors.js";
import { overflowOf } from "./errors.js";
import type { Flow } from "./flows.js";
import { flowsIn, spendFlows } from "./flows.js";
import type {
  Bound,
  CategoryReference,
  CurrencyCode,
  DateOnly,
  FixedCostCategory,
  FixedCostsReport,
  FixedCostVendor,
  RecurringCharge,
  SpendBucket,
  YearMonth,
} from "./model.js";
import { CategoryReferenceSchema } from "./model.js";
import { compareText, minorOrOverflow, sumOf } from "./money.js";
import type { Share } from "./shares.js";
import { allocateShares } from "./shares.js";
import type { SpendVendorMonth } from "./source.js";
import type {
  CompiledMerchantAliases,
  MerchantAliasRule,
} from "./vendor-canonical.js";
import {
  canonicalVendorName,
  compileMerchantAliases,
  resolveCompiledAliasPayeeId,
} from "./vendor-canonical.js";

export const UNKNOWN_VENDOR = "Unknown vendor";

const UNCATEGORISED_KEY = "uncategorised";

const UNCATEGORISED_BUCKET: SpendBucket = "uncategorised";

export interface FixedCostsInput {
  readonly allFlows: readonly Flow[];
  readonly bound: Bound;
  readonly currency: CurrencyCode;
  readonly merchantAliases?: readonly MerchantAliasRule[];
  readonly payees: ReadonlyMap<string, string>;
  readonly recurringCharges: readonly RecurringCharge[];
  readonly recurringVendorKeys?: ReadonlySet<string>;
  readonly today: DateOnly;
  readonly tree: CategoryTree;
}

interface VendorBucket {
  readonly key: string;
  readonly minor: bigint;
  readonly text: string;
  readonly transactionCount: number;
}

interface CategoryBucket {
  readonly category: CategoryReference;
  readonly key: string;
  readonly minor: bigint;
  readonly spendBucket: SpendBucket;
  readonly text: string;
  readonly transactionCount: number;
  readonly vendors: readonly VendorBucket[];
}

interface VendorFields {
  readonly description: string;
  readonly merchant: string;
  readonly payeeId: Option.Option<string>;
}

interface VendorSighting {
  readonly fields: VendorFields;
  readonly month: YearMonth;
}

type FieldsNamer = (fields: VendorFields) => string;

type VendorNamer = (transaction: Transaction) => string;

const fieldsOf = (transaction: Transaction): VendorFields => ({
  description: transaction.raw.description,
  merchant: transaction.raw.merchant,
  payeeId: transaction.payeeId,
});

const merchantTextOf = (fields: VendorFields): string =>
  fields.merchant.trim() === "" ? fields.description : fields.merchant;

const payeeNameOf = (
  payees: ReadonlyMap<string, string>,
  payeeId: string | undefined
): string => (payeeId === undefined ? "" : (payees.get(payeeId) ?? "").trim());

const unpaidNameOf = (
  fields: VendorFields,
  payees: ReadonlyMap<string, string>,
  compiled: CompiledMerchantAliases
): string => {
  const aliasName = payeeNameOf(
    payees,
    resolveCompiledAliasPayeeId(fields.merchant, fields.description, compiled)
  );

  if (aliasName.length > 0) {
    return aliasName;
  }

  const vendor = canonicalVendorName(merchantTextOf(fields));

  return vendor.length === 0 ? UNKNOWN_VENDOR : vendor;
};

const makeFieldsNamer = (
  payees: ReadonlyMap<string, string>,
  aliases: readonly MerchantAliasRule[]
): FieldsNamer => {
  const compiled = compileMerchantAliases(aliases);
  const names = new Map<string, string>();

  return (fields) => {
    const payeeName = payeeNameOf(
      payees,
      Option.getOrUndefined(fields.payeeId)
    );

    if (payeeName.length > 0) {
      return payeeName;
    }

    const key = `${fields.merchant}\0${fields.description}`;
    const known = names.get(key);

    if (known !== undefined) {
      return known;
    }

    const name = unpaidNameOf(fields, payees, compiled);

    names.set(key, name);

    return name;
  };
};

const transactionNamerOf =
  (nameOf: FieldsNamer): VendorNamer =>
  (transaction) =>
    nameOf(fieldsOf(transaction));

const makeVendorNamer = (
  payees: ReadonlyMap<string, string>,
  aliases: readonly MerchantAliasRule[]
): VendorNamer => transactionNamerOf(makeFieldsNamer(payees, aliases));

export const vendorNameOf = (
  transaction: Transaction,
  payees: ReadonlyMap<string, string>,
  aliases: readonly MerchantAliasRule[] = []
): string => makeVendorNamer(payees, aliases)(transaction);

const vendorKeyOf = (name: string): string => name.toLowerCase();

const isActiveCharge = (charge: RecurringCharge): boolean =>
  charge.status === "confirmed" || charge.status === "detected";

const spendSightingsOf = (flows: readonly Flow[]): readonly VendorSighting[] =>
  spendFlows(flows).map((flow) => ({
    fields: fieldsOf(flow.transaction),
    month: monthOfDate(flow.transaction.valueDate),
  }));

const vendorMonthSightingOf = (
  vendorMonth: SpendVendorMonth
): VendorSighting => ({
  fields: {
    description: vendorMonth.rawDescription,
    merchant: vendorMonth.rawMerchant,
    payeeId: vendorMonth.payeeId,
  },
  month: vendorMonth.month,
});

const recurringKeysWith = (
  sightings: readonly VendorSighting[],
  charges: readonly RecurringCharge[],
  nameOf: FieldsNamer
): ReadonlySet<string> => {
  const months = new Map<string, Set<YearMonth>>();

  for (const sighting of sightings) {
    const key = vendorKeyOf(nameOf(sighting.fields));
    const held = months.get(key) ?? new Set<YearMonth>();

    held.add(sighting.month);
    months.set(key, held);
  }

  const keys = new Set<string>();

  for (const [key, held] of months) {
    if (held.size >= 2) {
      keys.add(key);
    }
  }

  for (const charge of charges) {
    const name = (charge.payeeName ?? "").trim();

    if (isActiveCharge(charge) && name.length > 0) {
      keys.add(vendorKeyOf(name));
    }
  }

  return keys;
};

export const recurringVendorKeysOf = (
  allFlows: readonly Flow[],
  payees: ReadonlyMap<string, string>,
  charges: readonly RecurringCharge[],
  aliases: readonly MerchantAliasRule[] = []
): ReadonlySet<string> =>
  recurringKeysWith(
    spendSightingsOf(allFlows),
    charges,
    makeFieldsNamer(payees, aliases)
  );

export const recurringVendorKeysFromMonths = (
  vendorMonths: readonly SpendVendorMonth[],
  payees: ReadonlyMap<string, string>,
  charges: readonly RecurringCharge[],
  aliases: readonly MerchantAliasRule[] = []
): ReadonlySet<string> =>
  recurringKeysWith(
    vendorMonths.map(vendorMonthSightingOf),
    charges,
    makeFieldsNamer(payees, aliases)
  );

const rootOf = (tree: CategoryTree, flow: Flow): Option.Option<Category> => {
  let current = categorisedIdOf(flow.transaction.categorization).pipe(
    Option.flatMap((categoryId) =>
      Option.fromNullishOr(tree.byId.get(categoryId))
    )
  );

  for (let depth = 0; depth <= tree.byId.size; depth += 1) {
    if (Option.isNone(current)) {
      return current;
    }

    const parent = current.value.parentId.pipe(
      Option.flatMap((parentId) =>
        Option.fromNullishOr(tree.byId.get(parentId))
      )
    );

    if (Option.isNone(parent)) {
      return current;
    }

    current = parent;
  }

  return current;
};

const bySpendThenText = (
  left: { readonly minor: bigint; readonly text: string },
  right: { readonly minor: bigint; readonly text: string }
): number => {
  if (left.minor !== right.minor) {
    return left.minor > right.minor ? -1 : 1;
  }

  return compareText(left.text, right.text);
};

const minorOfFlows = (flows: readonly Flow[]): bigint =>
  sumOf(flows.map((flow) => BigInt(flow.amount.minor)));

const displayNameOf = (names: readonly string[]): string => {
  const counts = new Map<string, number>();

  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }

  let best = UNKNOWN_VENDOR;
  let bestCount = 0;

  for (const [name, count] of counts) {
    if (count > bestCount || (count === bestCount && name < best)) {
      best = name;
      bestCount = count;
    }
  }

  return best;
};

const groupBy = <Key>(
  flows: readonly Flow[],
  keyOf: (flow: Flow) => Key
): ReadonlyMap<Key, readonly Flow[]> => {
  const groups = new Map<Key, Flow[]>();

  for (const flow of flows) {
    const key = keyOf(flow);
    const group = groups.get(key) ?? [];

    group.push(flow);
    groups.set(key, group);
  }

  return groups;
};

const vendorBucketsOf = (
  flows: readonly Flow[],
  nameOf: VendorNamer
): readonly VendorBucket[] =>
  [
    ...groupBy(flows, (flow) =>
      vendorKeyOf(nameOf(flow.transaction))
    ).entries(),
  ].map(([key, vendorFlows]) => ({
    key,
    minor: minorOfFlows(vendorFlows),
    text: displayNameOf(vendorFlows.map((flow) => nameOf(flow.transaction))),
    transactionCount: vendorFlows.length,
  }));

const rootKeyOf = (root: Option.Option<Category>): string =>
  Option.match(root, {
    onNone: () => UNCATEGORISED_KEY,
    onSome: (category) => category.id,
  });

interface BucketGroup {
  readonly root: Option.Option<Category>;
  readonly spendBucket: SpendBucket;
}

const UNCATEGORISED_GROUP: BucketGroup = {
  root: Option.none(),
  spendBucket: UNCATEGORISED_BUCKET,
};

const naturalBucketOf = (root: Option.Option<Category>): SpendBucket =>
  Option.match(root, {
    onNone: () => UNCATEGORISED_BUCKET,
    onSome: (category) => category.spendingType,
  });

const categoryBucketOf = (
  group: BucketGroup,
  key: string,
  flows: readonly Flow[],
  nameOf: VendorNamer
): CategoryBucket => {
  const totals = {
    key,
    minor: minorOfFlows(flows),
    spendBucket: group.spendBucket,
    transactionCount: flows.length,
    vendors: vendorBucketsOf(flows, nameOf).toSorted(bySpendThenText),
  };

  return Option.match(group.root, {
    onNone: () => ({
      ...totals,
      category: CategoryReferenceSchema.cases.Uncategorised.make({}),
      text: "Uncategorised",
    }),
    onSome: (category) => ({
      ...totals,
      category: CategoryReferenceSchema.cases.Categorised.make({
        categoryId: category.id,
        name: category.name,
      }),
      text: category.name,
    }),
  });
};

const bucketsOf = (
  flows: readonly Flow[],
  tree: CategoryTree,
  nameOf: VendorNamer
): readonly CategoryBucket[] => {
  const groups = new Map<string, BucketGroup>();

  const flowGroups = groupBy(flows, (flow) => {
    const root = rootOf(tree, flow);
    const natural = naturalBucketOf(root);
    const spendBucket = effectiveSpendingTypeOf(flow.transaction, tree.byId);
    const rootKey = rootKeyOf(root);
    const key = spendBucket === natural ? rootKey : `${rootKey}:${spendBucket}`;

    groups.set(key, { root, spendBucket });

    return key;
  });

  return [...flowGroups.entries()].map(([key, groupFlows]) =>
    categoryBucketOf(
      groups.get(key) ?? UNCATEGORISED_GROUP,
      key,
      groupFlows,
      nameOf
    )
  );
};

const sharesOf = (
  targets: readonly { readonly key: string; readonly minor: bigint }[]
): Effect.Effect<ReadonlyMap<string, Share>, ReportOverflow> =>
  Effect.gen(function* fixedCostShares() {
    const converted = yield* Effect.forEach([...targets], (target) =>
      Effect.map(
        minorOrOverflow(target.minor, `the share of ${target.key}`),
        (minor) => ({ key: target.key, minor })
      )
    );

    const shares = yield* allocateShares(converted);

    return new Map(shares.map((share) => [share.key, share]));
  });

const shareFor = (
  shares: ReadonlyMap<string, Share>,
  key: string
): Effect.Effect<Share, ReportOverflow> =>
  Effect.fromOption(Option.fromNullishOr(shares.get(key)), () =>
    overflowOf(`the share of ${key}`)
  );

const vendorRowsOf = (
  bucket: CategoryBucket,
  recurring: ReadonlySet<string>
): Effect.Effect<readonly FixedCostVendor[], ReportOverflow> =>
  Effect.gen(function* fixedCostVendors() {
    const shares = yield* sharesOf(bucket.vendors);

    return yield* Effect.forEach([...bucket.vendors], (vendor) =>
      Effect.gen(function* fixedCostVendor() {
        const share = yield* shareFor(shares, vendor.key);

        return {
          recurring: recurring.has(vendor.key),
          shareBasisPoints: share.shareBasisPoints,
          spendMinor: yield* minorOrOverflow(
            vendor.minor,
            `spend at ${vendor.text}`
          ),
          transactionCount: vendor.transactionCount,
          vendor: vendor.text,
        };
      })
    );
  });

export const fixedCostsOf = (
  input: FixedCostsInput
): Effect.Effect<FixedCostsReport, ReportOverflow> =>
  Effect.gen(function* fixedCosts() {
    const periodFlows = spendFlows(flowsIn(input.allFlows, input.bound));

    const fieldsNamer = makeFieldsNamer(
      input.payees,
      input.merchantAliases ?? []
    );

    const nameOf = transactionNamerOf(fieldsNamer);

    const recurring =
      input.recurringVendorKeys ??
      recurringKeysWith(
        spendSightingsOf(input.allFlows),
        input.recurringCharges,
        fieldsNamer
      );

    const ordered = bucketsOf(periodFlows, input.tree, nameOf).toSorted(
      bySpendThenText
    );

    const shares = yield* sharesOf(ordered);

    const categories: readonly FixedCostCategory[] = yield* Effect.forEach(
      [...ordered],
      (bucket) =>
        Effect.gen(function* fixedCostCategory() {
          const share = yield* shareFor(shares, bucket.key);

          return {
            category: bucket.category,
            shareBasisPoints: share.shareBasisPoints,
            spendBucket: bucket.spendBucket,
            spendMinor: yield* minorOrOverflow(
              bucket.minor,
              `spend in ${bucket.text}`
            ),
            transactionCount: bucket.transactionCount,
            vendors: yield* vendorRowsOf(bucket, recurring),
          };
        })
    );

    const vendorKeys = new Set(
      ordered.flatMap((bucket) => bucket.vendors.map((vendor) => vendor.key))
    );

    return {
      bound: input.bound,
      categories,
      currency: input.currency,
      spendMinor: yield* minorOrOverflow(
        minorOfFlows(periodFlows),
        "fixed-cost spend"
      ),
      today: input.today,
      transactionCount: periodFlows.length,
      vendorCount: vendorKeys.size,
    };
  });
