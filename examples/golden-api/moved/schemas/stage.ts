import { z } from "zod";

// A state said in Zod: the moves are in the field's `.meta()`, under the key
// a document has them under, and the default is the validator's own to fill
// in. So a body may leave the stage out, and a record always has one.
export const stageSchema = z.object({
  name: z.string().min(1).max(80),
  stage: z
    .enum(["idea", "trial", "kept", "dropped"])
    .default("idea")
    .meta({
      "x-formation-moves": {
        idea: ["trial", "dropped"],
        trial: ["kept", "dropped"],
      },
    }),
});
