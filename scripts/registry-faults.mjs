// A docker command that a registry failed, run again.
//
// A journey pulls images: the ones a project's `compose.yaml` and Dockerfile
// name, Terraform's, a cluster's. Twice in one day Docker Hub failed one pull
// of a run whose forty other jobs pulled the same images fine: its sign-in
// endpoint reset a connection, and a blob came back 502. Each cost a rerun of
// the job, and said nothing about formation.
//
// So a docker command that fails, and whose own words say a registry is why,
// is run again after a wait, twice at most. What it is run again for is
// narrow on purpose: the words below are docker's and containerd's for a fetch
// that did not come back, and a command that fails for any other reason fails
// the first time, as before. A registry that is still failing after the waits
// fails the step with what the last try said.

import { spawnSync } from "node:child_process";

/**
 * What docker prints where a registry did not answer a fetch, or answered it
 * with a fault of its own. Not a refusal (401, 403, 404, 429): trying those
 * again gets the same answer, and the first two may be the project's fault.
 */
const FAULTS = [
  // A blob or a manifest answered with a server's error.
  /unexpected status from (GET|HEAD) request to \S+ 5\d\d /,
  /received unexpected HTTP status: 5\d\d /,
  // The registry's sign-in or the registry itself dropped the connection.
  /failed to fetch (oauth|anonymous) token: [^\n]*(connection reset|EOF|timeout|5\d\d )/,
  /(registry-1\.docker\.io|auth\.docker\.io|production\.cloudflare\.docker\.com)[^\n]*(connection reset by peer|TLS handshake timeout|i\/o timeout|unexpected EOF)/,
];

/** Whether what a docker command printed says a registry failed it. */
export const registryFailed = (said) => FAULTS.some((fault) => fault.test(said));

/** How long before each further try, in milliseconds. Two tries more, and a minute and a half in all. */
export const REGISTRY_WAITS = [20_000, 70_000];

/** Waits without an event loop to wait on: the runners here are `spawnSync`. */
const paused = (milliseconds) => {
  spawnSync(process.execPath, ["-e", `setTimeout(() => {}, ${milliseconds})`]);
};

const noted = (args, wait) =>
  console.log(
    `  (a registry failed docker ${args.slice(0, 2).join(" ")}: again in ${wait / 1000} seconds)`,
  );

/**
 * A runner that runs a docker command again where a registry failed it.
 *
 * `once` is a runner of this folder's kind: `(command, args, options)` to a
 * result with a `status`. `saidBy` is what such a result printed. A command
 * that is not docker's, one that succeeded and one that failed for another
 * reason are returned as they ended.
 */
export const overARegistry =
  (once, saidBy, { waits = REGISTRY_WAITS, pause = paused, say = noted } = {}) =>
  (command, args, options) =>
    waits.reduce(
      (ran, wait) => {
        if (command !== "docker" || ran.status === 0 || !registryFailed(saidBy(ran))) return ran;
        say(args, wait);
        pause(wait);

        return once(command, args, options);
      },
      once(command, args, options),
    );

/**
 * The same for a runner that is waited for and takes its command as one line:
 * `attempt` runs it once and resolves a result with a `code` and an `output`.
 */
export const overARegistryLater = async (
  command,
  attempt,
  { waits = REGISTRY_WAITS, pause, say = noted } = {},
) =>
  waits.reduce(async (earlier, wait) => {
    const ran = await earlier;

    if (!/^docker /.test(command) || ran.code === 0 || !registryFailed(ran.output)) return ran;
    say(command.split(" ").slice(1), wait);
    await pause(wait);

    return attempt();
  }, attempt());
