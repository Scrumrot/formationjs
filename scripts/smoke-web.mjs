// Starts what serves a golden app's web half the way a deployment does after
// `npm run build` (`node dist/web-server.js`), and asks it over real HTTP.
// The project's own tests run the same code in process, against an app they
// made up. This is the check of what only the built thing can get wrong: that
// the bundle starts, finds what `vite build` left beside it, serves that page
// and the script the page names, tells the app what its settings say, and
// hands /api to wherever it was told the service is.
//
// The service is not started. Something stands where it would be and says
// what it was asked, which is all this half's part in a request is.
// `smoke-app.mjs` is the check of the service itself.
//
//   node scripts/smoke-web.mjs <directory>      (after building the app there)
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = process.argv[2] ?? "examples/golden-app-fullstack";
const app = resolve(root, directory);

const config = JSON.parse(readFileSync(join(app, "formation.config.json"), "utf8"));
const auth = config.server.auth ?? "none";
// Only one way of asking who is calling has the app sign anybody in
// somewhere: a provider it has to be told of. An app behind a proxy that
// checks certificates is told nothing, like one nobody signs in to.
const identified = auth === "oidc";

/**
 * The headers a proxy in front might write, and what it might say in them:
 * whose certificate a request came with, and who issued it. A service that
 * goes by a certificate reads both.
 */
const FROM_A_PROXY = {
  "x-smoke-client-subject": "CN=SMOKE.TEST.A.1234567890,OU=Smoke,C=US",
  "x-smoke-client-issuer": "CN=Smoke Authority,OU=Smoke,C=US",
};

/** What an app that signs somebody in sends with each request. No token: it only has to arrive. */
const A_TOKEN = { authorization: "Bearer smoke.not-a.token" };

/** A header nobody named: not the project, not a setting. It has to stop at the front. */
const UNNAMED = { "x-smoke-nobody-named": "1" };

const ISSUER = "https://sso.smoke.test/realms/app";

// The front hands the service a header only when the header is on its list,
// and what says who is calling is on the list by how the project asks: a
// token where it checks tokens, the headers its settings name where it goes
// by a certificate, and neither where it asks nobody. So each kind of
// project is told what its deployment would tell it, and is held to handing
// on its own way of saying who is calling and not the others'. Before the
// list, every project handed on all of these, and this asked only that the
// proxy's two arrived.
//
// No `default` and no fallback: a way of asking that is not here is one this
// has not been taught, and has to stop the run and not pass as open.
const BY_AUTH = {
  none: { told: {}, arrives: {} },
  oidc: { told: { OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: "smoke" }, arrives: A_TOKEN },
  "client-certificate": {
    // The names the service would be told, which the front reads from the
    // same settings: in a deployment both are handed the one ConfigMap.
    told: {
      CLIENT_CERT_SUBJECT_HEADER: "x-smoke-client-subject",
      CLIENT_CERT_ISSUER_HEADER: "x-smoke-client-issuer",
    },
    arrives: FROM_A_PROXY,
  },
};
const way = BY_AUTH[auth];

/** A port nothing is listening on, found by asking the system for one. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();

    probe.once("error", reject);
    // Asked of this machine's own address, which is where the server will be.
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();

      probe.close(() => resolve(port));
    });
  });

const expect = (condition, message) => {
  if (!condition) throw new Error(`smoke check failed: ${message}`);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (url, attempts) => {
  const answered = await fetch(url).then(
    (response) => response.ok,
    () => false,
  );

  if (answered) return;
  if (attempts === 0) throw new Error(`nothing answered at ${url}`);
  await sleep(250);
  await waitFor(url, attempts - 1);
};

/** Where the service would be: says what it was asked. */
const standIn = () =>
  new Promise((resolve) => {
    const server = createHttpServer((request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({ method: request.method, url: request.url, headers: request.headers }),
      );
    });

    server.listen(0, "127.0.0.1", () => {
      resolve({
        at: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((closed) => server.close(closed)),
      });
    });
  });

expect(way !== undefined, `${directory} asks who is calling by ${auth}, which this does not know`);
expect(
  existsSync(join(app, "dist", "web-server.js")),
  `${directory} has no dist/web-server.js: build it first`,
);

const service = await standIn();
const port = await freePort();
const base = `http://127.0.0.1:${port}`;

// Whatever the shell this is run from says of which headers to hand on is
// not this run's: emptied, which the front reads as unset, so that what
// arrives below is what the project hands on and not what a desk added.
const settings = {
  API_FORWARD_HEADERS: "",
  CLIENT_CERT_SUBJECT_HEADER: "",
  CLIENT_CERT_ISSUER_HEADER: "",
  CLIENT_CERT_VERIFIED_HEADER: "",
  ...way.told,
};
const front = spawn(process.execPath, ["dist/web-server.js"], {
  // From the project's own folder: the built app is found from where the
  // process is started, as the image starts it.
  cwd: app,
  // On this machine alone: left to itself it listens on every address the
  // machine has, which is right in a container and not at a desk.
  env: {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    API_URL: service.at,
    ...settings,
  },
  stdio: ["ignore", "inherit", "inherit"],
});

