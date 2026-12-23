import { z } from "zod";

// A list to follow in a project that asks nobody who they are, and the shape the
// other one leaves out: a stamp held as a `Date` and not as text, with a second
// stamp after it that a record may not have.
export const noticeSchema = z.object({
  text: z.string().min(1),
  createdAt: z.date().readonly(),
  insertedAt: z.iso.datetime().readonly().optional(),
});
