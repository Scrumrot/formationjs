import { z } from "zod";

// A meeting, written the way a Zod model usually is: dates held as `Date`
// objects, and defaults stated on the schema itself. It is here for what the
// other resources cannot reach, because nothing in them has two sides: what
// this validator is given and what it returns are different shapes.
//
//   startsAt, endsAt      sent as ISO text and held as a Date, which is an
//                         instant: the time of day has to survive storage
//   remindAt              a plain z.date(), which only a Date satisfies. No
//                         JSON body carries one, so the run warns about it, and
//                         only code that calls the repository can write it
//   online                optional to send, and in every record
//   room                  the same, with null as its default: its one blank
//                         is null, where an optional field's is being left out
//   status                the server's own, and filled from its default, so no
//                         function has to be supplied to fill it (compare the
//                         ticket's `status`, which has none)
//   createdAt, updatedAt  stamped by the server, as instants
export const meetingSchema = z.object({
  id: z.uuid().readonly(),
  title: z.string().min(1),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date().optional(),
  remindAt: z.date().optional(),
  online: z.boolean().default(false),
  room: z.string().nullable().default(null),
  status: z.enum(["scheduled", "cancelled"]).default("scheduled").readonly(),
  createdAt: z.date().readonly(),
  updatedAt: z.date().readonly(),
});
