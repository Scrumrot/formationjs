import { basename, extname, resolve } from "node:path";

import type { Diagnostic, GeneratedFile, Outcome } from "@formationjs/core";
import { failed, legible, ok } from "@formationjs/core";
import type { ResourceEntry } from "@formationjs/project";
import type { Resource } from "@formationjs/resource";
import { exampleOf } from "@formationjs/resource";

import { readText } from "./read-text.js";

/**
 * A project that begins with its own schemas: `formation create --resources`.
 *
 * A template begins with a task, so that a project with nothing of its own yet has
 * something to run. Somebody who comes with schemas had to begin with it too, add
 * theirs and take the task out, and the project kept a migration that makes its
 * table and a later one that destroys it for as long as it lived. So the schemas a
 * create is given stand in the place of the template's: they are copied into the
 * project, are what its config lists, and are what the first migration makes.
 *
 * Two halves, and both are asked again by an `upgrade`, which puts the template's
 * files together a second time to see what changed in them: the task's schema is not
 * among them, since what a project began with is on record (`starterIn`), and what
 * they say of a task they say of the project's own resource (`speakingOf`).
 */

/** Where a project keeps its schemas, which is where every template of formation's keeps its own. */
const FOLDER = "schemas";

/** One schema a create was given: the project's copy of it, and the file it was read from. */
export type OwnSchema = Readonly<{ path: string; from: string; content: string }>;

const refusal = (message: string, source?: string): Diagnostic => ({
  severity: "error",
  code: "project/resources-unusable",
  message,
  ...(source === undefined ? {} : { source }),
});

const DOCUMENTS = [".json", ".yaml", ".yml"];

/**
 * The schemas `--resources` names, read, or what is wrong with the list. What is wrong
 * with a schema is the generator's to say, as it is for `add`.
 */
export const ownSchemas = async (
  named: readonly string[],
  cwd: string,
): Promise<Outcome<readonly OwnSchema[]>> => {
  if (named.length === 0) {
    return failed([
      refusal(
        "--resources names no schema. Give it the files, with commas between them: --resources thread.json,message.json. Left out, the project begins with the template's own example.",
      ),
    ]);
  }

  const read = await Promise.all(
    named.map(async (given): Promise<Outcome<OwnSchema>> => {
      const from = resolve(cwd, given);

      // A module is code, and may import what is beside it. Copied by itself it would
      // be a schema that no longer loads, and copying what it imports is a guess.
      if (!DOCUMENTS.includes(extname(given).toLowerCase())) {
        return failed([
          refusal(
            `"${legible(given)}" is not a JSON Schema or OpenAPI document (${DOCUMENTS.join(", ")}), and a project is begun with documents: each is copied into its ${FOLDER}/. A Zod module may import files that would not come with it. Create the project with a document, then put the module in it and run formation add.`,
          ),
        ]);
      }

      const text = await readText(from);

      // No `default`: a new answer from reading a file has to be an answer here.
      switch (text.kind) {
        case "missing":
          return failed([refusal(`There is no file "${legible(given)}".`)]);
        case "unreadable":
          return failed([refusal(`"${legible(given)}" cannot be read: ${text.why}`)]);
        case "text":
          return ok({ path: `${FOLDER}/${basename(from)}`, from, content: text.text });
      }
    }),
  );
  const problems = read.flatMap((one) => (one.kind === "failed" ? one.diagnostics : []));

  if (problems.length > 0) return failed(problems);

  const schemas = read.flatMap((one) => (one.kind === "ok" ? [one.value] : []));
  // Without regard to case, as two files of one run are compared everywhere: on some
  // disks the second would be written over the first.
  const twice = schemas.find(
    ({ path }, at) =>
      schemas.findIndex((other) => other.path.toLowerCase() === path.toLowerCase()) !== at,
  );

  return twice === undefined
    ? ok(schemas)
    : failed([
        refusal(
          `--resources names two files called "${legible(basename(twice.path))}", and each is copied into ${FOLDER}/ under its own name. Rename one of them, or leave out the one that was given twice.`,
        ),
      ]);
};

/**
 * What a template's files say of the resource a project begins with, which is a task
 * until a create is told otherwise.
 *
 * Kept in the project's record as it was at the create, and not worked out again from
 * the config: the schema is the project's and will change, and an upgrade that read it
 * then would find every such line of the template's changed.
 */
export type Starter = Readonly<{
  /** Every schema the project was created with, in the order given, with commas between. */
  schemas: string;
  /** The schema of the one the files speak of. */
  schema: string;
  name: string;
  plural: string;
  slug: string;
  key: string;
  /** The field a record is known by, or its key where there is none. */
  shown: string;
  /** The fields a client sends, with commas between. */
  fields: string;
  /** A body that creates one, and one that changes one, as JSON. */
  create: string;
  change: string;
}>;

/** The names above, so that a record read from a disk is held to all of them. */
const PARTS: Readonly<Record<keyof Starter, true>> = {
  schemas: true,
  schema: true,
  name: true,
  plural: true,
  slug: true,
  key: true,
  shown: true,
  fields: true,
  create: true,
  change: true,
};

/** What a record says of its starter, or nothing where it is not all there. */
export const starterIn = (held: Readonly<Record<string, string>>): Starter | undefined =>
  Object.keys(PARTS).every((part) => Object.hasOwn(held, part))
    ? (Object.fromEntries(Object.keys(PARTS).map((part) => [part, held[part]])) as Starter)
    : undefined;

/**
 * Which of a project's resources its README's examples are of: the first that can be
 * created with nothing made before it, so that the commands work when they are pasted
 * in the order they are given. Where every one points at another, the first.
 */
