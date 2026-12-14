import { prisma } from '@/lib/db/prisma';
import { isValidMonthDay, todayMatchDays } from './birthdayUtils';

export type BirthdayRow = {
    id: string;
    userId: string;
    guildId: string;
    month: number;
    day: number;
    createdAt: Date;
    updatedAt: Date;
};

export async function getBirthday(guildId: string, userId: string): Promise<BirthdayRow | null> {
    return prisma.birthday.findUnique({ where: { userId_guildId: { userId, guildId } } });
}

export async function setBirthday(guildId: string, userId: string, month: number, day: number): Promise<BirthdayRow> {
    if (!isValidMonthDay(month, day)) throw new Error('Invalid date');
    return prisma.birthday.upsert({
        where: { userId_guildId: { userId, guildId } },
        update: { month, day },
        create: { userId, guildId, month, day },
    });
}

/** Birthdays to celebrate today (UTC) in one guild, including Feb 29 on Feb 28 of non-leap years. */
export async function listTodayBirthdays(guildId: string, refDate = new Date()): Promise<BirthdayRow[]> {
    const { month, days } = todayMatchDays(refDate);
    return prisma.birthday.findMany({ where: { guildId, month, day: { in: days } } });
}

/** Birthdays to celebrate today (UTC) across all guilds. */
export async function listTodaysBirthdaysAllGuilds(refDate = new Date()): Promise<BirthdayRow[]> {
    const { month, days } = todayMatchDays(refDate);
    return prisma.birthday.findMany({ where: { month, day: { in: days } } });
}

export async function canChangeBirthday(guildId: string, userId: string, changeable: boolean): Promise<boolean> {
    if (changeable) return true;
    const existing = await getBirthday(guildId, userId);
    return !existing;
}

export async function listGuildBirthdays(guildId: string): Promise<BirthdayRow[]> {
    return prisma.birthday.findMany({ where: { guildId } });
}
