import { prisma } from '@/lib/db/prisma';

// Tracks daily announcement runs per guild. The (guildId, runDate) unique constraint
// (see BirthdayRunMarker in prisma/schema.prisma) makes concurrent inserts safe.

function utcDateOnly(date: Date): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** Returns true if this call recorded the run (first run today), false if it already existed. */
export async function markGuildRunIfAbsent(guildId: string, date: Date): Promise<boolean> {
    const result = await prisma.birthdayRunMarker.createMany({
        data: [{ guildId, runDate: utcDateOnly(date) }],
        skipDuplicates: true,
    });
    return result.count > 0;
}

export async function hasGuildRun(guildId: string, date: Date): Promise<boolean> {
    const row = await prisma.birthdayRunMarker.findUnique({
        where: { guildId_runDate: { guildId, runDate: utcDateOnly(date) } },
        select: { id: true },
    });
    return !!row;
}
