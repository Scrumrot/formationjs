import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AskJev, JevOutcome } from "./jev.js";
import { JEV_ENDPOINT, JEV_MODEL } from "./jev.js";
import { executeResource } from "./resource.js";
import type { SuggestService } from "./suggest.js";
import { executeSuggest } from "./suggest.js";
import type { JevAnswer, JevRequest } from "./suggest-questions.js";

const EMPLOYEE = {
  title: "Employee",
  description: "A person employed by the company.",
  type: "object",
  required: ["employeeNumber"],
  properties: {
    employeeNumber: { type: "string" },
    notes: { type: "string", default: "Nothing yet." },
    dateCreated: { type: "string", format: "date-time" },
  },
};

/** Nothing a name would say more about: a key called `id`, and a number. */
const SETTLED = {
  title: "Reading",
  type: "object",
  properties: { id: { type: "string" }, value: { type: "number" } },
};

const KEY = "a-key-for-tests";

/** A directory with the schemas in it, removed after. */
const withSchema = async <T>(body: (cwd: string) => Promise<T>): Promise<T> => {
  const cwd = await mkdtemp(join(tmpdir(), "formation-suggest-"));

  try {
    await writeFile(join(cwd, "employee.json"), JSON.stringify(EMPLOYEE));
    await writeFile(join(cwd, "reading.json"), JSON.stringify(SETTLED));

    return await body(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};

/** What formation's rule writes for the plural, which a test leaves read as right. */
const RULED = "plural:is:Employees";

/**
 * A service that says yes to the questions named and no to the rest, and
 * keeps the key and the requests it was given.
 */
const answering = (
  yes: readonly string[],
  key: string | undefined,
): Readonly<{ service: SuggestService; keys: string[]; requests: JevRequest[] }> => {
  const keys: string[] = [];
  const requests: JevRequest[] = [];

  return {
    keys,
    requests,
    service: {
      key,
      asking: (given): AskJev => {
        keys.push(given);

        return (request) => {
          requests.push(request);

          return Promise.resolve({
            kind: "answered",
            model: "jev-that-answered",
            inputTokens: 100,
            answers: Object.fromEntries(
              Object.entries(request.questions).map(([id, question]): [string, JevAnswer] => {
                const first =
                  question.type === "choice"
                    ? // The rule's own plural, whichever end of the list it is at.
                      (Object.keys(question.criteria).at(id.endsWith("-reversed") ? -1 : 0) ?? "")
                    : "";

                return question.type === "noul"
                  ? [id, { type: "noul", noul: yes.includes(id) || id === RULED ? 0.93 : 0.04 }]
                  : [id, { type: "choice", choice: first, probabilities: { [first]: 0.9 } }];
              }),
            ),
          });
        };
      },
    },
  };
};

const failing = (outcome: JevOutcome): SuggestService => ({
  key: KEY,
  asking: () => () => Promise.resolve(outcome),
});

describe("formation suggest", () => {
  it("asks, and makes of the answers a flag to pass and a keyword to write", () =>
    withSchema(async (cwd) => {
      const { service, keys, requests } = answering(["key:employeeNumber", "box:notes"], KEY);
      const run = await executeSuggest("employee.json", { dryRun: false }, cwd, service);

      expect(run).toMatchObject({ ok: true, command: "suggest", name: "Employee", files: [] });
      expect(keys).toEqual([KEY]);
      expect(run.suggested).toMatchObject({
        endpoint: JEV_ENDPOINT,
        // The one that answered, and not the one that was asked for.
        model: "jev-that-answered",
        sent: true,
        inputTokens: 100,
        unsettled: [],
      });
      expect(
        run.suggested?.suggestions.map(({ kind, field, change }) => [kind, field, change]),
      ).toEqual([
        ["key", "employeeNumber", "--key employeeNumber"],
        ["multiline", "notes", '"format": "multiline"'],
      ]);
      // What the run reports having sent is what was sent.
      expect(run.suggested?.requests).toEqual(requests);
      expect(requests[0]?.model).toBe(JEV_MODEL);
      expect(run.suggested?.questions).toBe(Object.keys(requests[0]?.questions ?? {}).length);
      // And none of it is a value from the schema, nor where the schema is.
      expect(JSON.stringify(requests)).not.toMatch(/Nothing yet|formation-suggest-/);
    }));

  it("does not ask about what the caller has settled", () =>
    withSchema(async (cwd) => {
      const { service, requests } = answering([], KEY);

      await executeSuggest(
        "employee.json",
        { key: "employeeNumber", plural: "Staff", model: "another", dryRun: false },
        cwd,
        service,
      );

      expect(requests[0]?.model).toBe("another");
      expect(
        Object.keys(requests[0]?.questions ?? {}).filter((id) => /^(key|plural):/.test(id)),
      ).toEqual([]);
    }));

  it("under --dry-run says what it would send, sends nothing and needs no key", () =>
    withSchema(async (cwd) => {
      const { service, keys, requests } = answering([], undefined);
      const run = await executeSuggest("employee.json", { dryRun: true }, cwd, service);

      expect(run.ok).toBe(true);
      expect(keys).toEqual([]);
      expect(requests).toEqual([]);
      expect(run.suggested).toMatchObject({ sent: false, suggestions: [], model: JEV_MODEL });
      expect(Object.keys(run.suggested?.requests[0]?.questions ?? {})).toContain(
        "created:dateCreated",
      );
    }));

  it("sends nothing, and needs no key, where a schema leaves nothing to ask", () =>
    withSchema(async (cwd) => {
      const { service, keys, requests } = answering([], undefined);
      const run = await executeSuggest(
        "reading.json",
        { plural: "Readings", dryRun: false },
        cwd,
        service,
      );

      expect(run).toMatchObject({ ok: true, diagnostics: [] });
      expect(run.suggested).toMatchObject({ sent: false, questions: 0, requests: [] });
      expect(keys).toEqual([]);
      expect(requests).toEqual([]);
    }));

  it.each([undefined, "", "   "])("is refused with no key to ask with (%j)", (key) =>
    withSchema(async (cwd) => {
      const { service, requests } = answering([], key);
      const run = await executeSuggest("employee.json", { dryRun: false }, cwd, service);

      expect(run).toMatchObject({ ok: false, problem: "usage" });
      expect(run.diagnostics.map(({ code }) => code)).toEqual(["suggest/no-key"]);
      expect(run.suggested).toBeUndefined();
      expect(requests).toEqual([]);
    }),
  );

  it.each(["two words", "a-key\nx-injected: 1", "café"])(
    "is refused with a key no header carries, and does not repeat it (%j)",
    (key) =>
      withSchema(async (cwd) => {
        const { service, keys, requests } = answering([], key);
        const run = await executeSuggest("employee.json", { dryRun: false }, cwd, service);

        // Before `fetch` gets to refuse it, in an error that quotes the header.
        expect(run).toMatchObject({ ok: false, problem: "usage" });
        expect(run.diagnostics.map(({ code }) => code)).toEqual(["suggest/no-key"]);
        expect(JSON.stringify(run)).not.toContain(key);
        expect(keys).toEqual([]);
        expect(requests).toEqual([]);
      }),
  );

  it("asks with the key as it is, less the line break a file or a shell left on it", () =>
    withSchema(async (cwd) => {
      const { service, keys } = answering([], `${KEY}\r\n`);

      await executeSuggest("employee.json", { dryRun: false }, cwd, service);

      expect(keys).toEqual([KEY]);
    }));

  it.each([
    ["refused", "usage"],
    ["limited", "io"],
    ["unavailable", "io"],
    // The model was formation's own choice, so a request refused is formation's bug.
    ["rejected", "bug"],
    ["unreadable", "io"],
  ] as const)("suggests nothing when the service has %s", (reason, problem) =>
    withSchema(async (cwd) => {
      const run = await executeSuggest(
        "employee.json",
        { dryRun: false },
        cwd,
        failing({ kind: "failed", reason, detail: "what it said" }),
      );

      expect(run).toMatchObject({ ok: false, problem });
      expect(run.diagnostics.map(({ code }) => code)).toEqual(["suggest/unanswered"]);
      expect(run.diagnostics[0]?.message).toContain("what it said");
      // No answer is not the answer "no": the run failed, and what it carries
      // is what it sent, which left the machine all the same.
      expect(run.suggested).toMatchObject({ sent: true, suggestions: [], unsettled: [] });
      expect(Object.keys(run.suggested?.requests[0]?.questions ?? {})).toContain(
        "key:employeeNumber",
      );
    }),
  );

  it("calls a request refused over a model the caller named the caller's to fix", () =>
    withSchema(async (cwd) => {
      const run = await executeSuggest(
        "employee.json",
        { model: "no-such-model", dryRun: false },
        cwd,
        failing({ kind: "failed", reason: "rejected", detail: "Unknown model: no-such-model" }),
      );

      expect(run).toMatchObject({ ok: false, problem: "usage" });
      expect(run.diagnostics[0]?.message).toContain("check --model no-such-model");
    }));

  it("says what is wrong with a schema it cannot read, and asks nothing", () =>
    withSchema(async (cwd) => {
      const { service, requests } = answering([], KEY);

      expect(await executeSuggest("missing.json", { dryRun: false }, cwd, service)).toMatchObject({
        ok: false,
        problem: "input",
      });
      expect(
        await executeSuggest("employee.json", { key: "nope", dryRun: false }, cwd, service),
      ).toMatchObject({ ok: false, problem: "input" });
      expect(await executeSuggest("employee.txt", { dryRun: false }, cwd, service)).toMatchObject({
        ok: false,
        problem: "usage",
      });
      expect(requests).toEqual([]);
    }));
});

/**
 * The promise the command's own description makes of every other one. A
 * project is generated, checked and synced with no network, where there is
 * none to be had; so the one module that reaches for one is the only one
 * that may, and only `suggest` may reach for that module.
 *
 * Held by reading every package's own source as a program and not as text:
 * a generator is full of the text of programs that do use a network (the
 * client it writes calls `fetch`), and none of that is formation using one.
 * What this does not see is what a dependency does, or a program formation
 * starts; the claim made of it is no wider than that.
 */
describe("the network", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const packages = join(here, "..", "..");

  /** Every package's own source, by `package/src/file`, tests left out. */
  const sources = async (): Promise<Readonly<Record<string, ts.SourceFile>>> => {
    const names = await readdir(packages);
    const files = await Promise.all(
      names.map(async (name) =>
        (await readdir(join(packages, name, "src"), { recursive: true }).catch(() => []))
          .map((file) => file.replaceAll("\\", "/"))
          .filter((file) => /\.(ts|tsx|mts)$/.test(file) && !/\.test\.(ts|tsx|mts)$/.test(file))
          .map((file) => `${name}/src/${file}`),
      ),
    );

    return Object.fromEntries(
      await Promise.all(
        files
          .flat()
          .map(
            async (file) =>
              [
                file,
                ts.createSourceFile(
                  file,
                  await readFile(join(packages, file), "utf8"),
                  ts.ScriptTarget.Latest,
                  true,
                ),
              ] as const,
          ),
      ),
    );
  };

  const nodesOf = (node: ts.Node): readonly ts.Node[] => [
    node,
    ...node.getChildren().flatMap(nodesOf),
  ];

  /** The modules a file names: imported, exported from, `import()`ed or `require`d. */
  const namedBy = (file: ts.SourceFile): readonly string[] =>
    nodesOf(file).flatMap((node) => {
      const named =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isCallExpression(node) &&
              (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
                (ts.isIdentifier(node.expression) && node.expression.text === "require"))
            ? node.arguments[0]
            : undefined;

      return named !== undefined && ts.isStringLiteralLike(named) ? [named.text] : [];
    });

  /** What Node, and what is commonly installed, opens a connection with. */
  const CONNECTING = new Set([
    "http",
    "https",
    "http2",
    "net",
    "tls",
    "dgram",
    "dns",
    "undici",
    "node-fetch",
    "cross-fetch",
    "axios",
    "got",
    "ky",
    "superagent",
    "ws",
  ]);
  const connects = (module: string): boolean =>
    CONNECTING.has(module.replace(/^node:/, "").split("/")[0] ?? "");

  /** What a runtime gives every program for the same. */
  const GLOBALS = new Set(["fetch", "WebSocket", "XMLHttpRequest", "EventSource", "sendBeacon"]);
  const GLOBAL_OBJECTS = new Set(["globalThis", "global", "window", "self", "navigator"]);

  /** Whether an identifier is only the name of a member or a declaration, and not a use. */
  const isOnlyAName = (node: ts.Identifier): boolean => {
    const parent: ts.Node & { name?: ts.Node } = node.parent;

    return ts.isPropertyAccessExpression(parent) && parent.name === node
      ? // `client.fetch` is somebody's member. `globalThis.fetch` is the thing itself.
        !(ts.isIdentifier(parent.expression) && GLOBAL_OBJECTS.has(parent.expression.text))
      : // `{ fetch }` is a use, though it is also a name.
        parent.name === node && !ts.isShorthandPropertyAssignment(parent);
  };

  /** The network globals a file uses, by name. */
  const reachedBy = (file: ts.SourceFile): readonly string[] =>
    nodesOf(file).flatMap((node) =>
      ts.isIdentifier(node) && GLOBALS.has(node.text) && !isOnlyAName(node)
        ? [node.text]
        : ts.isElementAccessExpression(node) &&
            ts.isStringLiteralLike(node.argumentExpression) &&
            GLOBALS.has(node.argumentExpression.text)
          ? [node.argumentExpression.text]
          : [],
    );

  const filesWhere = (
    files: Readonly<Record<string, ts.SourceFile>>,
    holds: (file: ts.SourceFile, name: string) => boolean,
  ): readonly string[] =>
    Object.entries(files)
      .filter(([name, file]) => holds(file, name))
      .map(([name]) => name)
      .toSorted();

  it("is reached from one module of all the packages, which only suggest uses", async () => {
    const files = await sources();

    // Enough of them that a wrong path would not pass for "none found".
    expect(Object.keys(files).length).toBeGreaterThan(100);
    expect(filesWhere(files, (file) => namedBy(file).some(connects))).toEqual([]);
    expect(filesWhere(files, (file) => reachedBy(file).length > 0)).toEqual(["cli/src/jev.ts"]);
    // `index.ts` passes both on to whoever builds on the CLI; nothing in formation does.
    expect(filesWhere(files, (file) => namedBy(file).includes("./jev.js"))).toEqual([
      "cli/src/index.ts",
      "cli/src/suggest.ts",
    ]);
    expect(
      filesWhere(
        files,
        (file, name) => name.startsWith("cli/src/") && namedBy(file).includes("./suggest.js"),
      ),
    ).toEqual(["cli/src/index.ts", "cli/src/program.ts"]);
    expect(
      filesWhere(
        files,
        (file, name) => !name.startsWith("cli/src/") && /executeSuggest|askJevWith/.test(file.text),
      ),
    ).toEqual([]);
  }, 60_000);

  it("is not reached from the MCP server, which does not offer suggest at all", async () => {
    const files = await sources();

    expect(
      filesWhere(
        files,
        (file, name) => name.startsWith("mcp/src/") && /suggest|jev/i.test(file.text),
      ),
    ).toEqual([]);
  }, 60_000);

  describe("at run time", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("is not asked for by a resource generated with everything it can have", () =>
      withSchema(async (cwd) => {
        const fetched = vi.fn(() => Promise.reject(new Error("no network in a test")));

        vi.stubGlobal("fetch", fetched);

        const run = await executeResource(
          "employee.json",
          {
            api: "hono",
            db: "postgres",
            client: "fetch",
            openapi: true,
            operations: [],
            out: "out",
            force: false,
            dryRun: true,
          },
          cwd,
        );

        expect(run.ok).toBe(true);
        expect(run.files.length).toBeGreaterThan(3);
        expect(fetched).not.toHaveBeenCalled();
      }));
  });
});
