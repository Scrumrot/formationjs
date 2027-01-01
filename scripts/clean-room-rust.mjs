// A Rust project, from what would be published, the way someone who has never
// seen this repository meets it.
//
//   pnpm clean-room:rust                             the service (`rust-service`)
//   pnpm clean-room:rust --template rust-fullstack   the service with an app in front of it
//   pnpm clean-room:rust --template rust-fullstack-single
//                                                    the service serving its own app
//   pnpm clean-room:rust --template rust-fullstack-single --auth client-certificate
//                                                    that, going by a certificate
//   pnpm clean-room:rust --template rust-fullstack --auth client-certificate
//                                                    the two containers, going by one
//   pnpm clean-room:rust --template rust-fullstack --auth oidc
//                                                    the two containers, checking tokens
//   pnpm clean-room:rust --auth client-certificate   the service, going by a certificate
//   pnpm clean-room:rust --auth oidc                 the service, checking tokens
//   pnpm clean-room:rust --keep                      leave the temp folder behind to look at
//
// After a build. It needs cargo, and Docker for the last half.
//
// It is `clean-room.mjs` for the Rust templates, and exists for the reason
// that one does: everything else that checks a created project runs inside
// this workspace, where the CLI is a path on disk and nothing was ever
// packed. Here every package is packed as it would be published, the CLI is
// installed from the tarballs with npm in a folder outside the repository,
// and the project is created by that installed CLI. Then it is put through
// what its own README promises:
//
// - `cargo fmt --check`, clippy with warnings denied, and `cargo test`, with
//   the Rust that is on the machine and not one pinned here. The project was
//   laid out by that machine's rustfmt when it was created, so this is also
//   the check that formatting a new project does not change it.
// - `cargo run` serves, in memory.
// - The image its Dockerfile builds: it serves, as a user that is not root,
//   holds no compiler, reports itself healthy, and stops when asked.
// - `docker compose up`: a Postgres server, the migrations as a step of their
//   own, a record written through the API, and still there after a `down`
//   and an `up`.
// - `kubectl apply` on a real cluster (k3s, in a container), with the lines
//   the project's own files give. Then a second version of it, with a
//   migration, deployed over the first while the servers are asked without
//   a break, the first deployed again over the second the same way, and
//   the servers evicted as a machine being emptied evicts them
//   (`rollout.mjs` says what each claims).
// - Its Terraform for AWS, as far as that goes with no account: formatted,
//   valid, and passing its own tests. Then its overlay for AWS on that same
//   cluster, with a stand-in for what Terraform would have made
//   (`aws-stand-in.mjs` says what and why). The apply itself is not here.
//
// With `--template rust-fullstack` the project is that crate with a React app
// in front of it, in a package of its own (`web/`), and it is two images
// where the TypeScript whole app is one. Everything above is held of it as
// it is of the service, since the crate is the service's, and then what the
// app adds, which is what `clean-room.mjs` holds its own whole app to and
// what a second image asks besides:
//
// - `cargo build`, and then in `web/`: `npm install` from the public
//   registry, the types, the tests, which start the program cargo built and
//   ask it, and the build of the app and of what serves it.
// - The image `web/Dockerfile` builds: it serves the page under its policy,
//   as a user that is not root, holds the built app and nothing it was made
//   with, reports itself healthy, and stops when asked.
// - `docker compose up` with the app in it: a record written through what
//   serves the app, under `/api`, found in the service asked directly, and
//   still there after a `down` and an `up`.
// - On the cluster, both images: two pods serve the app, and one of them,
//   asked on its own port, sends the page and a list from the server, which
//   crosses over the one path the project's network policies open. That is
//   asked again after each deploy. The second version is a second version of
//   both images, deployed by changing both tags, and going back puts both
//   back: what the app's pods send a browser names the field the second
//   version adds while that version is out, and not after going back, so an
//   image under the second tag that is the first one again is noticed.
//   What is asked without a break while the pods are replaced is the
//   servers, from outside, as for the service: `rollout.mjs` says why the
//   pods that serve the app are not what is counted.
// - The overlay for AWS with both images under the one registry's name, the
//   app's under a tag of its own, and the way in held to leading to what
//   serves the app and to nothing behind it.
//
// With `--template rust-fullstack-single` the project is that crate serving
// its own built app: one program and one image, with no Node once it is
// deployed. The crate is held to everything the service is, and its files
// under `deploy/` are the service's, so the cluster and the overlay for AWS
// are walked as the service's are. What differs is where things are asked:
//
// - In `web/`, what the app with a front is put through. The build is the
//   app and a compressed copy of each file that is smaller for one, and
//   nothing that serves them.
// - The one image. Told nothing, it serves the page at the root, under its
//   policy, and the script the page names. Its API is under `/api`, which is
//   where every request for a task is made from there on: in the image, in
//   compose, on the cluster, in both versions and in the overlay for AWS.
//   It holds neither a compiler nor Node.
// - On the cluster the page is asked for through the Service, when the
//   project is first deployed and again after each deploy that follows.
//
// With `--auth client-certificate` the project asks who is calling, and goes
// by what a proxy in front of it says of a caller's certificate. Nothing here
// is that proxy, and no certificate is checked: the journey stands where the
// proxy would and writes the headers one writes, in the words the project's
// README gives somebody for trying it. What that changes:
//
// - Told nothing, the program does not start, under cargo or as the image,
//   and says which setting it lacks.
// - Told which headers to believe and whose certificates count, it is asked
//   who it takes a caller for at each place it runs: somebody for a request
//   that carries both headers, and nobody for one that carries neither, the
//   subject alone, or an issuer that is not on the list. A record is written
//   by somebody, and a create by nobody is refused.
// - On the cluster the project's overlay for a cluster of one's own tells
//   the servers nothing as it is created, which is held of it, and offers
//   the same made-up names behind a `#`
//   (`deploy/kubernetes/local/identity.yaml`). The `#` is taken off here as
//   the README says to, and the README's lines then bring up servers that
//   start. Who they take a caller for is asked through the
//   Service, and every request from there on is somebody's: the ones counted
//   while the pods are replaced, in both versions and while a machine is
//   emptied, and the ones that write a record (`rollout.mjs` says how those
//   are sent). That the servers are shut in is asked as somebody too, which
//   is the half of a certificate project's safety a cluster can show: nothing
//   reaches them that a policy does not let.
//
// - On AWS what checks a certificate is the load balancer Terraform makes,
//   and under the overlay for AWS alone the servers are told nothing and
//   stop. So the overlay applied on the cluster for such a project is the
//   one with a way in (`deploy/kubernetes/aws-door`), with a door.env in
//   place of Terraform's that says certificates are checked, and a stand-in
//   for the kind of thing that binds pods to a load balancer. The overlay
//   for AWS alone is held to telling the servers nothing. A request is then
//   somebody's by the two headers the project's Terraform has the load
//   balancer write, and nobody's with neither, with the subject alone, with
//   an authority not on the list, and with the made-up names of the overlay
//   for a cluster of one's own. No load balancer is stood in for: nothing
//   checks a certificate, and nothing writes over a header.
//
// Its Terraform is checked as any project's is.
//
// With `--auth oidc` the project goes by a token an identity provider signed,
// and fetches that provider's keys to check one. Nothing here is a provider
// somebody signs in at: `provider-stand-in.mjs` is a provider's keys, served
// where the program can fetch them, and tokens signed with them, which is
// what the program needs of one. What that changes:
//
// - Told nothing, the program does not start, under cargo or as the image,
//   and says which settings it lacks.
// - Under cargo the keys are served on this machine, which is where a
//   created project takes them from over `http://` with nothing more said.
// - As the image and in compose they are served from the next container,
//   which is the README's own case for `OIDC_JWKS_UNENCRYPTED`. Told the
//   address and not that setting, the image has to stop and say why: keys
//   that come unencrypted are keys whoever is on the way can replace. Told
//   both, it is asked who a caller is.
// - At each of those places it has to take a caller for whoever a token
//   names that the stand-in's key signed, and for nobody with no token, with
//   one another key signed, one meant for another service, one from another
//   provider, or one that has expired. A record is written by somebody, and
//   a create by nobody is refused.
// - In compose once more, beside a provider as one inside an organisation
//   is: the same keys over HTTPS, under a certificate an authority made for
//   the run signed, which no public list holds. Told the address and
//   nothing more, the project must not fetch them, and a good token is
//   answered 500. Told the authority as its own files say to
//   (`OIDC_CA_FILE`, and the file at `deploy/identity-ca.pem` that
//   `compose.yaml` offers a mount for), it takes a caller for whoever the
//   token names. With another authority in that file it is 500 again. This
//   is the one place the file is walked. On the cluster the keys still come
//   unencrypted, and the ConfigMap a project's manifests mount for the file
//   (`deploy/kubernetes/base/api.yaml`) is held as text alone, by
//   `overlay-rules.mjs`.
//
// - On the cluster the project is first applied as it was created, which
//   has to fail: where its provider is has not been said, and the one policy
//   that lets its servers out is refused until it is. Then the two things
//   its files leave to whoever deploys it are filled in, as they say to:
//   the stand-in's address as that policy's `cidr`
//   (`deploy/kubernetes/base/identity.yaml`), and which provider, with the
//   `#` taken off the ConfigMap that `deploy/kubernetes/local/identity.yaml`
//   offers. The stand-in is on the network the cluster's container is on,
//   so the servers reach its keys through that policy and no other way, and
//   every request from there on carries a token, as a certificate project's
//   carries headers.
//
// - Its overlay for AWS is applied on that cluster as any project's is, with
//   one thing more that is not Terraform's to write: which provider.
//   `deploy/kubernetes/aws/identity.yaml` has to make nothing as created,
//   and is filled in as the one above was. The one setting the journey adds
//   to it is the one a file for a deployment does not offer: that the keys
//   come unencrypted, since the stand-in has no certificate. The record
//   written and read there is somebody's, the same record asked for with no
//   token has to be refused, and a pod that serves the app, where the
//   project has such pods, has to send a page naming the provider.
//
// The container steps need a Docker engine. On CI they are required. Where
// there is none they say they were skipped, loudly, and the rest stands.
//
// It needs the network: for npm's and cargo's registries, and for the images.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { awsOverlay, hasFront, terraformChecks } from "./aws-stand-in.mjs";
import { failureNoted, stepBegun, stepEnded } from "./job-summary.mjs";
import { overlayFaults } from "./overlay-rules.mjs";
import { keysOnThisMachine } from "./provider-stand-in.mjs";
import { overARegistry } from "./registry-faults.mjs";
import {
  SIGN_INS as WAYS,
  PROVIDER,
  answered,
  ask,
  asks,
  authorityInCompose,
  besideCluster,
  callerFault as callerFaultOf,
  elsewhereFault as elsewhereFaultOf,
  identityFilledIn,
  identityMistold,
  keysBesideOf,
  pageFault as pageFaultOf,
  pageShared as pageSharedOf,
  parsed,
  readmeFault,
  serveKeysBeside,
  toldOnAws,
  untoldOf,
} from "./sign-ins.mjs";
import {
  FRONT_PORT,
  NODE_PORT,
  emptiedOneAtATime,
  firstVersionAgain,
  frontAnswers,
  secondVersion,
  serviceAsked,
  shutIn,
} from "./rollout.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const packagesDir = join(root, "packages");
const WINDOWS = process.platform === "win32";
const PROJECT = "my-api";
const started = Date.now();

const USAGE =
  "usage: node scripts/clean-room-rust.mjs [--template <name>] [--auth <choice>] [--keep]";

/** What the server's half of every such project is promised to hold, as a path each. */
const CRATE = [
  "Cargo.toml",
  "src/main.rs",
  "src/lib.rs",
  "src/app.rs",
  "src/database.rs",
  "src/resources/mod.rs",
  "src/resources/tasks/model.rs",
  "src/resources/tasks/postgres.rs",
  "tests/app.rs",
  "migrations/0001_create_tasks.sql",
  "Dockerfile",
  "compose.yaml",
  ".dockerignore",
  ".gitignore",
  ".github/workflows/ci.yml",
  "README.md",
  "formation.config.json",
];

