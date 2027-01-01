import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { schemaText as guardedText } from "../typescript/graphql/guarded/schema";
import { schemaText as linkedText } from "../typescript/graphql/linked/schema";
import { memoryRepositories, roles as ROLES } from "../typescript/guarded/src/app";
import { inTurn, made, withPlace } from "./graphql-asking";
import { casesOfCallers } from "./graphql-callers";
import { APART } from "./graphql-requests";
import { AUDITOR, filled, put, servedBy, storages } from "./graphql-services";
import { isBuilt } from "./serving";

// GraphQL on Rust, for callers, held to the TypeScript service: the cases are
// in graphql-callers.ts, and what is here is Rust's alone.

describe("the two schemas", () => {
  it("are one text, and say of a record what the linked project's does: a rule is no part of what may be asked", () => {
    const written = readFileSync(
      fileURLToPath(new URL("../guarded/src/guarded/graphql/schema.rs", import.meta.url)),
      "utf8",
    ).replaceAll("\r\n", "\n");

    expect(/r(#+)"([\s\S]*)"\1;/.exec(written)?.[2]).toBe(guardedText);
    // All but the two roots, which have a field for each resource of a project.
    const definitions = linkedText
      .split("\n\n")
      .filter((one) => !/^type (Query|Mutation) /m.test(one));

    expect(definitions.length).toBeGreaterThan(20);
    definitions.forEach((one) => expect(guardedText).toContain(one.trimEnd()));
    expect(ROLES).toEqual(["auditor", "clerk"]);
  });
});

casesOfCallers({
  name: "Rust",
  isBuilt: isBuilt(),
  storages,
  dueOf: ({ due }) => due,
  // Said of another place by the Rust library: see `placed` in `graphql-requests.ts`.
  toldOf: withPlace,
  cacheOfAFailure: "no-store",
});

describe.skipIf(!isBuilt()).each(storages)("GraphQL on Rust, where it parts, %s", (_, both) => {
  it("parts from the TypeScript service where the other spec says a library makes it, and on record as each answered", async () => {
    const services = await both();
    const [ts = [], rust = []] = await inTurn(services, async (service) =>
      put(
        service,
        await filled(service.ask),
        APART.map(({ body }) => body),
        AUDITOR,
      ),
    );

    expect(APART.map(({ said }, at) => [said, ts[at]?.said.status, rust[at]?.said.status])).toEqual(
      APART.map((one) => [one.said, one.typescript, one.rust]),
    );
    // A 400 is of a request that never came to ask for anything, and has no
    // entry. Any other says what it asked for, and what that was answered.
    rust.forEach(({ said, entries }) => {
      entries.forEach((entry) =>
        expect(entry).toContain(`"status":${said.status === 400 ? "none" : said.status}`),
      );
    });
    expect(
      APART.filter((_one, at) => rust[at]?.said.status !== 400 && rust[at]?.entries.length === 0)
        .map(({ said }) => said)
        .sort(),
    ).toEqual([
      "150 fragments in a chain",
      "__typename 725 times over",
      "a schema with nothing in it",
      "a schema's root with no type",
      "a selection 150 deep in an operation that is not the one run",
      "another name below Query in an operation that is not the one run",
    ]);
  });
});

describe("the records these requests read", () => {
  it("are not made by nobody", async () => {
    await expect(
      made(servedBy(memoryRepositories()).ask, "/teams", { name: "Core" }),
    ).rejects.toThrow(/401/);
  });
});
