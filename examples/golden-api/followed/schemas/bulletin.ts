import { z } from "zod";

// A list everybody is given, that says when each record was last changed. Its two
// stamps are held as a `Date`, its key is a number the client names, and a write
// wakes whoever follows it without being asked to.
export const bulletinSchema = z.object({
  number: z.number().int(),
  text: z.string().min(1),
  createdAt: z.date().readonly(),
  updatedAt: z.date().readonly(),
});
