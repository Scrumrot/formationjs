// Whether a created project answers every request while its pods are
// replaced, for both clean-room journeys.
//
// A deploy replaces pods, and a pod that is being replaced is told to stop at
// the moment the cluster starts telling everything that sends it requests.
// Requests keep arriving until that has got round. A server that stops the
// instant it is told refuses them, and that is what a created project did
// before this check existed. Asked a hundred times a second from inside the
// cluster, it refused four to seven requests on every rollout measured, with
// nothing in the journey to notice.
//
//   askedThroughout   the servers are replaced while they are asked without
//                     a break from outside the cluster: on a new connection
//                     for every request, and on connections that are kept
//                     open, since a server that is leaving loses those two
//                     in different ways. Told nothing more, it restarts the
//                     Deployment, which replaces every pod the way a new
//                     image does
//
//   secondVersion     the same, where what replaces them is a second version
//                     of the project with a migration in it, deployed with
//                     the lines the project's own overlay gives. This is the
//                     deploy a project is made for, and it has two claims
//                     in it that a restart does not test: the Job applies
//                     the migration, and the pods of the old image go on
//                     answering on a table that has changed under them.
//                     (That a server of the new image does not start over
//                     a migration it has not had is tested where the
//                     program is run directly, and is not asserted here:
//                     whether a new pod gets as far as finding out depends
//                     on which of it and the Job is quicker.)
//
//   firstVersionAgain the same again, going back: the first version deployed
//                     over the second with the lines and the overlay it was
//                     first deployed with. Nothing undoes a migration, so
//                     this is the older code on the newer tables, and it is
//                     what is done when a release turns out wrong. Claimed:
//                     the older version starts and says what the database
//                     has had that it does not hold, it reads and replaces a
//                     record the newer version made, and what the newer
//                     version stored in its own column is still there
//                     afterwards.
//
//   emptiedOneAtATime the same asking, while the servers are taken the way a
//                     machine being emptied takes them: through the eviction
//                     API, which is what `kubectl drain` uses and what a
//                     cluster that replaces its own machines uses. A rollout
//                     never takes both servers at once, and an eviction
//                     does unless something says otherwise. Claimed: the
//                     project's PodDisruptionBudget says one may go, the
//                     second eviction is refused while the first server's
//                     replacement is not yet ready, and it is allowed once
//                     it is.
//
//   shutIn            nothing reaches the project's pods that a policy does
//                     not let, and that is enforced and not only written
//                     down. A cluster takes a NetworkPolicy whether or not
//                     anything enforces it, so files that are well formed
//                     say nothing here. Claimed, through one door: the
//                     servers answer from outside while a policy lets that
//                     in, and stop answering when it is taken away, with
//                     nothing else changed. And of the database: a pod
//                     labelled as the project's migrations reaches it, and
//                     one with no label of the project's gets no answer.
//                     It is asked of the overlay for a cluster of your own,
//                     where the database is a pod.
//
// It is asked from this machine and not from a pod, through a NodePort the
// cluster's container publishes (`NODE_PORT`, which a journey has to publish
// when it starts the cluster). A client outside the cluster is the one a
// rollout is for, and the journey's own Node keeps connections open as a
// proxy in front of a service does.
//
// Each returns { kind: "held", asked, sentAway } or
// { kind: "failed", why, output }, and neither depends on which journey is
// asking.
//
// A project may ask who is calling, and then a request that says nothing is
// answered 401 and is no use to any of these. Each is given `headers`: what
// a request carries to be somebody's, as the journey that deployed the
// project told it who to believe. Left out, nothing is added to a request,
// which is a project that asks nobody. Every request made here carries them,
// the ones that are counted and the ones that write a record
// (`serviceAsked` says how the second kind are sent).
//
// A project may have an app in front of its server, in pods of their own.
// Where those are the server's image started another way (the TypeScript
// whole app), nothing here is told of them: one image is one tag, and they
// follow it. Where what serves the app is an image of its own (the Rust
// whole app, `web/Dockerfile`), a release is two tags, and whoever asks says
// so: `secondVersion` is handed the second image as `front`, and
// `firstVersionAgain` is told `fronted`. Each then deploys both, waits for
// the app's pods as the project's own lines do, and holds them to running
// the version that was deployed: by the name of the image each runs, and by
// whether what they send a browser names the field the second version adds,
// since a name is only what an image was tagged. What is asked without a
// break is the servers all the same, through the door described above: the
// pods that serve the app are replaced beside them and are not what is
// counted.
//
//   frontAnswers      what such a project's app is asked once a deploy is
//                     over, by any journey that has one: from inside one of
//                     the pods that serve it, the page, and a list under
//                     `/api`, which crosses to the server over the one path
//                     the project's policies open
import { spawn } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";

// The reader of YAML the CLI depends on, asked for from where the CLI is:
// nothing is added to the repository for this. An overlay's list of images
// is read with it, so that which image carries which tag is known by the
// image's name and not by where a line falls in the file.
const { parseDocument } = createRequire(new URL("../packages/cli/package.json", import.meta.url))(
  "yaml",
);

/** The port the cluster's container has to publish for this. */
export const NODE_PORT = 30082;

/** The port what serves a project's web app listens on when it is told nothing. */
export const FRONT_PORT = 8080;

/**
 * What a header's name or value may be made of, to be written into a
 * program that is handed through two shells inside a pair of double quotes:
 * letters, digits, a space, and the marks a subject, an issuer and a token
 * are written with. No quote of either kind, no dollar sign and no
 * backslash, which is the rule the program itself is written under.
 */
const WRITABLE = /^[A-Za-z0-9 =,._~+/-]+$/;

/**
 * What is run inside a pod of the app's, with the Node the image has: the
 * page, and the list under `/api`, asked of what serves the app on its own
 * port. It prints `ok`, or what it got. Written with no double quote, dollar
 * sign or backslash in it, because it is handed through two shells inside a
 * pair of double quotes.
 *
 * `headers` is what the request for the list carries, for a project that
 * asks who is calling: there a list is somebody's to read, and what serves
 * the app has to hand what it was sent on to the server. The page is asked
 * for with none, as a browser asks for it before anybody is anybody. With
 * no headers the program is the one it always was, to the letter.
 *
 * It throws on a header that cannot be written under that rule. That is a
 * fault in whoever calls this and not a finding about a project.
 */
