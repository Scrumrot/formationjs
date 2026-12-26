import type { PublishedExample, PublishedGrant } from "@formationjs/cli";
import { publishedOf } from "@formationjs/cli";

import { PROJECT } from "./project";

// What the project says of itself, for a browser's run: its resources, an
// example of each, who may do what. The service publishes it from its own
// module (`src/app.rs`), which is Rust and cannot be imported here. So
// formation is asked, and reads it out of the config and the schemas that
// module was generated from. The run's other files are the same whatever the
// service is written in, and ask this one.

export type ResourceExample = PublishedExample;
export type AccessGrant = PublishedGrant;

export const { resources, listable, examples, linked, authentication, callerPath, grants, roles } =
  await publishedOf(PROJECT);
