import { partIds, templateIds } from "@formationjs/project";
import {
  dataLibraries,
  dataLibraryIds,
  graphIds,
  graphs,
  stateLibraries,
  stateLibraryIds,
} from "@formationjs/registry";
import { describe, expect, it } from "vitest";

import type { DescribedCommand, DescribedOption } from "./describe.js";
import { CHOICES, PRODUCES, describeProgram } from "./describe.js";
import { buildProgram } from "./program.js";

// The description is read off the program that parses the command line, so
// most of it cannot drift. The two tables in `describe.ts` that are *not* read
// off it (which flags take a closed set of values, and what each command
// writes) are tied back to it here.

const description = describeProgram(buildProgram());

const command = (name: string): DescribedCommand => {
  const found = description.commands.find((entry) => entry.name === name);

  if (found === undefined) throw new Error(`no command "${name}"`);
  return found;
};

const option = (commandName: string, flag: string): DescribedOption => {
  const found = command(commandName).options.find((entry) => entry.flag === flag);

  if (found === undefined) throw new Error(`"${commandName}" has no ${flag}`);
  return found;
};

describe("the two hand-kept tables name things that exist", () => {
  it("has a real command and flag behind every set of choices", () => {
    const flags = description.commands.flatMap((entry) =>
      entry.options.map((described) => `${entry.name} ${described.flag}`),
    );

    expect(Object.keys(CHOICES).filter((key) => !flags.includes(key))).toEqual([]);
  });

  it("has a real command behind every list of files", () => {
    const names = description.commands.map((entry) => entry.name);

    expect(Object.keys(PRODUCES).filter((key) => !names.includes(key))).toEqual([]);
  });
});

describe("what is read off the program", () => {
  it("lists every command, the ones that generate nothing included", () => {
    expect(description.commands.map((entry) => entry.name)).toEqual([
      "generate",
      "resource",
      "create",
      "check-template",
      "sync",
      "adopt",
      "schemas",
      "upgrade",
      "add",
      "suggest",
      "describe",
      "wizard",
    ]);
    expect(command("wizard").produces).toBeUndefined();
  });

  it("says which flags a command refuses to run without", () => {
    expect(option("generate", "--state").required).toBe(true);
    expect(option("generate", "--out").required).toBe(false);
    expect(option("resource", "--api").required).toBe(false);
  });

  it("tells a switch from a flag with a value, and a list from a single value", () => {
    expect(option("generate", "--dry-run").value).toBeUndefined();
    expect(option("generate", "--out").value).toBe("dir");
    expect(option("generate", "--tests").list).toBe(true);
    expect(option("resource", "--operations").list).toBe(true);
    expect(option("resource", "--key").list).toBe(false);
  });

  it("carries a default that tells a reader something, and not one that does not", () => {
    expect(option("resource", "--out").default).toBe("./src/server");
    expect(option("generate", "--framework").default).toBe("react");
    expect("default" in option("generate", "--force")).toBe(false);
    expect("default" in option("generate", "--tests")).toBe(false);
  });

  it("offers machine-readable output on every command that generates", () => {
    expect(
      ["generate", "resource", "create", "sync", "add"].map((name) => option(name, "--json").value),
    ).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });
});

