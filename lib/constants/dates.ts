export const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'
] as const;
export type MonthName = typeof MONTH_NAMES[number];

// February allows 29 so leap-day birthdays can be stored; see birthdayUtils.todayMatchDays for non-leap years.
export const MONTH_LENGTHS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];