export const frontAsked = (headers = {}) => {
  const sent = Object.entries(headers);
  const unwritable = sent.flat().find((part) => !WRITABLE.test(part));

  if (unwritable !== undefined) {
    throw new Error(
      `A header cannot be written into what is run inside a pod: "${unwritable}" has a character that a shell or a quoted string would take for its own.`,
    );
  }

  const carried =
    sent.length === 0
      ? ""
      : `, { headers: { ${sent.map(([name, value]) => `'${name}': '${value}'`).join(", ")} } }`;

  return [
    `const at = 'http://127.0.0.1:${FRONT_PORT}';`,
    `Promise.all([fetch(at + '/'), fetch(at + '/api/tasks'${carried})])`,
    ".then(async ([page, list]) => {",
    "const body = await list.text();",
    "const html = (page.headers.get('content-type') || '').startsWith('text/html');",
    "const listed = list.status === 200 && JSON.parse(body).total >= 1;",
    "console.log(page.status === 200 && html && listed ? 'ok' : [page.status, list.status, body.slice(0, 200)].join(' '));",
    "})",
    ".catch((cause) => console.log(String(cause)));",
  ].join(" ");
};

/** That program for a project that asks nobody, which is what the TypeScript journey runs. */
export const FRONT_ASKED = frontAsked();

/**
 * What is run inside a pod of the app's to learn whether what a browser is
 * sent names a field: the page, asked of what serves the app on its own
 * port, and then every script the page names, asked for the same way. It
 * prints `named`, `unnamed`, or what went wrong. Over HTTP and not by
 * reading the files in the image, because a file that is there and is not
 * sent is not what a browser gets.
 *
 * It goes by the scripts the page names, which is all of a built app that
 * loads no part of itself later. One that came to would need this to follow
 * what its scripts ask for in turn.
 *
 * `field` is put into the program as it is, so it has to be a plain name,
 * and whoever calls this holds it to one (`frontShows`). Written under the
 * rule `FRONT_ASKED` is, for the same reason.
 */
export const frontNaming = (field) =>
  [
    `const at = 'http://127.0.0.1:${FRONT_PORT}/';`,
    "fetch(at)",
    ".then((page) => page.text())",
    ".then((html) => Promise.all((html.match(/(src|href)=[^ >]+[.]js/g) || [])",
    ".map((found) => fetch(new URL(found.slice(found.indexOf('=') + 2), at))",
    ".then((script) => script.status === 200 ? script.text() : Promise.reject(found + ' answered ' + script.status)))))",
    ".then((scripts) => console.log(scripts.length === 0",
    "? 'the page names no script'",
    `: scripts.some((text) => text.includes('${field}')) ? 'named' : 'unnamed'))`,
    ".catch((cause) => console.log(String(cause)));",
  ].join(" ");

/**
 * What this adds, both under one name: a Service that makes the project's own
 * pods reachable from outside the cluster, and the policy that lets what
 * comes through it in.
 */
const OUTSIDE = "asked-from-outside";

/** The port the project's servers listen on: what `http` is, in its api.yaml. */
const SERVER_PORT = 3000;

/** The tag a second version is deployed under, where the overlay says `local`. */
const SECOND_TAG = "second";

/** The tag the first version was deployed under, by the project's own overlay. */
const FIRST_TAG = "local";

/** Where the journey put the project's `deploy/` in the cluster for the first deploy. */
const FIRST_OVERLAY = "/deploy/kubernetes/local";

/** What both templates say, in a server's log and a migrate Job's, about migrations they do not hold. */
const NOT_HELD = "that the migrations directory does not hold";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Between one request and the next, on each of the three lines of asking. */
const GAP = 10;

/** The fewest answers that count as having asked throughout, on each kind of connection. */
const ENOUGH = 50;

/** How many requests that failed are listed, of however many did. */
const SHOWN = 20;

/**
 * A command, run without this process waiting on it. The asking below goes on
 * in this process while the cluster is told things, and a command that held
 * the process until it ended would stop the asking for exactly the seconds it
 * is there to cover. Resolves with what came of it, and never rejects.
 */
const sh = (command, args, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      windowsHide: true,
      timeout: 10 * MINUTE,
      // One it cannot refuse: see `sh` in clean-room-rust.mjs.
      killSignal: "SIGKILL",
    });
    const collected = (stream) => {
      const chunks = [];

      stream.on("data", (chunk) => chunks.push(chunk));
      return () => Buffer.concat(chunks).toString("utf8");
    };
    const stdout = collected(child.stdout);
    const stderr = collected(child.stderr);
    const ended = (status, error = "") =>
      resolve({ status, stdout: stdout(), said: `${stdout()}${stderr()}${error}` });

    child.once("error", (cause) => ended(null, String(cause)));
    child.once("close", (status) => ended(status));
    // A command that ends before it has read what it was given is reported
    // by its status, not by a write that failed.
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });

const failed = (why, output = "") => ({ kind: "failed", why, output });
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Until a check holds, for what takes a moment on a cluster. Resolves whether it ever did. */
const eventually = async (check, seconds) => {
  const deadline = Date.now() + seconds * SECOND;
  const attempt = async () => {
    const answer = await check();

    if (answer || Date.now() > deadline) return answer;
    await pause(SECOND / 2);
    return attempt();
  };

  return attempt();
};

/**
 * One GET, resolved with what came of it and never rejected: a refusal is
 * what is being counted here, not an accident. `agent` is false for a
 * connection of its own, or the agent whose connection it is sent on.
 */
const get = (port, path, agent, headers = {}) =>
  new Promise((resolve) => {
    const sent = Date.now();
    const heard = (answer, sentAway = false) => resolve({ answer, sentAway, sent });
    const request = http.get(
      { host: "127.0.0.1", port, path, agent, headers, timeout: 5 * SECOND },
      (response) => {
        const sentAway = response.headers.connection === "close";

        response.resume();
        response.once("end", () =>
          heard(response.statusCode === 200 ? "ok" : `answered ${response.statusCode}`, sentAway),
        );
        response.once("error", (cause) => heard(`cut off: ${cause.code ?? cause.message}`));
      },
    );

    request.once("timeout", () => request.destroy(new Error("no answer in five seconds")));
    request.once("error", (cause) => heard(cause.code ?? cause.message));
  });

/**
 * Asks one request after another until told to stop. What is returned stops
 * it, and resolves with everything it heard.
 */
const asking = (port, path, agent, headers) => {
  const stopping = new AbortController();
  // Added to in place: a deploy is asked thousands of times on each line,
  // and a new list for every answer is millions of copies.
  const heard = [];
  const next = async () => {
    if (stopping.signal.aborted) return heard;

    heard.push(await get(port, path, agent, headers));
    await pause(GAP);
    return next();
  };
  const all = next();

  return () => {
    stopping.abort();
    return all;
  };
};

/** What went wrong on one line of asking, each with when it was sent. */
const wrong = (heard, since) =>
  heard
    .filter(({ answer }) => answer !== "ok")
    .map(({ answer, sent }) => `${answer}, ${((sent - since) / SECOND).toFixed(1)}s in`);

const kubectlIn = (cluster) => (args, options) =>
  sh("docker", ["exec", "--interactive", cluster, "kubectl", ...args], options);

