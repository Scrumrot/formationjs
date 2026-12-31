import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { onTestFinished } from "vitest";

import type { Ask, AskInLines, Storage } from "../../golden-rust/spec/serving";

/** What `./gradlew bootJar` makes of this project. */
const JAR = fileURLToPath(new URL("../build/libs/golden-java-0.0.1.jar", import.meta.url));

export const isBuilt = (): boolean => existsSync(JAR);

/** The JDK the build ran on, which is the one `JAVA_HOME` names where it names one. */
const JAVA =
  process.env["JAVA_HOME"] === undefined ? "java" : join(process.env["JAVA_HOME"], "bin", "java");

type Machine = Readonly<{
  tell: (line: string) => void;
  /** The port of the next service it says it started. */
  listening: () => Promise<number>;
}>;

/**
 * One JVM for a whole run. It is told on its standard input to start a service
 * and says which port it is on, and it ends when that input does, which is
 * when this process is over however it ends.
 */
const startMachine = (): Machine => {
  const child: ChildProcessWithoutNullStreams = spawn(JAVA, ["-jar", JAR]);
  // Whoever is waiting for a port, in the order they asked: the JVM starts one
  // service at a time, in that order.
  const waiting: Readonly<{ resolve: (port: number) => void; reject: (why: Error) => void }>[] = [];

  child.stderr.pipe(process.stderr);
  child.once("error", (why) => waiting.splice(0).forEach(({ reject }) => reject(why)));
  child.once("exit", (code) =>
    waiting.splice(0).forEach(({ reject }) => reject(new Error(`the JVM exited with ${code}`))),
  );
  createInterface({ input: child.stdout }).on("line", (line) => {
    const port = /^listening (\d+)$/.exec(line)?.[1];

    // What it logs is printed there too, and is only worth seeing when a case fails.
    if (port !== undefined) waiting.shift()?.resolve(Number(port));
    else if (process.env["GOLDEN_JAVA_LOG"] !== undefined) console.log(line);
  });

  return {
    tell: (line) => {
      child.stdin.write(`${line}\n`);
    },
    listening: () => new Promise((resolve, reject) => waiting.push({ resolve, reject })),
  };
};

// Started by the first case that asks, and kept: held in a list because it is
// made once and then only read.
const machines: Machine[] = [];

const machine = (): Machine => {
  const [running] = machines;

  if (running !== undefined) return running;

  const started = startMachine();

  machines.push(started);
  return started;
};

export type Heard = Readonly<{ ask: Ask; inLines: AskInLines }>;

/** The Java golden service on a port of its own with nothing stored, until the case is over. */
export const javaServiceHeard = async (): Promise<Heard> => {
  const { tell, listening } = machine();
  const started = listening();

  tell("start");

  const port = await started;

  onTestFinished(() => tell(`stop ${port}`));

  return {
    ask: (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init),
    inLines: (path, method, lines, body) => sentInLines(port, path, method, lines, body),
  };
};

export const javaService = async (): Promise<Ask> => (await javaServiceHeard()).ask;

export const inJava: Storage = { name: "in memory", service: javaService };

/** A request in the very header lines given, over a connection of its own: see `AskInLines`. */
const sentInLines = (
  port: number,
  path: string,
  method: string,
  lines: readonly (readonly [name: string, value: string])[],
  body = "",
): Promise<number> =>
  new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    const sent = Buffer.from(body, "utf8");

    socket.once("error", reject);
    // The status line comes first, and in the first chunk.
    socket.once("data", (chunk: Buffer) => resolve(Number(chunk.toString("latin1").split(" ")[1])));
    socket.write(
      Buffer.concat([
        Buffer.from(
          [
            `${method} ${path} HTTP/1.1`,
            "Host: 127.0.0.1",
            "Connection: close",
            ...lines.map(([name, value]) => `${name}: ${value}`),
            `Content-Length: ${sent.byteLength}`,
            "",
            "",
          ].join("\r\n"),
          "latin1",
        ),
        sent,
      ]),
    );
  });
