import { spawn } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { describe, expect, it, onTestFinished } from "vitest";

// What a created project reads of itself, in the files a template or a part
// gives it: its config and its schemas, for its own tests, for the run that
// goes through its app in a browser, and for two scripts of `npm run dev`.
//
// Two things are held. A file formation takes is a file the project's own
// files take: one that begins with the mark some editors begin a file with is
// read by the CLI as the document it is, and `JSON.parse` takes no such mark.
// And the browser's run looks for what the pages draw, which the config
// decides: a record's page that is told which fields to show shows no others.
//
// The run itself needs a browser and a project that is installed, and neither
// is here. So the two files of it that decide what is read are loaded as they
// are written, from a folder laid out as a project has them. How a form is
// filled is asked of a stand-in for a page, and the rest is held as text.

/** Where this package keeps what it gives a project. */
const PACKAGE = fileURLToPath(new URL("../", import.meta.url));

/** The browser's run, as the web app's part writes it. */
const RUN = join(PACKAGE, "parts", "web-app", "tests", "playwright", "test", "browser");

const MARK = "\uFEFF";

type Body = Readonly<Record<string, unknown>>;

/** What `project.ts` of the run exports, as far as it is asked here. */
type Project = Readonly<{
  configured: <Read>() => Read;
  detailsOf: (resource: string, mounted: readonly string[]) => readonly string[] | undefined;
}>;

type Typed = Readonly<{ field: string; word: string }>;

/** What `form.ts` of the run exports, as far as it is asked here. */
type Form = Readonly<{
  schemaOf: (body: Body) => Readonly<{ properties?: Readonly<Record<string, unknown>> }>;
  wordsOf: (body: Body) => readonly Typed[];
  fillForm: (
    page: unknown,
    form: unknown,
    resource: string,
    body: Body,
  ) => Promise<readonly Typed[]>;
}>;

/**
 * A project as far as the run's own files read one: its config, its schemas,
 * and the two files, where a project has them. Gone when the test is.
 */
const projectWith = async (
  files: Readonly<Record<string, string>>,
): Promise<Readonly<{ project: () => Promise<Project>; form: () => Promise<Form> }>> => {
  const root = await mkdtemp(join(tmpdir(), "browser-run-"));
  const run = join(root, "test", "browser");

  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  await mkdir(run, { recursive: true });
  await mkdir(join(root, "schemas"));
  await Promise.all([
    ...["project.ts", "form.ts"].map((name) => copyFile(join(RUN, name), join(run, name))),
    ...Object.entries(files).map(([path, text]) => writeFile(join(root, path), text, "utf8")),
  ]);

  return {
    project: () => import(pathToFileURL(join(run, "project.ts")).href) as Promise<Project>,
    form: () => import(pathToFileURL(join(run, "form.ts")).href) as Promise<Form>,
  };
};

const EXPENSE = {
  title: "Expense",
  type: "object",
  required: ["title"],
  properties: {
    title: { type: "string", title: "What it was for" },
    notes: { type: "string" },
    status: { type: "string", enum: ["draft", "submitted"], default: "draft" },
    spentOn: { type: "string", format: "date" },
  },
};

/**
 * A resource with two fields that may have one of several shapes: one that a
 * part of it tells apart, and one that is a word or a list. What the schema
 * says elsewhere (`$ref`) the run does not go and read.
 */
const LEAFLET = {
  title: "Leaflet",
  type: "object",
  required: ["title", "contact", "readers"],
  $defs: {
    Status: { type: "string", enum: ["draft", "printed"] },
    ByPost: {
      type: "object",
      required: ["street", "speed", "kind"],
      properties: {
        street: { type: "string", title: "Road" },
        speed: { type: "string", enum: ["slow", "fast"], title: "How soon" },
        kind: { const: "post" },
      },
    },
  },
  properties: {
    title: { type: "string" },
    subtitle: { type: ["string", "null"] },
    contact: {
      oneOf: [
        { $ref: "#/$defs/ByPost" },
        {
          type: "object",
          required: ["kind", "number"],
          properties: { kind: { const: "phone" }, number: { type: "string" } },
        },
      ],
    },
    readers: {
      oneOf: [
        { type: "string", enum: ["anyone"] },
        { type: "array", title: "Named readers", items: { type: "string" } },
      ],
    },
    status: { $ref: "#/$defs/Status" },
  },
};

