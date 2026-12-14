// Discord component builder for the /horoscope menu
import type { CommandReply, Embed } from '@/lib/commands/util/types';
import type { HoroscopePeriod, HoroscopeResponse } from '@/lib/astrology/horoscope';
import type { ZodiacSign } from '@/lib/astrology/zodiac';

export type HoroscopeCooldowns = Record<HoroscopePeriod, boolean>;

const LABELS: Record<HoroscopePeriod, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };

function periodFields(period: HoroscopePeriod, horoscope: HoroscopeResponse | null): NonNullable<Embed['fields']> {
    const data: any = horoscope?.data;
    if (!data) return [];
    if (period === 'daily' && data.date) return [{ name: 'Date', value: String(data.date), inline: true }];
    if (period === 'weekly' && data.week) return [{ name: 'Week', value: String(data.week), inline: true }];
    if (period === 'monthly') {
        return [
            data.month ? { name: 'Month', value: String(data.month), inline: true } : null,
            data.standout_days ? { name: 'Standout days', value: String(data.standout_days), inline: true } : null,
            data.challenging_days ? { name: 'Challenging days', value: String(data.challenging_days), inline: true } : null,
        ].filter(Boolean) as NonNullable<Embed['fields']>;
    }
    return [];
}

/**
 * Horoscope message: the reading for `period` (if available) and one button per period.
 * Button custom IDs carry the sign (`horoscope:<period>:<sign>`), so clicks don't depend on message text.
 * A button is disabled while that period is on cooldown, or when its reading is the one being shown.
 */
export function buildHoroscopeMenu({ zodiac, period, horoscope, cooldowns, ephemeral = true }: {
    zodiac: Pick<ZodiacSign, 'key' | 'name' | 'emoji' | 'thumbnail' | 'color'>;
    period: HoroscopePeriod;
    horoscope: HoroscopeResponse | null;
    cooldowns: HoroscopeCooldowns;
    ephemeral?: boolean;
}): Extract<CommandReply, object> {
    const text = horoscope?.data?.horoscope_data;
    const description = text
        ? text.slice(0, 4000)
        : 'The horoscope service is unavailable right now. Try again later.';
    const periods: HoroscopePeriod[] = ['daily', 'weekly', 'monthly'];
    return {
        embeds: [
            {
                title: `${zodiac.emoji} ${zodiac.name} · ${LABELS[period]}`,
                description,
                color: zodiac.color,
                thumbnail: { url: zodiac.thumbnail },
                fields: periodFields(period, horoscope),
            },
        ],
        components: [
            {
                type: 1, // Action row
                components: periods.map((p) => ({
                    type: 2, // Button
                    style: p === period ? 1 : 2, // Primary for the one shown, Secondary otherwise
                    label: LABELS[p],
                    custom_id: `horoscope:${p}:${zodiac.key}`,
                    disabled: p === period || cooldowns[p],
                })),
            },
        ],
        ephemeral,
    };
}
