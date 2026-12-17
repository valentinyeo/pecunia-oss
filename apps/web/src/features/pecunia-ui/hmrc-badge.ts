import type { Html } from "@effect/ui/html";
import type { CategoryItem } from "@pecunia/bank-lines/model";
import type { CategoryReference } from "@pecunia/reporting";
import { Predicate } from "effect";
import { AsyncResult } from "effect/reactivity";

import type { HmrcAllowability, HmrcProfile, HmrcProfileKind } from "./hmrc.js";
import { hmrcClassificationOf, hmrcProfileKindOf } from "./hmrc.js";
import { pecuniaUiStyles, sx } from "./styles.js";

export type HmrcBucket =
  | "business"
  | "excluded"
  | "income"
  | "mixed"
  | "non_business";

export interface HmrcVerdict {
  readonly badgeLabel: string;
  readonly box: string;
  readonly bucket: HmrcBucket;
  readonly effectiveSpending: "business" | "mixed" | "personal" | null;
  readonly note: string;
  readonly overridden: boolean;
}

export interface HmrcVerdictInput {
  readonly categoryName: string | null;
  readonly direction?: "in" | "neutral" | "out" | undefined;
  readonly overridden?: boolean;
  readonly profileKind: HmrcProfileKind | null;
  readonly spendingType: "business" | "mixed" | "personal" | null;
}

interface HmrcVerdictMeta {
  readonly badgeLabel: string;
  readonly bucket: HmrcBucket;
}

const verdictMetaOf = (
  allowability: HmrcAllowability,
  box: string,
  profileKind: HmrcProfileKind | null
): HmrcVerdictMeta => {
  if (allowability === "Personal / Drawings") {
    return { badgeLabel: "Not HMRC · Private", bucket: "non_business" };
  }

  if (allowability === "Disallowable") {
    return { badgeLabel: "Not HMRC · Disallowable", bucket: "non_business" };
  }

  if (allowability === "Capital / CGT") {
    return { badgeLabel: "Not HMRC · Capital", bucket: "non_business" };
  }

  if (allowability === "Not an expense") {
    return { badgeLabel: "Not HMRC · Drawings", bucket: "non_business" };
  }

  if (allowability === "Mixed") {
    return { badgeLabel: "HMRC partial", bucket: "mixed" };
  }

  if (allowability === "Capital allowance") {
    return { badgeLabel: "HMRC · Capital", bucket: "business" };
  }

  if (allowability === "Allowable") {
    return {
      badgeLabel: profileKind === "company" ? "HMRC · CT600" : "HMRC · SA103",
      bucket: "business",
    };
  }

  return {
    badgeLabel:
      box === "Uncategorised" ? "HMRC? · Uncategorised" : "Not HMRC · Excluded",
    bucket: "excluded",
  };
};

export const hmrcVerdictOf = ({
  categoryName,
  direction,
  overridden,
  profileKind,
  spendingType,
}: HmrcVerdictInput): HmrcVerdict => {
  if (
    direction === "in" &&
    spendingType !== "personal" &&
    profileKind !== "personal"
  ) {
    return {
      badgeLabel: "HMRC · Income",
      box: profileKind === "company" ? "CT600 · Turnover" : "SA103 · Turnover",
      bucket: "income",
      effectiveSpending: spendingType,
      note: "Taxable business income or refund.",
      overridden: Boolean(overridden),
    };
  }

  const { allowability, box, note } = hmrcClassificationOf({
    categoryName,
    profileKind,
    spendingType,
  });

  const { badgeLabel, bucket } = verdictMetaOf(allowability, box, profileKind);

  return {
    badgeLabel,
    box,
    bucket,
    effectiveSpending: spendingType,
    note,
    overridden: Boolean(overridden),
  };
};

export const pillStyleOfHmrcBucket = (bucket: HmrcBucket) => {
  if (bucket === "non_business") {
    return pecuniaUiStyles.pillWarn;
  }

  if (bucket === "mixed") {
    return pecuniaUiStyles.pillInfo;
  }

  if (bucket === "business" || bucket === "income") {
    return pecuniaUiStyles.pillOk;
  }

  return pecuniaUiStyles.pillMuted;
};

export const renderHmrcBadge = <Msg>(h: Html.H<Msg>, verdict: HmrcVerdict) =>
  h.span
    .attr("data-hmrc-badge", "true")
    .attr("title", `${verdict.box}: ${verdict.note}`)
    .class(sx(pillStyleOfHmrcBucket(verdict.bucket)))
    .children(verdict.badgeLabel);

export const categoryOptionLabelOf = (
  category: CategoryItem,
  profileKind: HmrcProfileKind | null
): string => {
  if (profileKind === "personal") {
    return category.name;
  }

  if (category.spendingType === "business") {
    return `${category.name} (HMRC)`;
  }

  if (category.spendingType === "mixed") {
    return `${category.name} (HMRC partial)`;
  }

  return `${category.name} (Not HMRC · Private)`;
};

export interface HmrcReferenceInput {
  readonly categoriesById: ReadonlyMap<string, CategoryItem>;
  readonly category: CategoryReference;
  readonly direction?: "in" | "neutral" | "out" | undefined;
  readonly profileKind: HmrcProfileKind | null;
}

export const hmrcVerdictOfReference = ({
  categoriesById,
  category,
  direction,
  profileKind,
}: HmrcReferenceInput): HmrcVerdict => {
  if (Predicate.isTagged(category, "Categorised")) {
    const item = categoriesById.get(category.categoryId);

    return hmrcVerdictOf({
      categoryName: item?.name ?? category.name,
      direction,
      profileKind,
      spendingType: item?.spendingType ?? null,
    });
  }

  return hmrcVerdictOf({
    categoryName: null,
    direction,
    profileKind,
    spendingType: null,
  });
};

export interface HmrcQueryInput<SetupError, StudioError> {
  readonly category: CategoryReference;
  readonly direction?: "in" | "neutral" | "out" | undefined;
  readonly profileId: string;
  readonly setup: AsyncResult.AsyncResult<
    { readonly profiles: readonly (HmrcProfile & { readonly id: string })[] },
    SetupError
  >;
  readonly studio: AsyncResult.AsyncResult<
    { readonly categories: readonly CategoryItem[] },
    StudioError
  >;
}

export const hmrcVerdictOfQueries = <SetupError, StudioError>({
  category,
  direction,
  profileId,
  setup,
  studio,
}: HmrcQueryInput<SetupError, StudioError>): HmrcVerdict => {
  const profiles = AsyncResult.isSuccess(setup) ? setup.value.profiles : [];

  const categories = AsyncResult.isSuccess(studio)
    ? studio.value.categories
    : [];

  return hmrcVerdictOfReference({
    categoriesById: new Map(categories.map((item) => [item.id, item] as const)),
    category,
    direction,
    profileKind: hmrcProfileKindOf(
      profiles.find((profile) => profile.id === profileId)
    ),
  });
};
