// Where the project listens while a browser goes through it: one program at
// one port, which serves the app at the root and the API under `/api`. A port
// of its own, so that a run does not meet a `cargo run` or an `npm run dev`
// that is already up. Change it here if something on this machine has it: the
// run says so and does not start.

/** This machine alone. */
export const HOST = "127.0.0.1";

export const at = (port: number) => ({ port, url: `http://${HOST}:${port}` }) as const;

export const APP = at(8110);

/** The API, in the same program: what the run asks for itself, and not through a page. */
export const SERVICE = { port: APP.port, url: `${APP.url}/api` } as const;
