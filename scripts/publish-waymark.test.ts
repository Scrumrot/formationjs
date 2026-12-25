import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  ATTEMPTS,
  DEFAULTS,
  EVERY,
  awake,
  breakingIn,
  channelOf,
  cut,
  eventFrom,
  headlineOf,
  impactOf,
  problemsOf,
  problemsOfItem,
  releaseFrom,
  roadmapItemFrom,
  sendingFrom,
  settingsFrom,
} from "./publish-waymark.mjs";

// What is sent to Waymark is public the moment it is stored, and nobody
// reads it first: a release is published and the entry follows. So each
// thing worked out on the way is held here, from the event GitHub describes
// to the entry Waymark takes, and so is every way of being told no before
// anything is sent.

/** 12:00 UTC on 11 December 2026. */
const NOON = Date.UTC(2026, 11, 11, 12);

type Env = Readonly<Record<string, string>>;

const published = (over: Env = {}): Env => ({
  EVENT_NAME: "release",
  REPO_URL: "https://github.com/Scrumrot/formationjs",
  RELEASE_TAG: "v0.2.0",
  RELEASE_NAME: "v0.2.0: Forms for TanStack",
  RELEASE_BODY: "A TanStack Form adapter, and `--tests` for it.",
  RELEASE_URL: "https://github.com/Scrumrot/formationjs/releases/tag/v0.2.0",
  RELEASE_PRERELEASE: "false",
  RELEASE_PUBLISHED_AT: "2026-12-10T23:59:30Z",
  ...over,
});

const dispatched = (over: Env = {}): Env => ({
  EVENT_NAME: "workflow_dispatch",
  REPO_URL: "https://github.com/Scrumrot/formationjs",
  INPUT_VERSION: "v0.1.0",
  INPUT_HEADLINE: "A schema in, a whole project out",
  INPUT_CHANNEL: "stable",
  INPUT_IMPACT_SCORE: "8",
  INPUT_NOTICE_KIND: "feature",
  INPUT_SUMMARY: "Forms, a resource's server side and whole projects.",
  INPUT_AFFECTED_VERSIONS: "",
  INPUT_MIGRATION_GUIDE: "",
  ...over,
});

/** The entry, where there has to be one: a test that expects it says so by reading it. */
const entry = (env: Env) => {
  const built = releaseFrom(eventFrom(env, NOON));

  expect(built, JSON.stringify(built)).toMatchObject({ kind: "valid" });

  return built?.kind === "valid" ? built.release : undefined;
};

const problems = (env: Env): readonly string[] => {
  const built = releaseFrom(eventFrom(env, NOON));

  // The script is JavaScript, and what it answers reads as something that may
  // have no `problems` whatever its kind. An invalid one always has them.
  return built?.kind === "invalid" ? (built.problems ?? []) : [];
};

describe("the channel", () => {
  it.each([
    ["v1.2.3", false, "stable"],
    ["1.2.3", false, "stable"],
    ["v1.2.3-beta.1", false, "beta"],
    ["v1.2.3-rc.2", false, "beta"],
    ["v1.2.3-canary.20261211", false, "canary"],
    ["v1.2.3-alpha", false, "canary"],
    ["v1.2.3-next.4", true, "canary"],
    ["v2.0.0-0.nightly", false, "canary"],
  ])("of %s (pre-release: %s) is %s", (version, prerelease, channel) => {
    expect(channelOf(version, prerelease)).toBe(channel);
  });

  it("is beta for what GitHub was told is a pre-release, whatever its version says", () => {
    expect(channelOf("v1.2.3", true)).toBe("beta");
  });

  it("is never stable for a version with anything after its numbers", () => {
    expect(channelOf("v1.2.3-hotfix.1", false)).toBe("beta");
    expect(channelOf("v1.2.3-preview", false)).toBe("beta");
  });
});