/**
 * The same, asked of the project's own namespace, which is where everything
 * of the project's is (`deploy/kubernetes/base/namespace.yaml`) and is named
 * as the project is. It is what every question here is asked with.
 *
 * The lines of a deploy are the exception, and are run with the plain one:
 * they are checked as a project's own file words them, and a namespace
 * supplied from here would hide a line that had forgotten to name it.
 */
const oursIn = (cluster, slug) => (args, options) =>
  kubectlIn(cluster)(["--namespace", slug, ...args], options);

/** A second door to the project's servers: the same pods, by the same labels, on a port of the machine's. */
const door = (slug) => ({
  apiVersion: "v1",
  kind: "Service",
  metadata: { name: OUTSIDE },
  spec: {
    type: "NodePort",
    selector: { "app.kubernetes.io/name": slug, "app.kubernetes.io/component": "api" },
    ports: [{ port: 80, targetPort: "http", nodePort: NODE_PORT }],
  },
});

/**
 * What lets a request through that door reach a server. The project's own
 * policies let nothing in, and say that whatever adds a way in adds a policy
 * with it, naming who. This is that policy, for a way in that anybody may
 * use: no `from`, so from anywhere.
 */
const wayIn = (slug) => ({
  apiVersion: "networking.k8s.io/v1",
  kind: "NetworkPolicy",
  metadata: { name: OUTSIDE },
  spec: {
    podSelector: {
      matchLabels: { "app.kubernetes.io/name": slug, "app.kubernetes.io/component": "api" },
    },
    policyTypes: ["Ingress"],
    ingress: [{ ports: [{ protocol: "TCP", port: SERVER_PORT }] }],
  },
});

/** The port of this machine's that the cluster's container publishes the door on, or `undefined`. */
const doorAt = async (cluster) => {
  const published = await sh("docker", ["port", cluster, `${NODE_PORT}/tcp`]);
  const port = Number(published.stdout.trim().split("\n")[0]?.split(":").pop());

  return Number.isInteger(port) && port > 0 ? port : undefined;
};

/** What replaces every pod and waits for the new ones, when nothing else is given. */
const restart = (slug) => [
  ["rollout", "restart", `deployment/${slug}`, "--namespace", slug],
  ["rollout", "status", `deployment/${slug}`, "--namespace", slug, "--timeout=240s"],
];

/** Commands one after another, and no further than the first that fails. Resolves with the last one run. */
const inOrder = (commands, run) =>
  commands.reduce(
    async (earlier, command) => {
      const before = await earlier;

      return before.status === 0 ? { ...(await run(command)), command } : before;
    },
    Promise.resolve({ status: 0, stdout: "", said: "", command: [] }),
  );

/** The names of the project's servers. */
const podsOf = async (kubectl) =>
  (
    await kubectl([
      "get",
      "pods",
      "--selector",
      "app.kubernetes.io/component=api",
      "--output",
      "jsonpath={.items[*].metadata.name}",
    ])
  ).stdout
    .split(" ")
    .filter((name) => name.trim() !== "");

/**
 * `replace` is what replaces the servers while they are asked: `kubectl`
 * lines, each a list of arguments, or a function given `kubectl` that
 * resolves the way a command does, with a `why` of its own if it has more to
 * say about a failure than which line it was.
 */
const throughout = async ({ cluster, slug, path, headers = {}, replace = restart(slug) }) => {
  const kubectl = oursIn(cluster, slug);
  const pods = () => podsOf(kubectl);
  const state = async () =>
    (await kubectl(["get", "pods,endpointslices", "--output", "wide"])).said;

  // The project's Service is reachable inside the cluster only, as it should
  // be. This is a second door to the same pods, picked by the same labels and
  // kept by the cluster the same way, for the length of this check, and the
  // policy that lets what comes through it reach them.
  const opened = await kubectl(["apply", "--filename", "-"], {
    input: JSON.stringify({ apiVersion: "v1", kind: "List", items: [door(slug), wayIn(slug)] }),
  });

  if (opened.status !== 0) {
    return failed("a Service for asking from outside was not made", opened.said);
  }

  const port = await doorAt(cluster);

  if (port === undefined) {
    return failed(
      `the cluster's container does not publish port ${NODE_PORT}, which this is asked through`,
    );
  }

  const up = await eventually(
    async () => (await get(port, path, false, headers)).answer === "ok",
    60,
  );

  if (!up) {
    return failed(
      "nothing answered from outside the cluster before any pod was replaced",
      await state(),
    );
  }

  const before = await pods();
  // Two kept connections, each with a line of asking to itself, so that
  // neither is ever idle for long. A kept connection that sends nothing for
  // the whole of a server's last seconds cannot be told anything, and is
  // closed when the server stops: a client that sends on it at that instant
  // has to send again, as on any kept connection, and no server can prevent
  // that. What a server can do is tell every connection that does ask.
  const kept = [1, 2].map(() => new http.Agent({ keepAlive: true, maxSockets: 1 }));
  const lines = [
    asking(port, path, false, headers),
    ...kept.map((agent) => asking(port, path, agent, headers)),
  ];
  const heard = async () => {
    const [fresh, ...onKept] = await Promise.all(lines.map((stop) => stop()));

    kept.forEach((agent) => agent.destroy());
    return { fresh, kept: onKept.flat() };
  };

  // First with nothing happening, so that what fails afterwards is known to
  // be the rollout's doing.
  await pause(2 * SECOND);

  const since = Date.now();
  // Lines are run as they are written, each naming the namespace itself.
  const replaced =
    typeof replace === "function"
      ? await replace(kubectl)
      : await inOrder(replace, kubectlIn(cluster));

  if (replaced.status !== 0) {
    await heard();
    return failed(
      replaced.why ?? `the servers were not replaced: kubectl ${replaced.command.join(" ")}`,
      `${replaced.said}\n${await state()}`,
    );
  }

  // A rollout is called finished when the new pods are ready. The old ones
  // are still leaving then, and that is the part being watched.
  const gone = await eventually(
    async () => (await pods()).every((name) => !before.includes(name)),
    120,
  );

  await pause(2 * SECOND);

  const { fresh, kept: onKept } = await heard();
  const after = await pods();
  const refused = [
    ...wrong(fresh, since).map((line) => `on a new connection: ${line}`),
    ...wrong(onKept, since).map((line) => `on a kept connection: ${line}`),
  ];
  const sentAway = onKept.filter((answer) => answer.sentAway).length;
  const told = `${fresh.length} requests on new connections and ${onKept.length} on kept ones, over ${((Date.now() - since) / SECOND).toFixed(0)}s`;

  if (!gone || after.length !== before.length) {
    return failed(
      `its pods were not replaced: ${before.join(", ")} before, ${after.join(", ")} after`,
      await state(),
    );
  }

  if (fresh.length < ENOUGH || onKept.length < ENOUGH) {
    return failed(`too little was asked to say anything: ${told}`, await state());
  }

  if (refused.length > 0) {
    // The first of them: servers that cannot answer at all fail hundreds of
    // times, and every line past the first few says what those said.
    return failed(
      `${refused.length} of ${told} were not answered with a 200 while the pods were replaced`,
      [
        ...refused.slice(0, SHOWN),
        ...(refused.length > SHOWN ? [`and ${refused.length - SHOWN} more`] : []),
      ].join("\n"),
    );
  }

  // The one thing asked for that a rollout with no failures does not show: a
  // kept connection that is simply closed is noticed in time more often than
  // not. A server that is leaving has to say so.
  if (sentAway === 0) {
    return failed(
      `no answer on a kept connection asked for it to be closed, in ${told}: the pods that left did not say they were leaving`,
      await state(),
    );
  }

  return { kind: "held", asked: fresh.length + onKept.length, sentAway };
};

