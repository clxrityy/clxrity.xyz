import { z } from 'zod';
import { boolish } from '@/lib/commands/util/boolish';

export const horoscopeSchema = z.object({
    public: boolish.optional().describe('Respond publicly')
});
