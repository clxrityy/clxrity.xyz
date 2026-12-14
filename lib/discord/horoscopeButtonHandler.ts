// Horoscope button interactions: per-period cooldowns and the updated menu.
import { fetchHoroscope, type HoroscopePeriod } from '@/lib/astrology/horoscope';
import { getZodiacSignByKey } from '@/lib/astrology/zodiac';
import { parseCooldownPeriod } from '@/lib/commands/util/parseCooldownPeriod';
import { prisma } from '@/lib/db/prisma';
import { buildHoroscopeMenu, type HoroscopeCooldowns } from './components/horoscope';
import type { CommandReply } from '@/lib/commands/util/types';

const PERIOD_DURATIONS: Record<HoroscopePeriod, string> = { daily: '1d', weekly: '7d', monthly: '1mo' };
const PERIODS = Object.keys(PERIOD_DURATIONS) as HoroscopePeriod[];

export function isHoroscopePeriod(v: string): v is HoroscopePeriod {
    return (PERIODS as string[]).includes(v);
}

/** Which periods the user can't request right now. */
export async function getHoroscopeCooldowns(userId: string, now = new Date()): Promise<HoroscopeCooldowns> {
    const rows = await prisma.commandCooldown.findMany({
        where: { userId, command: 'horoscope', period: { in: PERIODS }, expiresAt: { gt: now } },
        select: { period: true },
    });
    const active = new Set(rows.map((r) => r.period));
    return { daily: active.has('daily'), weekly: active.has('weekly'), monthly: active.has('monthly') };
}

export async function handleHoroscopeButton({ userId, period, zodiacKey }: {
    userId: string;
    period: HoroscopePeriod;
    zodiacKey: string;
}): Promise<Extract<CommandReply, object>> {
    const zodiac = getZodiacSignByKey(zodiacKey);
    if (!zodiac) return { content: 'Unknown zodiac sign.', ephemeral: true };
    const now = new Date();

    const cooldowns = await getHoroscopeCooldowns(userId, now);
    if (cooldowns[period]) {
        return { content: `You've already viewed your ${period} horoscope. Try again later.`, ephemeral: true };
    }

    const horoscope = await fetchHoroscope(zodiac.key, period).catch((e) => {
        console.error('Error fetching horoscope:', e);
        return null;
    });

    // Only start a cooldown when the reading was actually delivered.
    if (horoscope) {
        const expiresAt = new Date(now.getTime() + (parseCooldownPeriod(PERIOD_DURATIONS[period]) ?? 0));
        await prisma.commandCooldown.upsert({
            where: { userId_command_period: { userId, command: 'horoscope', period } },
            update: { lastUsed: now, expiresAt },
            create: { userId, command: 'horoscope', period, lastUsed: now, expiresAt },
        });
        cooldowns[period] = true;
    }

    return buildHoroscopeMenu({ zodiac, period, horoscope, cooldowns });
}
