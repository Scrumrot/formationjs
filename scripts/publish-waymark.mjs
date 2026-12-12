// Tells Waymark, the changelog and roadmap this project keeps in public,
// that a release was published (one `Release` entry, sent to
// `POST /api/releases`) or that something is planned (one roadmap item, sent
// to `POST /api/roadmap-items`).
//
// Run by `.github/workflows/publish-to-waymark.yml`, on a GitHub Release and
// by hand from the Actions tab. The first is read from what GitHub says of
// the release (its tag, its name, its notes), the second from what whoever
// ran it typed. And by `.github/workflows/roadmap-to-waymark.yml`, by hand
// only: nothing GitHub knows of says what is planned.
//
// What it is careful about:
//
// - The entry is worked out and held to Waymark's own schema before
//   anything is asked of the network. A tag that is no version, or a
//   headline that is too short, stops here with every fault named, and not
//   as a 422 after a token was spent on it.
// - Waymark is on a host that puts it to sleep when nobody calls, and the
//   first request to a sleeping one can fail. So its health is asked for
//   until it answers, and nothing is written before it has.
// - The token is asked for after that, since it is short-lived, and is never
//   printed. Neither are the client's ID and secret.
// - Waymark has no rule against a version, or a title, being entered twice.
//   So it is asked first whether it already holds this one, and a run that
//   was started again sends nothing and says so.
//
// Nothing is imported that is not Node's own, so the workflow installs
// nothing. What is exported is what the tests hold: every step from the
// event to the entry is a function of its arguments.

import { setTimeout as later } from "node:timers/promises";
import { fileURLToPath } from "node:url";

/** Where everything is, unless the environment says otherwise. None of it is a secret. */
export const DEFAULTS = {
  WAYMARK_URL: "https://waymark-420m.onrender.com",
  WAYMARK_AUTH0_DOMAIN: "dev-sxo0gygonb21zisf.us.auth0.com",
  WAYMARK_AUTH0_AUDIENCE: "https://api.waymark.app",
};

