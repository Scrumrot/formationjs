import { z } from "zod";

// A schema kept in a `.mts` module, which is one TypeScript will only import
// by an extension: `./reading.mjs`, never `./reading`. It is not one of the
// golden resources. It is generated from in a test (src/extensions.test.ts),
// to hold the re-export every generated folder makes of an authored schema to
// a specifier that resolves.
export const readingSchema = z.object({
  sensor: z.string().min(1),
  celsius: z.number(),
});