describe("the headline", () => {
  it("is the release's name without its version", () => {
    expect(headlineOf("v0.2.0: Forms for TanStack", "v0.2.0")).toBe("Forms for TanStack");
    expect(headlineOf("Forms for TanStack — v0.2.0", "v0.2.0")).toBe("Forms for TanStack");
    expect(headlineOf("formation 0.2.0", "v0.2.0")).toBe("formation");
  });

  it("is the version, said in full, for a name that was only the version or too short", () => {
    expect(headlineOf("v0.2.0", "v0.2.0")).toBe("Release v0.2.0");
    expect(headlineOf("", "v0.2.0")).toBe("Release v0.2.0");
    expect(headlineOf("v0.2.0 Fix", "v0.2.0")).toBe("Release v0.2.0");
  });

  it("is one line", () => {
    expect(headlineOf("Forms\n  for\tTanStack", "v0.2.0")).toBe("Forms for TanStack");
  });

  it("is cut at 140 characters, and says it was", () => {
    const long = headlineOf("word ".repeat(60), "v0.2.0");

    expect([...long]).toHaveLength(140);
    expect(long.endsWith("…")).toBe(true);
    expect(headlineOf("a".repeat(140), "v0.2.0")).toBe("a".repeat(140));
  });

  it("counts a character as Waymark does, and cuts none in half", () => {
    const flags = cut("🚀".repeat(10), 5);

    expect([...flags]).toHaveLength(5);
    expect(flags).toBe(`${"🚀".repeat(4)}…`);
  });
});

describe("what the notes say breaks", () => {
  it("is nothing, for notes that do not say so", () => {
    expect(breakingIn("Faster builds.\n\n## Fixed\n- a break in the build")).toEqual({
      kind: "none",
    });
    // In a sentence, and not in capitals: somebody describing a fix.
    expect(breakingIn("No breaking change in this one.")).toEqual({ kind: "none" });
  });

  it("is the section under a heading, up to the next heading beside it", () => {
    expect(
      breakingIn(
        [
          "Sign-in by certificate.",
          "",
          "## Breaking Changes",
          "",
          "`--auth token` is now `--auth oidc`.",
          "",
          "### In a project",
          "Rename it in `formation.config.json`.",
          "",
          "## Fixed",
          "- a typo",
        ].join("\r\n"),
      ),
    ).toEqual({
      kind: "breaking",
      before: "Sign-in by certificate.",
      guide:
        "`--auth token` is now `--auth oidc`.\n\n### In a project\nRename it in `formation.config.json`.",
    });
  });

  it.each(["# Breaking change", "### BREAKING CHANGES", "## Breaking-changes in 2.0"])(
    "is under %s as well",
    (heading) => {
      expect(breakingIn(`${heading}\nThe config file moved.`)).toEqual({
        kind: "breaking",
        before: "",
        guide: "The config file moved.",
      });
    },
  );

  it("is the rest of the paragraph, for the capitals a commit is written with", () => {
    expect(
      breakingIn(
        "Drop Node 20.\n\nBREAKING CHANGE: Node 22 is the oldest that runs it.\nUpgrade first.\n\nThanks to all.",
      ),
    ).toEqual({
      kind: "breaking",
      before: "Drop Node 20.",
      guide: "Node 22 is the oldest that runs it.\nUpgrade first.",
    });
  });
});

