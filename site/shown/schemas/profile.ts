import { z } from "zod";

export const profile = z.object({
  name: z.string().min(1),
  website: z.url().optional(),
});