/**
 * `slug` is what the project's pods are labelled with, and `path` a path of
 * the service that answers 200 to a GET. `replace` is the `kubectl` lines
 * that replace the servers, each a list of arguments; left out, the
 * Deployment is restarted. The Service this asks through is removed again
 * whatever was found: the cluster goes on being used.
 */
export const askedThroughout = async (given) => {
  const outcome = await throughout(given);

  await oursIn(
    given.cluster,
    given.slug,
  )(["delete", "service,networkpolicy", OUTSIDE, "--ignore-not-found"]);
  return outcome;
};

/**
 * `slug` is what the project's pods are labelled with, and `path` a path of
 * the service that answers 200 to a GET. The project is as its overlay for a
 * cluster of your own deployed it: its database is the pod `<slug>-postgres`,
 * from an image the cluster already holds.
 *
 * The door and the policy are taken away again whatever was found, so that
 * the next check that needs them opens them for itself.
 */
export const shutIn = async ({ cluster, slug, path, headers = {} }) => {
  const kubectl = oursIn(cluster, slug);
  const applied = (object) =>
    kubectl(["apply", "--filename", "-"], { input: JSON.stringify(object) });
  const state = async () =>
    (await kubectl(["get", "pods,networkpolicies,endpointslices", "--output", "wide"])).said;
  const closed = () => kubectl(["delete", "service,networkpolicy", OUTSIDE, "--ignore-not-found"]);

  try {
    const made = await applied({
      apiVersion: "v1",
      kind: "List",
      items: [door(slug), wayIn(slug)],
    });

    if (made.status !== 0) return failed("a door and a way in were not made", made.said);

    const port = await doorAt(cluster);

    if (port === undefined) {
      return failed(
        `the cluster's container does not publish port ${NODE_PORT}, which this is asked through`,
      );
    }

    // First that the door is one: with a policy letting it in, a request
    // from outside is answered. Without this, silence afterwards would show
    // only that nothing was ever listening there.
    const answers = async () => (await get(port, path, false, headers)).answer === "ok";

    if (!(await eventually(answers, 60))) {
      return failed(
        "with a policy that lets anything reach the servers, nothing answered from outside the cluster",
        await state(),
      );
    }

    // Then the policy taken away, and nothing else. Three at once, and all
    // three unanswered: one request lost is an accident, and is not this.
    const taken = await kubectl(["delete", "networkpolicy", OUTSIDE]);
    const silent = async () =>
      (await Promise.all([1, 2, 3].map(() => get(port, path, false, headers)))).every(
        ({ answer }) => answer !== "ok",
      );

    if (taken.status !== 0) return failed("the way in could not be taken away", taken.said);

    if (!(await eventually(silent, 60))) {
      return failed(
        "a minute after the policy that let them in was taken away, requests from outside the cluster were still answered: nothing here enforces the project's policies, or they do not shut its servers in",
        await state(),
      );
    }

    // And the database, asked from inside. What a pod is told is how
    // `pg_isready` ends: 0 for a database that is taking connections, 2 for
    // no answer at all. As the migrations it is a control, like the door
    // above: it shows that a pod made this way can reach the database when
    // it is let, so that a stranger's silence is the policy's doing.
    //
    // Each asks more than once and stops at the first answer. A cluster
    // takes a moment to learn that a new pod is one a policy lets through,
    // so the migrations' first try may go unanswered and mean nothing; and
    // one try unanswered is thin ground for saying a stranger never is.
    //
    // Both are in the project's own namespace, and differ in their labels
    // and in nothing else. That namespace holds every pod to the
    // `restricted` standard, a pod made to ask one question included, so
    // each is written out whole with what the standard asks: `kubectl run`
    // makes a pod that starts as root, which is refused there. 999 is the
    // image's own `postgres`.
    const asked = async (name, tries, labels = {}) => {
      const once = `pg_isready --host=${slug}-postgres --timeout=5`;
      const ran = await applied({
        apiVersion: "v1",
        kind: "Pod",
        metadata: { name, labels },
        spec: {
          restartPolicy: "Never",
          securityContext: {
            runAsNonRoot: true,
            runAsUser: 999,
            runAsGroup: 999,
            seccompProfile: { type: "RuntimeDefault" },
          },
          containers: [
            {
              name,
              image: "postgres:18",
              command: [
                "bash",
                "-c",
                // The last try is the one whose ending is the pod's.
                `for attempt in $(seq ${tries - 1}); do ${once} && exit 0; sleep 2; done; ${once}`,
              ],
              securityContext: {
                allowPrivilegeEscalation: false,
                capabilities: { drop: ["ALL"] },
              },
            },
          ],
        },
      });
      const ended = () =>
        kubectl([
          "get",
          "pod",
          name,
          "--output",
          "jsonpath={.status.containerStatuses[0].state.terminated.exitCode}",
        ]);
      const over = await eventually(async () => (await ended()).stdout.trim() !== "", 120);
      const code = over ? (await ended()).stdout.trim() : "it never ended";
      const said = (await kubectl(["logs", name, "--tail", "1"])).said.trim();

      await kubectl(["delete", "pod", name, "--ignore-not-found", "--wait=false"]);

      return ran.status === 0 ? { code, said } : { code: "it was not started", said: ran.said };
    };
    // The stranger first. Asked second, it might be given the address the
    // other pod had a moment ago, while the cluster still took that address
    // for one of the project's.
    const stranger = await asked("asks-as-a-stranger", 3);
    const migrating = await asked("asks-as-the-migrations", 10, {
      "app.kubernetes.io/name": slug,
      "app.kubernetes.io/component": "migrate",
    });

    if (migrating.code !== "0") {
      return failed(
        `a pod labelled as the project's migrations did not reach its database: pg_isready ended ${migrating.code}, saying "${migrating.said}"`,
        await state(),
      );
    }

    return stranger.code === "2"
      ? { kind: "held" }
      : failed(
          `a pod that is nothing of the project's asked its database and was not left unanswered: pg_isready ended ${stranger.code}, saying "${stranger.said}"`,
          await state(),
        );
  } finally {
    await closed();
  }
};