describe("a release that was published", () => {
  it("is a feature, with its notes as written and a link to itself", () => {
    expect(entry(published())).toEqual({
      version: "v0.2.0",
      headline: "Forms for TanStack",
      channel: "stable",
      publishedOn: "2026-12-10",
      impactScore: 7,
      notice: { kind: "feature", summary: "A TanStack Form adapter, and `--tests` for it." },
      links: [
        {
          label: "GitHub Release",
          url: "https://github.com/Scrumrot/formationjs/releases/tag/v0.2.0",
        },
      ],
    });
  });

  it("is dated the day it was published, in UTC, and today where GitHub does not say", () => {
    expect(entry(published())?.publishedOn).toBe("2026-12-10");
    expect(entry(published({ RELEASE_PUBLISHED_AT: "" }))?.publishedOn).toBe("2026-12-11");
  });

  it("is a breaking change where its notes have the section, and says how to move", () => {
    expect(
      entry(
        published({
          RELEASE_TAG: "v1.0.0",
          RELEASE_NAME: "v1.0.0",
          RELEASE_BODY:
            "The first stable release.\n\n## Breaking Changes\n\n`--auth token` is now `--auth oidc`.",
          RELEASE_URL: "https://github.com/Scrumrot/formationjs/releases/tag/v1.0.0",
        }),
      ),
    ).toMatchObject({
      headline: "Release v1.0.0",
      impactScore: 9,
      notice: {
        kind: "breaking-change",
        summary: "The first stable release.",
        affectedVersions: "< v1.0.0",
        migrationGuide: "`--auth token` is now `--auth oidc`.",
      },
    });
  });

  it("points at its notes, and makes up no step, where the section says too little", () => {
    expect(entry(published({ RELEASE_BODY: "## Breaking changes\nYes." }))?.notice).toEqual({
      kind: "breaking-change",
      summary: "Forms for TanStack",
      affectedVersions: "< v0.2.0",
      migrationGuide:
        "See the release notes for what to change: https://github.com/Scrumrot/formationjs/releases/tag/v0.2.0",
    });
  });

  it("has its headline for a summary where it has no notes, and notes cut to what is taken", () => {
    expect(entry(published({ RELEASE_BODY: "  \r\n" }))?.notice).toEqual({
      kind: "feature",
      summary: "Forms for TanStack",
    });

    const summary = entry(published({ RELEASE_BODY: "line\n".repeat(900) }))?.notice?.summary ?? "";

    expect([...summary]).toHaveLength(2000);
    expect(summary.endsWith("…")).toBe(true);
  });

  it("scores a pre-release lower, and puts it on its channel", () => {
    expect(
      entry(
        published({ RELEASE_TAG: "v0.3.0-beta.1", RELEASE_NAME: "", RELEASE_PRERELEASE: "true" }),
      ),
    ).toMatchObject({ channel: "beta", impactScore: 5, headline: "Release v0.3.0-beta.1" });
  });

  it("is not sent for a tag that is no version", () => {
    expect(problems(published({ RELEASE_TAG: "nightly" }))).toEqual([
      'version has to look like v1.2.3 or 1.2.3-beta.1, 5 to 32 characters, and is "nightly"',
    ]);
    expect(problems(published({ RELEASE_TAG: "create-formation@0.1.0" }))).toHaveLength(1);
  });
});

