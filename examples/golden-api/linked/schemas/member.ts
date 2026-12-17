import { z } from "zod";

// A member of a team, written in Zod where the three it points at are JSON
// Schema: what a field points at is said in the same words either way. Zod
// keeps them in a field's metadata and writes its metadata into the JSON
// Schema it describes itself as, which is where they are read.
//
// Four of its fields hold the key of another record: a team's, which every
// member has; another member's, or null; a badge's and a desk's, which may be
// left out. Those are the three kinds of key there are, and a record that
// points at one of its own kind.
export const memberSchema = z.object({
  name: z.string().min(1),
  teamId: z.uuid().meta({ "x-formation-references": "Team" }),
  // On the uuid and not on the field that may be null: either is read.
  mentorId: z
    .uuid()
    .meta({
      description: "The member who shows this one around.",
      "x-formation-references": "Member",
    })
    .nullable(),
  badgeCode: z.string().meta({ "x-formation-references": "Badge" }).optional(),
  deskNumber: z.int().nullable().meta({ "x-formation-references": "Desk" }).optional(),
});