/** Of those, the ones a template's own words are written into: none may still hold a `{{name}}`. */
const RENDERED = ["Cargo.toml", "src/main.rs", "tests/app.rs", "Dockerfile", "README.md"];

// The templates this walks, each with what is its own: what it does about an
// app, the files it is promised to write, and which of them are checked for
// a variable left in. A template that is added here is walked by naming it,
// and one that is not here is refused by name.
//
// `app` is what the template says of itself: `none`, a service alone;
// `front`, an app with a server of its own in front of the service, which
// is a second image; `single`, an app the service serves itself. What the
// journey then goes by is the project (`appOf`, once it is created), and the
// two are held to agree: a template that stopped writing its app would
// otherwise be walked as a service, with every step of the app's skipped and
// nothing said.
const TEMPLATES = {
  "rust-service": { app: "none", promised: CRATE, rendered: RENDERED },
  "rust-fullstack-single": {
    app: "single",
    promised: [
      ...CRATE,
      "src/web.rs",
      "tests/web.rs",
      "web/package.json",
      "web/.gitignore",
      "web/index.html",
      "web/scripts/dev.mjs",
      "web/scripts/zip.mjs",
      "web/src/web/App.tsx",
      "web/src/web/pages.tsx",
      "web/src/resources/tasks/client.ts",
      "web/test/service.ts",
    ],
    // `src/web.rs` is not among these: it has no word of the template's in
    // it, and Rust writes `{{` for itself in a format string.
    rendered: [
      ...RENDERED,
      "tests/web.rs",
      "compose.yaml",
      "web/package.json",
      "web/test/service.ts",
    ],
  },
  "rust-fullstack": {
    app: "front",
    promised: [
      ...CRATE,
      "web/package.json",
      "web/Dockerfile",
      "web/.dockerignore",
      "web/.gitignore",
      "web/index.html",
      "web/scripts/dev.mjs",
      "web/src/web-server.ts",
      "web/src/front.ts",
      "web/src/web/App.tsx",
      "web/src/web/pages.tsx",
      "web/src/resources/tasks/client.ts",
      "web/test/service.ts",
      "deploy/kubernetes/base/web.yaml",
    ],
    // Not the app's own source: a component writes `{{` for itself.
    rendered: [
      ...RENDERED,
      "compose.yaml",
      "web/package.json",
      "web/Dockerfile",
      "web/test/service.ts",
      "deploy/kubernetes/base/web.yaml",
      "deploy/kubernetes/local/kustomization.yaml",
    ],
  },
};

// The ways of asking who is calling that this walks, each with the templates
// it is walked for and what a project created that way holds. A way that is
// added here is walked by naming it, and one that is not here is refused by
// name. What a project created each way is to somebody starting it (the
// settings it is told, what it says as it stops, who `/whoami` answers) is
// the same in both languages, and is `sign-ins.mjs`'s, which says what each
// of those is. This adds:
//
// - `templates`: the templates it is walked for. Each pair is a journey of
//   its own on CI, and one that nothing runs is not offered: a flag that was
//   taken and walked a path nobody had ever seen pass would say more than
//   is known.
// - `promised`: what the project is promised to hold beside the template's
//   own files.
// - `promisedIn`: and what it holds in one template and not in another, by
//   the template's name. Not there where the templates are promised the
//   same.
// - `onCluster` and `onAws`: whether the steps on a cluster are walked, and
//   of those the overlay for AWS. Every way of signing in is walked through
//   both now, and a new one that is not says so here, and the run names
//   each step it leaves out.
//
// For a certificate the names the README gives somebody for trying the
// project by hand are the names the project's overlay for a cluster of one's
// own offers its servers (`deploy/kubernetes/local/identity.yaml`), which the
// step that deploys it holds the overlay to once the `#` is off: on the
// cluster nothing here says who to believe, and a request is somebody's
// because the project's file and its README agree. On AWS the overlay with a
// way in is the one applied, with a door.env in place of Terraform's, and a
// request is somebody's by the two headers the project's Terraform names,
// which are not the made-up ones: those are then one more way of being
// nobody. No load balancer is stood in for. What one would have written is
// sent from this machine.
//
// For tokens `onAws` is true as well. Terraform makes no provider, so there
// is nothing of Terraform's to stand in for: who the servers believe there is
// the project's own file (`deploy/kubernetes/aws/identity.yaml`), filled in
// with the stand-in's address as the one for a cluster of one's own was, and
// the record that step writes and reads is somebody's (`awsOverlay`).
//
// The service alone (`rust-service`) is walked each way as the crate under
// the two with an app is, which is all of it: every step that is the app's
// is the app's whether the project asks or not, and is not walked where there
// is none (`appOf`). What a page is told about signing in is one of those.

/** What an app holds of a caller who goes by a certificate, in both templates that have an app. */
const APP_ASKS = ["web/test/caller.ts", "web/test/certificate.test.tsx"];
/** And of one who goes by a token, with the provider the app's `npm run dev` starts. */
const APP_SIGNS_IN = ["web/dev/identity.ts", "web/test/caller.ts", "web/test/sign-in.test.tsx"];

const SIGN_INS = {
  none: {
    ...WAYS.none,
    templates: Object.keys(TEMPLATES),
    promised: [],
    onCluster: true,
    onAws: true,
  },
  "client-certificate": {
    ...WAYS["client-certificate"],
    templates: ["rust-service", "rust-fullstack", "rust-fullstack-single"],
    promised: ["src/auth.rs", "tests/auth.rs", "tests/warnings.rs"],
    // The app's own tests of who it is drawn for, where there is an app.
    promisedIn: {
      "rust-fullstack-single": APP_ASKS,
      "rust-fullstack": APP_ASKS,
    },
    onCluster: true,
    onAws: true,
  },
  oidc: {
    ...WAYS.oidc,
    templates: ["rust-service", "rust-fullstack", "rust-fullstack-single"],
    promised: ["src/auth.rs", "tests/auth.rs", "tests/warnings.rs"],
    promisedIn: {
      // A provider of its own for the app's `npm run dev`, and the page that
      // signs somebody in there, in both templates with an app. Where the
      // program serves the page, it is the program that tells the page
      // where to sign somebody in.
      "rust-fullstack-single": [...APP_SIGNS_IN, "src/told.rs", "tests/told.rs"],
      // And where a program of its own does, that one reads it. Only the
      // test is named: every project with such a program has a file of its
      // settings and a test of it, and this way of signing in writes its
      // own over both: the test named here holds what the page is told.
      "rust-fullstack": [...APP_SIGNS_IN, "web/test/front-settings.test.ts"],
    },
    onCluster: true,
    onAws: true,
  },
};

/**
 * What was asked for on the command line, or what was wrong with it.
 *
 * One `--` before everything else is let through and means nothing:
 * `pnpm clean-room:rust -- --keep` is how a flag is handed to a script by
 * habit, and some versions of pnpm hand the `--` on with it. Read as the
 * end of the flags, which is what it would otherwise be, it would have every
 * flag after it refused as a word nobody asked for. Only the first, and only
 * in front: anywhere else it is still a mistake that is named.
 */
const request = (argv) => {
  try {
    const { values } = parseArgs({
      args: argv[0] === "--" ? argv.slice(1) : argv,
      options: {
        template: { type: "string", default: "rust-service" },
        auth: { type: "string", default: "none" },
        keep: { type: "boolean", default: false },
      },
    });

    if (!Object.hasOwn(TEMPLATES, values.template)) {
      return {
        kind: "usage",
        message: `There is no template "${values.template}" here. There are: ${Object.keys(TEMPLATES).join(", ")}.`,
      };
    }
    if (!Object.hasOwn(SIGN_INS, values.auth)) {
      return {
        kind: "usage",
        message: `No project created with --auth "${values.auth}" is walked here. There are: ${Object.keys(SIGN_INS).join(", ")}.`,
      };
    }

    return SIGN_INS[values.auth].templates.includes(values.template)
      ? { kind: "run", template: values.template, auth: values.auth, keep: values.keep }
      : {
          kind: "usage",
          message: `--auth ${values.auth} is not walked for the template ${values.template}. It is walked for: ${SIGN_INS[values.auth].templates.join(", ")}.`,
        };
  } catch (cause) {
    return { kind: "usage", message: cause instanceof Error ? cause.message : String(cause) };
  }
};

const asked = request(process.argv.slice(2));

// Refused before anything is made: a journey is twenty minutes, and one that
// walked the default because a name was misspelled says nothing of the
// template that was meant.
if (asked.kind === "usage") {
  console.error(`${asked.message}\n${USAGE}`);
  process.exit(2);
}

const TEMPLATE = asked.template;
const AUTH = asked.auth;
/** What the project created that way is, to somebody starting it. */
const SIGN_IN = SIGN_INS[AUTH];
/** Whether the project asks who is calling. */
const ASKS = asks(SIGN_IN);
const KEEP = asked.keep;

const clean = mkdtempSync(join(tmpdir(), "formation-clean-room-rust-"));
const cleaned = [];