describe("what is read off the registry", () => {
  it("lists every value of an axis with its status, planned ones included", () => {
    const states = option("generate", "--state").choices ?? [];

    expect(states.map((choice) => choice.id)).toEqual([...stateLibraryIds]);
    expect(states.map((choice) => choice.status)).toEqual(
      stateLibraryIds.map((id) => stateLibraries[id].status),
    );
    expect(states.some((choice) => choice.status === "planned")).toBe(true);
  });

  it("offers each supported major of a UI library as a choice of its own", () => {
    const ids = (option("generate", "--ui").choices ?? []).map((choice) => choice.id);

    expect(ids).toEqual(expect.arrayContaining(["mui", "mui@7", "mui@9"]));
  });

  it("lists the operations a resource can be limited to", () => {
    expect((option("resource", "--operations").choices ?? []).map((choice) => choice.id)).toEqual([
      "list",
      "read",
      "create",
      "update",
      "delete",
    ]);
  });

  it("lists the same closed sets for add as for resource, which takes the same flags", () => {
    expect(option("add", "--operations").choices).toEqual(
      option("resource", "--operations").choices,
    );
    expect(option("add", "--schema").choices).toEqual(option("resource", "--schema").choices);
  });

  it("lists the templates a project can start from, planned ones included", () => {
    expect(
      (option("create", "--template").choices ?? []).map((choice) => [choice.id, choice.status]),
    ).toEqual([
      ["service", "available"],
      ["rust-service", "available"],
      ["spring-service", "available"],
      ["fullstack", "available"],
      ["rust-fullstack", "available"],
      ["rust-fullstack-single", "available"],
    ]);
  });

  // A part is laid out as a template is and kept beside them, and is not
  // something to start from. This description is the list a person and an
  // agent both choose from (the MCP server's `describe` answers with it),
  // so it is here that a part must not turn up.
  it("offers no part as something to start a project from", () => {
    const offered = option("create", "--template").choices ?? [];

    expect(partIds.length).toBeGreaterThan(0);
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.filter((choice) => (partIds as readonly string[]).includes(choice.id))).toEqual(
      [],
    );
    expect(offered.map((choice) => choice.id)).toEqual(templateIds);
    // Nor anywhere else in it: no command takes one, and no flag lists one.
    expect(partIds.filter((id) => JSON.stringify(description).includes(`"${id}"`))).toEqual([]);
  });

  it("offers the ways of identifying a caller that a template has files for, and no other", () => {
    // What is offered is what some template has a layer for: a way that is
    // only in the registry cannot be created with, and is not said here to be.
    expect(
      (option("create", "--auth").choices ?? []).map((choice) => [choice.id, choice.status]),
    ).toEqual([
      ["none", "available"],
      ["oidc", "available"],
      ["client-certificate", "available"],
    ]);
  });

  it("offers the registry's data libraries and graphs to a create, each with its status, and none", () => {
    // Read off the registry, so a library or a graph that comes to be
    // written is offered with nothing here to change. `none` is the first
    // of both: a word of this command's for data, and the registry's own for
    // a graph.
    expect(
      (option("create", "--data").choices ?? []).map((choice) => [choice.id, choice.status]),
    ).toEqual([
      ["none", "available"],
      ...dataLibraryIds.map((id) => [id, dataLibraries[id].status]),
    ]);
    expect(
      (option("create", "--graphql").choices ?? []).map((choice) => [choice.id, choice.status]),
    ).toEqual(graphIds.map((id) => [id, graphs[id].status]));
    expect(graphIds[0]).toBe("none");
    // And each says where it is written and that its package is listed.
    expect(option("create", "--data").description).toContain('"data" under "web"');
    expect(option("create", "--graphql").description).toContain('"graphql" under "server"');
    expect(["--data", "--graphql"].map((flag) => option("create", flag).description)).toEqual([
      expect.stringContaining("package.json"),
      expect.stringContaining("package.json"),
    ]);
  });

  it("offers a create the browser's runs a template has, and a form the runners of a component", () => {
    // Two flags of one name, and neither offers what the other takes: a
    // choice listed as available and then refused is a list that is wrong.
    expect(
      (option("create", "--tests").choices ?? []).map((choice) => [choice.id, choice.status]),
    ).toEqual([
      ["none", "available"],
      ["playwright", "available"],
    ]);
    expect(
      (option("generate", "--tests").choices ?? []).map((choice) => [choice.id, choice.status]),
    ).toEqual([
      ["vitest", "planned"],
      ["jest", "planned"],
    ]);
  });

  it("leaves a free-form flag without choices", () => {
    expect(option("resource", "--key").choices).toBeUndefined();
    expect(option("generate", "--name").choices).toBeUndefined();
  });
});

