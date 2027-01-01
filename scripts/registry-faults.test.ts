import { describe, expect, it } from "vitest";

import { overARegistry, overARegistryLater, registryFailed } from "./registry-faults.mjs";

// Which failures of a docker command are a registry's, and that only those are
// tried again. The first line is as a job printed it on 2027-01-01. The second is
// the other failure of that day as it was noted, with an address filled in where
// the note left one out.

const BLOB =
  "unknown: failed to copy: httpReadSeeker: failed open: unexpected status from GET request to https://registry-1.docker.io/v2/library/postgres/blobs/sha256:88d96af4dbb16592da1485a1805f520f8d8d28986d28aa5bd5e4e1db5fa40fe0: 502 Bad Gateway";
const TOKEN =
  'docker: failed to fetch oauth token: Post "https://auth.docker.io/token": read tcp 10.1.0.4:51234->98.85.153.80:443: read: connection reset by peer';
// Another registry's sign-in not answering, in the same words of containerd's.
const ELSEWHERE =
  'failed to fetch anonymous token: Get "https://public.ecr.aws/token/": net/http: TLS handshake timeout';

const NOT_A_REGISTRYS = [
  // The project's own build failing.
  'ERROR: failed to solve: process "/bin/sh -c npm ci" did not complete successfully: exit code: 1',
  // An image that is not there, or not to be had: the same answer however often it is asked.
  "Error response from daemon: pull access denied for nobody/nothing, repository does not exist or may require 'docker login'",
  "unexpected status from HEAD request to https://registry-1.docker.io/v2/library/nothing/manifests/1: 404 Not Found",
  "toomanyrequests: You have reached your unauthenticated pull rate limit.",
  // A service of the project that did not come up.
  "container api-1 is unhealthy",
  "",
];

type Ran = Readonly<{ status: number | null; said: string }>;

/** A runner that answers what it is given, in order, and keeps what it was asked. */
const answering = (answers: readonly Ran[]) => {
  const asked: string[] = [];
  const left = [...answers];

  return {
    asked,
    once: (command: string, args: readonly string[]): Ran => {
      asked.push([command, ...args].join(" "));

      return left.shift() ?? { status: 0, said: "" };
    },
  };
};

const quiet = { pause: () => undefined, say: () => undefined };
const saidBy = ({ said }: Ran): string => said;

describe("a docker command a registry failed", () => {
  it("knows a registry's failure by docker's own words for one, and no other failure", () => {
    expect([BLOB, TOKEN, ELSEWHERE].map(registryFailed)).toEqual([true, true, true]);
    expect(NOT_A_REGISTRYS.length).toBeGreaterThan(4);
    expect(NOT_A_REGISTRYS.map(registryFailed)).toEqual(NOT_A_REGISTRYS.map(() => false));
  });

  it("is run again, and is what the later try was", () => {
    const { asked, once } = answering([
      { status: 1, said: BLOB },
      { status: 0, said: "up" },
    ]);
    const waited: number[] = [];
    const ran = overARegistry(once, saidBy, {
      waits: [5, 7],
      pause: (wait: number) => waited.push(wait),
      say: () => undefined,
    })("docker", ["compose", "up"], {});

    expect(ran).toEqual({ status: 0, said: "up" });
    expect(asked).toEqual(["docker compose up", "docker compose up"]);
    expect(waited).toEqual([5]);
  });

  it("fails with what the last try said where the registry is still failing, after two tries more", () => {
    const { asked, once } = answering([
      { status: 1, said: BLOB },
      { status: 1, said: TOKEN },
      { status: 125, said: `${TOKEN} still` },
      { status: 0, said: "never asked" },
    ]);
    const ran = overARegistry(once, saidBy, quiet)("docker", ["run", "image"], {});

    expect(ran).toEqual({ status: 125, said: `${TOKEN} still` });
    expect(asked).toHaveLength(3);
  });

  it("is run once where it failed for another reason, succeeded, or is no docker command", () => {
    const cases: readonly (readonly [string, Ran])[] = [
      ["docker", { status: 1, said: NOT_A_REGISTRYS[0] ?? "" }],
      // Its words say a registry's fault and it succeeded: a build that printed a retry of its own.
      ["docker", { status: 0, said: BLOB }],
      ["kubectl", { status: 1, said: BLOB }],
    ];

    expect(
      cases.map(([command, answer]) => {
        const { asked, once } = answering([answer, { status: 0, said: "again" }]);

        return [overARegistry(once, saidBy, quiet)(command, ["x"], {}), asked.length];
      }),
    ).toEqual(cases.map(([, answer]) => [answer, 1]));
  });

  it("does the same for a command that is waited for", async () => {
    const answers = [
      { code: 1, output: TOKEN },
      { code: 0, output: "up" },
    ];
    const asked: number[] = [];
    const attempt = async () => {
      asked.push(asked.length);

      return answers[asked.length - 1] ?? { code: 0, output: "never asked" };
    };
    const later = { waits: [1, 1], pause: async () => undefined, say: () => undefined };

    expect(await overARegistryLater("docker compose up --build", attempt, later)).toEqual({
      code: 0,
      output: "up",
    });
    expect(asked).toHaveLength(2);

    const other = [{ code: 1, output: TOKEN }];
    const once = async () => other.shift() ?? { code: 0, output: "never asked" };

    expect(await overARegistryLater("npm ci", once, later)).toEqual({ code: 1, output: TOKEN });
    expect(other).toHaveLength(0);
  });
});
