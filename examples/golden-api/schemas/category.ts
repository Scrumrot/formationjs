import { z } from "zod";

// A category in a tree of categories, written the way Zod writes a schema that
// refers to itself: a getter that returns the schema it is a property of.
//
// It is here for what its description has to say. As JSON Schema, a schema
// that refers to itself says `#`: "this whole schema". That is true while the
// schema stands alone and false the moment it is put inside a larger document,
// where `#` is the document. And it has no key of its own, so the server adds
// one, to the record and not to the categories nested in it: the description
// has to tell a category from a category with a key.
export const categorySchema = z.object({
  name: z.string().min(1),
  get children() {
    return z.array(categorySchema);
  },
});
