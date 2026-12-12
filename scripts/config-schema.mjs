#!/usr/bin/env node
// Writes the JSON Schema of `formation.config.json` to the two places it is
// kept as a file: the root of `@formationjs/cli`, where a project that has the
// package installed points its editor, and the docs site, where one that does
// not (a Rust crate has no `node_modules` at its root) finds it by its address.
//
// The schema is worked out by the CLI from the lists its own checks are made
// of (`packages/cli/src/config-schema.ts`). These files are that, written
// down, so they are never edited: run this after a change to what the config
// may hold, and commit what it writes. A test holds both files to the
// function (`packages/cli/src/config-schema.test.ts`), so a change that was
// not followed by this fails there and names this script.
//
// It reads the built package, like every script here that runs the CLI: build
// first (`node node_modules/typescript/bin/tsc --build`).

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { CONFIG_SCHEMA_FILE, configSchemaText } from "../packages/cli/dist/index.js";

/** Every place the file is kept, from the repository's root. Held to by the test, which lists the same two. */
const PLACES = [`packages/cli/${CONFIG_SCHEMA_FILE}`, `site/public/${CONFIG_SCHEMA_FILE}`];

PLACES.map((place) => {
  writeFileSync(fileURLToPath(new URL(`../${place}`, import.meta.url)), configSchemaText());

  return place;
}).forEach((place) => console.log(`wrote ${place}`));
