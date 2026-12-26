// Where the two halves of the project listen while a browser goes through it.
// Ports of their own, so that a run does not meet an `npm run dev` that is
// already up. Change them here if something on this machine has one of them:
// the run says so and does not start.

/** This machine alone. */
export const HOST = "127.0.0.1";

export const at = (port: number) => ({ port, url: `http://${HOST}:${port}` }) as const;

export const SERVICE = at(3110);

export const APP = at(8110);
