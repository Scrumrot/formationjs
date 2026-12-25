import { parseEnv } from "node:util";

// The programs that may sign in to the development provider as themselves: a
// script, a job, an agent, with nobody at a browser. There is none until the
// project's `dev.env` names one, on one line:
//
//   DEV_CLIENTS='[{"id":"nightly","secret":"development-only-nightly","roles":["maintainer"]}]'
//
// Read from that file and not from the environment, so that who may sign in
// is written in the project where a review sees it, and a variable left in a
// shell adds nobody.
//
// The secret is no secret: it is in the repository, and it is good only at a
// provider that listens on this machine and gives anybody at its page any role
// they ask for. It has to say so itself (`PLAINLY`), which is what keeps a real
// one from being put here by somebody who was handed one.

export type DevClient = Readonly<{
  id: string;
  secret: string;
  /** The roles every token it is given holds: the file's to say, and never the request's. */
  roles: readonly string[];
}>;

/** The setting, in `dev.env`. */
export const SETTING = "DEV_CLIENTS";

/** What every secret here begins with, so that nobody takes one for a real one. */
export const PLAINLY = "development-only-";

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    // Not with the parser's own words: they quote the text, and it holds a secret.
    throw new Error(
      `${SETTING} in dev.env is not JSON. Write the whole list on one line, in '...'.`,
    );
  }
};

const clientFrom = (value: unknown, at: number): DevClient => {
  const which = `Client ${at + 1} of ${SETTING} in dev.env`;

  if (!isObject(value))
    throw new Error(`${which} is not an object with an id, a secret and roles.`);

  const { id, secret, roles, ...others } = value;

  if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id)) {
    throw new Error(`${which} needs an "id" of letters, digits, "-" and "_".`);
  }
  if (typeof secret !== "string" || !secret.startsWith(PLAINLY) || secret === PLAINLY) {
    throw new Error(
      `${which} ("${id}") needs a "secret" that begins with "${PLAINLY}" and goes on after it. A real secret has no place in this file.`,
    );
  }
  if (!Array.isArray(roles) || !roles.every((role) => typeof role === "string" && role !== "")) {
    throw new Error(`${which} ("${id}") needs "roles", a list of names. [] is a client with none.`);
  }
  if (Object.keys(others).length > 0) {
    throw new Error(
      `${which} ("${id}") says ${Object.keys(others).join(", ")}, which nothing reads. It has an id, a secret and roles.`,
    );
  }

  return { id, secret, roles };
};

/** Every client a `dev.env` names, from what the file says. None where it does not say. */
export const clientsIn = (file: string): readonly DevClient[] => {
  const said = parseEnv(file)[SETTING] ?? "";

  if (said.trim() === "") return [];

  const value = parsed(said);

  if (!Array.isArray(value)) throw new Error(`${SETTING} in dev.env is not a list.`);

  const clients = value.map(clientFrom);
  const twice = clients.find(({ id }, at) => clients.findIndex((other) => other.id === id) !== at);

  if (twice !== undefined) throw new Error(`${SETTING} in dev.env names "${twice.id}" twice.`);

  return clients;
};
