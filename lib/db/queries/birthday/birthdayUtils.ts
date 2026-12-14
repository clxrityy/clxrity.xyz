// Shared birthday date utilities (all calculations are in UTC)

import { MONTH_LENGTHS } from "@/lib/constants/dates";

export function isValidMonthDay(month: number, day: number): boolean {
    if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
    if (month < 1 || month > 12) return false;
    const maxDay = MONTH_LENGTHS[month - 1];
    if (day < 1 || day > maxDay) return false;
    return true;
}

export function isLeapYear(year: number): boolean {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * The stored (month, day) pairs that should be celebrated on `refDate` (UTC).
 * In non-leap years, Feb 29 birthdays are celebrated on Feb 28.
 */
export function todayMatchDays(refDate = new Date()): { month: number; days: number[] } {
    const month = refDate.getUTCMonth() + 1;
    const day = refDate.getUTCDate();
    const days = [day];
    if (month === 2 && day === 28 && !isLeapYear(refDate.getUTCFullYear())) days.push(29);
    return { month, days };
}

/** UTC timestamp (ms, midnight) of the next celebration of (month, day) on or after refDate's UTC date. */
export function nextBirthdayUtc(month: number, day: number, refDate = new Date()): number {
    const today = Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate());
    const forYear = (year: number) => {
        const d = month === 2 && day === 29 && !isLeapYear(year) ? 28 : day;
        return Date.UTC(year, month - 1, d);
    };
    const thisYear = forYear(refDate.getUTCFullYear());
    return thisYear >= today ? thisYear : forYear(refDate.getUTCFullYear() + 1);
}

export function daysUntil(month: number, day: number, refDate = new Date()): number {
    const today = Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate());
    return Math.round((nextBirthdayUtc(month, day, refDate) - today) / 86400000);
}
