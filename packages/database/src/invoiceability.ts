export const NO_INVOICE_CLASSIFICATIONS_SQL =
  "('income', 'refund', 'self_transfer', 'internal_transfer', 'excluded', 'tax_payment')";

export const effectiveSpendingTypeSql = (table: string): string =>
  `COALESCE(${table}.spending_override, (SELECT categories.spending_type FROM categories WHERE categories.profile_id = ${table}.profile_id AND categories.id = ${table}.category_id), CASE WHEN (SELECT profiles.kind FROM profiles WHERE profiles.id = ${table}.profile_id) = 'personal' THEN 'personal' ELSE 'business' END)`;

export const invoiceRequiredSql = (table: string): string =>
  `${table}.direction = 'out' AND ${table}.status = 'posted' AND ${table}.source_minor > 0 AND ${table}.classification NOT IN ${NO_INVOICE_CLASSIFICATIONS_SQL} AND ${effectiveSpendingTypeSql(table)} NOT IN ('personal', 'mixed')`;
