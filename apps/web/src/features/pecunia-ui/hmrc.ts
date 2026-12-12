export type HmrcAllowability =
  | "Allowable"
  | "Capital / CGT"
  | "Disallowable"
  | "Mixed"
  | "Not taxable"
  | "Personal / Drawings";

export interface HmrcClassification {
  readonly allowability: HmrcAllowability;
  readonly box: string;
  readonly note: string;
}

export interface HmrcInput {
  readonly categoryName: string | null;
  readonly profileKind?: string | null;
  readonly spendingType?: string | null;
}

export interface HmrcProfile {
  readonly kind: string;
  readonly name: string;
}

type TaxEntity = "company" | "personal" | "soleTrader";

interface EntityBoxes {
  readonly company: string;
  readonly soleTrader: string;
}

interface AllowableGroup extends EntityBoxes {
  readonly pattern: RegExp;
}

const COMPANY_KIND = /^(?:company|limited|ltd|uk[ _-]?limited)$/iu;

const COMPANY_NAME = /\b(?:ltd|limited|plc)\b/iu;

const UNCATEGORISED = /^uncategori[sz]ed$/iu;

const CAPITAL = /\b(?:invest|saving|pension|equit|loan)/iu;

const NOT_TAXABLE =
  /\b(?:transfers?|fraud|fraudulent|disputed?|disputes|tax|taxes|hmrc)\b/iu;

const MIXED =
  /\b(?:rent|utility|utilities|council|phones?|telephone|internet|home)\b/iu;

const DISALLOWABLE =
  /\b(?:entertaining|entertainment|client meals?|fines?|penalty|penalties)\b/iu;

const allowableGroups: readonly AllowableGroup[] = [
  {
    company: "CT600 · Software & office",
    pattern:
      /\b(?:software|saas|ai|cloud|hosting|subscriptions?|office|hardware)\b/iu,
    soleTrader: "SA103 Box 23 · Office & software",
  },
  {
    company: "CT600 · Marketing",
    pattern: /\b(?:marketing|ads|advert\w*|promotions?)\b/iu,
    soleTrader: "SA103 Box 24 · Advertising & marketing",
  },
  {
    company: "CT600 · Business travel",
    pattern: /\b(?:travel\w*|flights?|rail|hotels?|subsistence|taxis?)\b/iu,
    soleTrader: "SA103 Box 20 · Travel & subsistence",
  },
  {
    company: "CT600 · Staff & contractors",
    pattern: /\b(?:staff|contractors?|freelancers?|subcontractors?)\b/iu,
    soleTrader: "SA103 Box 19 · Staff & contractors",
  },
  {
    company: "CT600 · Professional fees",
    pattern:
      /\b(?:accountan\w*|legal|bookkeeping|professional|bank (?:fees?|charges))\b/iu,
    soleTrader: "SA103 Box 28 · Professional & bank fees",
  },
  {
    company: "CT600 · Training & development",
    pattern: /\b(?:education|training|books?|courses?)\b/iu,
    soleTrader: "SA103 Box 30 · Other allowable",
  },
];

const fallbackBoxes: EntityBoxes = {
  company: "CT600 · Allowable expense",
  soleTrader: "SA103 Box 30 · Other allowable",
};

const entityOf = (profileKind: string | null | undefined): TaxEntity => {
  const kind = (profileKind ?? "").trim();

  if (kind.toLowerCase() === "personal") {
    return "personal";
  }

  return COMPANY_KIND.test(kind) ? "company" : "soleTrader";
};

const boxFor = (entity: TaxEntity, boxes: EntityBoxes): string =>
  entity === "company" ? boxes.company : boxes.soleTrader;

const personalOf = (name: string): HmrcClassification =>
  CAPITAL.test(name)
    ? {
        allowability: "Capital / CGT",
        box: "Self Assessment CGT / ISA",
        note:
          "Personal investment or capital movement; track cost basis for CGT.",
      }
    : {
        allowability: "Personal / Drawings",
        box: "Non-business",
        note:
          "Personal spend or owner drawings; excluded from business profit.",
      };

const mixedOf = (entity: TaxEntity): HmrcClassification =>
  entity === "company"
    ? {
        allowability: "Mixed",
        box: "CT600 · Use of home / mixed",
        note: "Claim agreed business proportion or flat-rate allowance.",
      }
    : {
        allowability: "Mixed",
        box: "SA103 Box 21 · Premises / Use of home",
        note:
          "Claim only the business use-of-home proportion; keep standing tenancy/bill.",
      };

const disallowableOf = (entity: TaxEntity): HmrcClassification =>
  entity === "company"
    ? {
        allowability: "Disallowable",
        box: "CT600 · Disallowable",
        note:
          "Client entertaining and fines are disallowed for Corporation Tax.",
      }
    : {
        allowability: "Disallowable",
        box: "SA103 · Disallowable",
        note:
          "Client entertaining and penalties are not allowable for Income Tax.",
      };

export const hmrcProfileKindOf = (
  profile: HmrcProfile | undefined
): string | null => {
  if (profile === undefined) {
    return null;
  }

  if (profile.kind === "personal") {
    return "personal";
  }

  return COMPANY_NAME.test(profile.name) ? "company" : "sole_trader";
};

export const hmrcClassificationOf = (input: HmrcInput): HmrcClassification => {
  const name = (input.categoryName ?? "").trim();
  const entity = entityOf(input.profileKind);

  if (entity === "personal" || input.spendingType === "personal") {
    return personalOf(name);
  }

  if (name.length === 0 || UNCATEGORISED.test(name)) {
    return {
      allowability: "Not taxable",
      box: "Uncategorised",
      note: "Assign a category to determine HMRC tax treatment.",
    };
  }

  if (NOT_TAXABLE.test(name)) {
    return {
      allowability: "Not taxable",
      box: "Excluded",
      note:
        "Internal transfer, tax settlement, or disputed charge; excluded from expenses.",
    };
  }

  if (input.spendingType === "mixed" || MIXED.test(name)) {
    return mixedOf(entity);
  }

  if (DISALLOWABLE.test(name)) {
    return disallowableOf(entity);
  }

  const group = allowableGroups.find((candidate) =>
    candidate.pattern.test(name)
  );

  return {
    allowability: "Allowable",
    box: boxFor(entity, group ?? fallbackBoxes),
    note: "Wholly and exclusively for the business; claim in full.",
  };
};