const tidy = () => {
  // Up to the first that docker does not answer (`putAway`): it answers none
  // of the others either, and waiting for each in turn takes a journey that has
  // failed, and said so, past the time its job has. A job that is ended from
  // outside may leave no log to read it in.
  const unanswered = cleaned.splice(0).some((undo) => {
    try {
      return undo().cutShort !== "";
    } catch {
      // Tidying up is best effort: what matters has been reported already.
      return false;
    }
  });

  if (unanswered) {
    console.error("\ndocker did not answer, so what this journey made with it may still be there.");
  }
  if (KEEP) return;

  // Tried for a few seconds, and then left and said: on Windows a folder
  // cannot be removed while a process still stands in it, and a command that
  // was stopped for running too long can leave one of its own behind for a
  // moment. Thrown from here, it put a stack about a folder under the line
  // that says what failed, which is the line to be read.
  try {
    rmSync(clean, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (cause) {
    console.error(`\n${clean} could not be removed, and is left there: ${cause?.message ?? cause}`);
  }
};

const fail = (step, message) => {
  console.error(`\nFAILED  ${step}\n        ${message}`);
  // Before the tidying, which talks to docker and can be what does not come back.
  failureNoted(step, message);
  tidy();
  process.exit(1);
};

/** The key exchange a created project's compose file has its database accept, and no other. */
const POST_QUANTUM = "X25519MLKEM768";

/**
 * A whole Kubernetes in one container, for the step that deploys to one. By
 * version, so that a check that passed is the check that runs next time.
 */
const K3S = "rancher/k3s:v1.34.1-k3s1";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/**
 * How long one command may run before it is stopped, unless whoever runs it
 * says another. The longest here are the first `cargo` that compiles and the
 * Rust image, at two to three minutes each on a runner, so this is several
 * times what any of them takes. It is there for the command that never
 * ends: with no limit that one holds the job until the job's own limit ends
 * it, forty minutes later and with nothing printed about which step it was
 * or what it had said. (`rollout.mjs` and `aws-stand-in.mjs` give theirs
 * ten.)
 */
const LIMIT = 15 * MINUTE;

/**
 * For what is run inside the cluster's container. The longest of those are
 * the waits of a deploy, which give up by themselves after four minutes, so
 * one that is still there after five has stopped answering.
 */
const IN_CLUSTER = 5 * MINUTE;

/**
 * How long `docker compose up --wait` may wait for the services to say they
 * are healthy, in seconds. Inside `LIMIT` with room for the builds that come
 * before the waiting, so that it is compose that gives up, and says which
 * service it was waiting for.
 */
const COMPOSE_WAITS = 480;

const steps = [];
const step = async (title, body) => {
  const since = Date.now();

  // On the job's summary page too, begun before it is walked: `job-summary.mjs` says why.
  stepBegun(title);
  // The one catch, as in `clean-room.mjs`: a step that threw is a fault in
  // this script or this machine, and must not be read as the product failing
  // a check. It is still that step failing, said as one and tidied after:
  // left to end the process, it printed a stack and no FAILED line, and left
  // the cluster's container and the compose stack running.
  const outcome = await Promise.resolve()
    .then(body)
    .catch(
      (cause) =>
        `scripts/clean-room-rust.mjs itself threw, which is a fault in the harness and not a finding about the product:\n${cause?.stack ?? cause}`,
    );

  if (outcome !== undefined && outcome !== true) fail(title, String(outcome));
  steps.push(title);
  stepEnded(`ok (${((Date.now() - since) / SECOND).toFixed(1)}s)`);
  console.log(`  ok  ${title}  (${((Date.now() - since) / SECOND).toFixed(1)}s)`);
};

/**
 * A step that is walked for some projects and not for others (`SIGN_INS`):
 * where it is not, it is left out and said to be, under its own name. Never
 * left out quietly: a run that ended on a count of steps, with nothing to
 * say the count is short of another run's, would be read as the whole
 * journey.
 */
const unwalked = [];
const stepWhere = (walked) => async (title, body) => {
  if (walked) return step(title, body);

  unwalked.push(title);
  console.log(`  NOT WALKED  ${title}`);
};
/** A step that needs the project on a cluster. */
const onCluster = stepWhere(SIGN_IN.onCluster);
/** The step that puts the project's overlay for AWS on that cluster. */
const onAws = stepWhere(SIGN_IN.onCluster && SIGN_IN.onAws);

// npm and pnpm are scripts on Windows, which only a shell can start. Nothing
// else here is, and nothing else is started through one: a shell takes an
// argument with a space in it apart, and `sh -c "command -v cargo"` then asks
// a different question and gets yes for an answer.
const SCRIPTS = ["npm", "pnpm"];

/**
 * Why a command did not come to an end of its own, in words, or nothing
 * where it did. Without this a command that was stopped is a failure with
 * nothing after it: it has no status, and often it had said nothing yet.
 */
const cutShort = (ran, timeout) => {
  if (ran.error?.code === "ETIMEDOUT") {
    return `It was still running after ${timeout / SECOND} seconds and was stopped.`;
  }
  // Not started at all (no such program), or more output than is kept.
  if (ran.error !== undefined) return `It did not run to its end: ${ran.error.message}.`;

  return ran.signal === null || ran.signal === undefined ? "" : `It was ended by ${ran.signal}.`;
};

/**
 * A command, waited for. `timeout` is how long it may take, for whoever
 * knows better than `LIMIT`. What comes back is what `spawnSync` gives, with
 * what the command said always text, so that a command that never started
 * is read as one that said nothing, and with `cutShort`: why it did not end
 * of its own, which is empty where it did.
 */
const shOnce = (command, args, { timeout = LIMIT, ...options } = {}) => {
  const ran = spawnSync(command, args, {
    encoding: "utf8",
    shell: WINDOWS && SCRIPTS.includes(command),
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    // Not Node's own choice, SIGTERM, which `docker` catches: it tells the
    // daemon and waits for the answer, and where the daemon is what stopped
    // answering, a command past its limit was waited for all the same.
    killSignal: "SIGKILL",
    ...options,
  });

  return {
    ...ran,
    stdout: ran.stdout ?? "",
    stderr: ran.stderr ?? "",
    cutShort: cutShort(ran, timeout),
  };
};

// Through `overARegistry`: a docker command a registry failed is run again
// (`scripts/registry-faults.mjs`).
const sh = overARegistry(shOnce, ({ stdout, stderr }) => `${stdout}\n${stderr}`);

/**
 * Something of docker's to be taken away when the journey is over, however it
 * ends. Two minutes, where each takes seconds: these are the last things a
 * run does, and a docker that has stopped answering is one way it ends.
 */
const putAway = (args, options) =>
  cleaned.push(() => sh("docker", args, { timeout: 2 * MINUTE, ...options }));

/** The end of what a command said, and why it did not finish where it did not, for a failure to quote. */
const tail = (result) =>
  `${result.stdout}${result.stderr}`
    .trim()
    .split("\n")
    .slice(-12)
    .concat(result.cutShort === "" ? [] : [result.cutShort])
    .join("\n        ");

/**
 * What a project does about an app, by its files, in the words `TEMPLATES`
 * uses: the file that serves one from a package of its own
 * (`web/src/web-server.ts`, which is what `hasFront` looks for), the module
 * the service serves one with (`src/web.rs`), or neither. Asked of the
 * project and not of the template's name, so that every step goes by what
 * was written.
 */
const appOf = (project) =>
  hasFront(project) ? "front" : existsSync(join(project, "src", "web.rs")) ? "single" : "none";

/** How the first line of a run says what the template does about an app. */
const WITH_APP = {
  none: "",
  front: " with an app in front of it,",
  single: " that serves its own app,",
};

// `ask`, `answered` and `parsed` are `sign-ins.mjs`'s, as `clean-room.mjs` asks: a
// connection that was refused, or dropped, or left unanswered for half a
// minute, is a reply with status 0 whose text is what went wrong. So a server
// that is not there is a check that did not hold, with a FAILED line that
// says so, and not a rejection that ends the run where it stands.

/**
 * What is wrong with the app as a program serves it at `base`, or nothing.
 * For a project whose service serves its own app: the page at the root,
 * under a policy with nothing unsafe in it, and then the script that page
 * names, sent as a script. The second is what a page alone does not show: a
 * program that has the page and not the folder beside it draws nothing in a
 * browser, and answers 200 at the root all the same.
 */
const appFault = async (base) => {
  const page = await ask(`${base}/`);
  const policy = page.header("content-security-policy");

  if (page.status !== 200 || !page.text.toLowerCase().includes("<!doctype html")) {
    return `GET / answered ${answered(page)}: ${page.text.slice(0, 200)}`;
  }
  if (!policy.includes("default-src") || policy.includes("unsafe")) {
    return `the page came under the policy "${policy}"`;
  }

  const script = /src="(\/assets\/[^"]+\.js)"/.exec(page.text)?.[1];

  if (script === undefined) return "the page names no script of the built app";

  const sent = await ask(`${base}${script}`);

  return sent.status === 200 && sent.header("content-type").includes("javascript")
    ? undefined
    : `the script the page names, ${script}, answered ${answered(sent)} as "${sent.header("content-type")}"`;
};

const fileSpec = (path) => `file:${path.split(sep).join("/")}`;

// Started through `pnpm clean-room:rust`, this process has what pnpm gives a
// script: the workspace's node_modules/.bin on PATH, and npm_* variables that
// npm reads as its own configuration. Whoever runs the app's scripts in
// `web/` has neither, and the first of them matters: with the workspace's
// commands in reach, a script whose tool the app's package forgot to list
// still runs, on this repository's copy of it. So the app's steps are run
// with these taken out. (`clean-room.mjs` does the same for every step of
// its own, and says more of why.) NODE_ENV as well: left in a developer's
// shell, it would have npm skip the devDependencies, which is all of them.
const NOT_A_USERS =
  /^(npm_|pnpm_config_|pnpm_package_|pnpm_script_|init_cwd$|node_path$|node_env$)/i;

const inRepository = (path) => {
  const way = relative(root, path);

  return way === "" || (way.split(sep)[0] !== ".." && !isAbsolute(way));
};

const userEnv = Object.fromEntries(
  Object.entries(process.env)
    .filter(([key]) => !NOT_A_USERS.test(key))
    .map(([key, value]) => [
      key,
      // `Path` on Windows. A relative entry is pnpm's `./node_modules/.bin`.
      key.toUpperCase() === "PATH"
        ? (value ?? "")
            .split(delimiter)
            .filter((entry) => entry !== "" && isAbsolute(entry) && !inRepository(entry))
            .join(delimiter)
        : value,
    ]),
);

console.log(
  `A Rust project${WITH_APP[TEMPLATES[TEMPLATE].app]}${ASKS ? ` created with --auth ${AUTH},` : ""} from what would be published, in ${clean}\n`,
);

// ---- What would be published -----------------------------------------------------

const tarballs = join(clean, "tarballs");
const install = join(clean, "install");
const publishable = readdirSync(packagesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => JSON.parse(readFileSync(join(packagesDir, entry.name, "package.json"), "utf8")))
  .filter((manifest) => manifest.private !== true)
  .map((manifest) => manifest.name)
  .sort();

await step("pnpm pack, for every package that would be published", () => {
  // pnpm, not npm: pnpm is what publishes, and it is what rewrites each
  // `workspace:*` to the version being published.
  const packed = sh(
    "pnpm",
    [...publishable.flatMap((name) => ["--filter", name]), "pack", "--pack-destination", tarballs],
    { cwd: root },
  );

  if (packed.status !== 0) return tail(packed);

  const made = readdirSync(tarballs).filter((name) => name.endsWith(".tgz"));

  return made.length === publishable.length
    ? true
    : `${publishable.length} packages, ${made.length} tarballs`;
});

await step("npm install of the CLI, from the tarballs, outside the repository", () => {
  const made = readdirSync(tarballs);
  // A package's tarball is named for it: `@formationjs/cli` is `formation-cli-<version>.tgz`.
  const tarballOf = (name) => {
    const stem = name.replace(/^@/, "").replace("/", "-");
    const found = made.find(
      (file) => file.startsWith(`${stem}-`) && /^\d/.test(file.slice(stem.length + 1)),
    );

    return found === undefined ? undefined : fileSpec(join(tarballs, found));
  };
  const overrides = Object.fromEntries(publishable.map((name) => [name, tarballOf(name)]));
  const missing = Object.entries(overrides).filter(([, spec]) => spec === undefined);

  if (missing.length > 0) return `no tarball for ${missing.map(([name]) => name).join(", ")}`;

  execFileSync(process.execPath, [
    "-e",
    `require("node:fs").mkdirSync(${JSON.stringify(install)})`,
  ]);
  // Nothing is published yet, so every formation package the CLI depends on
  // has to be told where it is: the one concession to being unpublished.
  writeFileSync(
    join(install, "package.json"),
    `${JSON.stringify(
      {
        name: "clean-room-rust",
        private: true,
        dependencies: { "@formationjs/cli": overrides["@formationjs/cli"] },
        overrides,
      },
      null,
      2,
    )}\n`,
  );

  const installed = sh("npm", ["install", "--no-audit", "--no-fund"], { cwd: install });

  return installed.status === 0 ? true : tail(installed);
});

const formation = join(install, "node_modules", "@formationjs", "cli", "dist", "bin.js");
/** The template of the Rust whole app, as the installed CLI holds it: where a service alone's stand-in finds its Node. */
const WHOLE_APP = join(
  install,
  "node_modules",
  "@formationjs",
  "project",
  "templates",
  "rust-fullstack",
);
const project = join(clean, PROJECT);

// ---- The project ---------------------------------------------------------------------

// As somebody would type it: a project that asks nobody is created by saying
// nothing of it.
const CHOICES = ["--template", TEMPLATE, ...(ASKS ? ["--auth", AUTH] : [])];

await step(`formation create ${PROJECT} ${CHOICES.join(" ")}`, () => {
  const created = sh(process.execPath, [formation, "create", PROJECT, ...CHOICES], {
    cwd: clean,
    shell: false,
  });

  if (created.status !== 0) return tail(created);

  const { rendered } = TEMPLATES[TEMPLATE];
  const promised = [
    ...TEMPLATES[TEMPLATE].promised,
    ...SIGN_IN.promised,
    ...(SIGN_IN.promisedIn?.[TEMPLATE] ?? []),
  ];
  const absent = promised.filter((path) => !existsSync(join(project, path)));

  if (absent.length > 0) return `not written: ${absent.join(", ")}`;

  // What every generated route goes by. A project that was asked for one way
  // and written another would still hold every file above.
  const chosen = parsed(readFileSync(join(project, "formation.config.json"), "utf8"))?.server?.auth;

  if (ASKS && chosen !== AUTH) {
    return `created with --auth ${AUTH}, formation.config.json says "auth": ${JSON.stringify(chosen)}`;
  }

  // The lines the journey runs as the README's own, where it runs some.
  const unoffered = readmeFault(SIGN_IN, readFileSync(join(project, "README.md"), "utf8"));

  if (unoffered !== undefined) return unoffered;

  // What the rest of this goes by, held to what the template says of itself.
  if (appOf(project) !== TEMPLATES[TEMPLATE].app) {
    return `the template ${TEMPLATE} is walked here as "${TEMPLATES[TEMPLATE].app}", and by its files the project it wrote is "${appOf(project)}": web/src/web-server.ts is an app with a server of its own ("front"), src/web.rs an app the service serves ("single"), and neither is a service alone ("none")`;
  }

  const unrendered = rendered.filter((path) =>
    /\{\{[a-z]+\}\}/.test(readFileSync(join(project, path), "utf8")),
  );

  return unrendered.length === 0
    ? true
    : `a template variable was left in ${unrendered.join(", ")}`;
});

