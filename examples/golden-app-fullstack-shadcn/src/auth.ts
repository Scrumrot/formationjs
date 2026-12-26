import type { Identify } from "./app";

// How this service finds out who is calling. As created, it does not:
// formation.config.json says `"auth": "none"`, every route is open, and the
// app is handed no way to identify anyone.
//
// To change that, three things change together:
//
//   1. formation.config.json: set `"auth"` under "server" (`oidc` or
//      `client-certificate`), and give every resource an `"access"`, such as
//      { "read": "signed-in", "write": ["maintainer"] }.
//   2. `npm run sync`: the routes are regenerated to ask who is calling.
//   3. This file: make `identifyFrom` return how. `formation create --auth oidc`
//      writes a project in which this file checks a signed token against an
//      identity provider's keys, and `--auth client-certificate` one in which
//      it reads whose certificate a proxy in front says a request came with.
//      Either is the place to start from.
//
// The server will not start half way. With `"auth"` set and this function
// still returning nothing, `src/server.ts` stops and says so: the alternative
// is a service whose every guarded route answers 401 to everybody.

/**
 * How to find out who sent a request, from the settings the process was
 * started with, or `undefined` when this service does not ask.
 */
export const identifyFrom = (_environment: NodeJS.ProcessEnv): Identify | undefined => undefined;
