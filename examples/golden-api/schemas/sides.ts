import { z } from "zod";

// Not a resource: nothing is generated from this file. It lists the ways a Zod
// field can differ between what its validator is given and what it returns,
// and it is read by the Zod ingest's own tests (packages/ingest-zod). It lives
// here because reading it takes a project with zod installed, which that
// package, on purpose, is not.
export const sidesSchema = z.object({
  required: z.number(),
  optional: z.number().optional(),
  // Left out on the way in, there on the way out.
  defaulted: z.number().default(0),
  prefaulted: z.string().prefault("a"),
  optionalThenDefaulted: z.number().optional().default(0),
  nullByDefault: z.string().nullable().default(null),
  // States a default and is optional on both sides all the same. This is the
  // field that says the output side has to be asked of Zod: reading it off
  // "has a default" gets this one wrong.
  defaultedThenOptional: z.number().default(0).optional(),
  // The default is computed when the schema runs, so there is no one value a
  // table could be told to fill it with.
  stampedByDefault: z.coerce.date().default(() => new Date()),
});
