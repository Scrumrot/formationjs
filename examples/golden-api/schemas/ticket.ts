import { z } from "zod";

// A support ticket as the server stores it. Three of its fields are the
// server's own: the key, the opening time, and a status only staff may change.
// `.readonly()` is how a Zod schema says so (it exports as JSON Schema's
// `readOnly`), and it is what keeps them out of what a client may send.
// The subject states its own examples, which the generated example uses.
export const ticketSchema = z.object({
  id: z.uuid().readonly(),
  subject: z
    .string()
    .min(3, "Say what is wrong in a few words")
    .meta({ examples: ["Login loops", "The reset email never arrives"] }),
  body: z.string().max(2000).optional(),
  priority: z.enum(["low", "normal", "urgent"]),
  email: z.email("Enter an address we can reply to"),
  status: z.enum(["open", "pending", "closed"]).readonly(),
  createdAt: z.iso.datetime().readonly(),
});
