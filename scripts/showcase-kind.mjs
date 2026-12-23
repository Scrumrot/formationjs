// Adds a kind of question to the showcase while it runs:
// `pnpm showcase:kind collection-window`, beside a `pnpm showcase` that is up.
//
// The kind is one file, `showcase/bellpull/demo/<name>.json`. It is copied into
// the running copy (`.demo`, never the committed project), given an entry in
// formation.config.json, and synced. Nothing else is written by hand: the app
// finds the new form by itself.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const kinds = join(root, "showcase/bellpull/demo");
const demo = join(root, "showcase/bellpull/.demo");
const cli = join(root, "packages/cli/dist/bin.js");

/** The kind that is there already, whose entry a new one is made like. */
const LIKE = "schemas/spend-decision.json";

/** How long the service is given to come back with the new route. It sets up a table first. */
const PATIENCE = 60_000;

const read = (path) => JSON.parse(readFileSync(path, "utf8"));

const fail = (said) => {
  console.error(said);
  process.exit(1);
};

/**
 * The entry for a kind: who may do what with it is as for the kind that is
 * there, and the same two fields are given to its form by the thread it is in.
 *
 * Formation gap: `formation add` was to do this. It writes no `records`, and
 * sync refuses a resource that points at a hidden record and does not say which
 * of its own a caller is given. So the entry is written here. An `add` that
 * takes one resource's rules for another's would be this function.
 */
const entryLike = ({ follow, operations, access, records, layout }, schema, properties) => {
  const own = Object.entries(properties)
    .filter(([name, { readOnly }]) => readOnly !== true && !layout.given.includes(name))
    .map(([name]) => name);

  return {
    schema,
    follow,
    operations,
    access,
    records,
    layout: {
      given: layout.given,
      form: [{ columns: 2, fields: own }],
      details: own,
      list: ["createdAt", ...own.slice(0, 2), "author"],
    },
  };
};

const [name = ""] = process.argv.slice(2);
const known = readdirSync(kinds)
  .filter((file) => file.endsWith(".json"))
  .map((file) => file.replace(/\.json$/, ""));

// Looked up and not joined to a path as it is: only a file that is there.
if (!known.includes(name)) {
  fail(`Say which kind to add: pnpm showcase:kind ${known.join(" | ")}`);
}
if (!existsSync(join(demo, ".run.json"))) {
  fail("The showcase is not running. Start it in another terminal: pnpm showcase");
}

const { api } = read(join(demo, ".run.json"));
const answers = (path) =>
  fetch(`${api}${path}`).then(
    ({ status }) => status,
    () => undefined,
  );

if ((await answers("/health")) !== 200) {
  fail(`The showcase does not answer at ${api}. Start it in another terminal: pnpm showcase`);
}

const schema = `schemas/${name}.json`;
const config = join(demo, "formation.config.json");
const before = read(config);

if (before.resources.some((resource) => resource.schema === schema)) {
  fail(`The running copy has ${name} already.`);
}

const text = readFileSync(join(kinds, `${name}.json`), "utf8");
const like = before.resources.find((resource) => resource.schema === LIKE);

writeFileSync(join(demo, schema), text);
writeFileSync(
  config,
  `${JSON.stringify(
    {
      ...before,
      resources: [...before.resources, entryLike(like, schema, JSON.parse(text).properties)],
    },
    null,
    2,
  )}\n`,
);

const synced = spawnSync(process.execPath, [cli, "sync", "--json"], {
  cwd: demo,
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
});

if (synced.status !== 0) {
  // As it was, so that the command can be run again once the schema is mended.
  writeFileSync(config, `${JSON.stringify(before, null, 2)}\n`);
  fail(`Sync refused ${name}.\n${synced.stdout}${synced.stderr}`);
}

const written = JSON.parse(synced.stdout).files.filter(({ status }) => status !== "unchanged");

console.log(`Written from demo/${name}.json, ${written.length} files:`);
written.forEach(({ path }) => console.log(`  ${path}`));

/** Where the kind is posted: the folder sync made for it. */
const route = `/${/resources\/([^/]+)\//.exec(written.map(({ path }) => path).join("\n"))?.[1]}`;

// 401 and not 404: the route is there and asks who is calling.
const there = async (until) =>
  (await answers(route)) === 401
    ? true
    : Date.now() > until
      ? false
      : pause(250).then(() => there(until));

// The service starts again by itself when a file arrives in migrations/, and
// applies it to the embedded database (`dev:api`).
if (!(await there(Date.now() + PATIENCE))) {
  fail(`The service did not come back with ${route}. What it printed is in the other terminal.`);
}

console.log(`${api}${route} is there. Whoever was waiting for it can be answered.`);
