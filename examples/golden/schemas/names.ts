import { z } from "zod";

// Schemas exported by names a form's state module once declared for itself.
// The module imports its schema under the name it was exported by, so each of
// these was a module that imported a name and declared it, and did not
// compile. Nothing renders these forms: `generate.mjs` writes them to be
// typechecked.
//
// A text and a number, so that the module holds everything it can hold beside
// the form: the count of its resets, and of numbers left half typed.

/** A password reset's form, which is the plainest name a schema of one could have. */
export const reset = z.object({
  email: z.email("That email does not look right"),
  code: z.int().min(0).optional(),
});

/** What was made on a line, and how many. */
export const made = z.object({
  part: z.string().min(1, "Say which part"),
  count: z.int().min(1),
});

/** How often something is reset. */
export const resets = z.object({
  meter: z.string().min(1, "Say which meter"),
  every: z.int().min(1),
});

/** Who resolves a ticket. */
export const resolver = z.object({
  name: z.string().min(1, "Say who"),
  level: z.int().min(1).max(3).optional(),
});