/** What a project's files call what serves its app, where that is an image and a Deployment of its own. */
const frontOf = (slug) => `${slug}-web`;

/**
 * A deploy, as the top of a project's overlay words it, for the overlay at a
 * path in the cluster. `fronted` is for a project whose app is served from
 * an image of its own: its overlay has one line more, which waits for the
 * pods that serve the app, and a deploy is not over before they are ready.
 */
const deployOf = (slug, overlay, fronted = false) => [
  ["delete", "job", `${slug}-migrate`, "--namespace", slug, "--ignore-not-found"],
  ["apply", "--kustomize", overlay],
  [
    "wait",
    "--for=condition=complete",
    `job/${slug}-migrate`,
    "--namespace",
    slug,
    "--timeout=240s",
  ],
  ["rollout", "status", `deployment/${slug}`, "--namespace", slug, "--timeout=240s"],
  ...(fronted
    ? [["rollout", "status", `deployment/${frontOf(slug)}`, "--namespace", slug, "--timeout=240s"]]
    : []),
];

/** The project's Service, in the project's namespace, by way of the cluster's own proxy to it. */
const serviceOf = (slug) => `/api/v1/namespaces/${slug}/services/${slug}:80/proxy`;

/** The method a `kubectl` verb is, for a request that is not sent with `kubectl`. */
const METHODS = { get: "GET", create: "POST", replace: "PUT" };

/**
 * One request from this machine, with a body where it has one. Resolved with
 * the status and what was sent back, and never rejected: no answer at all is
 * a status of 0 and why.
 */
const sentOnce = (port, method, path, headers, body) =>
  new Promise((resolve) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        agent: false,
        timeout: 5 * SECOND,
        headers: {
          ...(text === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
      },
      (response) => {
        const chunks = [];

        response.on("data", (chunk) => chunks.push(chunk));
        response.once("end", () =>
          resolve({ code: response.statusCode, text: Buffer.concat(chunks).toString("utf8") }),
        );
        response.once("error", (cause) => resolve({ code: 0, text: `cut off: ${cause.code}` }));
      },
    );

    request.once("timeout", () => request.destroy(new Error("no answer in five seconds")));
    request.once("error", (cause) => resolve({ code: 0, text: cause.code ?? cause.message }));
    request.end(text);
  });

/**
 * The project's Service, asked for one thing at a time: a record read, or
 * one written. What comes back is as `kubectl` gives it (`status`, 0 for an
 * answer in the 200s; `stdout`, what was answered; `said`, for a failure
 * to quote), whichever way it was asked.
 *
 * There are two ways:
 *
 * - The cluster's own proxy to the Service (`kubectl --raw`), for a read
 *   where there are no `headers`. It needs nothing let in, and nothing opened.
 * - Every write, and with `headers` every read too. That proxy is no use for
 *   them: `kubectl` has no way to be given a header to send. A project that
 *   asks who is calling answers 401 to a request with none, and every
 *   project's routes read a body only where its `Content-Type` says what it
 *   is (415 otherwise), which `kubectl create --raw` does not say. Writes
 *   went by the proxy until the routes began to ask. So the request is made
 *   from this machine, through the door `askedThroughout` asks through, with
 *   the policy that lets it in. Both are made again for every request, since a check in between may
 *   have taken them away, and `close` takes them away for good: the
 *   project's servers are let in to from outside only while one of these is
 *   being asked. A cluster takes a moment to hear of a door and a policy,
 *   so `/health` is asked through them first, for up to a minute, until it
 *   answers. The request itself is then sent once and never again: one that
 *   got no answer cannot be told from one whose answer was lost, and a
 *   record written twice is a count that is off by one further down.
 */
export const serviceAsked = ({ cluster, slug, headers = {} }) => {
  const kubectl = oursIn(cluster, slug);
  const proxy = serviceOf(slug);

  const unsent = (said) => ({ status: 1, stdout: "", said });
  const asked = async (verb, path, body) => {
    const opened = await kubectl(["apply", "--filename", "-"], {
      input: JSON.stringify({ apiVersion: "v1", kind: "List", items: [door(slug), wayIn(slug)] }),
    });

    if (opened.status !== 0) return unsent(`a door to ask through was not made: ${opened.said}`);

    const port = await doorAt(cluster);

    if (port === undefined) {
      return unsent(`the cluster's container does not publish port ${NODE_PORT}`);
    }

    // Where every created project says that it is up, to anybody who asks.
    const open = await eventually(
      async () => (await sentOnce(port, "GET", "/health", {})).code === 200,
      60,
    );

    if (!open) return unsent("nothing answered through the door to ask through, for a minute");

    const heard = await sentOnce(port, METHODS[verb], path, headers, body);
    const held = heard.code >= 200 && heard.code < 300;

    return {
      status: held ? 0 : 1,
      stdout: held ? heard.text : "",
      said: `${METHODS[verb]} ${path} answered ${heard.code === 0 ? "nothing" : heard.code}: ${heard.text}`,
    };
  };

  return {
    read:
      Object.keys(headers).length === 0
        ? (path) => kubectl(["get", "--raw", `${proxy}${path}`])
        : (path) => asked("get", path),
    sent: asked,
    close: () => kubectl(["delete", "service,networkpolicy", OUTSIDE, "--ignore-not-found"]),
  };
};

/** The image every server runs, or every pod of another `component`, and what was said when asked. */
const imagesOf = async (kubectl, component = "api") => {
  const images = await kubectl([
    "get",
    "pods",
    "--selector",
    `app.kubernetes.io/component=${component}`,
    "--output",
    "jsonpath={.items[*].spec.containers[0].image}",
  ]);

  return {
    said: images.said,
    running: images.stdout.split(" ").filter((name) => name.trim() !== ""),
  };
};

/**
 * Whether every pod that serves the app runs the image a deploy named, as a
 * failure or as nothing. Asked until it is so, for two minutes: the servers
 * are looked at once their old pods are known to be gone (`throughout` waits
 * for that), and nothing waits so for these. A pod of the version before is
 * still listed while it finishes leaving, which takes it the seconds it
 * drains for, and it would be read as a deploy that did not reach the app.
 */
const frontRuns = async (kubectl, slug, tag) => {
  const wanted = `${frontOf(slug)}:${tag}`;
  const every = async () => {
    const { running } = await imagesOf(kubectl, "web");

    return running.length > 0 && running.every((name) => name.endsWith(wanted));
  };

  if (await eventually(every, 120)) return undefined;

  const { running, said } = await imagesOf(kubectl, "web");

  return failed(
    `the pods that serve the app run "${running.join(", ")}", and not ${wanted}, two minutes after the deploy that named it`,
    said,
  );
};

