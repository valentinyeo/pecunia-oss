import { Schema } from "effect";

import { DateOnlySchema } from "./model.js";
import type { DateOnly } from "./model.js";

const monthOffsets = [
  0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334,
] as const;

const isLeapYear = (year: number): boolean =>
  year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

const daysBeforeYear = (year: number): number => {
  const previous = year - 1;

  return (
    year * 365 +
    Math.floor(previous / 4) -
    Math.floor(previous / 100) +
    Math.floor(previous / 400)
  );
};

const daysBeforeMonth = (year: number, month: number): number => {
  const offset = monthOffsets[month - 1] ?? 0;

  return month > 2 && isLeapYear(year) ? offset + 1 : offset;
};

export const dayNumber = (date: DateOnly): number => {
  const [year = 0, month = 1, day = 1] = date.split("-").map(Number);

  return daysBeforeYear(year) + daysBeforeMonth(year, month) + day;
};

export const daysApart = (left: DateOnly, right: DateOnly): number =>
  Math.abs(dayNumber(left) - dayNumber(right));

const pad = (value: number, width: number): string =>
  String(value).padStart(width, "0");

const civilDaysOf = (date: DateOnly): number => {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const shiftedYear = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(shiftedYear / 400);
  const yearOfEra = shiftedYear - era * 400;
  const monthShift = month > 2 ? month - 3 : month + 9;
  const dayOfYear = Math.floor((153 * monthShift + 2) / 5) + day - 1;

  return (
    era * 146_097 +
    (yearOfEra * 365 +
      Math.floor(yearOfEra / 4) -
      Math.floor(yearOfEra / 100) +
      dayOfYear) -
    719_468
  );
};

const dateOfCivilDays = (civilDays: number): DateOnly => {
  const shifted = civilDays + 719_468;
  const era = Math.floor(shifted / 146_097);
  const dayOfEra = shifted - era * 146_097;

  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365
  );

  const dayOfYear =
    dayOfEra -
    (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));

  const shiftedMonth = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * shiftedMonth + 2) / 5) + 1;
  const month = shiftedMonth < 10 ? shiftedMonth + 3 : shiftedMonth - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);

  return Schema.decodeSync(DateOnlySchema)(
    `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
  );
};

export interface DateSpan {
  readonly from: DateOnly;
  readonly to: DateOnly;
}

export const spanAround = (
  dates: readonly [DateOnly, ...DateOnly[]],
  days: number
): DateSpan => {
  const civilDays = dates.map(civilDaysOf);

  return {
    from: dateOfCivilDays(Math.min(...civilDays) - days),
    to: dateOfCivilDays(Math.max(...civilDays) + days),
  };
};