/** Waymark's own pattern for a version (its `schemas/release.json`). */
const VERSION = /^v?[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/;

const CHANNELS = ["stable", "beta", "canary"];
const KINDS = ["feature", "improvement", "breaking-change"];

/** Waymark's own lists for a roadmap item. `AREAS` are its product's, and the closest is chosen. */
const STAGES = ["planned", "in-progress", "beta", "shipped"];
const AREAS = ["api", "sdk", "dashboard", "webhooks", "security"];

// ---- Text --------------------------------------------------------------------

/**
 * A text's characters, as JSON Schema counts them for `minLength` and
 * `maxLength`: code points. `length` counts an emoji as two, and a cut made
 * by it can leave half of one.
 */
const points = (text) => [...text];

/** For what is shown on one line: a headline, a range of versions. */
const oneLine = (text) => text.replace(/\s+/g, " ").trim();

/** For what is shown as written: notes keep their lines, and lose only Windows' line ends. */
const asWritten = (text) => text.replaceAll("\r\n", "\n").trim();

/** No longer than `most`, and saying so where it was cut. */
export const cut = (text, most) =>
  points(text).length <= most
    ? text
    : `${points(text)
        .slice(0, most - 1)
        .join("")
        .trimEnd()}…`;

// ---- What is worked out ------------------------------------------------------

/**
 * Which channel a version went out on. Anything after the three numbers is
 * a pre-release, and is never called stable, whatever GitHub's own box
 * says. The names that mean "built from the latest commit" are canary, and
 * every other pre-release is beta.
 */
export const channelOf = (version, prerelease) => {
  const suffix = /^v?[0-9]+\.[0-9]+\.[0-9]+-(.+)$/.exec(version)?.[1];

  return suffix === undefined
    ? prerelease
      ? "beta"
      : "stable"
    : /(?:^|[.-])(?:canary|alpha|next|nightly|dev)/i.test(suffix)
      ? "canary"
      : "beta";
};

/**
 * The headline: the release's name without its version, which Waymark shows
 * beside it anyway. A name that was only the version, or is shorter than
 * Waymark takes, becomes "Release v1.2.3" and not a padded word.
 */
export const headlineOf = (name, version) => {
  const said = oneLine(name.replace(version, "").replace(version.replace(/^v/, ""), "")).replace(
    /^[\s:—–-]+|[\s:—–-]+$/g,
    "",
  );

  return cut(points(said).length < 4 ? `Release ${version}` : said, 140);
};

const HEADING = /^(#{1,6})[ \t]/;
const BREAKING_HEADING = /^(#{1,6})[ \t]*breaking[ -]changes?\b/i;
/** As Conventional Commits writes it: in capitals, with what changed after it. */
const BREAKING_FOOTER = /\bBREAKING[ -]CHANGES?\b:?[ \t]*(.*)$/;

/**
 * Whether a release's notes say something breaks, and what they say of it.
 *
 * Two ways of saying so are read. A heading ("## Breaking Changes", at any
 * depth) owns what follows it, up to the next heading that is not beneath
 * it. The capitals ("BREAKING CHANGE: ...") own the rest of their paragraph.
 * `before` is what the notes said ahead of either, which is the release's
 * summary where there is any.
 */
export const breakingIn = (body) => {
  const lines = asWritten(body).split("\n");
  const heading = lines.findIndex((line) => BREAKING_HEADING.test(line));
  const footer = lines.findIndex((line) => BREAKING_FOOTER.test(line));

  if (heading !== -1) {
    const depth = BREAKING_HEADING.exec(lines[heading])[1].length;
    const after = lines.slice(heading + 1);
    const next = after.findIndex((line) => (HEADING.exec(line)?.[1].length ?? 7) <= depth);

    return {
      kind: "breaking",
      before: lines.slice(0, heading).join("\n").trim(),
      guide: (next === -1 ? after : after.slice(0, next)).join("\n").trim(),
    };
  }

  if (footer !== -1) {
    const after = lines.slice(footer + 1);
    const blank = after.findIndex((line) => line.trim() === "");

    return {
      kind: "breaking",
      before: lines.slice(0, footer).join("\n").trim(),
      guide: [
        BREAKING_FOOTER.exec(lines[footer])[1],
        ...(blank === -1 ? after : after.slice(0, blank)),
      ]
        .join("\n")
        .trim(),
    };
  }

  return { kind: "none" };
};

/**
 * What a published release is told to Waymark as. Nobody is there to ask,
 * so what the notes do not say is filled in from what they do, and a
 * migration guide too short for Waymark points at the notes and invents no
 * step.
 */
const noticeOfRelease = ({ body, url, version }, headline) => {
  const breaking = breakingIn(body);

  switch (breaking.kind) {
    case "breaking":
      return {
        kind: "breaking-change",
        summary: cut(breaking.before === "" ? headline : breaking.before, 2000),
        affectedVersions: `< ${version}`,
        migrationGuide: cut(
          points(breaking.guide).length < 10
            ? `See the release notes for what to change: ${url}`
            : breaking.guide,
          4000,
        ),
      };
    case "none":
      return {
        kind: "feature",
        summary: cut(asWritten(body) === "" ? headline : asWritten(body), 2000),
      };
  }
};

/**
 * What somebody running the workflow by hand asked for. What they left empty
 * is filled in where there is an honest answer (the headline for a summary,
 * every earlier version for the ones affected) and left empty where there
 * is none: a migration guide nobody wrote is a fault, said below, and not a
 * sentence made up for them.
 */
const noticeOfDispatch = ({ noticeKind, summary, affectedVersions, migrationGuide }, release) => {
  const said = cut(asWritten(summary) === "" ? release.headline : asWritten(summary), 2000);

  return noticeKind === "breaking-change"
    ? {
        kind: "breaking-change",
        summary: said,
        affectedVersions: cut(
          oneLine(affectedVersions) === "" ? `< ${release.version}` : oneLine(affectedVersions),
          120,
        ),
        migrationGuide: cut(asWritten(migrationGuide), 4000),
      }
    : // Any other word is sent as it is, for `problemsOf` to refuse by name.
      { kind: noticeKind, summary: said };
};

/** From 1 to 10 and whole. Nothing typed, or no number, is Waymark's own default. */
export const impactOf = (typed) => {
  const number = Number(typed);

  return typed.trim() === "" || !Number.isFinite(number)
    ? 5
    : Math.min(10, Math.max(1, Math.round(number)));
};

// ---- What Waymark takes ------------------------------------------------------

const between = (name, text, least, most) =>
  points(text).length < least || points(text).length > most
    ? [
        `${name} has to be ${least} to ${most} characters, and is ${points(text).length}: ${JSON.stringify(cut(text, 80))}`,
      ]
    : [];

const problemsOfNotice = (notice) => {
  switch (notice.kind) {
    case "feature":
    case "improvement":
      return between("notice.summary", notice.summary, 1, 2000);
    case "breaking-change":
      return [
        ...between("notice.summary", notice.summary, 1, 2000),
        ...between("notice.affectedVersions", notice.affectedVersions, 1, 120),
        ...between("notice.migrationGuide", notice.migrationGuide, 10, 4000),
      ];
    // Not one of Waymark's three: a word typed where the workflow was not
    // the one asking. Every kind there is has its own case above.
    default:
      return [
        `notice.kind has to be one of ${KINDS.join(", ")}, and is ${JSON.stringify(notice.kind)}`,
      ];
  }
};

/**
 * Everything about an entry that Waymark would refuse, by the limits of its
 * `schemas/release.json`. Empty is an entry it takes. Said here, before
 * anything is sent, so that every fault is named at once and in terms of
 * what was typed.
 */
export const problemsOf = (release) => [
  ...(release.repo === undefined ? [] : between("repo", release.repo, 2, 100)),
  ...(VERSION.test(release.version) && points(release.version).length <= 32
    ? []
    : [
        `version has to look like v1.2.3 or 1.2.3-beta.1, 5 to 32 characters, and is ${JSON.stringify(release.version)}`,
      ]),
  ...between("headline", release.headline, 4, 140),
  ...(CHANNELS.includes(release.channel)
    ? []
    : [
        `channel has to be one of ${CHANNELS.join(", ")}, and is ${JSON.stringify(release.channel)}`,
      ]),
  ...(/^\d{4}-\d{2}-\d{2}$/.test(release.publishedOn)
    ? []
    : [
        `publishedOn has to be a date like 2026-12-11, and is ${JSON.stringify(release.publishedOn)}`,
      ]),
  ...(Number.isInteger(release.impactScore) && release.impactScore >= 1 && release.impactScore <= 10
    ? []
    : [`impactScore has to be a whole number from 1 to 10, and is ${release.impactScore}`]),
  ...problemsOfNotice(release.notice),
  ...release.links.flatMap(({ label, url }, at) => [
    ...between(`links.${at}.label`, label, 1, 80),
    ...(URL.canParse(url) && points(url).length <= 500
      ? []
      : [
          `links.${at}.url has to be a URL of at most 500 characters, and is ${JSON.stringify(url)}`,
        ]),
  ]),
];

/** The same, for a roadmap item. */
export const problemsOfItem = (item) => [
  ...(item.repo === undefined ? [] : between("repo", item.repo, 2, 100)),
  ...between("title", item.title, 4, 140),
  ...(STAGES.includes(item.stage)
    ? []
    : [`stage has to be one of ${STAGES.join(", ")}, and is ${JSON.stringify(item.stage)}`]),
  ...(AREAS.includes(item.area)
    ? []
    : [`area has to be one of ${AREAS.join(", ")}, and is ${JSON.stringify(item.area)}`]),
  ...(item.targetDate === undefined || /^\d{4}-\d{2}-\d{2}$/.test(item.targetDate)
    ? []
    : [`targetDate has to be a date like 2027-03-01, and is ${JSON.stringify(item.targetDate)}`]),
  ...(item.description === undefined ? [] : between("description", item.description, 0, 2000)),
];

// ---- From the event to the entry ----------------------------------------------

/** The day in UTC, which is the day Waymark's `publishedOn` is read in. */
const dayOf = (milliseconds) => new Date(milliseconds).toISOString().slice(0, 10);

/**
 * What happened, from the environment the workflow sets: a release that was
 * published, the workflow run by hand, or something this was never written
 * for. `now` is the clock, given so that the same event is the same entry.
 */
export const eventFrom = (env, now) => {
  const of = (name) => env[name] ?? "";
  const repository = of("REPO_URL").replace(/\/+$/, "");
  // Whose entry it is, as `owner/name`: Waymark keeps more than one
  // project's. Not said, it is Waymark's own default.
  const repo = of("REPO").trim();

  switch (of("EVENT_NAME")) {
    case "release":
      return {
        kind: "release",
        repo,
        version: of("RELEASE_TAG").trim(),
        name: of("RELEASE_NAME"),
        body: of("RELEASE_BODY"),
        url: of("RELEASE_URL"),
        prerelease: of("RELEASE_PRERELEASE") === "true",
        // GitHub writes when it was published in UTC. The run can be a day
        // later than the release it is for: a run that was started again.
        publishedOn: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(of("RELEASE_PUBLISHED_AT"))
          ? of("RELEASE_PUBLISHED_AT").slice(0, 10)
          : dayOf(now),
      };
    case "workflow_dispatch":
      // The two workflows that are run by hand, told apart by what each says
      // it is sending. Saying nothing is a release, which came first.
      return of("WAYMARK_ENTRY") === "roadmap-item"
        ? {
            kind: "roadmap",
            repo,
            title: of("INPUT_TITLE"),
            stage: of("INPUT_STAGE").trim(),
            area: of("INPUT_AREA").trim(),
            targetDate: of("INPUT_TARGET_DATE").trim(),
            description: of("INPUT_DESCRIPTION"),
          }
        : {
            kind: "dispatch",
            repo,
            version: of("INPUT_VERSION").trim(),
            headline: of("INPUT_HEADLINE"),
            channel: of("INPUT_CHANNEL").trim(),
            impactScore: of("INPUT_IMPACT_SCORE"),
            noticeKind: of("INPUT_NOTICE_KIND").trim(),
            summary: of("INPUT_SUMMARY"),
            affectedVersions: of("INPUT_AFFECTED_VERSIONS"),
            migrationGuide: of("INPUT_MIGRATION_GUIDE"),
            // No release is known to exist for what was typed, so the link is to
            // where the releases are and not to a page that may not be there.
            url: `${repository}/releases`,
            publishedOn: dayOf(now),
          };
    default:
      // Every event the workflow is started by has its case above. Anything
      // else is this script run from somewhere it was not written for.
      return { kind: "unknown", name: of("EVENT_NAME") };
  }
};

const entryOf = (event) => {
  switch (event.kind) {
    case "release": {
      const headline = headlineOf(event.name, event.version);
      const notice = noticeOfRelease(event, headline);
      const channel = channelOf(event.version, event.prerelease);

      return {
        ...(event.repo === "" ? {} : { repo: event.repo }),
        version: event.version,
        headline,
        channel,
        publishedOn: event.publishedOn,
        // Nobody scored it, so it is scored by what it is: something that
        // breaks reaches everybody, and a pre-release reaches few.
        impactScore: notice.kind === "breaking-change" ? 9 : channel === "stable" ? 7 : 5,
        notice,
        links: [{ label: "GitHub Release", url: event.url }],
      };
    }
    case "dispatch": {
      const headline = headlineOf(event.headline, event.version);
      const release = { version: event.version, headline };

      return {
        ...(event.repo === "" ? {} : { repo: event.repo }),
        ...release,
        // Left empty, it is worked out from the version as a release's is.
        channel: event.channel === "" ? channelOf(event.version, false) : event.channel,
        publishedOn: event.publishedOn,
        impactScore: impactOf(event.impactScore),
        notice: noticeOfDispatch(event, release),
        links: [{ label: "GitHub Releases", url: event.url }],
      };
    }
  }
};

/**
 * The entry for an event, or why there is none. An entry Waymark would
 * refuse is an answer and not an exception: whoever ran this typed
 * something, and is told what.
 */
export const releaseFrom = (event) => {
  switch (event.kind) {
    case "unknown":
      return {
        kind: "invalid",
        problems: [
          `EVENT_NAME has to be release or workflow_dispatch, and is ${JSON.stringify(event.name)}`,
        ],
      };
    case "release":
    case "dispatch": {
      const release = entryOf(event);
      const problems = problemsOf(release);

      return problems.length === 0 ? { kind: "valid", release } : { kind: "invalid", problems };
    }
  }
};

/**
 * The roadmap item somebody typed, or why there is none. What was left
 * empty is left out, for Waymark's own default, and nothing is made up: no
 * date is a plan with no date.
 */
export const roadmapItemFrom = (event) => {
  const item = {
    ...(event.repo === "" ? {} : { repo: event.repo }),
    title: oneLine(event.title),
    stage: event.stage === "" ? "planned" : event.stage,
    area: event.area,
    ...(event.targetDate === "" ? {} : { targetDate: event.targetDate }),
    ...(asWritten(event.description) === "" ? {} : { description: asWritten(event.description) }),
  };
  const problems = problemsOfItem(item);

  return problems.length === 0 ? { kind: "valid", item } : { kind: "invalid", problems };
};

const asked = (query) =>
  Object.entries(query)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join("&");

/**
 * What is to be sent for an event, and where: the entry, the path it is
 * posted to, the question that finds one Waymark already holds, and what to
 * call it in what is printed. Or why nothing is.
 */
export const sendingFrom = (event) => {
  switch (event.kind) {
    case "roadmap": {
      const built = roadmapItemFrom(event);

      return built.kind === "invalid"
        ? built
        : {
            kind: "valid",
            name: `the roadmap item ${JSON.stringify(built.item.title)}`,
            path: "/api/roadmap-items",
            held: `/api/roadmap-items?${asked({
              title: built.item.title,
              ...(built.item.repo === undefined ? {} : { repo: built.item.repo }),
              limit: "1",
            })}`,
            entry: built.item,
          };
    }
    case "release":
    case "dispatch":
    case "unknown": {
      const built = releaseFrom(event);

      return built.kind === "invalid"
        ? built
        : {
            kind: "valid",
            name: `the release ${built.release.version}`,
            path: "/api/releases",
            held: `/api/releases?${asked({
              version: built.release.version,
              ...(built.release.repo === undefined ? {} : { repo: built.release.repo }),
              limit: "1",
            })}`,
            entry: built.release,
          };
    }
  }
};

// ---- Where it goes, and as whom ------------------------------------------------

/**
 * Where Waymark is and who this signs in as, or which of that is missing.
 * Waymark is asked for over TLS or not at all: the token goes in a header,
 * and is whoever holds it.
 */
export const settingsFrom = (env) => {
  const of = (name) => (env[name] ?? "").trim() || (DEFAULTS[name] ?? "");
  const waymark = of("WAYMARK_URL").replace(/\/+$/, "");
  const missing = ["WAYMARK_AUTH0_CLIENT_ID", "WAYMARK_AUTH0_CLIENT_SECRET"].filter(
    (name) => of(name) === "",
  );
  const problems = [
    ...missing.map((name) => `${name} is not set: it is a secret of the repository's`),
    ...(waymark.startsWith("https://")
      ? []
      : [`WAYMARK_URL has to begin with https://, and is ${JSON.stringify(waymark)}`]),
  ];

  return problems.length === 0
    ? {
        kind: "set",
        waymark,
        domain: of("WAYMARK_AUTH0_DOMAIN")
          .replace(/^https?:\/\//, "")
          .replace(/\/+$/, ""),
        audience: of("WAYMARK_AUTH0_AUDIENCE"),
        clientId: of("WAYMARK_AUTH0_CLIENT_ID"),
        clientSecret: of("WAYMARK_AUTH0_CLIENT_SECRET"),
      }
    : { kind: "unset", problems };
};

// ---- The network ---------------------------------------------------------------

/** Ninety seconds in all: a sleeping container is given that long to start. */
export const ATTEMPTS = 18;
export const EVERY = 5_000;

/**
 * Asks whether Waymark is up until it says so, `ATTEMPTS` times at most and
 * `EVERY` apart, counted from when each question was asked so that one that
 * hung for the whole five seconds is followed at once. Each try is the next
 * call of this, and not a turn of a loop with a counter to change.
 *
 * `io` is the clock, the wait and the question, so that a test is ninety
 * seconds of somebody else's time and none of its own.
 */
export const awake = (io, left = ATTEMPTS) => {
  const asked = io.now();

  return io.probe().then((answer) => {
    switch (answer.kind) {
      case "up":
        return answer;
      case "down":
        io.say(`Waymark is not up yet (${answer.why}), ${left - 1} more tries`);

        return left <= 1
          ? answer
          : io.wait(Math.max(0, EVERY - (io.now() - asked))).then(() => awake(io, left - 1));
    }
  });
};

const probeOf = (waymark) => () =>
  fetch(`${waymark}/api/health`, { signal: AbortSignal.timeout(EVERY) }).then(
    (answer) => (answer.ok ? { kind: "up" } : { kind: "down", why: `HTTP ${answer.status}` }),
    (cause) => ({ kind: "down", why: cause instanceof Error ? cause.message : String(cause) }),
  );

/** A body that should be JSON, or what it was. */
const read = (text) => {
  try {
    return { kind: "json", value: JSON.parse(text) };
  } catch {
    return { kind: "text" };
  }
};

/**
 * A token for the client, from Auth0. What is said of a refusal is Auth0's
 * own account of it, which names the fault and holds nothing secret. An
 * answer that was taken is never printed: it is the token.
 */
const tokenFor = ({ domain, audience, clientId, clientSecret }) =>
  fetch(`https://${domain}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      audience,
    }),
    signal: AbortSignal.timeout(30_000),
  }).then(
    async (answer) => {
      const text = await answer.text();
      const body = read(text);

      return answer.ok && body.kind === "json" && typeof body.value.access_token === "string"
        ? { kind: "token", token: body.value.access_token }
        : {
            kind: "refused",
            why: answer.ok ? "Auth0 answered with no token" : `HTTP ${answer.status}: ${text}`,
          };
    },
    (cause) => ({ kind: "refused", why: cause instanceof Error ? cause.message : String(cause) }),
  );

/**
 * Whether Waymark already holds this one: its lists are open to anybody,
 * and are narrowed to exactly a version or a title. Not being able to tell
 * is its own answer, and nothing is sent on it: the fault of a second entry
 * is in public, and the fault of none is a run to start again.
 */
const heldBy = (waymark, held) =>
  fetch(`${waymark}${held}`, { signal: AbortSignal.timeout(30_000) }).then(
    async (answer) => {
      const text = await answer.text();
      const body = read(text);

      return answer.ok && body.kind === "json" && Number.isInteger(body.value?.total)
        ? { kind: body.value.total === 0 ? "absent" : "held" }
        : { kind: "untold", why: `HTTP ${answer.status}: ${cut(text, 300)}` };
    },
    (cause) => ({ kind: "untold", why: cause instanceof Error ? cause.message : String(cause) }),
  );

/** The entry, sent. Only 201 is Waymark saying it was stored. */
const send = (waymark, token, path, entry) =>
  fetch(`${waymark}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(entry),
    signal: AbortSignal.timeout(30_000),
  }).then(
    async (answer) => {
      const text = await answer.text();

      return answer.status === 201
        ? { kind: "stored", text }
        : { kind: "refused", why: `HTTP ${answer.status}: ${text}` };
    },
    (cause) => ({ kind: "refused", why: cause instanceof Error ? cause.message : String(cause) }),
  );

/** What a status Waymark answers with most often means here. */
const HINTS = {
  401: "the token was not taken: is the audience the one Waymark checks?",
  403: "the client is known and holds no role that may publish this",
  422: "an entry this script thought was good was refused: Waymark's schema has changed",
};

const failed = (lines) => {
  lines.forEach((line) => console.error(line));

  return 1;
};

const main = async (env) => {
  const settings = settingsFrom(env);
  const built = sendingFrom(eventFrom(env, Date.now()));

  if (settings.kind === "unset" || built.kind === "invalid") {
    return failed([
      "Nothing was sent to Waymark:",
      ...[
        ...(settings.kind === "unset" ? settings.problems : []),
        ...(built.kind === "invalid" ? built.problems : []),
      ].map((problem) => `  - ${problem}`),
    ]);
  }

  const { name, path, held, entry } = built;

  console.log(`The entry for ${name}:\n${JSON.stringify(entry, null, 2)}`);

  const up = await awake({
    probe: probeOf(settings.waymark),
    wait: (milliseconds) => later(milliseconds),
    now: Date.now,
    say: (line) => console.log(line),
  });

  if (up.kind === "down") {
    return failed([
      `Nothing was sent: ${settings.waymark}/api/health did not answer in ${(ATTEMPTS * EVERY) / 1000} seconds (${up.why}).`,
    ]);
  }

  const there = await heldBy(settings.waymark, held);

  switch (there.kind) {
    case "held":
      console.log(`Nothing was sent: Waymark already holds ${name}.`);

      return 0;
    case "untold":
      return failed([
        `Nothing was sent: whether Waymark already holds ${name} could not be told.`,
        `  GET ${settings.waymark}${held}`,
        `  ${there.why}`,
      ]);
    case "absent":
      break;
  }

  const token = await tokenFor(settings);

  if (token.kind === "refused") {
    return failed([
      `Nothing was sent: no token from https://${settings.domain}/oauth/token.`,
      `  ${token.why}`,
      "  WAYMARK_AUTH0_CLIENT_ID and WAYMARK_AUTH0_CLIENT_SECRET are the repository's secrets.",
    ]);
  }

  const sent = await send(settings.waymark, token.token, path, entry);

  if (sent.kind === "refused") {
    const status = /^HTTP (\d+)/.exec(sent.why)?.[1];

    return failed([
      `Waymark did not store ${name}: POST ${settings.waymark}${path}`,
      `  ${sent.why}`,
      ...(HINTS[status] === undefined ? [] : [`  ${HINTS[status]}`]),
    ]);
  }

  console.log(`Waymark stored ${name}: ${sent.text}`);

  return 0;
};

// Run, and not imported.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.env));
}