/**
 * What serves a project's app, asked from inside one of its own pods: the
 * page, and a list under `/api` that holds a record (`FRONT_ASKED`).
 *
 * From inside, because nothing lets a request in to those pods, and a
 * forward would arrive inside the pod and so past every policy. What is
 * asked goes the way a browser's request does from there on: to what serves
 * the app, and under `/api` across to the server, over the one path the
 * project's policies open, on a cluster that enforces them. Asked until it
 * answers, for a minute and a half: the cluster's network takes a moment to
 * learn that a new pod is one the server's policy lets in.
 *
 * `slug` is what the project's files call things on a cluster. The server
 * has to hold a record already. `headers` is what the request for the list
 * carries to be somebody's (`frontAsked`).
 */
export const frontAnswers = async ({ cluster, slug, headers = {} }) => {
  const kubectl = oursIn(cluster, slug);
  const program = frontAsked(headers);
  const asked = () => kubectl(["exec", `deployment/${frontOf(slug)}`, "--", "node", "-e", program]);
  const answered = await eventually(async () => (await asked()).stdout.trim() === "ok", 90);

  if (answered) return { kind: "held" };

  const last = await asked();

  return failed(
    `asked from one of its own pods, what serves the app said: ${last.stdout.trim()}`,
    `${last.said}\n${(await kubectl(["get", "pods,networkpolicies", "--output", "wide"])).said}\n${(await kubectl(["logs", `deployment/${frontOf(slug)}`, "--tail", "20"])).said}`,
  );
};

/**
 * What is run inside a pod of the app's to learn what its page is told under
 * a name: the page, asked of what serves the app on its own port, and what
 * the `<meta>` of that name holds printed, or `untold`. Over HTTP, for the
 * reason `frontNaming` gives: what the program was started with is not what
 * a browser gets.
 *
 * Written under the rule `FRONT_ASKED` is, so a `.` stands where the page
 * has a double quote. What is told is an address or a name, with no space
 * in it, which is how the end of it is found.
 *
 * `name` is put into the program as it is, and has to be a plain one. It
 * throws on any other: that is a fault in whoever calls this.
 */
export const frontTelling = (name) => {
  if (!/^[a-z-]+$/.test(name)) {
    throw new Error(`"${name}" is not a name that can be looked for in the page a pod sends`);
  }

  return [
    `const at = 'http://127.0.0.1:${FRONT_PORT}/';`,
    "fetch(at)",
    ".then((page) => page.text())",
    `.then((html) => console.log((html.match(/<meta name=.${name}. content=.([^ ]*). [/]>/) || [])[1] || 'untold'))`,
    ".catch((cause) => console.log(String(cause)));",
  ].join(" ");
};

/**
 * Whether the page a pod of the app's sends is told `value` under `name`,
 * asked from inside that pod, for the reason `frontAnswers` is. Asked until
 * it is so, for a minute, for a pod that has only just been made.
 *
 * This is what shows that what serves the app was handed the settings the
 * overlay says it is: on a cluster those come from a ConfigMap the pod may
 * start without, and a pod that started without it serves a page that says
 * nothing, to nobody's notice but whoever then tries to sign in.
 */
export const frontTold = async ({ cluster, slug, name, value }) => {
  const kubectl = oursIn(cluster, slug);
  const program = frontTelling(name);
  const asked = () => kubectl(["exec", `deployment/${frontOf(slug)}`, "--", "node", "-e", program]);

  if (await eventually(async () => (await asked()).stdout.trim() === value, 60)) {
    return { kind: "held" };
  }

  const last = await asked();

  return failed(
    `asked from one of its own pods, the page that what serves the app sends is told "${last.stdout.trim()}" under ${name}, and not "${value}"`,
    last.said,
  );
};

/**
 * Whether what the app's pods send a browser names `field`, when it should
 * (`shown`) and when it should not, as a failure or as nothing.
 *
 * This is what shows that the image under a tag is the version the tag
 * says. `frontRuns` reads the name of the image each pod runs, and
 * `frontAnswers` asks for the page and a list, and both hold of the first
 * version's image tagged as the second: the name is right, and the first
 * version serves a page and a list too. What differs is what the page is
 * made of. So after a second version is out the scripts of the page are held
 * to name what that version added, and after going back not to.
 *
 * Asked of one pod: every pod of the app's runs the one image by then
 * (`frontRuns`, which has to come first). Asked until it is so, for a
 * minute, for a pod that has only just been made.
 */
const frontShows = async (kubectl, slug, field, shown) => {
  // What is asked is a program with the name written into it.
  if (!/^[A-Za-z0-9_]+$/.test(field)) {
    return failed(`"${field}" is not a name that can be looked for in what the app's pods serve`);
  }

  const wanted = shown ? "named" : "unnamed";
  const asked = () =>
    kubectl(["exec", `deployment/${frontOf(slug)}`, "--", "node", "-e", frontNaming(field)]);

  if (await eventually(async () => (await asked()).stdout.trim() === wanted, 60)) return undefined;

  const last = await asked();
  const said = last.stdout.trim();

  // Neither answer: the question was not answered, which is another fault
  // than the wrong version, and is said as what the pod printed.
  if (said !== "named" && said !== "unnamed") {
    return failed(
      `asked whether the page it sends names "${field}", one of the pods that serve the app said: ${said}`,
      last.said,
    );
  }

  return failed(
    shown
      ? `the pods that serve the app run the image under the second version's tag, and no script of the page they send names "${field}", which is what the second version added: that image is not the second version of the app`
      : `the pods that serve the app run the image under the first version's tag, and a script of the page they send names "${field}", which only the second version has: that image is not the first version of the app`,
    last.said,
  );
};

/** What a JSON answer holds, or nothing where it was not JSON. */
const jsonOf = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * A project's overlay for a cluster of its own, as a release of a second
 * version leaves it: the tag of each image changed and nothing else.
 * `names` is the images the project has, as its files call them: the
 * server's, and the one that serves the app where that is an image of its
 * own. Returns { kind: "written", text } or { kind: "refused", why }.
 *
 * Refused unless the overlay gives each of those images the first
 * version's tag, once, in its list of images, and says that tag nowhere
 * else. An image with no tag there, or another, was not deployed by this
 * overlay as the first version, so changing a tag would not be a release of
 * it. A tag written a second time, for an image nobody named, is one this
 * would change without knowing what it is. If the overlay stops saying a
 * release this way, this has to change with it.
 */
