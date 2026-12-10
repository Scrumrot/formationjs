import type { Viewer } from "../src/web/pages";

// Who the tests of the app call the project's service as, and what the
// service has to be told to know them (`./service.ts` starts it with that).
//
// This project's routes are open (`"auth": "none"`, in formation.config.json):
// the service asks nobody who they are, so there is nothing to tell it and
// nothing for a request to carry. This file says that, in the shape the
// tests ask it in.
//
// It is the one file here that is written for the way a project asks who is
// calling. A project created to ask has another in its place, which tells
// the service how to find out and sends each request as somebody it then
// knows. This one does not become that when `"auth"` is changed in the
// config: the service then does not start (`src/auth.rs` gives it no way to
// identify anybody), and every test that asks for it fails saying so.

export type Caller = Readonly<{
  /** What the service is started with so that it can know them: settings, by name. */
  settings: Readonly<Record<string, string>>;
  /** Who the app is told is looking. */
  viewer: Viewer;
  /** Sends a request as them. */
  fetch: typeof fetch;
}>;

/**
 * Nobody in particular, which is who everybody is to a service that does not
 * ask: no setting, and every request sent as it is. `_roles` is every role
 * the project's rules name, which a caller somebody vouches for would be
 * given, and there are none to give here.
 */
export const caller = (_roles: readonly string[]): Promise<Caller> =>
  Promise.resolve({
    settings: {},
    viewer: { kind: "anonymous" },
    fetch: (input, init) => fetch(input, init),
  });
