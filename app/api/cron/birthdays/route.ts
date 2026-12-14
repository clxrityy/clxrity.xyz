import { timingSafeEqual } from 'node:crypto';
import { runBirthdayJob } from '@/lib/jobs/birthdays';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Manual trigger for the daily birthday job. The job also runs on its own (lib/jobs/scheduler.ts).
//   curl -X POST -H "x-cron-secret: $CRON_SECRET" https://hbd.clxrity.xyz/api/cron/birthdays[?force=true]
function authOk(req: Request) {
    const expected = process.env.CRON_SECRET;
    const provided = req.headers.get('x-cron-secret');
    if (!expected || !provided) return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request) {
    if (!authOk(req)) return new Response('Unauthorized', { status: 401 });
    const force = new URL(req.url).searchParams.get('force') === 'true';
    try {
        return Response.json(await runBirthdayJob({ force }));
    } catch (err: any) {
        console.error('Birthday job failure', err);
        return Response.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
    }
}

export const GET = handle;
export const POST = handle;