/**
 * Whether the project has an app in front of its service, in a package of
 * its own and served by a program of its own. Asked of the project and not
 * of the template's name, so that every step below goes by what was
 * written. A step that failed has ended the run by now, so this is the
 * created project's answer.
 */
const front = appOf(project) === "front";
/** Whether the project's service serves an app itself, which makes the project one image. */
const single = appOf(project) === "single";
/** Where the app's package is, in a project that has one. */
const web = join(project, "web");
/**
 * Where a task is asked for in the project's image. A service that serves
 * its own app has the app at the root and its API under `/api`, wherever it
 * is told where the built app is, and its image tells it. (Started with
 * `cargo run` it is told nothing and is the API alone, at the root, which
 * is why the step that does that asks for `/tasks` in every project.)
 */
const API = single ? "/api" : "";
const TASKS = `${API}/tasks`;

await step("cargo fmt --check: formatting a new project does not change it", () => {
  const checked = sh("cargo", ["fmt", "--check"], { cwd: project });

  return checked.status === 0 ? true : tail(checked);
});

await step("cargo clippy, with warnings denied", () => {
  const linted = sh("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"], { cwd: project });

  return linted.status === 0 ? true : tail(linted);
});

await step("cargo test: every resource written to and read back", () => {
  const tested = sh("cargo", ["test"], { cwd: project });

  if (tested.status !== 0) return tail(tested);

  return /every_resource_lives_a_whole_life_in_memory \.\.\. ok/.test(tested.stdout)
    ? true
    : "the test that writes to every resource did not run";
});

const json = { "content-type": "application/json" };
const task = JSON.stringify({ title: "Write the docs" });
/** What a request carries to be somebody's, which is nothing where the project asks nobody. */
const somebody = SIGN_IN.somebody;
/** The same, of a request with a record in it. */
const writing = { ...json, ...somebody };
/** Every setting the program is told who to believe by, taken out of what this process inherited. */
const untold = untoldOf(SIGN_IN);
/** How a step's name ends where the program was asked who is calling. */
const AS_WHOM = SIGN_IN.asWhom;
/**
 * A provider's keys where a program on this machine can fetch them, for as
 * long as it runs, where the project checks tokens. Where it does not there
 * are none to serve, and `told` reads nothing of where they are.
 */
const keysHere = async () =>
  SIGN_IN.keys ? keysOnThisMachine(PROVIDER.jwks) : { url: undefined, close: () => undefined };

/**
 * What is wrong with what a page is told, at `base`, or nothing
 * (`sign-ins.mjs`). Nothing is asked of a service alone: it has no page, and
 * what it answers at its root is no page's to hold to signing anybody in.
 */
const pageFault = (base) => (front || single ? pageFaultOf(SIGN_IN, base) : undefined);

/**
 * What is wrong with who a program takes a caller for, at `base` with its API
 * under `api`, or nothing (`sign-ins.mjs`). Where the program serves its app,
 * the line somebody would have typed after `cargo run` asks the app at
 * `/whoami`, and the README says so: that is held there too.
 */
const callerFault = (base, api) => callerFaultOf(SIGN_IN, base, api);

/**
 * What is wrong with what a program answers a write that a page of another
 * site had a browser send, at `base` with its API under `api`, or nothing
 * (`sign-ins.mjs`). Sent as somebody the program lets in, three ways, and
 * none may be taken. Asked of every project, whoever it asks: a browser's
 * request arrives at each of them.
 */
const elsewhereFault = (base, api) => elsewhereFaultOf(SIGN_IN, base, api);

/**
 * `cargo run`, with settings, until it listens or has ended. What comes back
 * is which, and a way to stop it. A program that is listening says where,
 * and one that ended says what it ended with and everything it had said.
 */
