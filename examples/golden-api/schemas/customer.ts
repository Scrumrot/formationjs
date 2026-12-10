import { z } from "zod";

// A customer with two addresses, written the way a Zod model names its parts:
// `.meta({ id })`, on the address both fields share and on the customer itself.
//
// It is here for what its description has to say. As JSON Schema, a named part
// is written once, under `$defs`, and referred to from where it is used
// (`#/$defs/Address`). A schema that is itself named is nothing but such a
// reference. Both are addressed from the schema's own root, which stops being
// the root once the schema is one part of an API's description.
const address = z
  .object({ street: z.string().min(1), city: z.string().min(1) })
  .meta({ id: "Address" });

export const customerSchema = z
  .object({
    name: z.string().min(1),
    billing: address,
    shipping: address.optional(),
  })
  .meta({ id: "Customer" });
