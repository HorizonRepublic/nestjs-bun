import * as z from 'zod';

import type { ItemInput } from '../types/content.ts';

/** On its own, so that only the scenario with Zod loads the package. */
export const itemSchema: z.ZodType<ItemInput> = z.object({
  name: z.string(),
  tags: z.array(z.string()),
  n: z.int(),
});