export const secondOverlay = (written, names) => {
  // Read for who carries which tag. What is changed is the text, so that
  // every other character of the project's file is deployed as it is.
  const listed = parseDocument(written).toJS();
  const images = Array.isArray(listed?.images) ? listed.images : [];
  const tagsOf = (name) =>
    images.filter((image) => image?.name === name).map((image) => String(image?.newTag));
  const elsewhere = names.filter(
    (name) => tagsOf(name).length !== 1 || tagsOf(name)[0] !== FIRST_TAG,
  );
  const tagged = written.split(`newTag: ${FIRST_TAG}`);

  if (elsewhere.length > 0) {
    return {
      kind: "refused",
      why: `was expected to give ${names.join(" and ")} the tag "${FIRST_TAG}", each once, as "newTag: ${FIRST_TAG}" under \`images\`, and does not for ${elsewhere.map((name) => `${name} (${tagsOf(name).length === 0 ? "which it does not name" : `tagged ${tagsOf(name).join(" and ")}`})`).join(", ")}`,
    };
  }

  return tagged.length - 1 === names.length
    ? { kind: "written", text: tagged.join(`newTag: ${SECOND_TAG}`) }
    : {
        kind: "refused",
        why: `was expected to say "newTag: ${FIRST_TAG}" once for each of ${names.join(" and ")}, and says it ${tagged.length - 1} times`,
      };
};

/**
 * `image` is the second version as the project's Dockerfile built it, in this
 * machine's Docker, and `project` is where its `deploy/` is. `create` is a
 * body for `path` that uses what the second version added, and `field` the
 * name of that addition. The first version has to be deployed already, by
 * the project's own lines, and answering.
 *
 * `front` is for a project whose app is served from an image of its own,
 * and is that image at the second version, as `web/Dockerfile` built it.
 * Given one, the overlay has to name both images, both are deployed under
 * the second tag, the pods that serve the app have to end up running
 * theirs, and what they send a browser has to name `field` (`frontShows`).
 * Left out, the project is taken to have the one image.
 *
 * Each archive of images is removed once nothing reads it again: the one
 * on this machine when it has been copied into the cluster's container, and
 * that copy when the cluster has unpacked it.
 */
const secondVersionOver = async ({
  project,
  cluster,
  slug,
  image,
  front,
  work,
  path,
  headers,
  service,
  create,
  field,
}) => {
  const kubectl = oursIn(cluster, slug);
  const docker = (args) => sh("docker", args);
  const overlay = join("deploy", "kubernetes", "local", "kustomization.yaml");
  const written = readFileSync(join(project, overlay), "utf8");
  // Each image the project has: as it was built, and as its files call it.
  const images = [[image, slug], ...(front === undefined ? [] : [[front, frontOf(slug)]])];
  // A release is the overlay's tags changed and nothing else (`secondOverlay`).
  const second = secondOverlay(
    written,
    images.map(([, name]) => name),
  );

  if (second.kind === "refused") return failed(`${overlay} ${second.why}`, written);

  const deploy = join(work, "second-deploy");
  const archive = join(work, "second-image.tar");
  const tags = images.map(([, name]) => `${name}:${SECOND_TAG}`);

  rmSync(deploy, { recursive: true, force: true });
  cpSync(join(project, "deploy"), deploy, { recursive: true });
  writeFileSync(join(deploy, overlay.slice("deploy".length + 1)), second.text);

  // Each image where the cluster can see it, under the tag, and the overlay
  // that names the tag beside the one that is deployed. In two halves, with
  // this machine's archive removed between them: copied in, nothing reads
  // it again, and while the cluster unpacks its copy there would otherwise
  // be three of the images on one disk.
  const sent = await inOrder(
    [
      ...images.map(([built, name]) => ["tag", built, `${name}:${SECOND_TAG}`]),
      ["save", "--output", archive, ...tags],
      ["cp", archive, `${cluster}:/second-image.tar`],
    ],
    docker,
  );

  rmSync(archive, { force: true });

  const there =
    sent.status !== 0
      ? sent
      : await inOrder(
          [
            ["exec", cluster, "ctr", "images", "import", "/second-image.tar"],
            // And the copy, which nothing reads once it is unpacked.
            ["exec", cluster, "rm", "-f", "/second-image.tar"],
            ["exec", cluster, "rm", "-rf", "/second"],
            ["cp", deploy, `${cluster}:/second`],
          ],
          docker,
        );

  rmSync(deploy, { recursive: true, force: true });
  await docker(["rmi", "--force", ...tags]);

  if (there.status !== 0) {
    return failed(
      `the second version's image and overlay did not reach the cluster: docker ${there.command.join(" ")}`,
      there.said,
    );
  }

  const listed = async () => {
    const answer = await service.read(path);

    return { said: answer.said, total: jsonOf(answer.stdout)?.total };
  };
  const before = await listed();

  if (!Number.isInteger(before.total)) {
    return failed(`the first version did not say how many records it has at ${path}`, before.said);
  }

  // The deploy, as the project's own file words it, with the overlay whose
  // tag was changed.
  const asked = await askedThroughout({
    cluster,
    slug,
    path,
    headers,
    replace: deployOf(slug, "/second/kubernetes/local", front !== undefined),
  });

  if (asked.kind === "failed") return asked;

  const { running, said } = await imagesOf(kubectl);

  if (running.length === 0 || running.some((name) => !name.endsWith(`${slug}:${SECOND_TAG}`))) {
    return failed(`the servers run "${running.join(", ")}", and not the second version`, said);
  }

  // And the app's, where it is an image of its own: a release that moved
  // one tag and not the other is a server with a field its app never shows.
  const unserved = front === undefined ? undefined : await frontRuns(kubectl, slug, SECOND_TAG);

  if (unserved !== undefined) return unserved;

  // And that image is the second version, and not the first under its tag.
  const stale = front === undefined ? undefined : await frontShows(kubectl, slug, field, true);

  if (stale !== undefined) return stale;

  const migrated = await kubectl(["logs", `job/${slug}-migrate`]);

  if (!migrated.said.includes("Applied")) {
    return failed(
      "the migrate Job of the second version did not say it applied a migration",
      migrated.said,
    );
  }

  const made = await service.sent("create", path, create);

  if (made.status !== 0 || jsonOf(made.stdout)?.[field] !== create[field]) {
    return failed(`the second version did not keep "${field}", which is what it added`, made.said);
  }

  const after = await listed();

  if (after.total !== before.total + 1) {
    return failed(
      `there were ${before.total} records before the second version, one was added after it, and there are ${after.total}`,
      after.said,
    );
  }

  return asked;
};

/**
 * With the way its records are asked for opened and, whatever came of it,
 * shut again: see `serviceAsked`.
 */
const withService = (over) => async (given) => {
  const service = serviceAsked(given);

  try {
    return await over({ ...given, headers: given.headers ?? {}, service });
  } finally {
    await service.close();
  }
};

export const secondVersion = withService(secondVersionOver);

/**
 * `create` and `field` are what `secondVersion` was given: a body that uses
 * what the second version added, and the name of that addition. `table` and
 * `column` are where the database keeps it. The second version has to be
 * what is deployed, and the first version's image and overlay have to be in
 * the cluster still, where its deploy left them.
 *
 * `fronted` is whether `secondVersion` was given a `front`: the app is then
 * served from an image of its own, which goes back with the server's, and
 * the pods that serve it have to end up running the first version's, which
 * is held of what they send a browser: it no longer names `field`
 * (`frontShows`).
 */