describe("the files of a browser's run that read the project", () => {
  it("read a config and a schema that begin with a byte order mark, as formation does", async () => {
    const { project, form } = await projectWith({
      "formation.config.json": `${MARK}${JSON.stringify({ resources: [{ schema: "schemas/expense.json" }] })}`,
      "schemas/expense.json": `${MARK}${JSON.stringify(EXPENSE)}`,
    });

    expect(
      (await project()).configured<Readonly<{ resources: readonly unknown[] }>>().resources,
    ).toEqual([{ schema: "schemas/expense.json" }]);
    // The schema is read as the module is loaded, so with the mark left on it
    // nothing of the run would load. And it is this schema that was read: the
    // title a control is looked for by is in it.
    expect((await form()).schemaOf({ title: "first" }).properties?.["title"]).toEqual({
      type: "string",
      title: "What it was for",
    });
  });

  it("say which fields a record's page was told to show, for the resource the entry is of", async () => {
    const { project } = await projectWith({
      "formation.config.json": JSON.stringify({
        resources: [
          { schema: "schemas/task.json" },
          { schema: "schemas/expense.json", layout: { details: ["title", "status"] } },
          { schema: "schemas/note.ts", layout: { given: ["taskId"], details: ["text"] } },
        ],
      }),
    });
    const { detailsOf } = await project();
    const mounted = ["tasks", "expenses", "notes"];

    expect(detailsOf("expenses", mounted)).toEqual(["title", "status"]);
    // Whatever its schema is written in: the entry is the config's, and is not opened.
    expect(detailsOf("notes", mounted)).toEqual(["text"]);
    expect(detailsOf("tasks", mounted)).toBeUndefined();
    // No resource of the service, and no entry to read.
    expect(detailsOf("claims", mounted)).toBeUndefined();
    // An entry is known by its place. Where the service mounts another number
    // of resources than the config lists, no place says whose an entry is.
    expect(detailsOf("expenses", ["expenses"])).toBeUndefined();
    expect(detailsOf("expenses", [...mounted, "claims"])).toBeUndefined();
  });

  it("say what was typed beside the field it was typed for", async () => {
    const { form } = await projectWith({
      "formation.config.json": JSON.stringify({ resources: [{ schema: "schemas/expense.json" }] }),
      "schemas/expense.json": JSON.stringify(EXPENSE),
    });

    // A line of text, each with its field. Not a choice or a date, which a
    // page shows as something else.
    expect(
      (await form()).wordsOf({
        title: "first title",
        notes: "first notes",
        status: "draft",
        spentOn: "2026-01-02",
      }),
    ).toEqual([
      { field: "title", word: "first title" },
      { field: "notes", word: "first notes" },
    ]);
  });

  it("say only what a schema says is text to be text a page shows as it was typed", async () => {
    const { form } = await projectWith({
      "formation.config.json": JSON.stringify({ resources: [{ schema: "schemas/leaflet.json" }] }),
      "schemas/leaflet.json": JSON.stringify(LEAFLET),
    });

    // A word that may stand in place of a list is on no record's page, and a
    // choice said elsewhere in the schema is there by what it is called.
    expect(
      (await form()).wordsOf({
        title: "first title",
        subtitle: "first subtitle",
        contact: { kind: "phone", number: "first number" },
        readers: "anyone",
        status: "draft",
      }),
    ).toEqual([
      { field: "title", word: "first title" },
      { field: "subtitle", word: "first subtitle" },
    ]);
  });
});

