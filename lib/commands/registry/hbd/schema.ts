import { z } from 'zod';
import { boolish } from '@/lib/commands/util/boolish';

export const hbdSchema = z.object({
    force: boolish.optional().describe('Force re-run even if already sent (admin only)')
});