try {
  await waitFor(`${base}/health`, 40);

  const visit = await fetch(`${base}/tasks`, { headers: { accept: "text/html" } });
  const page = await visit.text();
  const policy = visit.headers.get("content-security-policy") ?? "";
  const nonce = /name="csp-nonce" content="([^"]+)"/.exec(page)?.[1];
  const script = /<script[^>]+src="([^"]+)"/.exec(page)?.[1];

  expect(visit.status === 200, `a visit to a page of the app was answered ${visit.status}`);
  expect(nonce !== undefined, "the page was not told what its styles must carry");
  expect(policy.includes(`'nonce-${nonce}'`), "the page's policy does not name the page's number");
  expect(!policy.includes("unsafe"), "the page's policy lets something unsafe through");
  expect(script !== undefined, "the page names no script");

  // The page as the build wrote it is what is served: the script it names is
  // there, is a script, and may be kept by a browser for good.
  const loaded = await fetch(`${base}${script}`);

  expect(loaded.status === 200, `the script the page names was answered ${loaded.status}`);
  expect(
    (loaded.headers.get("content-type") ?? "").startsWith("text/javascript"),
    "the script the page names was not sent as a script",
  );
  expect(
    (loaded.headers.get("cache-control") ?? "").includes("immutable"),
    "a file named after its contents is not kept",
  );
  expect((await loaded.text()).length > 1000, "the script the page names is all but empty");

  const gone = await fetch(`${base}/assets/no-such-script.js`);

  expect(gone.status === 404, `a script that is not there was answered ${gone.status}`);

  // What signing in needs, told to the app by the process that serves it and
  // let through by the page's policy: both from the settings above, neither
  // from the build.
  if (identified) {
    expect(
      page.includes(`<meta name="oidc-issuer" content="${ISSUER}" />`),
      "the app was not told where to sign in",
    );
    expect(page.includes('<meta name="oidc-client-id" content="smoke" />'), "nor as what");
    expect(
      policy.includes(`connect-src 'self' ${new URL(ISSUER).origin}`),
      "the page may not speak to the provider it is told to sign in at",
    );
  } else {
    expect(!page.includes("oidc-"), "an app nobody signs in to was told about signing in");
  }

  const sent = { "content-type": "application/json", ...FROM_A_PROXY, ...A_TOKEN, ...UNNAMED };
  const passed = await fetch(`${base}/api/tasks?limit=2`, {
    method: "POST",
    body: "{}",
    headers: sent,
  });
  const reached = await passed.json();
  // What says what the body is goes on from every project.
  const arrives = { "content-type": "application/json", ...way.arrives };

  // What the project's way of asking goes by reaches the service as it was
  // written. A service that goes by a certificate is told whose it was this
  // way and no other, with the app's front in between.
  Object.entries(arrives).forEach(([name, value]) =>
    expect(
      reached.headers?.[name] === value,
      `${name}, which a project that asks by ${auth} hands on, reached the service as ${reached.headers?.[name]}`,
    ),
  );
  // And nothing else that was sent does: not another way's word for who is
  // calling, and not a header nobody named.
  Object.keys(sent)
    .filter((name) => !(name in arrives))
    .forEach((name) =>
      expect(
        reached.headers?.[name] === undefined,
        `${name}, which nothing told the front of, reached the service as ${reached.headers?.[name]}`,
      ),
    );

  expect(
    reached.method === "POST" && reached.url === "/tasks?limit=2",
    `a request under /api reached the service as ${reached.method} ${reached.url}`,
  );

  // A write that a browser says a page of another site had it send, with
  // everything on it that says who is calling: answered by the front, and
  // the service is never asked. What stands where the service would be
  // answers whatever reaches it with 200, so a 403 that names the rule is
  // the front's own, as built. So is the same from a sibling of this site.
  const elsewhere = await fetch(`${base}/api/tasks`, {
    method: "POST",
    body: "{}",
    headers: {
      ...sent,
      "content-type": "text/plain;charset=UTF-8",
      origin: "https://elsewhere.example",
      "sec-fetch-site": "cross-site",
    },
  });
  const refusal = await elsewhere.json().catch(() => ({}));
  const sibling = await fetch(`${base}/api/tasks`, {
    method: "POST",
    body: "{}",
    headers: { ...sent, "sec-fetch-site": "same-site" },
  });

  expect(
    elsewhere.status === 403 && refusal.error === "cross_site",
    `a write a browser says is from another site was answered ${elsewhere.status} (${JSON.stringify(refusal).slice(0, 200)}), and not refused by the front`,
  );
  expect(
    elsewhere.headers.get("x-content-type-options") === "nosniff",
    "the front's refusal of a write from another site came without its fixed headers",
  );
  expect(
    sibling.status === 403,
    `a write a browser says is from a sibling of this site was answered ${sibling.status}`,
  );

  // The service gone: the app still loads, and says of each request that the
  // service did not answer.
  await service.close();

  const unanswered = await fetch(`${base}/api/tasks`);

  expect(unanswered.status === 502, `with no service, /api was answered ${unanswered.status}`);
  expect((await fetch(`${base}/`)).status === 200, "with no service, the app did not load");

  console.log(
    `\n${directory}: its built front starts, serves the app under a policy with nothing unsafe in it, and hands /api to the service with the headers it was told of and no other${identified ? ", telling the app where to sign in" : ""}`,
  );
} finally {
  front.kill();
  await service.close().catch(() => undefined);
}