/** Something on a page, as far as the run asks: how it is found, what it says of itself, and what is done to it. */
type Part = Readonly<{
  tag: string;
  role?: string;
  label: string;
  says: Readonly<Record<string, string>>;
  /** The control it is a part of. A kit draws a box of choices beside the control it hides. */
  of: string;
  press?: () => void;
  type?: (text: string) => void;
}>;

/** As much of a CSS selector as the run writes: what a part says of itself, or does not, one alternative or another. */
const fits = (selector: string, { says }: Part): boolean =>
  selector.split(",").some((alternative) =>
    [...alternative.matchAll(/(:not\()?\[([\w-]+)(\^?)="([^"]*)"\]/g)].every(
      ([, not, name = "", begins, value = ""]) => {
        const held = says[name];
        const does = begins === "^" ? held?.startsWith(value) === true : held === value;

        return does === (not === undefined);
      },
    ),
  );

/** What stands in for a `Locator`: some parts of a page, found again each time they are asked for. */
type Located = Readonly<{
  parts: () => readonly Part[];
  count: () => Promise<number>;
  or: (other: Located) => Located;
  first: () => Located;
  nth: (place: number) => Located;
  locator: (selector: string) => Located;
  getByRole: (role: string, options?: Readonly<{ name?: RegExp }>) => Located;
  allTextContents: () => Promise<readonly string[]>;
  evaluate: <Answer>(ask: (element: unknown) => Answer) => Promise<Answer>;
  click: () => Promise<void>;
  fill: (text: string) => Promise<void>;
  waitFor: () => Promise<void>;
}>;

const located = (parts: () => readonly Part[], page: () => readonly Part[]): Located => {
  /** The one there is. Playwright acts on nothing where there are two, or none. */
  const only = (): Part => {
    const [part, ...others] = parts();

    if (part === undefined || others.length > 0) {
      throw new Error(`${parts().length} of what is to be one`);
    }

    return part;
  };

  return {
    parts,
    count: () => Promise.resolve(parts().length),
    or: (other) => located(() => [...parts(), ...other.parts()], page),
    first: () => located(() => parts().slice(0, 1), page),
    nth: (place) => located(() => parts().slice(place, place + 1), page),
    locator: (selector) =>
      located(
        () =>
          selector === ".."
            ? page().filter((part) => parts().some((held) => held.of === part.of))
            : parts().filter((part) => fits(selector, part)),
        page,
      ),
    getByRole: (role, { name } = {}) =>
      located(
        () => parts().filter((part) => part.role === role && name?.test(part.label) !== false),
        page,
      ),
    allTextContents: () => Promise.resolve(parts().map(({ label }) => label)),
    evaluate: (ask) => {
      const { tag, says } = only();

      return Promise.resolve(
        ask({ tagName: tag, getAttribute: (name: string) => says[name] ?? null }),
      );
    },
    click: async () => only().press?.(),
    fill: async (text) => only().type?.(text),
    waitFor: () => Promise.resolve(),
  };
};

describe("a browser's run that fills in a form", () => {
  /** A form of a leaflet as a kit draws one, and what has been put in it, by the path of each control. */
  const leafletForm = () => {
    const held = new Map<string, string>();
    const open = new Map<string, readonly Part[]>();

    const box = (path: string, label: string): readonly Part[] => [
      {
        tag: "INPUT",
        role: "textbox",
        label,
        says: { name: path, type: "text" },
        of: path,
        type: (text) => held.set(path, text),
      },
    ];
    /** Drawn as something that is no control, beside a hidden one that has the path. */
    const choice = (path: string, label: string, offers: readonly string[]): readonly Part[] => [
      {
        tag: "DIV",
        role: "combobox",
        label,
        says: { role: "combobox" },
        of: path,
        press: () =>
          open.set(
            "choices",
            offers.map((offer) => ({
              tag: "LI",
              role: "option",
              label: offer,
              says: { role: "option" },
              of: offer,
              press: () => {
                held.set(path, offer);
                open.clear();
              },
            })),
          ),
      },
      { tag: "INPUT", label: "", says: { name: path, "aria-hidden": "true" }, of: path },
    ];
    const drawn = (): readonly Part[] => [
      ...box("title", "Title"),
      ...choice("contact", "Contact", ["Phone", "Post"]),
      ...(held.get("contact") === "Post"
        ? [
            ...box("contact.street", "Road"),
            ...choice("contact.speed", "How soon", ["Slow", "Fast"]),
          ]
        : []),
      ...(held.get("contact") === "Phone" ? box("contact.number", "Number") : []),
      ...choice("readers", "Readers", ["Anyone", "Named readers"]),
      ...(held.has("readers.0") ? box("readers.0", "Named reader") : []),
      ...(held.get("readers") === "Named readers"
        ? [
            {
              tag: "BUTTON",
              role: "button",
              label: "Add named reader",
              says: {},
              of: "add",
              press: () => held.set("readers.0", ""),
            },
          ]
        : []),
    ];
    const page = (): readonly Part[] => [...drawn(), ...(open.get("choices") ?? [])];

    return {
      held: () => Object.fromEntries(held),
      form: located(drawn, page),
      page: located(page, page),
    };
  };

  const filled = async (body: Body) => {
    const { form } = await projectWith({
      "formation.config.json": JSON.stringify({ resources: [{ schema: "schemas/leaflet.json" }] }),
      "schemas/leaflet.json": JSON.stringify(LEAFLET),
    });
    const drawn = leafletForm();
    const words = await (await form()).fillForm(drawn.page, drawn.form, "leaflets", body);

    return { held: drawn.held(), words };
  };

  it("says which of several shapes a field has, and fills in what that shape is made of", async () => {
    // The part that says which is not the first, and it has no control of its
    // own: the box at the field's path is the one that asks. The choice in it
    // is called something the run cannot read, and is found by its path.
    const { held, words } = await filled({
      title: "first title",
      contact: { street: "first street", speed: "fast", kind: "post" },
      readers: ["first reader"],
    });

    expect(held).toEqual({
      title: "first title",
      contact: "Post",
      "contact.street": "first street",
      "contact.speed": "Fast",
      readers: "Named readers",
      "readers.0": "first reader",
    });
    // And what was typed in it is handed on to be looked for, as its field's: a
    // record's page draws the shape a value has.
    expect(words).toEqual([
      { field: "title", word: "first title" },
      { field: "contact", word: "first street" },
      { field: "readers", word: "first reader" },
    ]);
  });

  it("picks the word that stands in place of a list, and another shape", async () => {
    expect(
      await filled({
        title: "first title",
        contact: { kind: "phone", number: "first number" },
        readers: "anyone",
      }),
    ).toEqual({
      held: {
        title: "first title",
        contact: "Phone",
        "contact.number": "first number",
        readers: "Anyone",
      },
      words: [
        { field: "title", word: "first title" },
        { field: "contact", word: "first number" },
      ],
    });
  });

  it("says so where the form offers no shape that a value has", async () => {
    await expect(
      filled({ title: "first title", contact: { kind: "pigeon", street: "first street" } }),
    ).rejects.toThrow(/none of the shapes offered is the one of .*pigeon.*: Phone, Post/);
  });
});

describe("a browser's run of an app", () => {
  const spec = readFileSync(join(RUN, "app.spec.ts"), "utf8");

  /** The lines of a test's step, from the line that names it to the one that ends it. */
  const stepOf = (text: string, name: string): string =>
    new RegExp(`\\n( *)await test\\.step\\(${name}[^]*?\\n\\1}\\);\\n`).exec(text)?.[0] ?? "";

  it("looks on a record's page for the text of the fields that page shows, and of no other", () => {
    // What is looked for is what is left of what was typed, after the fields
    // the config leaves out of the page have been taken out.
    expect(spec).toMatch(/const shown = detailsOf\(resource, mounted\);/);
    expect(spec).toMatch(
      /const drawn = \(field: string\): boolean => shown === undefined \|\| shown\.includes\(field\);/,
    );

    const reads = /const reads = async[^]*?\n {6}};\n/.exec(spec)?.[0] ?? "";

    // Nor for the key of a record this one points at: the page says what that
    // one is called in its place.
    expect(reads).toMatch(
      /\.filter\(\(\{ field \}\) => drawn\(field\) && !pointing\.includes\(field\)\)/,
    );
    expect(spec).toMatch(
      /const pointing = \(linked\.find\(\(one\) => one\.resource === resource\)\?\.needs \?\? \[\]\)\.map\(/,
    );
    // That there is a record at all is asked of either way a page draws one. A
    // page told to show a list and nothing else has no value beside a name.
    expect(reads).toMatch(
      /opened\.getByRole\("definition"\)\.or\(opened\.getByRole\("listitem"\)\)\.first\(\)/,
    );
    // And every time a record is read: after it is made, and after it is changed.
    expect(spec.match(/await reads\(/g) ?? []).toHaveLength(2);
    expect(spec).not.toMatch(/typedWords\.map\(\(word\)/);
  });

  it("moves a record only where its page draws the buttons, and reads its state only where the page shows it", () => {
    // A page makes moves for a resource that can be updated: a move is a
    // change of one field. The service publishes the moves either way.
    expect(spec).toMatch(
      /if \(\s*record !== undefined &&\s*stated !== undefined &&\s*to !== undefined &&\s*operations\.includes\("update"\)\s*\) \{/,
    );

    const moves = stepOf(spec, "`moves it to \\$\\{to\\}`");

    expect(moves).not.toBe("");
    // What the routes answered and what the page says of it are asked either
    // way. The word beside the state's name is asked where there is one.
    expect(moves).toMatch(/if \(!drawn\(stated\.field\)\) \{/);
    expect(moves).toMatch(
      /expect\(answer\)\.toMatchObject\(\{ status: 200, body: \{ \[stated\.field\]: to \} \}\);/,
    );
    expect(moves.indexOf("toBeGreaterThanOrEqual(0)")).toBeGreaterThan(
      moves.indexOf("if (!drawn(stated.field)) {"),
    );
  });
});

describe("what a template or a part gives a project to read its own files with", () => {
  /** Every file under a folder, by its path from there. */
  const filesIn = (folder: string): readonly string[] =>
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));

  const written = ["templates", "parts"]
    .flatMap((folder) => filesIn(join(PACKAGE, folder)))
    .filter((path) => /\.(?:ts|tsx|mjs|rs)$/.test(path))
    .map((path) => ({
      path: path.slice(PACKAGE.length).replaceAll("\\", "/"),
      text: readFileSync(path, "utf8"),
    }));

  /**
   * What a call is handed, from just after its opening bracket to the bracket
   * that closes it. None of the calls read here holds a bracket in a text.
   */
  const handed = (text: string, from: number): string => {
    const { end } = [...text.slice(from)].reduce(
      (held, character, place) =>
        held.end !== -1
          ? held
          : character === "("
            ? { ...held, depth: held.depth + 1 }
            : character !== ")"
              ? held
              : held.depth === 0
                ? { ...held, end: place }
                : { ...held, depth: held.depth - 1 },
      { depth: 0, end: -1 },
    );

    return text.slice(from, from + end);
  };

  /** Every place a file is read and parsed as JSON at once, with what the parser is handed. */
  const parsed = written.flatMap(({ path, text }) =>
    [...text.matchAll(/JSON\.parse\(\s*(?=\(?(?:await\s+)?readFile(?:Sync)?\()/g)].map((found) => ({
      path,
      reads: handed(text, found.index + found[0].length),
    })),
  );

  it("takes the mark off a config or a schema before it is parsed, in TypeScript and in a script", () => {
    // The manifest is npm's file, which npm reads with the mark or without.
    const theirs = parsed.filter(({ reads }) => !reads.includes('"package.json"'));

    // The service's own tests (the config, twice, and each schema), the app's tests
    // in the three templates that have an app, what stands in for the Rust
    // service in two of them, the browser's run (one reader for the config
    // and for each schema), and what `npm run dev` starts for the two ways
    // of asking who is calling.
    expect(theirs.map(({ path }) => path).sort()).toEqual([
      "parts/web-app/auth/client-certificate/scripts/dev.mjs",
      "parts/web-app/auth/oidc/dev/serve-identity.ts",
      "parts/web-app/auth/oidc/test/identity.test.ts",
      "parts/web-app/tests/playwright/test/browser/project.ts",
      "templates/fullstack/base/test/web.test.tsx",
      "templates/rust-fullstack-single/base/web/test/service.ts",
      "templates/rust-fullstack-single/base/web/test/web.test.tsx",
      "templates/rust-fullstack/base/web/test/service.ts",
      "templates/rust-fullstack/base/web/test/web.test.tsx",
      "templates/service/base/test/app.test.ts",
      "templates/service/base/test/app.test.ts",
      "templates/service/base/test/mcp.test.ts",
    ]);
    expect(
      theirs
        // However the line is broken: a long one has each argument on its own.
        .filter(({ reads }) => !/\)\s*\.replace\(\s*\/\^\\uFEFF\/,\s*"",?\s*\),?\s*$/.test(reads))
        .map(({ path, reads }) => `${path}: ${reads.replace(/\s+/g, " ")}`),
    ).toEqual([]);
  });

  it("takes the mark off the config before it is parsed, in Rust", () => {
    const included = written.flatMap(({ path, text }) =>
      [...text.matchAll(/include_str!\("[^"]*formation\.config\.json"\)(\.\w+\([^)]*\))?/g)].map(
        (found) => ({ path, then: found[1] ?? "" }),
      ),
    );

    expect(included.map(({ path }) => path)).toEqual([
      "templates/rust-service/base/tests/app.rs",
      "templates/rust-service/base/tests/app.rs",
      "templates/rust-service/base/tests/app.rs",
    ]);
    expect(included.map(({ then }) => then)).toEqual([
      ".trim_start_matches('\\u{feff}')",
      ".trim_start_matches('\\u{feff}')",
      ".trim_start_matches('\\u{feff}')",
    ]);
  });

  it("starts npm run dev from a config that begins with the mark, where the roles are read from it", async () => {
    const folder = await mkdtemp(join(tmpdir(), "dev-marked-"));

    onTestFinished(() =>
      rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }),
    );

    await mkdir(join(folder, "scripts"));
    await copyFile(
      join(PACKAGE, "parts", "web-app", "auth", "client-certificate", "scripts", "dev.mjs"),
      join(folder, "scripts", "dev.mjs"),
    );
    await writeFile(
      join(folder, "package.json"),
      JSON.stringify({
        name: "dev-marked",
        private: true,
        type: "module",
        // In place of the service: what it would have been told, written
        // down. And in place of the app, something that ends once that is.
        scripts: { "dev:api": "node told.mjs", "dev:web": "node told.mjs" },
      }),
    );
    await writeFile(
      join(folder, "told.mjs"),
      'import { writeFileSync } from "node:fs";\nwriteFileSync("told.json", process.env.CLIENT_CERT_ROLES ?? "null");\n',
    );
    await writeFile(
      join(folder, "formation.config.json"),
      `${MARK}${JSON.stringify({ resources: [{ access: { write: ["editor"] } }] })}`,
      "utf8",
    );

    const { CLIENT_CERT_ROLES: _roles, DEV_CLIENT_SUBJECT: _subject, ...shell } = process.env;
    const script = spawn(process.execPath, [join("scripts", "dev.mjs")], {
      cwd: folder,
      env: shell,
      stdio: "ignore",
    });

    await new Promise((ended) => {
      script.once("exit", ended);
    });

    expect(
      Object.values(
        JSON.parse(await readFile(join(folder, "told.json"), "utf8").catch(() => "{}")) as Readonly<
          Record<string, readonly string[]>
        >,
      ),
    ).toEqual([["editor"]]);
  }, 60_000);
});
