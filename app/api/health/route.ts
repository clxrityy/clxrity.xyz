import { prisma } from '@/lib/db/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Liveness + database check for the container health probe.
export async function GET() {
    try {
        await prisma.$queryRaw`SELECT 1`;
        return Response.json({ ok: true });
    } catch (err: any) {
        console.error('[health] database check failed', err?.message || err);
        return Response.json({ ok: false, error: 'database unavailable' }, { status: 503 });
    }
}
