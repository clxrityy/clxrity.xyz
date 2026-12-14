// Discord interaction webhook helpers: used after the initial (deferred) response was sent.
import type { Interaction } from './types';

const API = 'https://discord.com/api/v10';

async function send(method: 'POST' | 'PATCH', url: string, data: Record<string, any>, attempt = 0): Promise<void> {
    const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(15000),
    });
    if (res.ok) return;
    const retriable = res.status === 429 || res.status >= 500;
    if (retriable && attempt < 2) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 300 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, wait));
        return send(method, url, data, attempt + 1);
    }
    const text = await res.text().catch(() => '');
    throw new Error(`Discord ${method} ${res.status}: ${text.slice(0, 500)}`);
}

/** Edit the interaction's original response (the deferred "thinking…" message, or the component's message). */
export function editOriginal(body: Interaction, data: Record<string, any>): Promise<void> {
    // Visibility was fixed by the initial response; the ephemeral flag can't be changed by an edit.
    const { flags: _flags, ...rest } = data;
    return send('PATCH', `${API}/webhooks/${body.application_id}/${body.token}/messages/@original`, rest);
}

/** Send a new follow-up message for the interaction. */
export function followup(body: Interaction, data: Record<string, any>): Promise<void> {
    return send('POST', `${API}/webhooks/${body.application_id}/${body.token}`, data);
}