const cargoRun = async (settings) => {
  const child = spawn("cargo", ["run", "--quiet"], {
    cwd: project,
    // No DATABASE_URL at all, whatever this process inherited: given no
    // value, a variable is not handed on, and one that is there and empty
    // is something the service refuses. And on this machine alone, said
    // here as well as in the project's own `.cargo/config.toml`.
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", DATABASE_URL: undefined, ...settings },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Written to in place, and on purpose: it is what a process said, line by
  // line as it said it, which nothing returns.
  const said = [];
  // The line it listens with, or why there is none. Three ways to have
  // none, and each used to be a wait with no end or no reason: cargo is not
  // there to start, it ended first, or it is still compiling or still
  // silent when any command here would have been stopped.
  const heard = await new Promise((resolve) => {
    createInterface({ input: child.stdout }).on("line", (printed) => {
      said.push(printed);
      if (printed.startsWith("Listening on")) resolve({ kind: "listening", line: printed });
    });
    createInterface({ input: child.stderr }).on("line", (printed) => said.push(printed));
    child.once("error", (cause) => resolve({ kind: "silent", why: `it did not start: ${cause}` }));
    // Once both of its outputs are shut, and not when it exits: what it said
    // as it stopped is the answer where it stopped on purpose.
    child.once("close", (code) => resolve({ kind: "ended", code, said: said.join("\n") }));
    // Not what keeps this process going: the child is.
    setTimeout(resolve, LIMIT, {
      kind: "silent",
      why: `it had not said it is listening after ${LIMIT / SECOND} seconds`,
    }).unref();
  });
  const stop = () => {
    // The child is cargo, and the program is cargo's child: on Windows a
    // process is not stopped by stopping its parent.
    if (WINDOWS) sh("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    else child.kill();
  };

  return { ...heard, stop };
};

/** The last of what a program said before it ended, for a failure to quote. */
const lastSaid = (ended) => ended.said.trim().split("\n").slice(-12).join("\n        ");

// A project that asks who is calling does not serve until it is told how it
// will know, which its README says of `cargo run` in its first screen. Held
// here because the other way to fail is the dangerous one: a program that
// started untold would have to take every caller for somebody, or for nobody.
if (ASKS) {
  await step(
    "cargo run, told nothing: it does not start, and says which setting it lacks",
    async () => {
      const ran = await cargoRun(untold);

      try {
        if (ran.kind === "silent") return ran.why;
        if (ran.kind === "listening")
          return `it started, told nothing of who to believe: ${ran.line}`;
        if (ran.code === 0)
          return `it ended with 0, told nothing of who to believe: ${lastSaid(ran)}`;

        return ran.said.includes(SIGN_IN.untold)
          ? true
          : `it ended with ${ran.code} and did not say "${SIGN_IN.untold}": ${lastSaid(ran)}`;
      } finally {
        ran.stop();
      }
    },
  );
}

await step(
  `cargo run${ASKS ? ", told who to believe" : ""}: it serves, and says it keeps nothing${AS_WHOM}`,
  async () => {
    // On this machine, which is where a created project takes a provider's
    // keys from over http:// with nothing more said.
    const keys = await keysHere();
    // The keys are served by this process, and a server left listening keeps
    // it from ending. So one that the program was never started beside is
    // shut here, and the rest below, where the program is stopped.
    const ran = await cargoRun(SIGN_IN.told({ url: keys.url })).catch((cause) => {
      keys.close();
      throw cause;
    });

    try {
      if (ran.kind === "silent") return ran.why;
      if (ran.kind === "ended") {
        return `it ended before it listened, with ${ran.code}: ${lastSaid(ran)}`;
      }

      const { line } = ran;
      const port = /localhost:(\d+)/.exec(line)?.[1];
      const base = `http://127.0.0.1:${port}`;
      // Started by cargo it is told nothing of an app, and is the API
      // alone, at the root, in every project.
      const caller = await callerFault(base, "");

      if (caller !== undefined) return caller;

      // And a write from another site, which it refuses and stores nothing
      // of: the list below is asked after it.
      const elsewhere = await elsewhereFault(base, "");

      if (elsewhere !== undefined) return elsewhere;

      const created = await ask(`${base}/tasks`, { method: "POST", headers: writing, body: task });
      const listed = await ask(`${base}/tasks`, { headers: somebody });

      if (!line.includes("in memory")) return `it did not say it is in memory: ${line}`;
      if (created.status !== 201) return `a create answered ${answered(created)}`;

      return listed.body?.total === 1
        ? true
        : `a list after one create answered ${answered(listed)}, and holds ${listed.body?.total}`;
    } finally {
      ran.stop();
      keys.close();
    }
  },
);

// ---- The app, where the project has one ----------------------------------------------

// What the project's README and its own CI run in `web/`, in their order.
// The service is built first because the app's tests ask the real one: they
// start the program `cargo build` leaves, and say to build it, and fail,
// where it is not there (`web/test/service.ts`). The same for an app with a
// server of its own and for one the service serves, but for what a build
// leaves.
if (front || single) {
  const inWeb = (args) => sh("npm", args, { cwd: web, env: userEnv });

  await step("cargo build: the program the app's tests start and ask", () => {
    const built = sh("cargo", ["build"], { cwd: project });

    return built.status === 0 ? true : tail(built);
  });

  await step("npm install, in web/: what the app is made of, from the public registry", () => {
    const installed = inWeb(["install", "--no-audit", "--no-fund"]);

    if (installed.status !== 0) return tail(installed);

    // The lock file a user would commit, and what `web/Dockerfile` installs
    // from below: without one its build takes whatever the ranges resolve to
    // at that moment, which need not be what was just tested.
    return existsSync(join(web, "package-lock.json"))
      ? true
      : "the install left no package-lock.json in web/";
  });

  await step("npm run typecheck, in web/", () => {
    const checked = inWeb(["run", "typecheck"]);

    return checked.status === 0 ? true : tail(checked);
  });

  await step(
    "npm test, in web/: the app drawn against the program cargo built, and what serves it held to its own rules",
    () => {
      const tested = inWeb(["test"]);

      return tested.status === 0 ? true : tail(tested);
    },
  );

  await step(
    front
      ? "npm run build, in web/: the app, and the program that serves it"
      : "npm run build, in web/: the app, and a compressed copy beside what is smaller for one",
    () => {
      const built = inWeb(["run", "build"]);

      if (built.status !== 0) return tail(built);

      const made = [...(front ? ["dist/web-server.js"] : []), "dist/web/index.html"].filter(
        (path) => !existsSync(join(web, path)),
      );

      if (made.length > 0) return `the build did not make ${made.join(", ")}`;
      if (front) return true;

      // What the service sends a browser that reads gzip, and has no way to
      // make: it compresses nothing itself (`web/scripts/zip.mjs`). An app
      // of this size with no copy at all is a build that skipped the step.
      return readdirSync(join(web, "dist", "web", "assets")).some((name) => name.endsWith(".gz"))
        ? true
        : "the build left no compressed copy in dist/web/assets";
    },
  );
}

// ---- In containers -------------------------------------------------------------------

const docker = sh("docker", ["info", "--format", "{{.ServerVersion}}"]);

if (docker.status !== 0) {
  if (process.env.CI !== undefined)
    fail("a Docker engine", "none answered, and on CI the container steps are required");

  console.log("\n  SKIPPED  the container steps: no Docker engine answered.");
} else {
  const image = `formation-clean-room-rust-${process.pid}`;
  const container = `${image}-alone`;
  const compose = ["compose", "--project-name", image];
  const cluster = `${image}-k3s`;
  const providers = `${image}-terraform`;
  // What serves the app, where the project has one: an image of its own.
  // Not `${image}-web`, which is the name compose gives the image it builds
  // for the service called `web` in a project named as this run's is: the
  // two would be one name, and taking compose down would take this with it.
  const appImage = `${image}-app`;
  const appContainer = `${appImage}-alone`;
  /** What `aws-stand-in.mjs` or `rollout.mjs` found, as a step reports it. */
  const told = (outcome) =>
    outcome.kind === "held" ? true : `${outcome.why}\n${outcome.output}`.trim();
  /** Until a check holds, asked every so often, for so long. Resolves whether it ever did. */
  const within = async (check, milliseconds, every = 500) => {
    const deadline = Date.now() + milliseconds;
    const attempt = async () => {
      if (await check()) return true;
      if (Date.now() > deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, every));
      return attempt();
    };

    return attempt();
  };
  /**
   * The same, of a deploy and then of the app once it is over, for a
   * project that has one: a deploy that held is followed by asking what
   * serves the app, from inside one of its pods (`frontAnswers`). The first
   * that did not hold is the step's.
   */
  const toldWithApp = async (outcome, headers = somebody) =>
    outcome.kind !== "held"
      ? told(outcome)
      : front
        ? told(await frontAnswers({ cluster, slug: PROJECT, headers }))
        : single
          ? pageThroughService()
          : true;
  /**
   * The same question of a project whose service serves its own app: the
   * page, asked for through the project's Service by the cluster's own
   * proxy, since a forward made before a deploy is to a pod that deploy
   * replaced. Asked for a little while, for the moment between a rollout
   * that is over and a proxy that has heard. The headers are not what this
   * can see (the proxy hands back a body), and are held where the program is
   * asked directly: in the image run alone, in compose, and on the cluster
   * when it is first deployed.
   */
  const pageThroughService = async () => {
    const asked = () =>
      sh(
        "docker",
        [
          "exec",
          cluster,
          "kubectl",
          "get",
          "--raw",
          `/api/v1/namespaces/${PROJECT}/services/${PROJECT}:80/proxy/`,
        ],
        { timeout: IN_CLUSTER },
      );
    const isPage = (reply) =>
      reply.status === 0 && reply.stdout.toLowerCase().includes("<!doctype html");

    return (await within(() => isPage(asked()), 30_000, 1000))
      ? true
      : `after the deploy, the page asked for through the Service was not what answered: ${tail(asked())}`;
  };

  // The stand-in for a provider, where the project checks tokens: a
  // container that serves the keys, on a network of this run's own that the
  // project's container is put on beside it. By name, because a name is what
  // a network of one's own answers for, and it is the name the project is
  // told twice: in the address of the keys, and again as the host they come
  // unencrypted from.
  const standIn = `${image}-provider`;
  const network = `${image}-beside`;
  /** Where the keys are, as a container beside the stand-in reaches them. */
  const keysBeside = keysBesideOf(standIn);
  /** Settings, as `docker run` is given them. */
  const envOf = (settings) =>
    Object.entries(settings).flatMap(([name, value]) => ["--env", `${name}=${value}`]);
  /** The flag that puts a container beside the stand-in, where there is one. */
  const BESIDE = SIGN_IN.keys ? ["--network", network] : [];
  /**
   * The page a pod that serves the app sends, held to naming what the
   * servers were told (`sign-ins.mjs`). Nothing is asked of a project that
   * has no pods of its own to serve one.
   */
  const pageShared = () => pageSharedOf({ signIn: SIGN_IN, cluster, slug: PROJECT, front });

  // In this order, which is the order they are taken away in: the stand-in
  // before compose is taken down, since a network that still has a container
  // of somebody else's on it is one compose cannot remove, and this run's
  // network after every container that was on it.
  putAway(["rm", "--force", standIn]);
  putAway(["rm", "--force", container]);
  putAway([...compose, "down", "--volumes", "--rmi", "local"], { cwd: project });
  putAway(["rmi", "--force", image]);
  putAway(["network", "rm", network]);

  await step("docker build: the project's own Dockerfile makes an image", () => {
    const built = sh("docker", ["build", "--tag", image, "."], { cwd: project });

    return built.status === 0 ? true : tail(built);
  });

  if (front) {
    putAway(["rm", "--force", appContainer]);
    putAway(["rmi", "--force", appImage]);

    // As the project's files word it: the folder `web` is what is sent to
    // the build, and nothing of the crate is in it.
    await step("docker build web: the app's own Dockerfile makes a second image", () => {
      const built = sh("docker", ["build", "--tag", appImage, "web"], { cwd: project });

      return built.status === 0 ? true : tail(built);
    });
  }

  // The image is the program, and is held to what the program is under
  // cargo: told nothing of who to believe, it stops and says what it lacks.
  // That is also what somebody sees who runs the README's `docker run` line
  // as it stands, so it is the README's to say, beside that line.
  /**
   * The image started with these flags, which has to stop and say
   * `expected`: true where it did, and what it did where it did not, with
   * `how` it was started in words.
   *
   * A minute, where it should be gone in a moment: one that is still there
   * has started, and is removed so that the next step can have the name.
   */
  const stopsSaying = (flags, expected, how) => {
    const ran = sh("docker", ["run", "--name", container, ...flags, image], { timeout: MINUTE });
    const said = `${ran.stdout}${ran.stderr}`;

    sh("docker", ["rm", "--force", container]);

    if (ran.cutShort !== "") return `it was still running, ${how}. ${tail(ran)}`;
    if (ran.status === 0) return `it ended with 0, ${how}: ${tail(ran)}`;

    return said.includes(expected)
      ? true
      : `it ended with ${ran.status} and did not say "${expected}": ${tail(ran)}`;
  };

  if (ASKS) {
    await step("docker run, told nothing: it does not start, and says which setting it lacks", () =>
      stopsSaying([], SIGN_IN.untold, "told nothing of who to believe"),
    );
  }

  if (SIGN_IN.keys) {
    // On the image the project's own Dockerfile builds its app on
    // (`serveKeysBeside` says why). Where the app has an image of its own
    // that is the Dockerfile that says, and the one at the root builds no
    // app and names no Node. A service alone has no app and so no Node at
    // all: there it is the one the whole app of the same crate builds its
    // app on, read from the template as the installed CLI holds it. That is
    // the image the other Rust journeys that check tokens run the stand-in
    // on, so this fetches none they do not, and it moves when theirs does.
    await step(
      "a provider's keys, served from a container beside the project's: the stand-in for a provider, on a network of this run's own",
      async () => {
        const builds = front ? "web/Dockerfile" : single ? "Dockerfile" : undefined;
        const dockerfile =
          builds === undefined
            ? join(WHOLE_APP, "base", "web", "Dockerfile")
            : join(project, builds);

        return told(
          await serveKeysBeside({
            dockerfile,
            named: builds ?? "installed template rust-fullstack's web/Dockerfile",
            name: standIn,
            network,
          }),
        );
      },
    );

    // The half of this that fails shut, and the reason the next step says
    // the host twice. Keys that come over http:// from another machine are
    // keys whoever is on the way can replace with their own, and a program
    // that took them because the address said so would believe anybody.
    await step(
      "docker run, told of keys in the next container and not that they come unencrypted: it does not start, and says why",
      () =>
        stopsSaying(
          [...BESIDE, ...envOf(SIGN_IN.told({ url: keysBeside.url }))],
          SIGN_IN.unsaid,
          "told to fetch keys over http:// from another machine and nothing more",
        ),
    );
  }

  await step(
    `docker run, told ${ASKS ? "who to believe and nothing else" : "nothing"}: ${
      single
        ? "it serves its API under /api and the app at the root, under its policy, as nobody special, with no compiler and no Node, healthy, and stops when asked"
        : "it serves, as nobody special, with no compiler, healthy, and stops when asked"
    }${AS_WHOM}`,
    async () => {
      const ran = sh("docker", [
        "run",
        "--detach",
        "--name",
        container,
        "--publish",
        "127.0.0.1::3000",
        ...BESIDE,
        ...envOf(SIGN_IN.told(keysBeside)),
        image,
      ]);

      if (ran.status !== 0) return tail(ran);

      const port = sh("docker", ["port", container, "3000/tcp"]).stdout.trim().split(":").pop();
      const deadline = Date.now() + 60_000;
      const answering = async () => (await ask(`http://127.0.0.1:${port}/health`)).status === 200;

      // Asked from outside the container, which is the question: a server that
      // listens on localhost alone answers its own health check and nobody else.
      while (!(await answering())) {
        if (Date.now() > deadline)
          return `nothing answered from outside the container on port ${port}`;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      const created = await ask(`http://127.0.0.1:${port}${TASKS}`, {
        method: "POST",
        headers: writing,
        body: task,
      });

      if (created.status !== 201) return `a create at ${TASKS} answered ${answered(created)}`;

      // The app, where the image holds one: nobody told this container where
      // it is, so what answers here is what the image says of itself.
      const app = single ? await appFault(`http://127.0.0.1:${port}`) : undefined;

      if (app !== undefined) return app;

      // Who it takes a caller for, as the image runs: with its app at the
      // root, which is where the question moves under `/api`.
      const caller = await callerFault(`http://127.0.0.1:${port}`, API);

      if (caller !== undefined) return caller;

      // And a write from another site, as the image runs: refused.
      const elsewhere = await elsewhereFault(`http://127.0.0.1:${port}`, API);

      if (elsewhere !== undefined) return elsewhere;

      const user = sh("docker", ["exec", container, "id", "-u"]).stdout.trim();

      if (user === "0" || user === "") return `it runs as user "${user}"`;

      // Node with the compiler: no image of a Rust project runs it, and the
      // one whose build has a stage on Node is the one that could keep it.
      const tools = ["cargo", "rustc", "node", "npm"].filter(
        (tool) => sh("docker", ["exec", container, "sh", "-c", `command -v ${tool}`]).status === 0,
      );

      if (tools.length > 0) return `the image still holds ${tools.join(", ")}`;
      if (sh("docker", ["exec", container, "ls", "/app/src"]).status === 0)
        return "the image holds the source";

      const healthy = async () =>
        sh("docker", ["inspect", "--format", "{{.State.Health.Status}}", container]).stdout.trim();
      const healthDeadline = Date.now() + 60_000;

      while ((await healthy()) !== "healthy") {
        if (Date.now() > healthDeadline)
          return `the image's own health check says "${await healthy()}"`;
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }

      sh("docker", ["stop", "--time", "20", container]);

      const code = sh("docker", [
        "inspect",
        "--format",
        "{{.State.ExitCode}}",
        container,
      ]).stdout.trim();

      return code === "0" ? true : `asked to stop, it ended with ${code}`;
    },
  );

  // The second image, held to what the first is: asked from outside the
  // container, not root, nothing in it that it was made with, healthy by its
  // own check, and gone when it is asked to go. Told nothing, it has no
  // service to hand `/api` to, and has to say so and go on serving the app.
  if (front) {
    await step(
      "docker run of the app's image, told nothing: it serves the page under its policy, says the service is not answering, as nobody special, with the built app and nothing it was made with, healthy, and stops when asked",
      async () => {
        const ran = sh("docker", [
          "run",
          "--detach",
          "--name",
          appContainer,
          "--publish",
          `127.0.0.1::${FRONT_PORT}`,
          appImage,
        ]);

        if (ran.status !== 0) return tail(ran);

        const port = sh("docker", ["port", appContainer, `${FRONT_PORT}/tcp`])
          .stdout.trim()
          .split(":")
          .pop();
        const base = `http://127.0.0.1:${port}`;
        const answering = async () => (await ask(`${base}/health`)).status === 200;

        // Asked from outside the container, for the reason the service is.
        if (!(await within(answering, 60_000))) {
          return `nothing answered from outside the container on port ${port}: ${tail(sh("docker", ["logs", appContainer]))}`;
        }

        const page = await ask(`${base}/`);
        const policy = page.header("content-security-policy");

        if (page.status !== 200 || !page.text.toLowerCase().includes("<!doctype html")) {
          return `the page answered ${answered(page)}: ${page.text.slice(0, 200)}`;
        }
        if (!policy.includes("default-src") || policy.includes("unsafe")) {
          return `the page came under the policy "${policy}"`;
        }

        // Nothing is behind it here. An app that says the service is not
        // answering is the claim, and a process that ended over it is not.
        const without = await ask(`${base}/api/tasks`);

        if (without.status !== 502) {
          return `with no service behind it, /api answered ${answered(without)} and not 502`;
        }

        const user = sh("docker", ["exec", appContainer, "id", "-u"]).stdout.trim();

        if (user === "0" || user === "") return `it runs as user "${user}"`;

        // What `web/Dockerfile` says of its last stage: the built app and
        // the program that serves it, the manifest that says the program is
        // a module, and no packages, no source and no tests. Listed whole,
        // so that whatever else a build leaves there is named.
        const held = sh("docker", ["exec", appContainer, "ls", "-A", "/app"])
          .stdout.split(/\s+/)
          .filter((name) => name !== "")
          .sort();

        if (held.join(" ") !== "dist package.json") {
          return `the image holds, where it runs from: ${held.join(", ")}. That is not the built app and its manifest alone`;
        }

        const tools = ["tsc", "vite", "vitest", "esbuild"].filter(
          (tool) =>
            sh("docker", ["exec", appContainer, "sh", "-c", `command -v ${tool}`]).status === 0,
        );

        if (tools.length > 0) return `the image still holds ${tools.join(", ")}`;

        const health = () =>
          sh("docker", [
            "inspect",
            "--format",
            "{{.State.Health.Status}}",
            appContainer,
          ]).stdout.trim();

        if (!(await within(() => health() === "healthy", 60_000, 1000))) {
          return `the image's own health check says "${health()}"`;
        }

        sh("docker", ["stop", "--time", "20", appContainer]);

        const code = sh("docker", [
          "inspect",
          "--format",
          "{{.State.ExitCode}}",
          appContainer,
        ]).stdout.trim();

        return code === "0" ? true : `asked to stop, it ended with ${code}`;
      },
    );
  }

  await step(
    `docker compose up${ASKS ? ", with who to believe said in the shell" : ""}: ${
      front
        ? "Postgres reached only over a post-quantum key exchange, migrations as a step of their own, the page served under its policy, a record written through what serves the app and found in the service asked directly, and still there after down and up"
        : single
          ? "Postgres reached only over a post-quantum key exchange, migrations as a step of their own, the app served under its policy by the one program, a record written under /api, and still there after down and up"
          : "Postgres reached only over a post-quantum key exchange, migrations as a step of their own, a record written, and still there after down and up"
    }${AS_WHOM}`,
    async () => {
      // A port of this run's own, in place of the 3000 the file publishes.
      const file = join(project, "compose.yaml");
      const original = readFileSync(file, "utf8");
      // And of the 8080 the app is published at, where the project has one.
      const published = `- "127.0.0.1:${FRONT_PORT}:${FRONT_PORT}"`;

      if (!original.includes('- "127.0.0.1:3000:3000"'))
        return "compose.yaml does not publish the API as expected";
      if (front && !original.includes(published))
        return "compose.yaml does not publish the app as expected";

      const ported = original.replace('- "127.0.0.1:3000:3000"', '- "127.0.0.1::3000"');

      writeFileSync(
        file,
        front ? ported.replace(published, `- "127.0.0.1::${FRONT_PORT}"`) : ported,
      );

      // `--wait` returns when every service says it is healthy, and a service
      // that never does is waited for without end unless compose is told
      // for how long. Asked of the compose on this machine, since an older
      // one refuses a flag it does not know: where it has none, the limit on
      // the command below is what ends the wait, later and with less said.
      const bounded = sh("docker", ["compose", "up", "--help"]).stdout.includes("--wait-timeout")
        ? ["--wait-timeout", String(COMPOSE_WAITS)]
        : [];

      try {
        // Who to believe is said the way `compose.yaml` says it is handed
        // on: in the shell the command is given from. The file names each
        // setting and gives none a value, so a project that asks who is
        // calling comes up only where they are said.
        const up = () =>
          sh("docker", [...compose, "up", "--build", "--detach", "--wait", ...bounded], {
            cwd: project,
            env: { ...process.env, ...SIGN_IN.told(keysBeside), ...SIGN_IN.page.said },
          });
        // A provider in the next container, which is what the README says
        // `OIDC_JWKS_UNENCRYPTED` is for: the stand-in is put on the network
        // compose made for the project, under the name it already has, once
        // the project is up, and taken off before the project is taken
        // down, since compose cannot remove a network with a container of
        // somebody else's on it. The project's own lines are run as they
        // are. Nothing is fetched until the first token arrives, so being
        // there by then is being there in time.
        const theirs = () => {
          const api = sh("docker", [...compose, "ps", "--quiet", "api"], { cwd: project });

          return sh("docker", [
            "inspect",
            "--format",
            "{{range $name, $held := .NetworkSettings.Networks}}{{$name}} {{end}}",
            api.stdout.trim().split("\n")[0],
          ])
            .stdout.trim()
            .split(" ")[0];
        };
        const beside = (verb) =>
          SIGN_IN.keys ? sh("docker", ["network", verb, theirs(), standIn]) : { status: 0 };
        /** What did not come up: what compose said, and then each service's state and last lines. */
        const notUp = (result) =>
          [
            tail(result),
            tail(sh("docker", [...compose, "ps", "--all"], { cwd: project })),
            tail(sh("docker", [...compose, "logs", "--tail", "20"], { cwd: project })),
          ].join("\n        ");
        const address = () => {
          const port = sh("docker", [...compose, "port", "api", "3000"], { cwd: project })
            .stdout.trim()
            .split(":")
            .pop();

          return `http://127.0.0.1:${port}`;
        };
        /** Where what serves the app is, in a project that has one. */
        const appAddress = () => {
          const port = sh("docker", [...compose, "port", "web", String(FRONT_PORT)], {
            cwd: project,
          })
            .stdout.trim()
            .split(":")
            .pop();

          return `http://127.0.0.1:${port}`;
        };
        const first = up();

        if (first.status !== 0) return notUp(first);

        const joined = beside("connect");

        if (joined.status !== 0) return tail(joined);

        const migrated = sh("docker", [...compose, "logs", "migrate"], { cwd: project });

        if (!`${migrated.stdout}${migrated.stderr}`.includes("Applied 0001_create_tasks.sql")) {
          return `the migrate step did not say it applied the migration: ${tail(migrated)}`;
        }

        // What the API and its database send each other is encrypted, and
        // with a key exchange that is post-quantum. The database lists that
        // exchange and no other. That list is enforced, which is the control:
        // a client offering a classical exchange alone is turned away. And
        // the database, asked about the connections it holds from other
        // machines, reports every one as TLS: its own account, which the
        // API's first line is then checked against.
        const inDb = (args) =>
          sh("docker", [...compose, "exec", "-T", "db", ...args], { cwd: project });
        const handshake = (group) => {
          const made = inDb([
            "sh",
            "-c",
            `echo | openssl s_client -connect 127.0.0.1:5432 -starttls postgres -groups ${group} 2>&1`,
          ]);

          return `${made.stdout}${made.stderr}`;
        };
        const groups = inDb([
          "psql",
          "--username",
          "app",
          "--tuples-only",
          "--no-align",
          "--command",
          "show ssl_groups",
        ]).stdout.trim();

        if (groups !== POST_QUANTUM) {
          return `the database accepts the key exchanges "${groups}", and not the post-quantum one alone`;
        }
        if (!handshake("X25519").includes("handshake failure")) {
          return "the database let in a client that offered a classical key exchange alone, so a connection to it shows nothing";
        }
        if (!handshake(POST_QUANTUM).includes(`Negotiated TLS1.3 group: ${POST_QUANTUM}`)) {
          return "the database turned away the post-quantum key exchange it is set to accept";
        }

        const listed = await ask(`${address()}${TASKS}`, { headers: somebody });

        if (listed.status !== 200) return `a list at ${TASKS} answered ${answered(listed)}`;

        const held = inDb([
          "psql",
          "--username",
          "app",
          "--tuples-only",
          "--no-align",
          "--command",
          "select count(*) filter (where s.ssl), count(*) from pg_stat_ssl s join pg_stat_activity a using (pid) where a.client_addr is not null and a.usename is not null",
        ]).stdout.trim();
        const [encrypted, connections] = held.split("|").map(Number);

        if (!(connections >= 1 && encrypted === connections)) {
          return `the database holds ${connections} connections from other machines, and ${encrypted} of them are encrypted: it answered "${held}"`;
        }

        const serving = sh("docker", [...compose, "logs", "api"], { cwd: project });

        if (!`${serving.stdout}${serving.stderr}`.includes("encrypted in transit (TLSv1.3)")) {
          return `the API did not say its connection to the database is encrypted: ${tail(serving)}`;
        }

        // The app's own way in, where there is one: what serves it sends
        // the page, under a policy with nothing unsafe in it.
        if (front) {
          const page = await ask(`${appAddress()}/`);
          const policy = page.header("content-security-policy");

          if (page.status !== 200 || !page.text.toLowerCase().includes("<!doctype html")) {
            return `what serves the app answered GET / with ${answered(page)}: ${page.text.slice(0, 200)}`;
          }
          if (!policy.includes("default-src") || policy.includes("unsafe")) {
            return `the page came under the policy "${policy}"`;
          }
        }

        // And where the service serves the app itself, at the service's own
        // address: the page, and the script it names.
        const app = single ? await appFault(address()) : undefined;

        if (app !== undefined) return `what the one program serves: ${app}`;

        // What the page is told about signing in, by whichever program
        // serves it: the service itself, or the one in front of it.
        const unsaidToPage = await pageFault(front ? appAddress() : address());

        if (unsaidToPage !== undefined) return unsaidToPage;

        // Who the program takes a caller for, beside a database this time.
        const caller = await callerFault(address(), API);

        if (caller !== undefined) return caller;

        // And through what serves the app, where that is a program of its
        // own: it is where a proxy's request arrives in such a project, so
        // what the proxy wrote has to reach the service as the proxy wrote
        // it, and what a caller left out must not be made up on the way.
        const handedOn = front ? await callerFault(appAddress(), "/api") : undefined;

        if (handedOn !== undefined) return `through what serves the app: ${handedOn}`;

        // A write that a page of another site had a browser send, as
        // somebody the service lets in. Of the program a browser's request
        // arrives at: what serves the app, where that is a program of its
        // own, which is what has to refuse it, since the service behind is
        // told nothing of where a request came from. And of the service
        // itself, which refuses the same wherever it is reached.
        const elsewhere = front ? await elsewhereFault(appAddress(), "/api") : undefined;

        if (elsewhere !== undefined) return `through what serves the app: ${elsewhere}`;

        const elsewhereDirect = await elsewhereFault(address(), API);

        if (elsewhereDirect !== undefined) return elsewhereDirect;

        // The record, written the way the app writes one where there is an
        // app: to what serves it, under `/api`. With a server of its own
        // that hands it to the service beside it, and with none it is the
        // service that is asked, there. With no app it is written to the
        // service, at the root.
        const created = await ask(front ? `${appAddress()}/api/tasks` : `${address()}${TASKS}`, {
          method: "POST",
          headers: writing,
          body: task,
        });
        const record = created.body;

        if (created.status !== 201 || typeof record?.id !== "string") {
          return `a create answered ${answered(created)}: ${created.text.slice(0, 200)}`;
        }

        // And then found in the service, asked directly: what was answered
        // through the app is a record the service holds, and not an answer
        // made up on the way.
        if (front) {
          const direct = await ask(`${address()}/tasks/${record.id}`, { headers: somebody });

          if (direct.status !== 200) {
            return `a record written through what serves the app was asked of the service directly, which answered ${answered(direct)}`;
          }
        }

        const left = beside("disconnect");

        if (left.status !== 0) return tail(left);

        const down = sh("docker", [...compose, "down"], { cwd: project });

        if (down.status !== 0) return tail(down);

        const second = up();

        if (second.status !== 0) return notUp(second);

        const rejoined = beside("connect");

        if (rejoined.status !== 0) return tail(rejoined);

        const again = sh("docker", [...compose, "logs", "migrate"], { cwd: project });

        if (!`${again.stdout}${again.stderr}`.includes("Nothing to migrate.")) {
          return `brought up again, the migrate step did not find nothing to do: ${tail(again)}`;
        }

        const kept = await ask(`${address()}${TASKS}/${record.id}`, { headers: somebody });

        if (kept.status !== 200) {
          return `after down and up the record answered ${answered(kept)}`;
        }
        if (!front) return true;

        // And through the app again, which was brought up again with the rest.
        const through = await ask(`${appAddress()}/api/tasks/${record.id}`, {
          headers: somebody,
        });

        return through.status === 200
          ? true
          : `after down and up the record, asked for through what serves the app, answered ${answered(through)}`;
      } finally {
        writeFileSync(file, original);
      }
    },
  );

  // A provider inside an organisation answers with a certificate the
  // organisation's own authority signed, and every step above has the keys
  // come unencrypted, which is the one thing such a provider never does.
  // `authorityInCompose` (in `sign-ins.mjs`, which the TypeScript journey
  // walks too) stands the stand-in up as that, and tells the project the
  // authority the way its own files say to.
  //
  // In compose, which is up and has the stand-in on its network. This is
  // the one place the file is walked. On the cluster the keys still come
  // unencrypted, and the ConfigMap a project's manifests mount for the file
  // (`deploy/kubernetes/base/api.yaml`) is held as text alone, by
  // `overlay-rules.mjs`.
  if (SIGN_IN.keys) {
    await step(
      "docker compose up, beside a provider whose certificate an authority of its own signed: a good token is answered 500 until the project is told that authority (OIDC_CA_FILE, and the file compose.yaml offers a mount for), is believed once it is, and is answered 500 with another authority in the file",
      async () => {
        const file = join(project, "compose.yaml");
        const published = `- "127.0.0.1:${FRONT_PORT}:${FRONT_PORT}"`;

        if (!readFileSync(file, "utf8").includes('- "127.0.0.1:3000:3000"'))
          return "compose.yaml does not publish the API as expected";

        const address = () => {
          const port = sh("docker", [...compose, "port", "api", "3000"], { cwd: project })
            .stdout.trim()
            .split(":")
            .pop();

          return `http://127.0.0.1:${port}`;
        };

        return told(
          await authorityInCompose({
            signIn: SIGN_IN,
            file,
            // The ports of this run's own, as the compose step has them.
            ported: (text) =>
              text
                .replace('- "127.0.0.1:3000:3000"', '- "127.0.0.1::3000"')
                .replace(published, `- "127.0.0.1::${FRONT_PORT}"`),
            compose: (args, env) => {
              const ran = sh("docker", [...compose, ...args], {
                cwd: project,
                env: { ...process.env, ...env },
              });

              return { status: ran.status, said: tail(ran) };
            },
            address,
            api: API,
            standIn,
          }),
        );
      },
    );
  }

  // The project on a cluster, deployed with the lines its own files give
  // (deploy/kubernetes/local/kustomization.yaml) and asked from outside.
  //
  // The cluster is real: k3s, a whole Kubernetes in one container, which is
  // what makes this a check and not a reading of YAML. A manifest that is
  // well formed and wrong is the usual kind. This step exists because the
  // first one tried was that: the image ran as a user given by name, and a
  // cluster told to refuse root cannot tell that such a user is not root.
  await onCluster(
    front
      ? "kubectl apply, on a cluster: both images, migrated by a Job, two servers behind a Service and the app's pods waited for, a record kept while every pod is replaced, and the database reached only over a post-quantum key exchange"
      : single
        ? "kubectl apply, on a cluster: the one image, migrated by a Job, two servers behind a Service that send the app under its policy and answer for a record under /api, the record kept while every pod is replaced, and the database reached only over a post-quantum key exchange"
        : "kubectl apply, on a cluster: migrated by a Job, two servers behind a Service, a record kept while every pod is replaced, and the database reached only over a post-quantum key exchange",
    async () => {
      const slug = PROJECT;
      const archive = join(clean, "images.tar");
      const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
      const inCluster = (args) => sh("docker", ["exec", cluster, ...args], { timeout: IN_CLUSTER });
      const kubectl = (args) => inCluster(["kubectl", ...args]);
      // Asked of the project's own namespace, which is where everything of
      // the project's is (deploy/kubernetes/base/namespace.yaml) and is
      // named as the project is. The deploy's own lines are not run with
      // this: they name the namespace themselves, as the file words them,
      // so that a line that forgot to is a line that fails here.
      const ours = (args) => kubectl(["--namespace", slug, ...args]);
      const said = (result) => `${result.stdout}${result.stderr}`;
      /** Until a check holds, for what takes a moment on a cluster: a node, a forward, a pod. */
      const eventually = async (check, seconds) => {
        const deadline = Date.now() + seconds * 1000;
        const attempt = async () => {
          const held = await check();

          if (held || Date.now() > deadline) return held;
          await pause(1000);
          return attempt();
        };

        return attempt();
      };

      putAway(["rm", "--force", "--volumes", cluster]);

      const started = sh("docker", [
        "run",
        "--detach",
        "--privileged",
        "--name",
        cluster,
        "--publish",
        "127.0.0.1::30080",
        "--publish",
        `127.0.0.1::${NODE_PORT}`,
        K3S,
        "server",
        "--disable",
        "traefik",
        "--disable",
        "metrics-server",
      ]);

      if (started.status !== 0) return tail(started);

      if (!(await eventually(() => / Ready /.test(kubectl(["get", "nodes"]).stdout), 120))) {
        return `the cluster's node never became ready: ${tail(kubectl(["get", "nodes"]))}`;
      }

      // The image the project's Dockerfile built, under the name the files
      // ask for, and the database's, put where the cluster can see them: a
      // cluster does not look in the machine's own Docker.
      const tagged = sh("docker", ["tag", image, `${slug}:local`]);

      putAway(["rmi", "--force", `${slug}:local`]);

      // And what serves the app, where that is an image of its own, under
      // the name the files ask for it by: none of these, or the one.
      const apps = front ? [`${slug}-web:local`] : [];
      const taggedApps = apps.map((name) => sh("docker", ["tag", appImage, name]));

      apps.forEach((name) => putAway(["rmi", "--force", name]));

      const saved = sh("docker", [
        "save",
        "--output",
        archive,
        `${slug}:local`,
        ...apps,
        "postgres:18",
      ]);
      const copied = sh("docker", ["cp", archive, `${cluster}:/images.tar`]);

      // The archive is every image the cluster is given, and for a moment
      // there are three of it: this one, the copy in the cluster's
      // container, and what the cluster unpacks that into. Nothing reads
      // this one after the copy, or the other after the import, so each
      // goes as soon as that is so and not when the run ends: a runner's
      // disk is what a second image, and the two archives still to come
      // (`rollout.mjs`, `aws-stand-in.mjs`), fill.
      rmSync(archive, { force: true });

      const imported = inCluster(["ctr", "images", "import", "/images.tar"]);
      const cleared = inCluster(["rm", "-f", "/images.tar"]);
      // The stand-in for a provider, put where a pod can reach it, for a
      // project that checks tokens (`besideCluster`, in `sign-ins.mjs`).
      const beside = SIGN_IN.keys ? besideCluster({ cluster, standIn }) : { kind: "at", at: "" };

      if (beside.kind !== "at") return told(beside);

      const { at } = beside;
      // The one thing a project that asks who is calling leaves to whoever
      // puts it on a cluster of their own, and for one that checks tokens
      // the apply that has to fail first (`identityFilledIn`).
      const filled = identityFilledIn({
        signIn: SIGN_IN,
        cluster,
        deploy: join(project, "deploy"),
        slug,
        at,
      });

      if (filled.kind !== "held") return told(filled);

      const files = sh("docker", ["cp", join(project, "deploy"), `${cluster}:/deploy`]);
      const unready = [tagged, ...taggedApps, saved, copied, imported, cleared, files].find(
        (result) => result.status !== 0,
      );

      if (unready !== undefined) return tail(unready);

      // What the overlay adds up to, before any of it is applied:
      // everything in the project's own namespace, that namespace holding
      // its pods to the `restricted` standard, every pod saying what it may
      // use, and no policy letting a pod out to wherever it likes. The
      // cluster is the judge of the standard itself. This names the fault,
      // and holds what a cluster does not refuse (`overlay-rules.mjs`).
      const built = kubectl(["kustomize", "/deploy/kubernetes/local"]);

      if (built.status !== 0) return tail(built);

      const faults = overlayFaults(built.stdout, { slug });

      if (faults.length > 0) {
        return `the overlay for a cluster of your own builds to something that does not hold: ${faults.join("; ")}`;
      }

      // Who the servers will believe is the overlay's to say, held to the
      // names this journey's requests are somebody's under before anything
      // is applied (`identityMistold`).
      const mistold = identityMistold(SIGN_IN, built.stdout, { slug, at });

      if (mistold !== undefined) return mistold;

      // The deploy, as the project's own file words it.
      const deploy = () =>
        [
          ["delete", "job", `${slug}-migrate`, "--namespace", slug, "--ignore-not-found"],
          ["apply", "--kustomize", "/deploy/kubernetes/local"],
          [
            "wait",
            "--for=condition=complete",
            `job/${slug}-migrate`,
            "--namespace",
            slug,
            "--timeout=240s",
          ],
          ["rollout", "status", `deployment/${slug}`, "--namespace", slug, "--timeout=240s"],
          // One line more in the file of a project with an app, for the
          // pods that serve it.
          ...(front
            ? [
                [
                  "rollout",
                  "status",
                  `deployment/${slug}-web`,
                  "--namespace",
                  slug,
                  "--timeout=240s",
                ],
              ]
            : []),
        ]
          .map((line) => kubectl(line))
          .find((result) => result.status !== 0);
      // What the cluster holds and what its pods last said, for a failure to
      // be read by, and then what the cluster itself last said. The last is
      // for a cluster that has stopped answering, which has happened on a
      // runner: every line here was then asked of the same cluster, each was
      // stopped at its limit, and the failure had nothing under it. The
      // cluster's own log is Docker's to give and does not go through the
      // cluster. Each is asked briefly, so that a cluster in that state costs
      // half a minute a line here and not five.
      const briefly = (command) => said(sh("docker", command, { timeout: 30 * SECOND }));
      const told = (args) => briefly(["exec", cluster, "kubectl", "--namespace", slug, ...args]);
      const state = () =>
        told(["get", "pods,jobs", "--output", "wide"]) +
        told(["logs", `job/${slug}-migrate`, "--tail", "20"]) +
        told(["logs", `deployment/${slug}`, "--tail", "20"]) +
        (front ? told(["logs", `deployment/${slug}-web`, "--tail", "20"]) : "") +
        briefly(["logs", "--tail", "40", cluster]);
      const first = deploy();

      if (first !== undefined) return `${tail(first)}\n${state()}`;

      const ready = ours([
        "get",
        `deployment/${slug}`,
        "--output",
        "jsonpath={.status.readyReplicas}/{.spec.replicas}",
      ]).stdout.trim();

      if (ready !== "2/2") return `the deployment has ${ready} servers ready\n${state()}`;

      // From this machine, through the Service.
      sh("docker", [
        "exec",
        "--detach",
        cluster,
        "kubectl",
        "port-forward",
        "--address",
        "0.0.0.0",
        `service/${slug}`,
        "30080:80",
        "--namespace",
        slug,
      ]);

      const port = sh("docker", ["port", cluster, "30080/tcp"]).stdout.trim().split(":").pop();
      const base = `http://127.0.0.1:${port}`;
      const up = await eventually(async () => (await ask(`${base}/health`)).status === 200, 30);

      if (!up) return `nothing answered through the Service\n${state()}`;

      // The app, where the servers send it themselves: asked through the
      // Service as a browser's request arrives, headers and all, which the
      // proxy used after each later deploy does not show.
      const app = single ? await appFault(base) : undefined;

      if (app !== undefined) return `through the Service: ${app}\n${state()}`;

      // Who the servers take a caller for, told by the overlay and asked
      // through the Service.
      const caller = await callerFault(base, API);

      if (caller !== undefined) return `through the Service: ${caller}\n${state()}`;

      // And a write from another site, as somebody they let in: refused.
      const elsewhere = await elsewhereFault(base, API);

      if (elsewhere !== undefined) return `through the Service: ${elsewhere}\n${state()}`;

      const created = await ask(`${base}${TASKS}`, {
        method: "POST",
        headers: writing,
        body: task,
      });
      const record = created.body;

      if (created.status !== 201 || typeof record?.id !== "string") {
        return `a create at ${TASKS} answered ${answered(created)}: ${created.text.slice(0, 200)}`;
      }

      // What the database says of itself: the one key exchange it accepts,
      // and that every connection it holds from another pod is TLS.
      const inDb = (sql) =>
        ours([
          "exec",
          `${slug}-postgres-0`,
          "--",
          "psql",
          "--username",
          "app",
          "--tuples-only",
          "--no-align",
          "--command",
          sql,
        ]).stdout.trim();
      const groups = inDb("show ssl_groups");

      if (groups !== POST_QUANTUM) {
        return `the cluster's database accepts the key exchanges "${groups}", and not the post-quantum one alone`;
      }

      // Signed-in connections only, here and above: PostgreSQL 18 lists one
      // that is still signing in, with no user and not yet marked as
      // encrypted.
      const held = inDb(
        "select count(*) filter (where s.ssl), count(*) from pg_stat_ssl s join pg_stat_activity a using (pid) where a.client_addr is not null and a.usename is not null",
      );
      const [encrypted, connections] = held.split("|").map(Number);

      if (!(connections >= 1 && encrypted === connections)) {
        return `the cluster's database holds ${connections} connections from other pods, and ${encrypted} of them are encrypted: it answered "${held}"`;
      }

      // Every pod replaced, the servers and then the database, and the
      // record asked for again: through the cluster's own proxy to the
      // Service, since the forward above was to a pod that is now gone.
      const replaced = [
        ["delete", "pod", "--selector", "app.kubernetes.io/component=api"],
        ["rollout", "status", `deployment/${slug}`, "--timeout=240s"],
        ["delete", "pod", `${slug}-postgres-0`],
        ["rollout", "status", `statefulset/${slug}-postgres`, "--timeout=240s"],
      ]
        .map((line) => ours(line))
        .find((result) => result.status !== 0);

      if (replaced !== undefined) return `${tail(replaced)}\n${state()}`;

      //
      // As somebody, where the project asks who is calling, which that
      // proxy cannot say: `serviceAsked`, in `rollout.mjs`, has the other
      // way, and what it opens to ask is shut again before this goes on.
      const service = serviceAsked({ cluster, slug, headers: somebody });
      const asked = () => service.read(`${TASKS}/${record.id}`);
      // Shut whatever came of it, a throw included: left open, the door
      // would let anything on the cluster reach the servers for the steps
      // that follow.
      const lost = await (async () => {
        try {
          return (await eventually(async () => (await asked()).stdout.includes(record.id), 60))
            ? undefined
            : (await asked()).said;
        } finally {
          await service.close();
        }
      })();

      if (lost !== undefined) return `with every pod replaced, the record was not there: ${lost}`;

      // And a deploy of what is already deployed changes nothing and says so.
      const second = deploy();

      if (second !== undefined) return `deployed a second time: ${tail(second)}\n${state()}`;

      const migrated = said(ours(["logs", `job/${slug}-migrate`]));

      return migrated.includes("Nothing to migrate.")
        ? true
        : `deployed a second time, the migrate Job did not find nothing to do: ${migrated}`;
    },
  );

  // The cluster is left running for these, and is removed with everything else.

  // The app, where the project has one: a second Deployment, of the second
  // image, and the only thing the project's files let reach the server. The
  // step above wrote a record and left it there, and this asks for the list
  // it is in the way a browser's request goes: to what serves the app, and
  // under `/api` across to the server (`frontAnswers`, in `rollout.mjs`,
  // says why from inside a pod). The step below then shows that the path it
  // crossed by is the only one: asked from outside, the server answers only
  // while a policy is added that lets that in.
  if (front) {
    await onCluster(
      "the app, on that cluster: two pods of its own image, and one of them, asked on its own port, sends the page and a list from the server across the project's network policy",
      async () => {
        const ours = (args) =>
          sh("docker", ["exec", cluster, "kubectl", "--namespace", PROJECT, ...args], {
            timeout: IN_CLUSTER,
          });
        const ready = ours([
          "get",
          `deployment/${PROJECT}-web`,
          "--output",
          "jsonpath={.status.readyReplicas}/{.spec.replicas}",
        ]).stdout.trim();
        const running = ours([
          "get",
          "pods",
          "--selector",
          "app.kubernetes.io/component=web",
          "--output",
          "jsonpath={.items[*].spec.containers[0].image}",
        ])
          .stdout.split(" ")
          .filter((name) => name !== "");

        if (ready !== "2/2") return `the app's deployment has ${ready} pods ready`;
        // Its own image, and not the server's started another way. Every
        // pod listed, and not two exactly: how many there are is what the
        // Deployment was just asked, and a pod on its way out is still
        // listed for a moment, and has run nothing else.
        if (
          running.length === 0 ||
          running.some((name) => !name.endsWith(`${PROJECT}-web:local`))
        ) {
          return `the pods that serve the app run "${running.join(", ")}", and not ${PROJECT}-web:local`;
        }

        const answers = await frontAnswers({ cluster, slug: PROJECT, headers: somebody });

        if (answers.kind !== "held") return told(answers);

        // And the page it sends is told the provider the servers were.
        return told(await pageShared());
      },
    );
  }

  await onCluster(
    "shut in, on that cluster: the servers answer from outside only while a policy lets that in, and the database answers the project's own migrations and not a stranger",
    async () => told(await shutIn({ cluster, slug: PROJECT, path: TASKS, headers: somebody })),
  );

  await onCluster(
    front
      ? "a second version, on that cluster: a field added, formation sync, both images built again, and the deploy lines run with both tags changed, while every request from outside is answered, what the app's pods send a browser naming the field, and then the app asked again"
      : single
        ? "a second version, on that cluster: a field added, formation sync writing both halves, the one image built again, and the deploy lines run with the tag changed, while every request from outside is answered, and then the page asked for through the Service"
        : "a second version, on that cluster: a field added, formation sync, the image built again, and the deploy lines run with the tag changed, while every request from outside is answered",
    async () => {
      const path = join(project, "schemas", "task.json");
      const schema = JSON.parse(readFileSync(path, "utf8"));
      const second = `${image}-second`;
      const appSecond = `${appImage}-second`;

      writeFileSync(
        path,
        `${JSON.stringify(
          {
            ...schema,
            properties: { ...schema.properties, reviewer: { type: "string", maxLength: 200 } },
          },
          null,
          2,
        )}\n`,
      );

      const synced = sh(process.execPath, [formation, "sync"], { cwd: project, shell: false });

      if (synced.status !== 0) return tail(synced);

      const migrations = readdirSync(join(project, "migrations")).filter((name) =>
        name.endsWith(".sql"),
      );

      if (migrations.length !== 2) {
        return `a new field left the project with ${migrations.length} migrations, not two: ${migrations.join(", ")}`;
      }

      // The one sync wrote the app's half as well, where there is one: a
      // second version of the server alone would be deployed beside an app
      // that knows nothing of the field, with nothing here to notice.
      if (
        (front || single) &&
        !readFileSync(join(web, "src", "resources", "tasks", "schema.ts"), "utf8").includes(
          "reviewer",
        )
      ) {
        return "a new field was not written into the app's half: web/src/resources/tasks/schema.ts does not name it";
      }

      putAway(["rmi", "--force", second]);

      const built = sh("docker", ["build", "--tag", second, "."], { cwd: project });

      if (built.status !== 0) return tail(built);

      if (front) {
        putAway(["rmi", "--force", appSecond]);

        const builtApp = sh("docker", ["build", "--tag", appSecond, "web"], { cwd: project });

        if (builtApp.status !== 0) return tail(builtApp);
      }

      return toldWithApp(
        await secondVersion({
          project,
          cluster,
          slug: PROJECT,
          image: second,
          // Only where the app is an image of its own: a release is then
          // both tags, and both images have to reach the cluster.
          ...(front ? { front: appSecond } : {}),
          work: clean,
          path: TASKS,
          headers: somebody,
          create: { title: "Review the rollout", reviewer: "Ada" },
          field: "reviewer",
        }),
      );
    },
  );

  await onCluster(
    front
      ? "going back, on that cluster: the first version of both images deployed again over the second, on the tables the second migrated, while every request from outside is answered, what the app's pods send a browser no longer naming the field, and then the app asked again"
      : "going back, on that cluster: the first version deployed again over the second, on the tables the second migrated, while every request from outside is answered",
    async () =>
      toldWithApp(
        await firstVersionAgain({
          cluster,
          slug: PROJECT,
          path: TASKS,
          headers: somebody,
          create: { title: "Go back a version", reviewer: "Grace" },
          field: "reviewer",
          table: "tasks",
          column: "reviewer",
          fronted: front,
        }),
      ),
  );

  await onCluster(
    "a machine emptied, on that cluster: both servers evicted, the second refused until the first is replaced, while every request from outside is answered",
    async () =>
      told(await emptiedOneAtATime({ cluster, slug: PROJECT, path: TASKS, headers: somebody })),
  );

  // What the step's name ends with where the project is told a provider
  // there: the three things that are then held of it and of no other.
  const PROVIDER_THERE = SIGN_IN.keys
    ? ", with which provider said in the project's own file for it, a record written with a token, and the same record refused to a request with none"
    : "";
  // And where the project goes by a certificate: which overlay it is that
  // is applied, what is in front of it, who a request is then taken to be
  // from, and the change of what is checked (`aws-stand-in.mjs` says which
  // part of that is the stand-in's and which the project's).
  const DOOR_THERE = SIGN_IN.behindDoor
    ? ", as the overlay with a way in, behind a stand-in for the load balancer that checks certificates (scripts/balancer-stand-in.mjs): a record written and read by somebody with a good certificate, who is the subject in it and not the name they write in the headers, nobody under an authority that is trusted and not listed, and no answer at all without a certificate or with another organisation's; then the check turned off and on again by the overlay's three lines, the first stood in for, with nobody taken for the name they write at any point"
    : "";

  await onAws(
    front
      ? `the overlay for AWS, on that cluster: both images under one registry's name, the app's under a tag of its own, a database that is refused under a name its certificate is not for, the way in held to leading to the app, and then the app asked again${PROVIDER_THERE}${DOOR_THERE}`
      : `the overlay for AWS, on that cluster: the image under a registry's name, and a database that is refused under a name its certificate is not for${PROVIDER_THERE}${DOOR_THERE}`,
    async () => {
      // Which provider the servers are told there, and who a request is
      // from behind the way in, where either is so (`toldOnAws`, in
      // `sign-ins.mjs`).
      const there = toldOnAws({ signIn: SIGN_IN, cluster, standIn, project });

      if (there.kind !== "told") return told(there);

      const walked = await toldWithApp(
        await awsOverlay({
          project,
          cluster,
          image,
          // Only where the app is an image of its own, as above.
          ...(front ? { front: appImage } : {}),
          slug: PROJECT,
          work: clean,
          create: { path: TASKS, body: JSON.parse(task) },
          // Whether an app is in front of the service, which is what the
          // overlay with a way in is held to: asked of the project, so that
          // a template that gains one has its way in held to leading there.
          fronted: front,
          ...there.given,
        }),
        there.given.headers,
      );

      // And under this overlay too, the page a pod that serves the app sends
      // names the provider the servers were told.
      return walked === true ? told(await pageShared()) : walked;
    },
  );

  putAway(["volume", "rm", "--force", providers]);

  await step(
    "terraform fmt, validate and test: the project's Terraform for AWS, against providers that make nothing",
    () => told(terraformChecks({ project, cache: providers })),
  );
}

tidy();

console.log(
  `\nclean room, Rust: ${steps.length} steps in ${((Date.now() - started) / 1000).toFixed(0)}s. ${KEEP ? `Kept in ${clean}.` : "Everything it made has been removed."}`,
);

// Last, where it is the line that is read: what this run is not evidence of.
if (unwalked.length > 0) {
  console.log(
    `NOT WALKED: ${unwalked.length} of the steps, each named above. This run is not evidence of them for a project created with --auth ${AUTH}.`,
  );
}