describe("the workflow run by hand", () => {
  it("is what was typed", () => {
    expect(entry(dispatched())).toEqual({
      version: "v0.1.0",
      headline: "A schema in, a whole project out",
      channel: "stable",
      publishedOn: "2026-12-11",
      impactScore: 8,
      notice: {
        kind: "feature",
        summary: "Forms, a resource's server side and whole projects.",
      },
      links: [
        { label: "GitHub Releases", url: "https://github.com/Scrumrot/formationjs/releases" },
      ],
    });
  });

  it("goes by the channel typed, over what the version says", () => {
    expect(
      entry(dispatched({ INPUT_VERSION: "v0.2.0-beta.1", INPUT_CHANNEL: "canary" })),
    ).toMatchObject({ channel: "canary" });
    expect(entry(dispatched({ INPUT_VERSION: "v0.2.0-beta.1", INPUT_CHANNEL: "" }))).toMatchObject({
      channel: "beta",
    });
  });

  it("takes an improvement, which no release's notes are read as", () => {
    expect(entry(dispatched({ INPUT_NOTICE_KIND: "improvement" }))?.notice).toEqual({
      kind: "improvement",
      summary: "Forms, a resource's server side and whole projects.",
    });
  });

  it("takes a breaking change with what it affects and how to move", () => {
    expect(
      entry(
        dispatched({
          INPUT_NOTICE_KIND: "breaking-change",
          INPUT_SUMMARY: "",
          INPUT_AFFECTED_VERSIONS: "  < v0.1.0  ",
          INPUT_MIGRATION_GUIDE:
            "Rename `--auth token` to `--auth oidc`.\r\nThen run `formation sync`.",
        }),
      )?.notice,
    ).toEqual({
      kind: "breaking-change",
      summary: "A schema in, a whole project out",
      affectedVersions: "< v0.1.0",
      migrationGuide: "Rename `--auth token` to `--auth oidc`.\nThen run `formation sync`.",
    });
  });

  it("says every earlier version is affected, where nobody said which", () => {
    expect(
      entry(
        dispatched({
          INPUT_NOTICE_KIND: "breaking-change",
          INPUT_MIGRATION_GUIDE: "Run `formation sync` once.",
        }),
      )?.notice,
    ).toMatchObject({ affectedVersions: "< v0.1.0" });
  });

  it("is not sent as a breaking change with no way to move written", () => {
    expect(problems(dispatched({ INPUT_NOTICE_KIND: "breaking-change" }))).toEqual([
      'notice.migrationGuide has to be 10 to 4000 characters, and is 0: ""',
    ]);
  });

  it.each([
    ["8", 8],
    ["", 5],
    ["many", 5],
    ["0", 1],
    ["42", 10],
    ["6.6", 7],
  ])("scores %j as %i", (typed, score) => {
    expect(impactOf(typed)).toBe(score);
  });

  it("names every fault at once, by what was typed", () => {
    expect(
      problems(
        dispatched({
          INPUT_VERSION: "0.1",
          INPUT_CHANNEL: "nightly",
          INPUT_NOTICE_KIND: "fix",
        }),
      ),
    ).toEqual([
      'version has to look like v1.2.3 or 1.2.3-beta.1, 5 to 32 characters, and is "0.1"',
      'channel has to be one of stable, beta, canary, and is "nightly"',
      'notice.kind has to be one of feature, improvement, breaking-change, and is "fix"',
    ]);
  });
});

describe("an event it was not written for", () => {
  it("is not sent", () => {
    expect(problems({ EVENT_NAME: "push" })).toEqual([
      'EVENT_NAME has to be release or workflow_dispatch, and is "push"',
    ]);
    expect(problems({})).toHaveLength(1);
  });
});

describe("what Waymark takes", () => {
  const good = entry(published());

  it("is what its schema says, limit for limit", () => {
    expect(good).toBeDefined();
    expect(problemsOf(good!)).toEqual([]);
    expect(problemsOf({ ...good!, impactScore: 11 })).toHaveLength(1);
    expect(problemsOf({ ...good!, impactScore: 2.5 })).toHaveLength(1);
    expect(problemsOf({ ...good!, publishedOn: "11 December" })).toHaveLength(1);
    expect(problemsOf({ ...good!, headline: "Fix" })).toHaveLength(1);
    expect(problemsOf({ ...good!, version: `v1.2.3-${"a".repeat(30)}` })).toHaveLength(1);
    expect(problemsOf({ ...good!, links: [{ label: "", url: "not a url" }] })).toHaveLength(2);
  });

  // The limits above are Waymark's, said again. Its schema is not in this
  // repository, so what holds them to it is the pattern it publishes, which
  // is the one thing a release here is most likely to fall foul of.
  it("has the version pattern the script says is Waymark's", () => {
    expect(readFileSync(new URL("./publish-waymark.mjs", import.meta.url), "utf8")).toContain(
      String.raw`/^v?[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/`,
    );
  });
});