const firstVersionOver = async ({
  cluster,
  slug,
  path,
  headers,
  service,
  create,
  field,
  table,
  column,
  fronted = false,
}) => {
  const kubectl = oursIn(cluster, slug);
  const sent = service.sent;
  const listed = async () => {
    const answer = await service.read(path);

    return { said: answer.said, total: jsonOf(answer.stdout)?.total };
  };
  // What the first version knows of that body: everything but the addition.
  const older = Object.fromEntries(Object.entries(create).filter(([key]) => key !== field));

  // A record of the second version's, holding what only it knows how to keep.
  const made = await sent("create", path, create);
  const record = jsonOf(made.stdout);

  if (
    made.status !== 0 ||
    !/^[0-9a-f-]{36}$/.test(record?.id ?? "") ||
    record[field] !== create[field]
  ) {
    return failed(
      `the second version did not make a record with "${field}" to go back over`,
      made.said,
    );
  }

  const before = await listed();

  if (!Number.isInteger(before.total)) {
    return failed(`the second version did not say how many records it has at ${path}`, before.said);
  }

  // The first deploy's lines again, with the overlay as the project has it.
  const asked = await askedThroughout({
    cluster,
    slug,
    path,
    headers,
    replace: deployOf(slug, FIRST_OVERLAY, fronted),
  });

  if (asked.kind === "failed") return asked;

  const { running, said } = await imagesOf(kubectl);

  if (running.length === 0 || running.some((name) => !name.endsWith(`${slug}:${FIRST_TAG}`))) {
    return failed(`the servers run "${running.join(", ")}", and not the first version`, said);
  }

  // The app's pods went back with them, where they are an image of their own.
  const unserved = fronted ? await frontRuns(kubectl, slug, FIRST_TAG) : undefined;

  if (unserved !== undefined) return unserved;

  // And what they serve is the first version again, and not only its tag.
  const ahead = fronted ? await frontShows(kubectl, slug, field, false) : undefined;

  if (ahead !== undefined) return ahead;

  const migrated = await kubectl(["logs", `job/${slug}-migrate`]);

  if (!migrated.said.includes("Nothing to migrate") || !migrated.said.includes(NOT_HELD)) {
    return failed(
      "the migrate Job of the first version did not say that it had nothing to apply and that the database has had a migration it does not hold",
      migrated.said,
    );
  }

  const serving = await kubectl(["logs", `deployment/${slug}`]);

  if (!serving.said.includes(NOT_HELD)) {
    return failed(
      "a server of the first version did not say that the database has had a migration it does not hold",
      serving.said,
    );
  }

  // The second version's record, read and then replaced by the first.
  const read = await service.read(`${path}/${record.id}`);
  const seen = jsonOf(read.stdout);

  if (read.status !== 0 || seen?.id !== record.id || field in seen) {
    return failed(
      `the first version did not read the second version's record as one of its own, without "${field}"`,
      read.said,
    );
  }

  const replaced = await sent("replace", `${path}/${record.id}`, older);

  if (replaced.status !== 0 || jsonOf(replaced.stdout)?.id !== record.id) {
    return failed("the first version did not replace the second version's record", replaced.said);
  }

  // What the second version stored, asked of the database itself: the first
  // version cannot say, and it is the thing going back must not have cost.
  const stored = await kubectl([
    "exec",
    `${slug}-postgres-0`,
    "--",
    "psql",
    "--username",
    "app",
    "--tuples-only",
    "--no-align",
    "--command",
    `select "${column}" from "${table}" where "id" = '${record.id}'`,
  ]);

  if (stored.status !== 0 || stored.stdout.trim() !== String(create[field])) {
    return failed(
      `what the second version stored in "${column}" was not there once the first version had replaced the record: the database says "${stored.stdout.trim()}"`,
      stored.said,
    );
  }

  const added = await sent("create", path, older);
  const after = await listed();

  if (added.status !== 0 || after.total !== before.total + 1) {
    return failed(
      `there were ${before.total} records before going back, the first version was asked for one more, and there are ${after.total}`,
      `${added.said}\n${after.said}`,
    );
  }

  return asked;
};

export const firstVersionAgain = withService(firstVersionOver);

/**
 * The servers, taken as a machine being emptied takes them. Each is asked
 * for through the eviction API, the second at once after the first, which
 * is how a drain asks. The second has to be refused, and is then asked for
 * again until it is allowed, as a drain does.
 */
const emptied = (slug) => async (kubectl) => {
  const stopped = (why, said) => ({ status: 1, why, said, command: [] });
  const evict = (name) =>
    kubectl(
      ["create", "--raw", `/api/v1/namespaces/${slug}/pods/${name}/eviction`, "--filename", "-"],
      {
        input: JSON.stringify({
          apiVersion: "policy/v1",
          kind: "Eviction",
          metadata: { name, namespace: slug },
        }),
      },
    );
  const allowance = () =>
    kubectl([
      "get",
      "poddisruptionbudget",
      slug,
      "--output",
      "jsonpath={.status.disruptionsAllowed}",
    ]);
  const servers = await podsOf(kubectl);
  const [first, second] = servers;

  if (servers.length !== 2) {
    return stopped(`there are ${servers.length} servers, and this takes two`, servers.join(", "));
  }

  // The budget has to have counted the servers before it is leant on.
  const counted = await eventually(async () => (await allowance()).stdout.trim() === "1", 60);

  if (!counted) {
    return stopped(
      `no PodDisruptionBudget called ${slug} says that one of the two servers may be taken`,
      (await allowance()).said,
    );
  }

  const taken = await evict(first);

  if (taken.status !== 0) {
    return stopped("the first of the two servers could not be evicted", taken.said);
  }

  const next = await evict(second);

  if (next.status === 0) {
    return stopped(
      "both servers were evicted at the same moment: nothing held the second back until the first was replaced",
      next.said,
    );
  }

  if (!/disruption budget/i.test(next.said)) {
    return stopped(
      "the second eviction was refused, and not on account of a disruption budget",
      next.said,
    );
  }

  const allowed = await eventually(async () => (await evict(second)).status === 0, 120);

  if (!allowed) {
    return stopped(
      "the second server was still not allowed to be evicted two minutes after the first",
      (await allowance()).said,
    );
  }

  return {
    ...(await kubectl(["rollout", "status", `deployment/${slug}`, "--timeout=240s"])),
    command: ["rollout", "status", `deployment/${slug}`],
  };
};

/** `slug` and `path` as for `askedThroughout`. The project has to be deployed, with two servers. */
export const emptiedOneAtATime = ({ cluster, slug, path, headers }) =>
  askedThroughout({ cluster, slug, path, headers, replace: emptied(slug) });
