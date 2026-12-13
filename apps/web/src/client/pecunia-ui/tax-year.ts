export const ukTaxYearStartOf = (today: string): string => {
  const year = Number(today.slice(0, 4));

  return today.slice(5) < "04-06" ? `${year - 1}-04-06` : `${year}-04-06`;
};