describe("where it goes, and as whom", () => {
  const secrets = { WAYMARK_AUTH0_CLIENT_ID: "an-id", WAYMARK_AUTH0_CLIENT_SECRET: "a-secret" };

  it("is Waymark and its Auth0, unless told otherwise", () => {
    expect(settingsFrom(secrets)).toEqual({
      kind: "set",
      waymark: DEFAULTS.WAYMARK_URL,
      domain: DEFAULTS.WAYMARK_AUTH0_DOMAIN,
      audience: DEFAULTS.WAYMARK_AUTH0_AUDIENCE,
      clientId: "an-id",
      clientSecret: "a-secret",
    });
    expect(
      settingsFrom({
        ...secrets,
        WAYMARK_URL: "https://waymark.example/",
        WAYMARK_AUTH0_DOMAIN: "https://tenant.example/",
      }),
    ).toMatchObject({ waymark: "https://waymark.example", domain: "tenant.example" });
  });

  it("is nowhere without both secrets, and names the one that is missing", () => {
    expect(
      settingsFrom({ WAYMARK_AUTH0_CLIENT_ID: "an-id", WAYMARK_AUTH0_CLIENT_SECRET: " " }),
    ).toEqual({
      kind: "unset",
      problems: ["WAYMARK_AUTH0_CLIENT_SECRET is not set: it is a secret of the repository's"],
    });
    expect(settingsFrom({})).toMatchObject({ kind: "unset" });
  });

  it("is nowhere a token would be sent in the clear", () => {
    expect(settingsFrom({ ...secrets, WAYMARK_URL: "http://waymark.example" })).toMatchObject({
      kind: "unset",
    });
  });
});

describe("waiting for Waymark to wake", () => {
  type Answer = Readonly<{ kind: "up" } | { kind: "down"; why: string }>;

  /**
   * A Waymark that answers as listed, one answer a question, each taking
   * `takes` milliseconds of a clock that only the questions and the waits
   * move. What is given back is what was asked of it.
   *
   * `seen` is written to, against this repository's rule: a clock is the one
   * thing here that is nothing but what has changed, and what is held below
   * is the order of the questions and the waits.
   */
  const waymark = (answers: readonly Answer[], takes = 0) => {
    const seen = { at: 0, asked: [] as number[], waited: [] as number[] };

    return {
      seen,
      io: {
        now: () => seen.at,
        probe: () => {
          seen.asked.push(seen.at);
          seen.at += takes;

          return Promise.resolve(answers[seen.asked.length - 1] ?? { kind: "down", why: "asleep" });
        },
        wait: (milliseconds: number) => {
          seen.waited.push(milliseconds);
          seen.at += milliseconds;

          return Promise.resolve();
        },
        say: () => undefined,
      },
    };
  };

  it("does not wait for one that is up", async () => {
    const { io, seen } = waymark([{ kind: "up" }]);

    expect(await awake(io)).toEqual({ kind: "up" });
    expect(seen.waited).toEqual([]);
  });

  it("asks again every five seconds until it is", async () => {
    const down: Answer = { kind: "down", why: "HTTP 502" };
    const { io, seen } = waymark([down, down, { kind: "up" }]);

    expect(await awake(io)).toEqual({ kind: "up" });
    expect(seen.asked).toEqual([0, EVERY, 2 * EVERY]);
  });

  it("gives up after ninety seconds, with the last thing it was told", async () => {
    const { io, seen } = waymark([]);

    expect(await awake(io)).toEqual({ kind: "down", why: "asleep" });
    expect(seen.asked).toHaveLength(ATTEMPTS);
    expect(seen.waited).toHaveLength(ATTEMPTS - 1);
    expect(seen.at).toBeLessThanOrEqual(90_000);
  });

  it("counts the five seconds from the question, so one that hung is followed at once", async () => {
    const { io, seen } = waymark([], EVERY);

    await awake(io);

    expect(seen.waited.every((milliseconds) => milliseconds === 0)).toBe(true);
    expect(seen.at).toBe(ATTEMPTS * EVERY);
  });
});

