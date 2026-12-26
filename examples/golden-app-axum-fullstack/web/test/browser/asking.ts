import { SERVICE } from "./addresses";
import type { Body } from "./form";

// The service asked by this run itself, and not through a page: to make what a
// test needs and to clear it away, and to see what it refuses.

export type Answered = Readonly<{ status: number; body: Body }>;

export type Asking = (method: string, path: string, body?: Body) => Promise<Answered>;

/** The service, asked as one person: who that is to the service, and the way to ask. */
export type Service = Readonly<{ name: string; ask: Asking }>;

/**
 * The name an example has where a list says whose a record is. It is what
 * formation writes there, for whoever calls to be named in what they make.
 */
export const NAMED = "a test";

/** What an answer says, where it says anything, and it is JSON. */
const read = (text: string): Body => {
  try {
    return JSON.parse(text) as Body;
  } catch {
    return {};
  }
};

/** Asks with these headers on every request. Left without any, it asks as nobody. */
export const asking =
  (headers: Readonly<Record<string, string>> = {}, url: string = SERVICE.url): Asking =>
  async (method, path, body) => {
    const response = await fetch(`${url}/${path}`, {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

    return { status: response.status, body: read(await response.text()) };
  };
