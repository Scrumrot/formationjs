import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

// A command that is given so long and no longer is stopped by a signal, and
// Node's own choice of one is a request: SIGTERM, which a program may catch,
// and `docker` does. It tells the daemon, or the container, and waits for an
// answer. Where there is none it waits for good, and so does whoever started
// it: a command allowed one second and refusing it was waited for until it
// ended of itself, sixteen seconds later on Linux, and came back as one that
// ended with 0. On Windows every signal ends a process, so nothing run here
// would show it.
//
// A journey on a runner hung that way or in some way like it, was ended from
// outside after forty minutes, and left no log. So each command with a limit
// names the signal, and this holds that it does. It is not one signal for all:
// what Terraform has made and not yet written down is lost if it is ended at
// once, and somebody is billed for it.

const STARTS = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync"];

type Limited = Readonly<{ at: string; signal: string | undefined }>;

const nameOf = (property: ts.ObjectLiteralElementLike): string | undefined =>
  property.name !== undefined && ts.isIdentifier(property.name) ? property.name.text : undefined;

/** Every command a script starts with a limit on how long it may take, and the signal it names. */
const limitedIn = (file: string, text: string): readonly Limited[] => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const under = (node: ts.Node): readonly Limited[] => {
    const nested = node.getChildren(source).flatMap(under);

    if (
      !ts.isCallExpression(node) ||
      !ts.isIdentifier(node.expression) ||
      !STARTS.includes(node.expression.text)
    ) {
      return nested;
    }

    const given = node.arguments
      .filter(ts.isObjectLiteralExpression)
      .flatMap((options) => [...options.properties]);
    const signal = given.find((property) => nameOf(property) === "killSignal");
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

    return given.some((property) => nameOf(property) === "timeout")
      ? [
          ...nested,
          {
            at: `${file}:${line}`,
            signal:
              signal !== undefined &&
              ts.isPropertyAssignment(signal) &&
              ts.isStringLiteral(signal.initializer)
                ? signal.initializer.text
                : undefined,
          },
        ]
      : nested;
  };

  return under(source);
};

const scripts = readdirSync(fileURLToPath(new URL(".", import.meta.url)))
  .filter((name) => name.endsWith(".mjs"))
  .sort();
const limited = scripts.flatMap((name) =>
  limitedIn(name, readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8")),
);

describe("a command that is given so long and no longer", () => {
  it("names the signal it is stopped by", () => {
    expect(limited.length).toBeGreaterThan(8);
    expect(limited.filter(({ signal }) => signal === undefined).map(({ at }) => at)).toEqual([]);
  });

  it("is stopped by one it cannot refuse, unless it is what makes things on AWS", () => {
    const polite = limited.filter(({ signal }) => signal !== "SIGKILL");

    expect(limited.some(({ at }) => at.startsWith("clean-room-rust.mjs:"))).toBe(true);
    expect([...new Set(polite.map(({ at }) => at.split(":")[0]))]).toEqual(["prove-aws.mjs"]);
  });

  it("is found by this, with its signal and without", () => {
    expect(
      limitedIn(
        "one.mjs",
        [
          'spawnSync("a", [], { timeout: 5 });',
          'const ran = () => spawn("b", [], { timeout, killSignal: "SIGKILL" });',
          'spawnSync("c", []);',
          'fetched("d", { timeout: 5 });',
        ].join("\n"),
      ),
    ).toEqual([
      { at: "one.mjs:1", signal: undefined },
      { at: "one.mjs:2", signal: "SIGKILL" },
    ]);
  });
});