describe("whose entry it is", () => {
  it("is this repository's, by name, where the workflow says which it is", () => {
    expect(entry(published({ REPO: "Scrumrot/formationjs" }))).toMatchObject({
      repo: "Scrumrot/formationjs",
    });
    expect(entry(dispatched({ REPO: "Scrumrot/formationjs" }))).toMatchObject({
      repo: "Scrumrot/formationjs",
    });
  });

  it("is left for Waymark to say, where it does not", () => {
    expect(entry(published())).not.toHaveProperty("repo");
  });
});

describe("a roadmap item", () => {
  const planned = (over: Env = {}): Env => ({
    EVENT_NAME: "workflow_dispatch",
    WAYMARK_ENTRY: "roadmap-item",
    REPO: "Scrumrot/formationjs",
    INPUT_TITLE: "  Java as a third language\n for the service ",
    INPUT_STAGE: "planned",
    INPUT_AREA: "api",
    INPUT_TARGET_DATE: "",
    INPUT_DESCRIPTION: "",
    ...over,
  });

  const sending = (env: Env) => sendingFrom(eventFrom(env, NOON));

  it("is what was typed, on one line, with nothing made up for what was not", () => {
    expect(sending(planned())).toEqual({
      kind: "valid",
      name: 'the roadmap item "Java as a third language for the service"',
      path: "/api/roadmap-items",
      held: "/api/roadmap-items?title=Java%20as%20a%20third%20language%20for%20the%20service&repo=Scrumrot%2Fformationjs&limit=1",
      entry: {
        repo: "Scrumrot/formationjs",
        title: "Java as a third language for the service",
        stage: "planned",
        area: "api",
      },
    });
  });

  it("has a date and more said of it where they were typed", () => {
    expect(
      sending(
        planned({
          INPUT_STAGE: "in-progress",
          INPUT_TARGET_DATE: "2027-03-01",
          INPUT_DESCRIPTION: "Routes, a repository and a table.\r\nTest for test with TypeScript.",
        }),
      ),
    ).toMatchObject({
      entry: {
        stage: "in-progress",
        targetDate: "2027-03-01",
        description: "Routes, a repository and a table.\nTest for test with TypeScript.",
      },
    });
  });

  it("is planned, where no stage was given", () => {
    expect(sending(planned({ INPUT_STAGE: "" }))).toMatchObject({ entry: { stage: "planned" } });
  });

  it("is not sent with a title too short, a part Waymark has no name for, or a date that is none", () => {
    expect(
      sending(
        planned({ INPUT_TITLE: "Go", INPUT_AREA: "forms", INPUT_TARGET_DATE: "next spring" }),
      ),
    ).toEqual({
      kind: "invalid",
      problems: [
        'title has to be 4 to 140 characters, and is 2: "Go"',
        'area has to be one of api, sdk, dashboard, webhooks, security, and is "forms"',
        'targetDate has to be a date like 2027-03-01, and is "next spring"',
      ],
    });
    expect(sending(planned({ INPUT_STAGE: "someday" }))).toMatchObject({ kind: "invalid" });
    expect(
      problemsOfItem({
        title: "Long enough",
        stage: "planned",
        area: "sdk",
        description: "a".repeat(2001),
      }),
    ).toHaveLength(1);
  });

  it("is a release, for the workflow run by hand that does not say it is one of these", () => {
    expect(sending(dispatched({ REPO: "Scrumrot/formationjs" }))).toMatchObject({
      kind: "valid",
      name: "the release v0.1.0",
      path: "/api/releases",
      held: "/api/releases?version=v0.1.0&repo=Scrumrot%2Fformationjs&limit=1",
    });
    expect(roadmapItemFrom(eventFrom(planned(), NOON) as never)).toMatchObject({ kind: "valid" });
  });
});