export const starterOf = (
  schemas: readonly OwnSchema[],
  resources: readonly (Resource | undefined)[],
): Starter | undefined => {
  const read = resources.flatMap((resource, at) => {
    const schema = schemas[at];

    return resource === undefined || schema === undefined ? [] : [{ resource, schema }];
  });
  const chosen = read.find(({ resource }) => resource.references.length === 0) ?? read[0];

  if (chosen === undefined) return undefined;

  const { resource, schema } = chosen;
  const made = exampleOf(resource);
  const create = made.kind === "made" ? made.bodies.create : {};
  const managed = new Set(resource.managed.map(({ name }) => name));
  const fields = resource.fields
    .flatMap(({ path }) => path.slice(0, 1))
    .filter((name) => !managed.has(name));
  const changed = fields.find(
    (name) => name !== resource.key.name && made.kind === "made" && name in made.bodies.replace,
  );

  return {
    schemas: schemas.map(({ path }) => path).join(","),
    schema: schema.path,
    name: resource.name,
    plural: resource.plural,
    slug: resource.slug,
    key: resource.key.name,
    shown: resource.label ?? resource.key.name,
    fields: fields.join(","),
    create: JSON.stringify(create),
    change: JSON.stringify(
      made.kind === "made" && changed !== undefined
        ? { [changed]: made.bodies.replace[changed] }
        : {},
    ),
  };
};

const camel = (name: string): string => `${name.charAt(0).toLowerCase()}${name.slice(1)}`;

/** `purchase orders` for `PurchaseOrders`. */
const spoken = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

/** A text between single quotes of a shell: one inside it closes, is written, and opens again. */
const quotedForShell = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

const listOf = (names: readonly string[]): string =>
  names.map((name) => JSON.stringify(name)).join(", ");

/**
 * A README of the template's, with its examples of the project's own resource.
 *
 * By what the templates' READMEs hold and not by marks in them: a mark in each place
 * would put a variable where whoever reads the template reads a command, and every one
 * of these is found by a word that is nowhere else. That a README says nothing more of a task
 * is held by a test over every template (`own-schemas.test.ts`), so a line somebody
 * adds that this does not know of is a failing test and not a leftover in a project.
 */
const documentOf = (text: string, starter: Starter): string => {
  const { name, plural, slug, key, shown, schema } = starter;
  const fields = starter.fields.split(",").filter((field) => field !== "");
  const [one, many] = [spoken(name), spoken(plural)];
  const create = quotedForShell(starter.create);
  const change = quotedForShell(starter.change);

  return (
    [
      // The bodies and the filter first: they hold a task's fields.
      [/'\{ ?"title": ?"Write the docs" ?\}'/g, create],
      [/'\{"done":true\}'/g, change],
      [/\?done=false&limit=10/g, "?limit=10"],
      [/\{ filter: \{ priority: "high" \}, limit: 100 \}/g, "{ limit: 100 }"],
      // The layout, which names a task's fields too.
      [
        /"fields": \["title", "priority", "dueOn", "notes"\]/g,
        `"fields": [${listOf(fields.slice(0, 4))}]`,
      ],
      [/"wide": \["notes"\]/g, `"wide": [${listOf(fields.slice(0, 4).slice(-1))}]`],
      [/"list": \["title", "priority", "dueOn"\]/g, `"list": [${listOf(fields.slice(0, 3))}]`],
      [/"title": "Task"/g, `"title": ${JSON.stringify(name)}`],
      // Then the paths, and the names in the page of one's own.
      [/schemas\/task\.json/g, schema],
      [/alter_tasks\b/g, `alter_${slug.replaceAll("-", "_")}`],
      [/\/tasks\b/g, `/${slug}`],
      [/"tasks"/g, JSON.stringify(slug)],
      [/\bcreateTaskClient\b/g, `create${name}Client`],
      [/\bTaskWire\b/g, `${name}Wire`],
      [/\bsetTasks\b/g, `set${plural}`],
      [/\[tasks,/g, `[${camel(plural)},`],
      [/\btasks\.map\(\(task\)/g, `${camel(plural)}.map((${camel(name)})`],
      [/\btask\.id\b/g, `${camel(name)}.${key}`],
      [/\btask\.title\b/g, `${camel(name)}.${shown}`],
      // And what is left is prose. "A task of its own" is not of a task.
      [/\btasks\b/g, many],
      [/\bone task\b/g, `one ${one}`],
    ] as const
  ).reduce((so, [from, to]) => so.replace(from, () => to), text);
};

/** A path in a comment (`/tasks`), which is an example there and nothing else. */
const COMMENTED = /^\s*(?:\/\/|\/?\*)/;

const commentsOf = (text: string, { slug }: Starter): string =>
  text
    .split("\n")
    .map((line) => (COMMENTED.test(line) ? line.replace(/\/tasks\b/g, () => `/${slug}`) : line))
    .join("\n");

/**
 * The template's files for a project that begins with its own schemas: without the
 * schemas the template begins with (`starters`, as its config lists them), and with the
 * README's examples and the comments' of the project's own resource.
 *
 * Code is left as it is but for its comments. What a template's code says `/tasks` for
 * outside of one is a test of its own, against a stand-in that has no resource at all.
 */
export const speakingOf = (
  files: readonly GeneratedFile[],
  starters: readonly ResourceEntry[],
  starter: Starter | undefined,
): readonly GeneratedFile[] =>
  files
    .filter(({ path }) => !starters.some(({ schema }) => schema === path))
    .map((file) =>
      starter === undefined
        ? file
        : file.path.endsWith(".md")
          ? { ...file, content: documentOf(file.content, starter) }
          : /\.(?:tsx?|rs)$/.test(file.path)
            ? { ...file, content: commentsOf(file.content, starter) }
            : file,
    );
