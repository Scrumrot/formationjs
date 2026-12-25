import { inspect } from "node:util";

import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { CONTAINED, FAILED_MESSAGE, answeredOnHono, contained } from "./emit-failure.js";

// What a generated route makes of a failure, run.
//
// `contained` is emitted as text, and what it has to get right is what a
// framework is handed and what is written down, which no assertion about text
// can show. So the text is compiled the way the project it lands in would
// compile it, and called. That Express and Fastify then answer what they are
// handed with their own 500 is checked where they are:
// `examples/golden-api/src/graphql-bindings.test.ts`.

type Contained = <Answer>(route: () => Promise<Answer>) => Promise<Answer>;

const run = (framework: "Express" | "Fastify"): Contained =>
  new Function(
    `${
      ts.transpileModule(contained(framework).join("\n"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText
    }\nreturn ${CONTAINED};`,
  )() as Contained;

/** What a route failed with as a framework would be handed it, and what was written down. */
const failing = async (thrown: unknown) => {
  const written = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const handed: unknown = await run("Express")(() => Promise.reject(thrown)).then(
    () => undefined,
    (error: unknown) => error,
  );
  const lines = written.mock.calls;

  written.mockRestore();

  return { handed, lines };
};

describe("a route that does not fail", () => {
  it("answers what it answers, and writes nothing down", async () => {
    const written = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(run("Express")(async () => "answered")).resolves.toBe("answered");
    await expect(run("Fastify")(async () => undefined)).resolves.toBeUndefined();
    expect(written).not.toHaveBeenCalled();
    written.mockRestore();
  });
});

describe("a route that fails", () => {
  // Everything Express and Fastify read off an error, at once.
  const marked = (): Error =>
    Object.assign(new Error("connect ECONNREFUSED 10.1.2.3:5432"), {
      status: 403,
      statusCode: 404,
      headers: { "x-why": "hunter2" },
      code: "FST_ERR_CTP_INVALID_MEDIA_TYPE",
      expose: true,
      validation: [],
    });

  it("hands on an error that carries nothing: its own message, and no property of the failure's", async () => {
    const { handed } = await failing(marked());

    expect(handed).toBeInstanceOf(Error);
    expect((handed as Error).message).toBe(FAILED_MESSAGE);
    expect(FAILED_MESSAGE).toBe("Internal Server Error");
    // Nothing a framework could read: no status, no headers, no code, and no
    // cause through which to reach any of them.
    expect(Object.keys(handed as Error)).toEqual([]);
    expect((handed as Error).cause).toBeUndefined();
    expect(handed).not.toHaveProperty("status");
    expect(handed).not.toHaveProperty("statusCode");
    expect(handed).not.toHaveProperty("headers");
    expect(handed).not.toHaveProperty("code");
    expect(`${(handed as Error).stack}`).not.toMatch(/ECONNREFUSED|hunter2/);
  });

  it("writes down what failed, as it was, once", async () => {
    const failure = marked();
    const { lines } = await failing(failure);

    expect(lines).toEqual([[failure]]);
  });

  it.each([
    ["text", "route"],
    ["nothing at all", undefined],
    ["null", null],
    ["an object that is no error", { statusCode: 404, message: "said by something else" }],
  ])("does the same for a failure that is no Error: %s", async (_what, thrown) => {
    const { handed, lines } = await failing(thrown);

    expect(handed).toBeInstanceOf(Error);
    expect((handed as Error).message).toBe(FAILED_MESSAGE);
    expect(handed).not.toHaveProperty("statusCode");
    expect(lines).toEqual([[thrown]]);
  });

  it("does the same for a route that throws where it stands, before it has anything to wait for", async () => {
    const written = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failure = new Error("thrown, not rejected");
    const handed: unknown = await run("Fastify")(() => {
      throw failure;
    }).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect((handed as Error).message).toBe(FAILED_MESSAGE);
    expect(written.mock.calls).toEqual([[failure]]);
    written.mockRestore();
  });
});

describe("a failure that fails again when it is printed", () => {
  // `console.error` asks a value how it is printed, and lets out whatever
  // that fails with. The second failure here carries everything the first
  // was kept from handing on.
  const unprintable = (): Error =>
    Object.assign(new Error("connect ECONNREFUSED 10.1.2.3:5432"), {
      [inspect.custom]: () => {
        throw Object.assign(new Error("hunter2"), { status: 403, statusCode: 403 });
      },
    });

  /** Nothing is printed, and each value is still asked how it would be. */
  const asked = () =>
    vi.spyOn(console, "error").mockImplementation((...said: unknown[]) => {
      said.forEach((one) => {
        inspect(one);
      });
    });

  it("is still handed on as an error that carries nothing, and is said to have failed", async () => {
    const written = asked();
    const failure = unprintable();
    const handed: unknown = await run("Express")(() => Promise.reject(failure)).then(
      () => undefined,
      (error: unknown) => error,
    );
    const lines = written.mock.calls;

    written.mockRestore();

    expect((handed as Error).message).toBe(FAILED_MESSAGE);
    expect(handed).not.toHaveProperty("status");
    expect(handed).not.toHaveProperty("statusCode");
    expect(lines).toEqual([
      [failure],
      ["A route failed with something that could not be printed."],
    ]);
  });

  it("is answered by a Hono app with its 500, and said to have failed", async () => {
    // The lines a generated Hono app is given, run against an app that takes
    // a note of what it was told to answer.
    type Handler = (
      cause: unknown,
      c: { text: (body: string, status: number) => unknown },
    ) => unknown;

    const handlers: Handler[] = [];
    const app = { onError: (handler: Handler) => handlers.push(handler) };

    new Function(
      "app",
      ts.transpileModule(answeredOnHono.join("\n"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText,
    )(app);

    const written = asked();
    const failure = unprintable();
    const answered = handlers.map((handler) =>
      handler(failure, { text: (body, status) => ({ body, status }) }),
    );
    const lines = written.mock.calls;

    written.mockRestore();

    expect(answered).toEqual([{ body: FAILED_MESSAGE, status: 500 }]);
    expect(lines).toEqual([
      [failure],
      ["A route failed with something that could not be printed."],
    ]);
  });
});

describe("the declaration", () => {
  it("is the same for both frameworks but for the name it says", () => {
    expect(contained("Express").join("\n").replaceAll("Express", "Fastify")).toBe(
      contained("Fastify").join("\n"),
    );
  });
});