describe("what a run writes", () => {
  it("names the resource folder's files by the emitters' own module names", () => {
    expect(command("resource").produces?.files.map((file) => file.path)).toEqual([
      "schema.ts",
      "model.ts",
      "repository.ts",
      "handlers.ts",
      "openapi.ts",
      "example.ts",
      "routes.ts",
      "table.sql",
      "repository.postgres.ts",
      "client.ts",
      "index.ts",
      "<Name>ListTable.tsx",
      "<Name>ListPage.tsx",
      "use<Name>ListPage.ts",
      "<Name>Details.tsx",
      "<Name>DetailsPage.tsx",
      "use<Name>DetailsPage.ts",
      // A folder, not a module: the form `generate` writes, for the input.
      "<Name>Form/",
    ]);
  });

  it("lists the web side of a resource as a folder of its own, with nothing of a server in it", () => {
    const produces = command("resource").produces;
    const paths = (produces?.web?.files ?? []).map((file) => file.path);

    expect(produces?.web?.folder).toBe("<web-out>/<plural-name>");
    expect(produces?.web?.when).toContain("--web-out, beside --api axum");
    expect(paths).toEqual([
      "schema.ts",
      "model.ts",
      "types.ts",
      "client.ts",
      "index.ts",
      "<Name>ListTable.tsx",
      "<Name>ListPage.tsx",
      "use<Name>ListPage.ts",
      "<Name>Details.tsx",
      "<Name>DetailsPage.tsx",
      "use<Name>DetailsPage.ts",
      "<Name>Form/",
    ]);
    // The one file a web side has that the folder beside TypeScript routes
    // does not, and none of the files only a server has a use for.
    expect(
      paths.filter((path) => !(produces?.files ?? []).some((file) => file.path === path)),
    ).toEqual(["types.ts"]);
    expect(
      ["repository.ts", "handlers.ts", "routes.ts", "openapi.ts", "table.sql"].filter((path) =>
        paths.includes(path),
      ),
    ).toEqual([]);
    // What is drawn is the same files in both folders, so it is described in
    // the same words: an agent told of one has been told of the other.
    expect(
      (produces?.web?.files ?? [])
        .filter((file) => /Name/.test(file.path) || file.path === "client.ts")
        .filter(
          (file) =>
            !(produces?.files ?? []).some(
              (other) =>
                other.path === file.path && other.role === file.role && other.when === file.when,
            ),
        ),
    ).toEqual([]);
  });

  it("says what --web-out is for, what needs it and where it is refused", () => {
    const said = option("resource", "--web-out");

    expect(said.value).toBe("dir");
    expect(said.required).toBe(false);
    // No default: left out, there is no second folder.
    expect(said.default).toBeUndefined();
    expect(
      [
        "beside --api axum only",
        "nothing that is a server",
        // Not every web side has these two, and the help does not say it has.
        "types.ts for a resource that can be listed or that takes a body it can refuse",
        "client.ts with --client",
        "a folder apart from --out",
        "--client, --state and --list need it there",
        "beside a TypeScript API",
        "it is refused",
      ].filter((part) => !said.description.includes(part)),
    ).toEqual([]);
    expect(option("resource", "--client").description).toContain(
      "beside --api axum it needs --web-out",
    );
    expect(description.result["files"]).toContain("--web-out has two folders");
  });

  it("says a project's config can ask for a web side, and where one goes beside a service in Rust", () => {
    const summary = (name: string): string =>
      description.commands.find((command) => command.name === name)?.summary ?? "";

    // The two commands that write one, in the words of the config that asks.
    expect(
      [
        'With a "web" section in the config',
        "its form, its table, its pages",
        "the module that lists the pages",
        "beside the routes where those are TypeScript",
        'where they are Rust in a folder of its own under the directory that section\'s "out" names',
      ].filter((part) => !summary("sync").includes(part)),
    ).toEqual([]);
    expect(summary("add")).toContain('with a "web" section, its web side and its page');
    // And what a run then lists, for whoever reads `files`.
    expect(description.result["files"]).toContain(
      'every resource of a project whose service is in Rust and whose config has a "web" section',
    );
  });

  it("says the page narrows its list to a range, and how a day stands for a point in time", () => {
    // An agent that is not told the page has these writes its own beside them,
    // and one not told a point in time is picked as a day takes the page for
    // something that asks to the hour.
    const role = (path: string): string =>
      command("resource").produces?.files.find((file) => file.path === path)?.role ?? "";

    expect(
      ["a range", "a least and a most", "a day", "time zone"].filter(
        (said) => !role("<Name>ListPage.tsx").includes(said),
      ),
    ).toEqual([]);
    expect(
      ["the two ends of a range", "the routes' own name", "millisecond"].filter(
        (said) => !role("use<Name>ListPage.ts").includes(said),
      ),
    ).toEqual([]);
  });

  it("documents the --json document field by field", () => {
    expect(Object.keys(description.result)).toEqual([
      "ok",
      "command",
      "name",
      "stack",
      "files",
      "diagnostics",
      "problem",
      "blocked",
      // What a refused run says beside the paths: the lines, and where they belong.
      "standing",
      "reproduce",
      // A run of `check-template` carries it, and nothing else says what its
      // four numbers are.
      "checked",
      // And a run of `suggest`, this.
      "suggested",
      // A run of `create` carries it, so the description of a run has to.
      "next",
    ]);
  });

  it("says what each part of a refusal means, and each answer to where a change belongs", () => {
    const standing = description.result["standing"] ?? "";

    // An agent is handed `belongs` as a word and no sentence. A word the
    // description does not explain is a refusal it cannot act on.
    expect(
      ['"drawn"', '"derived"', '"unrecorded"', "path", "diff", "belongs", "moved"].filter(
        (word) => !standing.includes(word),
      ),
    ).toEqual([]);
    // Which side of the diff is whose, or `--force` is passed blind.
    expect(standing).toContain('a line that begins "-" is formation\'s');
    expect(standing).toContain('--force discards the "+" lines');
    expect(description.result["problem"]).toContain("see blocked and standing");
  });

  it("says every way a run can fail, and every status a file can have", () => {
    // Each is a word an agent branches on. One that the description does not
    // explain is one it has to guess the meaning of.
    expect(
      ["usage", "input", "blocked", "io", "bug"].filter(
        (problem) => !description.result["problem"]?.includes(`"${problem}"`),
      ),
    ).toEqual([]);
    expect(
      ["written", "unchanged", "planned", "removed"].filter(
        (status) => !description.result["files"]?.includes(`"${status}"`),
      ),
    ).toEqual([]);
  });

  it("says what create --force does to the files that are there", () => {
    expect(option("create", "--force").description).toContain("replacing files of the same name");
  });
});
