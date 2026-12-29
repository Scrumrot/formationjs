import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

// `npm run dev`: the service and the web app, side by side, in one terminal,
// and somebody to be.
//
// The service asks who is calling, and goes by what a proxy in front of it
// says of the caller's certificate. On your own machine there is neither, so
// the web app's development server says it in the proxy's place
// (`vite.config.ts`), and this tells both halves the same things:
//
//   CLIENT_CERT_SUBJECT_HEADER   the header that is written and read. Yours
//                                if the terminal this is run from sets one.
//   DEV_CLIENT_SUBJECT           who you are: a certificate's subject, made
//                                up. Set it to be somebody else.
//   CLIENT_CERT_ISSUER_HEADER    the header the certificate's issuer is
//                                written and read in. Yours if the terminal
//                                sets one.
//   DEV_CLIENT_ISSUER            who issued your certificate: an authority,
//                                made up like the subject.
//   CLIENT_CERT_ISSUERS          the issuers whose certificates sign people
//                                in, as a JSON list. Unless you set it, the
//                                one above and no other. Set
//                                `DEV_CLIENT_ISSUER` alone and you are let
//                                in under that name. Set this one to a list
//                                yours is not on, to see what somebody with
//                                a certificate from the wrong authority is
//                                shown: the same as nobody.
//   CLIENT_CERT_ROLES            who has which roles. Unless you set it, the
//                                subject above is given every role
//                                formation.config.json names, so that the
//                                whole app can be seen. Set it to see what
//                                somebody with fewer is shown.
//
// Nothing is checked, which is what makes this useful here and unfit for
// anything else: whoever can reach the service on this machine while it runs
// is whoever they say they are. To see what somebody with no certificate is
// shown, be `DEV_CLIENT_SUBJECT=nobody`.
//
// Each of the two is a script of its own (`dev:api`, `dev:web`). The app
// can be run alone. So can the service, in a terminal that sets what it reads
// of the settings above: without `CLIENT_CERT_SUBJECT_HEADER` it does not
// start, and says so. This only starts both and stops both: when either ends,
// the other is no use by itself, so it is stopped and this ends with the same
// code.
//
// Through a shell, because `npm` is a script and not a program on Windows.
// Ctrl-C reaches both without help: a terminal sends it to everything that was
// started from it.

// formation.config.json is beside this package's `package.json`, or one folder
// up where the web app is a folder of a larger project and the config is that
// project's. The package's own first, so that one further up is never read
// over it, and where neither is there, so that what fails names the usual
// place.
const here = new URL("../formation.config.json", import.meta.url);
const above = new URL("../../formation.config.json", import.meta.url);

// Without the mark some editors begin a file with (U+FEFF). formation takes
// it off the same file, and `JSON.parse` refuses it: left on, a config saved
// from such an editor would generate, and `npm run dev` would stop here.
const config = JSON.parse(
  readFileSync(existsSync(here) || !existsSync(above) ? here : above, "utf8").replace(
    /^\uFEFF/,
    "",
  ),
);

/** Every role the project's rules name, each once: who may ask, and who may make a move. */
const roles = [
  ...new Set(
    config.resources.flatMap((resource) =>
      [...Object.values(resource.access ?? {}), ...Object.values(resource.moves ?? {})]
        .filter(Array.isArray)
        .flat(),
    ),
  ),
];

const said =
  process.env.DEV_CLIENT_SUBJECT || "CN=DEVELOPER.A.0000000000,OU=Development,O=This Machine,C=US";
// A word and not an empty setting: not every shell can set one to nothing.
const subject = said === "nobody" ? "" : said;

// The service is told whose certificates count here as it is where it is
// deployed, so that what runs on this machine is the check and not the
// arrangement without one.
const issuer = process.env.DEV_CLIENT_ISSUER || "CN=Development Authority,O=This Machine,C=US";

const env = {
  ...process.env,
  CLIENT_CERT_SUBJECT_HEADER: process.env.CLIENT_CERT_SUBJECT_HEADER || "x-dev-client-subject",
  DEV_CLIENT_SUBJECT: subject,
  CLIENT_CERT_ISSUER_HEADER: process.env.CLIENT_CERT_ISSUER_HEADER || "x-dev-client-issuer",
  DEV_CLIENT_ISSUER: issuer,
  CLIENT_CERT_ISSUERS: process.env.CLIENT_CERT_ISSUERS || JSON.stringify([issuer]),
  CLIENT_CERT_ROLES:
    process.env.CLIENT_CERT_ROLES || JSON.stringify(subject === "" ? {} : { [subject]: roles }),
};

const running = ["dev:api", "dev:web"].map((script) =>
  spawn("npm", ["run", script], { stdio: "inherit", shell: true, env }),
);

// Stopping a script is stopping everything it started. What is started here
// is a shell, which starts npm, which starts a shell of its own for the
// script, and what the script runs is under that: the server is the last of
// four or five. A process that is ended takes nothing it started with it. So
// ending the first of them leaves the server running, on its port, and on
// Windows holding its own program's file, where that is one a build has to
// write again.
//
// Windows has a command that ends a process and everything under it, and
// there a script is stopped with that. Elsewhere there is none: the first
// shell is signalled, and what is under it may go on running, to be ended by
// hand, by its name. That is when one script has ended by itself, and at no
// other time: Ctrl-C reaches every one of them, on any system.
const stopped = (child) =>
  process.platform === "win32"
    ? spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" })
    : child.kill();

// Only what is still running: the number of one that has ended may be
// another program's by now.
const stop = () =>
  running.filter((child) => child.exitCode === null && child.signalCode === null).forEach(stopped);

running.forEach((child) =>
  child.on("exit", (code) => {
    stop();
    process.exit(code ?? 0);
  }),
);

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
