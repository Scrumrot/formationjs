import { z } from "zod";

// A voucher whose code has a rule only code can state: its last character is
// a check digit worked out from the ones before it. A pattern says what a code
// looks like and nothing about that, so no value chosen from the schema's
// rules is a valid code except by luck.
//
// It is not one of the golden resources. It is the fixture for what a
// generator does when it cannot make an example it can stand behind: it asks
// this schema about the one it made, is told no, and writes none.
const checked = (code: string): boolean =>
  [...code.slice(0, -1)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 10 ===
  Number(code.slice(-1));

export const voucherSchema = z.object({
  code: z
    .string()
    .regex(/^[A-Z]{4}\d$/)
    .refine(checked, "The check digit is wrong"),
  percentOff: z.number().int().min(1).max(100),
});

// The same voucher with the remedy applied: examples of its own, which no
// rule could have led to and the schema accepts.
export const statedVoucherSchema = z.object({
  code: voucherSchema.shape.code.meta({ examples: ["SAVE3", "GIFT8"] }),
  percentOff: voucherSchema.shape.percentOff,
});

// And one whose rule is asked of something that takes time (a lookup, say).
// It cannot answer a question put to it synchronously, and says so by
// throwing: the generator has to take that for "could not be asked".
export const lookedUpVoucherSchema = z.object({
  code: z.string().refine(async (code) => code.length > 0, "No such voucher"),
  percentOff: voucherSchema.shape.percentOff,
});
