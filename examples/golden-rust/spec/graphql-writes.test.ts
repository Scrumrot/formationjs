import { storages } from "./graphql-services";
import { casesOfWrites } from "./graphql-writes";
import { isBuilt } from "./serving";

// What a mutation does over GraphQL on Rust, held to the TypeScript service: the
// cases are in graphql-writes.ts.

casesOfWrites({
  name: "Rust",
  isBuilt: isBuilt(),
  storages,
  // The library holds it to be no number of the schema's.
  ofNoNumber: [422, false],
  // Every operation of a document is counted, whichever is run.
  ofANameBeside: [422, false],
});
