import { ZodiacSignKey } from "./zodiac";

export type HoroscopePeriod = "daily" | "weekly" | "monthly";

export interface HoroscopeResponse<T = HoroscopePeriod> {
    data: T extends "daily" ? { date: string; horoscope_data: string }
    : T extends "weekly" ? { week: string; horoscope_data: string }
    : T extends "monthly" ? { month: string; standout_days: string; challenging_days: string; horoscope_data: string }
    : never;
    status: number;
    success: boolean;
}

export async function fetchHoroscope(sign: ZodiacSignKey, timePeriod: HoroscopePeriod): Promise<HoroscopeResponse> {
    // Base URL of the horoscope API, ending in a slash (e.g. https://freehoroscopeapi.com/api/v1/)
    const raw = process.env.HOROSCOPE_API_URL;
    if (!raw) throw new Error("HOROSCOPE_API_URL not configured");
    const API_URL = raw.endsWith('/') ? raw : `${raw}/`;

    // # Examples: 
    // ## DAILY
    /**
     * curl -X 'GET' \
     * {API_URL}get-horoscope/daily?sign=taurus&day=TODAY \
     * -H 'accept: application/json'
     * 
     * 
     * ```json
     * {
     *  "data": {
     *   "date": "Sep 19, 2025",
     *   "horoscope_data": "..."
     *  },
     *  "status": 200,
     *  "success": true
     * }
     * ```
     */
    // ## WEEKLY
    /**
     * curl -X 'GET' \
     * {API_URL}get-horoscope/weekly?sign=taurus \
     * -H 'accept: application/json'
     * 
     * ```json
     * {
     *    "data": {
     *      "horoscope_data": "...",
     *      "week": "Sep 15, 2025 - Sep 21, 2025"
     *    },
     *   "status": 200,
     *   "success": true
     * }
     * ```
     */
    // ## MONTHLY
    /**
     * curl -X 'GET' \
     * {API_URL}get-horoscope/monthly?sign=taurus \
     * -H 'accept: application/json'
     * 
     * ```json
     * {
     *   "data": {
     *     "challenging_days": "5, 12, 24",
     *     "horoscope_data": "...",
     *     "month": "September 2025",
     *     "standout_days": "2, 11, 19"
     *   },
     *   "status": 200,
     *   "success": true
     * }
     * ```
     */


    // Map sign to API-expected value

    function mapSignForApi(sign: ZodiacSignKey): string {
        // Defensive: ensure sign is a string (not object)
        if (typeof sign === 'string') return sign.toLowerCase();
        if (sign && typeof (sign as any).key === 'string') return (sign as any).key.toLowerCase();
        throw new TypeError('Invalid zodiac sign value: ' + JSON.stringify(sign));
    }

    const apiSign = mapSignForApi(sign);
    const url = `${API_URL}get-horoscope/${timePeriod}?sign=${encodeURIComponent(apiSign)}${timePeriod === "daily" ? "&day=TODAY" : ""}`;

    const res = await fetch(url, { method: 'GET', headers: { 'accept': 'application/json' }, signal: AbortSignal.timeout(8000) });

    if (!res.ok) {
        console.error('Horoscope API error:', res.status, res.statusText, JSON.stringify({ response: await res.text().catch(() => '') }).slice(0, 500));
        throw new Error(`Horoscope API error: ${res.status} ${res.statusText}`);
    }

    return normalizeHoroscope(await res.json(), timePeriod);
}

// The API (formerly horoscope-app-api.vercel.app, now freehoroscopeapi.com) has returned two shapes:
//   old: { data: { horoscope_data, date | week | month, standout_days?, challenging_days? }, status, success }
//   new: { data: { horoscope, date, period, sign } }
// Normalize both to HoroscopeResponse so the UI reads one shape.
function normalizeHoroscope(json: any, period: HoroscopePeriod): HoroscopeResponse {
    const d = json?.data ?? {};
    const text = d.horoscope_data ?? d.horoscope;
    if (typeof text !== 'string' || !text.trim()) throw new Error('Horoscope API returned no reading');
    const data: Record<string, string> = { horoscope_data: text };
    if (period === 'daily') data.date = d.date ?? '';
    if (period === 'weekly') data.week = d.week ?? (d.date ? `Week of ${d.date}` : '');
    if (period === 'monthly') {
        data.month = d.month ?? d.date ?? '';
        if (d.standout_days) data.standout_days = String(d.standout_days);
        if (d.challenging_days) data.challenging_days = String(d.challenging_days);
    }
    return { data, status: json?.status ?? 200, success: json?.success ?? true } as HoroscopeResponse;
}
