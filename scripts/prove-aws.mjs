// A created project's AWS deployment, applied for real: the one check of it
// that CI cannot make, because it needs an AWS account and makes things that
// cost money. It is run by a person who is signed in, when the Terraform or
// the overlay for AWS changes.
//
//   node scripts/prove-aws.mjs             all of it: up, deploy, check, door, down
//   node scripts/prove-aws.mjs up          create a project and apply its Terraform
//   node scripts/prove-aws.mjs deploy      push its image and deploy it
//   node scripts/prove-aws.mjs check       ask the cluster, the service and the database
//   node scripts/prove-aws.mjs door        give it a way in that checks callers' certificates
//   node scripts/prove-aws.mjs down        destroy everything, and say what is left
//
//   --dir <folder>     where the project and the state are kept between stages
//                      (default: formation-prove-aws in the temp folder)
//   --template <id>    what is created and proven: `rust-service` (default), a
//                      service alone, or `fullstack`, an app with a service
//                      behind it. Said once, with `up`, and kept in --dir.
//                      Not `rust-fullstack`: see below
//   --region <name>    the AWS region. A project has no default of its own,
//                      so one is always said to it: this, or us-east-1,
//                      which is where it has been applied. Said once, with
//                      `up`, and kept in the project's terraform.tfvars
//   --from <range>     who may reach the cluster's API server and the way
//                      in, as an IPv4 range. A project has no default for
//                      this either. Left out, it is this machine's own
//                      address as AWS sees it (asked of
//                      https://checkip.amazonaws.com), with /32 after it:
//                      everything here is asked from this machine. Where
//                      that address changes during a run (some VPNs), name
//                      the range it changes within
//
// It needs `terraform`, `aws` (signed in: AWS_PROFILE is honoured), `kubectl`,
// `docker` and `cargo` on the path, and a build of this repository. For an
// app, `pnpm` and `npm` as well: nothing here is published yet, so the
// packages its image installs are packed on the way (see `imageSource`, and
// `scripts/local-packages.mjs` for the same done to a project you keep). The
// `door` stage needs `openssl` as well, to make the certificates it tries the
// way in with.
//
// Terraform does not read the credentials of a profile that assumes a role
// from one signed in with `aws login` (found with the AWS provider 6.74: "failed
// to load assume role"). Signed in that way, hand it the credentials themselves
// and no profile:
//
//   eval "$(aws configure export-credentials --profile <name> --format env)"
//   unset AWS_PROFILE
//
// Whoever runs it has to be allowed `iam:PassRole` for the project's two roles,
// the cluster's and the machines'. AWS lists `eks.amazonaws.com` and
// `ec2.amazonaws.com` as who a role is handed to when a cluster is created. A
// role allowed the first alone made everything but the cluster, and was
// refused for the machines' role nine minutes in.
//
// And, since the database's password came to be AWS's to keep, what that
// takes: a third role handed on (the one the pods read the password as, to
// `pods.eks.amazonaws.com`), an add-on installed in the cluster, a service
// account tied to that role, and a secret made in Secrets Manager on the
// caller's behalf. A created project's README lists the calls. All of it was
// first run on 10 December 2026, in us-east-1, with `--template rust-service`:
// the apply, and the lines below that were changed with it. Every check
// held.
//
// And, since a project came to make a key of its own, the calls to KMS that
// make one, read it back, hand it to the services that use it and ask for
// it to be deleted. A created project's README lists them. The run of 10
// December 2026 was made by a role held to the three policies in
// docs/deploy-role.md, and AWS refused none of the 2,070 calls it made.
//
// And, since the containers' output came to be kept, a fourth role handed on
// (the one Fluent Bit writes as, to `pods.eks.amazonaws.com`, tied to the
// add-on's service account by the add-on itself, which is presumably what
// making that association by hand takes, and is not checked), a second
// add-on, and three more log groups. Run on 10 December 2026 as well, where
// the containers' output arrived in its group.
//
// What it costs: a cluster, a NAT gateway, a small database and a machine or
// two, by the hour, for as long as it is up. Run with no stage, it takes
// everything down again whatever happened on the way. Run in stages, `down`
// is yours to remember.
//
// What it does, in the project's own words wherever it has them: the lines
// here are the ones at the top of the project's
// deploy/kubernetes/aws/kustomization.yaml.
//
// - `terraform apply`, from the project as it was created, told the two
//   things it has no default for: where, and who may reach its cluster
// - a second `terraform plan` finds nothing to do
// - AWS says the database is protected from deletion, has no public address
//   and is encrypted
// - AWS says what it is encrypted with: that the project's key is the
//   account's own, is on and is rotated, and that the database, the
//   cluster, the registry and each log group name that key as theirs. First
//   run on 10 December 2026
// - AWS says what is recorded is being recorded: the cluster's control
//   plane, the network's connections, the database's log, each kept a year
//   in a group Terraform made, and later the load balancer's requests
// - the image is built, pushed and deployed, and two servers become ready
// - no machine of the cluster has an address the internet can reach
// - a record is written through the Service and read back, and is still
//   there when every pod has been replaced
// - the database says what it accepts (TLS 1.3, the post-quantum key exchange
//   alone), turns away a client that offers a classical one, and counts every
//   connection it holds from the cluster as encrypted
// - the TypeScript template's own database code, run in a pod, connects to
//   the same database with the same URL and names the key exchange
// - the way in (`door`). The project becomes the one `--auth
//   client-certificate` creates, with what Terraform knows carried over, and
//   is given a domain and a certificate: Terraform makes the load balancer,
//   and a second plan finds nothing to do. Released behind a load balancer
//   that checks no certificates, the new servers do not start, and say why.
//   Then the authorities callers' certificates are signed by are named, and
//   the servers start. A caller with no certificate, one the authority took
//   back, one past its date and one signed by an authority nobody named are
//   each refused while the connection is made. A caller with a good one is
//   told by `/whoami` who they are, whatever they claim in the header the
//   load balancer writes, and is named in the record of a change they make.
//   TLS 1.2 is accepted and 1.1 is not, nothing answers on port 80, a client
//   offering the post-quantum key exchange alone is given it, and a pod that
//   is not the project's cannot reach a server to tell it who is calling
// - with `--template fullstack`, the same of an app. Its second tier of pods
//   serves the app and hands `/api` on to the service, and the load balancer
//   sends to that tier and not to the service. So the app's page is asked
//   for as well, a caller reaches the service behind `/api`, and a pod that
//   is not the project's can reach neither tier. The service there is the
//   TypeScript one, and says itself which key exchange its connection to the
//   database was made with
// - the check of certificates taken off again, by Terraform alone: before
//   the overlay is applied, with the servers that believe the header still
//   running, a caller with no certificate who writes the header is answered
//   by no server
// - taken down the way the project's README says: declared disposable,
//   applied, destroyed. Where that apply does not finish, because the one
//   that made the stack never did, only what refuses to be destroyed is
//   declared disposable, and the rest is destroyed all the same. Then AWS is
//   asked what still carries the project's tag. One thing is expected to:
//   the project's key, which KMS does not delete for seven days at the
//   least, and which is told apart from anything else that was left
//
// The certificates the way in is tried with are made for the run and are
// nobody's: an authority of its own, a certificate for a name that is never
// looked up (the load balancer is called by its address, under that name),
// and callers. Their keys are in --dir, and go when it does. The one for the
// name is handed to AWS Certificate Manager, which Terraform does not know
// of, so `down` deletes it there itself. What the stage does not show: a
// certificate AWS issues and a name pointed by it (`zone_id`), a real
// authority's lists at their real size, the FIPS policy, and GovCloud.
//
// It keeps its hands off the machine's own settings: the cluster's
// credentials go in a kubeconfig of its own in --dir, and it logs Docker out
// of the registry when it is done.
//
// It does not prove a project whose app is in a package of its own (`web/`:
// the `rust-fullstack` template), and stops before anything is made when it
// is asked to. Such a project is two images, the service's and one built
// from `web/Dockerfile`, pushed to the one registry under two tags.
// Everything here that builds, pushes and releases does it for one image,
// and an app's pods are taken to run the service's image, started another
// way. Teaching it the second is not hard to write and cannot be tried
// without an account, and what is written here and never run is worth less
// than nothing: it reads as a proof. So it says so, and
// `scripts/clean-room-rust.mjs --template rust-fullstack` walks that project
// as far as it goes with no account.
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { copyToBuildFrom } from "./local-packages.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const STAGES = ["up", "deploy", "check", "door", "down"];
const POST_QUANTUM = "X25519MLKEM768";
const MINUTE = 60 * 1000;
// The name the way in answers to. It is `example.com`'s, which is nobody's:
// nothing looks it up, and the load balancer is called by its own address
// with this as the name asked for.
const DOOR_DOMAIN = "proof.example.com";
// The release that signs callers in. The registry keeps a tag as it was first
// pushed, and the project's first release has the tag it was created with.
const DOOR_TAG = "0.2.0";
/** The header the load balancer names a caller's certificate in, and the one a caller may try to. */
const SUBJECT_HEADER = "X-Amzn-Mtls-Clientcert-Subject";
/** The header it names the certificate's issuer in. */
const ISSUER_HEADER = "X-Amzn-Mtls-Clientcert-Issuer";
// The authority this proof makes (`/C=US/O=Formation Proof/CN=Formation Proof
// Authority`), as AWS documents the load balancer writing an issuer: its
// name in RFC 2253 form, most specific part first. That is the documentation,
// and it is how the load balancer wrote it on 10 December 2026, in
// us-east-1. If the load balancer spells it another way,
// the caller with a good certificate is taken for nobody below, and the
// service's log has the name as the load balancer wrote it: put that here.
const PROOF_ISSUER = "CN=Formation Proof Authority,O=Formation Proof,C=US";
// An issuer the service is told of beside that one, which signs nothing: no
// certificate here or anywhere comes from it. It is listed so that a caller
// can claim it. A caller who writes an issuer that is not on the list is
// turned away by the service, whatever the load balancer did with the
// header, and that proves nothing about the load balancer. One who writes
// this is let in under it by a load balancer that hands a caller's header
// on, and that is the thing to be seen not to happen.
//
// The issuer's header and the list were first applied on 10 December 2026.
// A caller who wrote this in the header then was let in under their
// certificate's own issuer, and not under this one.
const CLAIMED_ISSUER = "CN=Formation Claimed Authority,O=Formation Proof,C=US";
const PROOF_ISSUERS = [PROOF_ISSUER, CLAIMED_ISSUER];
const CALLER = "CN=TESTER.ONE.1234567890";
const SOMEBODY_ELSE = "CN=SOMEBODY.ELSE.9999999999";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: "string" },
    from: { type: "string" },
    region: { type: "string" },
    template: { type: "string" },
  },
});
/** What this can create and prove: a service alone, and an app with a service behind it. */
const TEMPLATES = ["rust-service", "fullstack"];
const unknown = positionals.filter((stage) => !STAGES.includes(stage));

if (unknown.length > 0) {
  console.error(`There is no stage "${unknown[0]}". There are: ${STAGES.join(", ")}.`);
  process.exit(2);
}

/**
 * The one sentence for a project this cannot prove yet (the top of this file
 * says why it stops and is not taught): one whose app is in a package of its
 * own, which is a second image.
 */
const TWO_IMAGES =
  "A project whose app is in a package of its own (web/, as --template rust-fullstack makes) is not proven here yet: it is two images, the service's and one built from web/Dockerfile, and every stage here builds, pushes and releases one. Nothing was made or changed. scripts/clean-room-rust.mjs --template rust-fullstack walks such a project as far as it goes with no AWS account.";

// By name, before the list of templates below is asked: it is a template
// formation has, and "there is no such template" would be the wrong sentence.
if (values.template === "rust-fullstack") {
  console.error(TWO_IMAGES);
  process.exit(2);
}

// Refused before anything is written, the folder a run keeps its things in included.
if (values.template !== undefined && !TEMPLATES.includes(values.template)) {
  console.error(
    `There is no template "${values.template}" here. There are: ${TEMPLATES.join(", ")}.`,
  );
  process.exit(2);
}

const whole = positionals.length === 0;
const asked = whole ? STAGES : STAGES.filter((stage) => positionals.includes(stage));
const work = values.dir ?? join(tmpdir(), "formation-prove-aws");
const nameFile = join(work, "name.txt");

// And by what is in the folder, for a project put there by hand: no stage of
// this makes one. Known by the file that serves the app, where such a project
// keeps it, and asked before the folder is made or written to.
if (
  existsSync(nameFile) &&
  existsSync(join(work, readFileSync(nameFile, "utf8").trim(), "web", "src", "web-server.ts"))
) {
  console.error(TWO_IMAGES);
  process.exit(2);
}

mkdirSync(work, { recursive: true });

// A name of this run's own, so that nothing here can be taken for, or collide
// with, anything the account already holds. Kept, so that a later stage finds
// what an earlier one made.
const name = existsSync(nameFile)
  ? readFileSync(nameFile, "utf8").trim()
  : `formation-proof-${Date.now().toString(36).slice(-6)}`;

writeFileSync(nameFile, `${name}\n`);

// Which template the stack in this folder was made from, kept for the same
// reason as the name: a later stage asks about what an earlier one made, and
// asked about the other template it would look for pods that are not there.
//
// A folder with a project in it and no word of its template is from before
// the word was kept, and holds a service alone: taken for an app's, every
// stage would ask it for a tier it does not have, and say so in the file.
// A file with nothing in it, cut short as it was written, says nothing.
const templateFile = join(work, "template.txt");
const noted = existsSync(templateFile) ? readFileSync(templateFile, "utf8").trim() : "";
const made =
  noted !== ""
    ? noted
    : existsSync(join(work, name)) || existsSync(join(work, `${name}-open`))
      ? "rust-service"
      : undefined;
const template = values.template ?? made ?? "rust-service";

if (!TEMPLATES.includes(template)) {
  console.error(
    `${templateFile} says the stack there was made from "${template}", which is no template of these: ${TEMPLATES.join(", ")}. Say which with --template.`,
  );
  process.exit(2);
}

if (made !== undefined && made !== template) {
  // `down` run as a stage leaves the folder, so "take it down" is not
  // enough to say: the folder goes on saying what was made in it.
  console.error(
    `${work} holds a project made from --template ${made}, and this asks for ${template}. Name another --dir. Or, once that stack is down (the down stage), delete the folder.`,
  );
  process.exit(2);
}

writeFileSync(templateFile, `${template}\n`);

/**
 * An app has a second tier in front of the service: pods that serve the app
 * and hand everything under /api on to it. The load balancer sends to that
 * tier, and the service lets in nothing else.
 */
const fronted = template === "fullstack";
const frontName = `${name}-web`;
/** Every Deployment a release has to bring up. */
const deployments = fronted ? [name, frontName] : [name];
/** A path of the service's, as a caller from outside asks for it: behind /api where an app is in front. */
const outside = (path) => (fronted ? `/api${path}` : path);
/** The app's page, by the one thing in it that is there before any script runs. */
const isThePage = (answer) => answer?.status === 200 && answer.body.includes('<div id="root">');

const project = join(work, name);
const terraformDir = join(project, "deploy", "terraform", "aws");
const overlayDir = join(project, "deploy", "kubernetes", "aws");
const doorOverlayDir = join(project, "deploy", "kubernetes", "aws-door");
/** The certificates the way in is tried with, and the project it is tried on before it takes the other's place. */
const doorDir = join(work, "door");
/** The project as it was before the way in: the one that asks nobody who they are. */
const openProject = join(work, `${name}-open`);
const certificateFile = join(doorDir, "certificate-arn.txt");
const env = { ...process.env, KUBECONFIG: join(work, "kubeconfig"), TF_IN_AUTOMATION: "1" };

/** Runs a command to its end. `live` shows what it prints as it prints it, and keeps none of it. */
const sh = (command, args, options = {}) => {
  const ran = spawnSync(command, args, {
    cwd: options.cwd ?? project,
    env: options.env ?? env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: options.timeout ?? 15 * MINUTE,
    // Asked to stop, and not ended at once as the journeys' commands are:
    // Terraform then finishes what it is making and writes it down. Ended, it
    // leaves what somebody is billed for on no record of its own.
    killSignal: "SIGTERM",
    input: options.input,
    stdio: options.live === true ? "inherit" : "pipe",
  });

  return {
    ok: ran.status === 0,
    stdout: (ran.stdout ?? "").trim(),
    said: `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error === undefined ? "" : String(ran.error)}`.trim(),
  };
};
/** Waits where it stands. Everything here is done in turn, so nothing else is held up. */
const pause = (milliseconds) => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
};
const terraform = (args, options) => sh("terraform", args, { cwd: terraformDir, ...options });
const kubectl = (args, options) => sh("kubectl", args, options);
const output = (key) => terraform(["output", "-raw", key]).stdout;
const captured = (text, pattern) => pattern.exec(text)?.[1] ?? "";
const variablesFile = join(terraformDir, "terraform.tfvars");
/**
 * What the project's terraform.tfvars already says a variable is, as it is
 * written there, or nothing. A later stage is another run of this script,
 * and what an earlier one told the project is kept nowhere else.
 */
const kept = (variable) =>
  captured(
    existsSync(variablesFile) ? readFileSync(variablesFile, "utf8") : "",
    new RegExp(`^${variable}\\s*=\\s*(.+)$`, "m"),
  );
/** This machine's address as AWS sees it, or nothing where AWS did not say. */
const ownAddress = () =>
  captured(
    sh(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        'console.log((await (await fetch("https://checkip.amazonaws.com", { signal: AbortSignal.timeout(20000) })).text()).trim())',
      ],
      { cwd: work },
    ).stdout,
    /^(\d+\.\d+\.\d+\.\d+)$/,
  );
/**
 * Who may reach the cluster's API server and the way in, as Terraform reads
 * a list: what was asked for, or what an earlier stage said, or this
 * machine alone. Empty where none of those gave an answer, which the
 * project's own Terraform then refuses by name.
 */
const callers = () => {
  if (values.from !== undefined) return JSON.stringify([values.from]);
  if (kept("api_access_cidrs") !== "") return kept("api_access_cidrs");

  const address = ownAddress();

  return address === "" ? "[]" : JSON.stringify([`${address}/32`]);
};
/**
 * The project's terraform.tfvars: where, who may reach the cluster, and
 * whether it may be destroyed. A project has no default for the first two,
 * so both are always said.
 */
const variables = (disposable) =>
  [
    `region = ${values.region === undefined ? kept("region") || '"us-east-1"' : JSON.stringify(values.region)}`,
    `api_access_cidrs = ${callers()}`,
    ...(disposable ? ["disposable = true"] : []),
    "",
  ].join("\n");
const lastLines = (text, count = 15) => text.split("\n").slice(-count).join("\n");
/**
 * What refuses to be destroyed until it is told it may, and what a destroy
 * would otherwise leave behind: everything `disposable` is read by. The
 * database, the registry and the load balancer refuse. The bucket the load
 * balancer's logs are in refuses while anything is in it. The log groups do
 * not refuse: Terraform lets go of them and leaves them in the account,
 * charged for and in the way of the next stack of the same name. They are
 * named for a stack that was never whole, where they are all that has to
 * change before a destroy.
 *
 * The key neither refuses nor is left for good. It is named because the
 * days KMS waits before deleting it are read from what was last applied:
 * declared disposable, it is gone in seven and not thirty.
 */
const HELD = [
  "aws_kms_key.this[0]",
  "aws_db_instance.this",
  "aws_ecr_repository.this",
  "aws_lb.door[0]",
  "aws_s3_bucket.door_logs[0]",
  "aws_cloudwatch_log_group.cluster",
  "aws_cloudwatch_log_group.network",
  'aws_cloudwatch_log_group.database["postgresql"]',
  'aws_cloudwatch_log_group.database["upgrade"]',
];

// ---- What was found --------------------------------------------------------------------

const findings = [];
const started = Date.now();
const elapsed = () => `${((Date.now() - started) / MINUTE).toFixed(1)} min`;

/** Records one thing checked. `problem` is undefined when it held, and says what was found when not. */
const found = (title, problem) => {
  findings.push({ title, problem });
  console.log(
    `  ${problem === undefined ? "ok      " : "FAILED  "}${title}  (${elapsed()})${problem === undefined ? "" : `\n${lastLines(problem)}`}`,
  );

  return problem === undefined;
};
/** A command that has to succeed for the next one to mean anything. */
const needs = (title, result) => found(title, result.ok ? undefined : result.said);

/**
 * What is wrong with the delivery of the network's flow log, or nothing
 * once it is seen to be written.
 *
 * A flow log is ACTIVE from the moment it is made, whether or not the role
 * it writes as may write: that word is about the flow log and not about its
 * records. The project's role is narrower than AWS's own example (it may
 * write to the one group and make no other), so that it can write is the
 * thing to see, and what shows it is a stream in the group. Records are
 * gathered for up to ten minutes before they are sent, so this asks until
 * `until`, and stops early where AWS says a delivery failed.
 */
const undelivered = (region, until) => {
  const delivery = sh("aws", [
    "ec2",
    "describe-flow-logs",
    "--region",
    region,
    "--filter",
    `Name=log-group-name,Values=/aws/vpc-flow-log/${name}`,
    "--query",
    "FlowLogs[].[DeliverLogsStatus,DeliverLogsErrorMessage]",
    "--output",
    "text",
  ]);
  const streams = sh("aws", [
    "logs",
    "describe-log-streams",
    "--region",
    region,
    "--log-group-name",
    `/aws/vpc-flow-log/${name}`,
    "--limit",
    "1",
    "--query",
    "logStreams[].logStreamName",
    "--output",
    "text",
  ]);
  const succeeded = /^SUCCESS\b/.test(delivery.stdout);
  const written = streams.ok && streams.stdout !== "" && streams.stdout !== "None";

  if (succeeded && written) return undefined;

  if (/^FAILED\b/.test(delivery.stdout) || Date.now() > until) {
    return `its delivery is "${delivery.stdout}" and the streams in its group are "${streams.stdout}"\n${delivery.said}\n${streams.said}`;
  }

  pause(30000);

  return undelivered(region, until);
};

/**
 * What is wrong with a log group that something should be writing to, or
 * nothing once a stream is in it.
 *
 * For the two groups whose writers are not the project's: the cluster's
 * log and the database's are written by roles AWS keeps in the account for
 * its own services. Under the project's key each of them has to be let use
 * the key through CloudWatch Logs, and nothing in the configuration can
 * give a role of AWS's a permission, so the key's own policy lets them in
 * (keys.tf, its last statement). Were that not enough, nothing would say
 * so: the cluster would be made and the database's exports listed as on,
 * and the group would be empty. So that a stream arrives is the thing to
 * see, and this asks until `until`. It was first run on 10 December 2026,
 * and a stream had arrived in each group it asked of.
 *
 * And for the containers' output, whose writer is the project's own role
 * (logs.tf), narrower than AWS's page has it: an add-on that is ACTIVE says
 * nothing of whether Fluent Bit was let write, and an empty group is what
 * a refusal looks like from here.
 */
const unwritten = (region, group, until) => {
  const streams = sh("aws", [
    "logs",
    "describe-log-streams",
    "--region",
    region,
    "--log-group-name",
    group,
    "--limit",
    "1",
    "--query",
    "logStreams[].logStreamName",
    "--output",
    "text",
  ]);

  if (streams.ok && streams.stdout !== "" && streams.stdout !== "None") return undefined;

  if (Date.now() > until) {
    return `the streams in ${group} are "${streams.stdout}"\n${streams.said}`;
  }

  pause(30000);

  return unwritten(region, group, until);
};

// ---- The stages ------------------------------------------------------------------------

const up = () => {
  const tools = [
    ["terraform", ["version"]],
    ["aws", ["sts", "get-caller-identity", "--query", "Arn", "--output", "text"]],
    ["kubectl", ["version", "--client"]],
    ["docker", ["info", "--format", "{{.ServerVersion}}"]],
    // Asked for now, and not forty minutes in, by a run that will come to need it.
    ...(asked.includes("door") ? [["openssl", ["version"]]] : []),
  ].map(([tool, args]) => [tool, sh(tool, args, { cwd: work })]);
  const missing = tools.filter(([, result]) => !result.ok).map(([tool]) => tool);

  if (
    !found(
      `terraform, aws (signed in), kubectl${asked.includes("door") ? ", docker and openssl" : " and docker"} answer`,
      missing.length === 0 ? undefined : `not answering: ${missing.join(", ")}`,
    )
  ) {
    return false;
  }

  if (!existsSync(project)) {
    const created = sh(
      process.execPath,
      [join(root, "packages", "cli", "dist", "bin.js"), "create", name, "--template", template],
      { cwd: work },
    );

    if (!needs(`formation create ${name} --template ${template}`, created)) return false;
  }

  // The project as it was created, protected from deletion and all, told
  // the two things it does not plan without: where, and who may reach its
  // cluster.
  const told = variables(false);

  if (
    !found(
      "who may reach the cluster is known: --from, or this machine's address as AWS sees it",
      /^api_access_cidrs = \["[0-9.]+\/\d+"\]$/m.test(told)
        ? undefined
        : `no address was learned from https://checkip.amazonaws.com, and none was given. Say one: --from 203.0.113.7/32\n${told}`,
    )
  ) {
    return false;
  }

  writeFileSync(variablesFile, told);

  console.log("\n  terraform apply: about twenty minutes, and what it prints follows.\n");

  if (!needs("terraform init", terraform(["init", "-input=false"]))) return false;

  const applied = terraform(["apply", "-auto-approve", "-input=false"], {
    live: true,
    timeout: 60 * MINUTE,
  });

  if (
    !found(
      "terraform apply",
      applied.ok ? undefined : "it did not finish: see what it printed above",
    )
  ) {
    return false;
  }

  // 0 is nothing to do, 2 is something to do, 1 is an error.
  const again = spawnSync(
    "terraform",
    ["plan", "-detailed-exitcode", "-input=false", "-no-color"],
    {
      cwd: terraformDir,
      env,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );

  found(
    "a second terraform plan finds nothing to do",
    again.status === 0 ? undefined : `${again.stdout}${again.stderr}`,
  );

  const written = ["terraform.env", "database-ca.pem"].filter(
    (file) => !existsSync(join(overlayDir, file)),
  );

  found(
    "the apply wrote terraform.env and database-ca.pem beside the overlay",
    written.length === 0 ? undefined : `missing: ${written.join(", ")}`,
  );

  // What AWS says it made, not what Terraform says it asked for.
  const database = sh("aws", [
    "rds",
    "describe-db-instances",
    "--region",
    output("region"),
    "--db-instance-identifier",
    name,
    "--query",
    "DBInstances[0].[DeletionProtection,PubliclyAccessible,StorageEncrypted,BackupRetentionPeriod]",
    "--output",
    "text",
  ]);

  found(
    "AWS says the database is protected from deletion, has no public address, is encrypted and keeps backups",
    /^True\s+False\s+True\s+[1-9]\d*$/.test(database.stdout) ? undefined : database.said,
  );

  // What is recorded, asked of AWS in the same way: that each thing was told
  // to write its log, and that the group it writes to is one Terraform made,
  // which is what gives it an end. A group AWS made for itself has no
  // retention, and is listed here with `None` where the days should be.
  const groupNames = [
    `/aws/eks/${name}/cluster`,
    `/aws/vpc-flow-log/${name}`,
    `/aws/rds/instance/${name}/postgresql`,
    `/aws/rds/instance/${name}/upgrade`,
    ...["application", "dataplane", "host"].map((kind) => `/aws/containerinsights/${name}/${kind}`),
  ];
  const groups = sh("aws", [
    "logs",
    "describe-log-groups",
    "--region",
    output("region"),
    "--log-group-name-prefix",
    "/aws/",
    "--query",
    `logGroups[?contains(logGroupName, '${name}')].[logGroupName,retentionInDays]`,
    "--output",
    "text",
  ]);
  const unkept = groupNames.filter(
    (group) =>
      !groups.stdout
        .split(/\r?\n/)
        .some((line) => line.split(/\s+/)[0] === group && /\s365$/.test(line)),
  );

  found(
    "AWS says the containers', the cluster's, the network's and the database's log groups are there and keep a year",
    groups.ok && unkept.length === 0
      ? undefined
      : `not there, or not kept for 365 days: ${unkept.join(", ")}\n${groups.said}`,
  );

  const recorded = [
    [
      "the cluster's control plane writes its audit log, and the rest",
      [
        "eks",
        "describe-cluster",
        "--name",
        output("cluster"),
        "--query",
        "cluster.logging.clusterLogging[?enabled].types[]",
      ],
      (said) => ["api", "audit", "authenticator"].every((kind) => said.split(/\s+/).includes(kind)),
    ],
    [
      "the network has a flow log that is active and records every connection",
      [
        "ec2",
        "describe-flow-logs",
        "--filter",
        `Name=log-group-name,Values=/aws/vpc-flow-log/${name}`,
        "--query",
        "FlowLogs[].[FlowLogStatus,TrafficType]",
      ],
      (said) => /^ACTIVE\s+ALL$/.test(said),
    ],
    [
      "the database sends its log to CloudWatch",
      [
        "rds",
        "describe-db-instances",
        "--db-instance-identifier",
        name,
        "--query",
        "DBInstances[0].EnabledCloudwatchLogsExports",
      ],
      (said) => said.split(/\s+/).includes("postgresql"),
    ],
    // What carries the containers' output, the service's record of who
    // changed what among it, out of the cluster (logs.tf). Like the lines
    // about it below, first run on 10 December 2026.
    [
      "what collects the containers' output is installed in the cluster, and is up",
      [
        "eks",
        "describe-addon",
        "--cluster-name",
        output("cluster"),
        "--addon-name",
        "amazon-cloudwatch-observability",
        "--query",
        "addon.status",
      ],
      (said) => said === "ACTIVE",
    ],
    // First run on 10 December 2026. It asks the parameter group, which is what RDS took, and not the
    // database, which loads the library only once it has started with it.
    [
      "the database's parameters load pgAudit and record changes of its shape and its roles",
      [
        "rds",
        "describe-db-parameters",
        "--db-parameter-group-name",
        name,
        "--query",
        "Parameters[?ParameterName=='shared_preload_libraries' || ParameterName=='pgaudit.log'].[ParameterName,ParameterValue]",
      ],
      (said) =>
        ["pgaudit.log ddl,role", "shared_preload_libraries pg_stat_statements,pgaudit"].every(
          (expected) =>
            said.split(/\r?\n/).some((line) => line.split(/\s+/).join(" ") === expected),
        ),
    ],
  ];

  // What it is all encrypted with, asked in the same way. Terraform says
  // which key it made (or was told of), and each thing that keeps data is
  // asked which key it is under: the answer has to be that key by its full
  // name, and not the one AWS holds for the account, which is what each
  // would say had its one argument been lost. First run on 10 December
  // 2026.
  const key = output("key");
  const encrypted = [
    [
      "the project's key is the account's own, and is on",
      ["kms", "describe-key", "--key-id", key, "--query", "KeyMetadata.[KeyManager,KeyState]"],
      (said) => /^CUSTOMER\s+Enabled$/.test(said),
    ],
    [
      "the key's material is replaced on a schedule",
      ["kms", "get-key-rotation-status", "--key-id", key, "--query", "KeyRotationEnabled"],
      (said) => said === "True",
    ],
    [
      "the database's disk is under the project's key",
      [
        "rds",
        "describe-db-instances",
        "--db-instance-identifier",
        name,
        "--query",
        "DBInstances[0].KmsKeyId",
      ],
      (said) => said === key,
    ],
    [
      "what the cluster's API stores is under the project's key",
      [
        "eks",
        "describe-cluster",
        "--name",
        output("cluster"),
        "--query",
        "cluster.encryptionConfig[0].provider.keyArn",
      ],
      (said) => said === key,
    ],
    [
      "the registry's images are under the project's key",
      [
        "ecr",
        "describe-repositories",
        "--repository-names",
        name,
        "--query",
        "repositories[0].encryptionConfiguration.[encryptionType,kmsKey]",
      ],
      (said) => said.split(/\s+/).join(" ") === `KMS ${key}`,
    ],
    // The next two came with the database's password being AWS's to keep,
    // and like the lines that use it below were first run on 10 December
    // 2026. What RDS says of the secret it made: that it is going on
    // changing the password (`active`, and not `impaired`, which is a
    // password that still works and is no longer changed), and which key
    // the secret is under. RDS named that key in full here, as it does a
    // database's own, on 10 December 2026.
    [
      "the database's password is RDS's to keep and to change, in a secret under the project's key",
      [
        "rds",
        "describe-db-instances",
        "--db-instance-identifier",
        name,
        "--query",
        "DBInstances[0].MasterUserSecret.[SecretStatus,KmsKeyId]",
      ],
      (said) => said.split(/\s+/).join(" ") === `active ${key}`,
    ],
    [
      "what mounts that password in a pod is installed in the cluster, and is up",
      [
        "eks",
        "describe-addon",
        "--cluster-name",
        output("cluster"),
        "--addon-name",
        "aws-secrets-store-csi-driver-provider",
        "--query",
        "addon.status",
      ],
      (said) => said === "ACTIVE",
    ],
    [
      "the containers', the cluster's, the network's and the database's log groups are under the project's key",
      [
        "logs",
        "describe-log-groups",
        "--log-group-name-prefix",
        "/aws/",
        "--query",
        `logGroups[?contains(logGroupName, '${name}')].[logGroupName,kmsKeyId]`,
      ],
      // Each of the seven by its name, so that a fifth group of somebody
      // else's with the project's name in it neither passes nor fails this.
      (said) =>
        groupNames.every((group) =>
          said.split(/\r?\n/).some((line) => line.split(/\s+/).join(" ") === `${group} ${key}`),
        ),
    ],
  ];

  [...recorded, ...encrypted].forEach(([title, asking, holds]) => {
    const answer = sh("aws", [...asking, "--region", output("region"), "--output", "text"]);

    found(`AWS says ${title}`, answer.ok && holds(answer.stdout) ? undefined : answer.said);
  });

  found(
    "AWS says the network's flow log is being written: its last delivery succeeded, and its log group has a stream in it",
    undelivered(output("region"), Date.now() + 20 * MINUTE),
  );

  // The others that are written to from the start. The database's
  // `upgrade` is empty until a major version is upgraded. The containers'
  // `application` has the output of every pod on a machine, the add-on's
  // and the password's driver's among them, so it is written to before the
  // project is released; it is also the one whose writer is the project's
  // own narrow role, by EKS Pod Identity, into a group it did not make and
  // that is under the key. Their `dataplane` and `host` are what Fluent Bit
  // reads off the machine itself, which on a machine Auto Mode makes may
  // say nothing, and are not asked.
  [
    ["the cluster's log", `/aws/eks/${name}/cluster`],
    ["the database's log", `/aws/rds/instance/${name}/postgresql`],
    ["the containers' output", `/aws/containerinsights/${name}/application`],
  ].forEach(([title, group]) => {
    found(
      `AWS says ${title} is being written under the project's key: its log group has a stream in it`,
      unwritten(output("region"), group, Date.now() + 15 * MINUTE),
    );
  });

  const reached = needs(
    "aws eks update-kubeconfig, into a kubeconfig of this run's own",
    sh("aws", [
      "eks",
      "update-kubeconfig",
      "--region",
      output("region"),
      "--name",
      output("cluster"),
    ]),
  );

  // That the add-on is up (above) does not say it took what it was told: AWS
  // does not check the words handed to it, and the two that have the driver
  // keep a mounted password up to date fail in silence, until the first
  // change of password refuses every new connection. The driver's own chart
  // writes `requiresRepublish` on the cluster's CSIDriver from the same word
  // (`enableSecretRotation`), so the cluster can say on the first day whether
  // it was heard. It is recorded and the run goes on: the rest is worth
  // seeing either way. (First run on 10 December 2026.)
  if (reached) {
    const told = kubectl([
      "get",
      "csidriver",
      "secrets-store.csi.k8s.io",
      "--output",
      "jsonpath={.spec.requiresRepublish}",
    ]);

    found(
      "the cluster says the driver was told to keep a mounted password up to date (requiresRepublish)",
      told.ok && told.stdout === "true" ? undefined : told.said,
    );
  }

  return (
    reached &&
    // Everything of the project's is in a namespace of its own, named as it
    // is. The first release makes it, and nothing is put in it by hand any
    // longer: the database's password is in Secrets Manager, and the pods
    // read it from there. It is made here all the same, ahead of that
    // release, so that the context below points somewhere that exists.
    // (Run on 10 December 2026, the first time since the password moved.)
    needs(
      "kubectl apply --filename deploy/kubernetes/base/namespace.yaml",
      kubectl(["apply", "--filename", "deploy/kubernetes/base/namespace.yaml"]),
    ) &&
    // And every question below is asked there. The lines a project's files
    // give name the namespace themselves, and are run as they are worded.
    // What this script asks on its own account (a pod of its own, a
    // forward, a log) is many more lines, in three processes, and they are
    // pointed there once, in the kubeconfig that is this run's own and
    // nobody else's.
    needs(
      `kubectl config set-context --current --namespace=${name}, in the kubeconfig of this run's own`,
      kubectl(["config", "set-context", "--current", `--namespace=${name}`]),
    )
  );
};

/** The tag the project's overlay names: the release it is deployed as. */
const tagOf = (directory = overlayDir) =>
  captured(readFileSync(join(directory, "kustomization.yaml"), "utf8"), /newTag: "([^"]+)"/);

/**
 * What an image of the project is built from: a folder, and the Dockerfile
 * in it. For a Rust project that is the project and its own Dockerfile.
 *
 * For a project that installs from npm it cannot be, yet. Such a project
 * names `@formationjs/cli`, and nothing of this repository's is published, so
 * the install its Dockerfile runs finds no such package (the first run of
 * this on AWS stopped there). So the image is built from a copy of the
 * project that `scripts/local-packages.mjs` has been through: the packages
 * are in it, its package.json names them, and its Dockerfile has one line
 * more before each install, to bring them in. Every other line of the image
 * is the project's. A copy, so that the project applied and deployed stays
 * the one `formation create` wrote. This goes when the packages are
 * published. The copy is `copyToBuildFrom`'s, there, where it can be tried
 * with no AWS account.
 */
const imageSource = () => {
  const context = join(work, "image");
  const copied = copyToBuildFrom(project, context);

  // Every kind, and no default: a new one has to be decided here.
  switch (copied.kind) {
    // A Rust project, which installs nothing from npm: built from itself.
    case "nothing":
      return { ok: true, stdout: "", said: "", context: project };
    case "failed":
      return { ok: false, stdout: "", said: copied.why, context };
    case "handed":
      // Two, and not "some": a third install would be a stage nobody here
      // has looked at, built into an image that is then put on AWS.
      return copied.docker.kind === "changed" && copied.docker.installs === 2
        ? { ok: true, stdout: "", said: "", context }
        : {
            ok: false,
            stdout: "",
            said: `the project's Dockerfile installs dependencies in ${copied.docker.kind === "changed" ? copied.docker.installs : "no"} places this can find, where it knows of two (the build stage, and the one that keeps only what runs). This follows the template's Dockerfile and has to change with it.`,
            context,
          };
  }
};

/** The project's image, built and put in the registry under the tag its overlay names. */
const pushing = (password) => {
  const registry = output("registry");
  const tag = tagOf();
  const image = `${registry}:${tag}`;

  return [
    [
      "docker login, to the registry",
      () =>
        sh("docker", ["login", "--username", "AWS", "--password-stdin", registry.split("/")[0]], {
          input: password,
        }),
    ],
    [
      `docker build --platform linux/amd64 --tag <registry>:${tag}`,
      () => {
        const from = imageSource();

        return from.ok
          ? sh("docker", ["build", "--platform", "linux/amd64", "--tag", image, "."], {
              cwd: from.context,
              timeout: 40 * MINUTE,
            })
          : from;
      },
    ],
    ["docker push", () => sh("docker", ["push", image], { timeout: 20 * MINUTE })],
  ];
};

/** The migrations of a release run to their end, from an overlay applied afresh. */
const applying = (overlay) => [
  [
    `kubectl delete job ${name}-migrate --namespace ${name} --ignore-not-found`,
    () => kubectl(["delete", "job", `${name}-migrate`, "--namespace", name, "--ignore-not-found"]),
  ],
  [
    `kubectl apply --kustomize deploy/kubernetes/${overlay}`,
    () => kubectl(["apply", "--kustomize", `deploy/kubernetes/${overlay}`]),
  ],
  [
    "kubectl wait: the migrate Job completes",
    () =>
      kubectl([
        "wait",
        "--for=condition=complete",
        "--timeout=10m",
        `job/${name}-migrate`,
        "--namespace",
        name,
      ]),
  ],
];

/**
 * The binding of the pods to the load balancer, deleted, so that the overlay
 * makes it again: the second of the three lines the top of the project's
 * overlay with a way in gives for a change of what the load balancer
 * checks. Terraform has by then made another target group, and a binding is
 * not pointed at another once it exists. Deleting one that is not there is
 * no error, so it is run before every apply of that overlay.
 */
const UNBOUND = [
  `kubectl delete targetgroupbinding ${name}-door --namespace ${name} --ignore-not-found`,
  () =>
    kubectl([
      "delete",
      "targetgroupbinding",
      `${name}-door`,
      "--namespace",
      name,
      "--ignore-not-found",
    ]),
];

/**
 * Every Deployment of the project's rolled out, or the first that was not.
 * The ones after one that failed are not waited for: each wait is ten
 * minutes, and what the first said is what there is to read.
 */
const rolledOut = () =>
  deployments.reduce(
    (before, deployment) =>
      before.ok
        ? kubectl(
            ["rollout", "status", `deployment/${deployment}`, "--namespace", name, "--timeout=10m"],
            { timeout: 12 * MINUTE },
          )
        : before,
    { ok: true, stdout: "", said: "" },
  );

const READY = [
  fronted
    ? "kubectl rollout status: the servers, and the pods that serve the app, are ready"
    : "kubectl rollout status: the servers are ready",
  rolledOut,
];

/** Each step in turn, stopping at the first that fails, with what the cluster looked like when it did. */
const inTurn = (steps) =>
  steps.every(([title, run]) => {
    const result = run();

    return found(
      title,
      result.ok
        ? undefined
        : `${result.said}\n${kubectl(["get", "pods,jobs,nodes", "--output", "wide"]).said}\n${kubectl(["logs", `job/${name}-migrate`, "--tail", "20"]).said}`,
    );
  });

const deploy = () => {
  const password = sh("aws", ["ecr", "get-login-password", "--region", output("region")]);

  if (!needs("aws ecr get-login-password", password)) return false;

  return inTurn([...pushing(password.stdout), ...applying("aws"), READY]);
};

/**
 * The user each image this script runs a pod of has for the purpose, by
 * number: `postgres` in the one and `node` in the other. Both images start
 * as root when they are not told otherwise, and the project's namespace
 * does not let a pod do that.
 */
const RUNS_AS = { "postgres:18": 999, "node:26-slim": 1000 };

/**
 * A pod of one image, run to its end on the cluster, and what it printed.
 *
 * It is in the project's own namespace, where the certificates it reads
 * are, and that namespace holds every pod to the `restricted` standard,
 * this one included: so it says who it runs as, that it gains nothing, and
 * that it keeps no capability. It carries none of the project's labels, so
 * the project's policies neither shut it in nor let it through.
 *
 * It is told nothing of the database unless it is handed `withPassword()`:
 * a pod that only knocks on a door has no business with a password.
 */
const inPod = (pod, image, script, extra = {}) => {
  kubectl(["delete", "pod", pod, "--ignore-not-found"]);

  const overrides = {
    spec: {
      restartPolicy: "Never",
      securityContext: {
        runAsNonRoot: true,
        runAsUser: RUNS_AS[image],
        runAsGroup: RUNS_AS[image],
        seccompProfile: { type: "RuntimeDefault" },
      },
      containers: [
        {
          name: pod,
          image,
          command: ["sh", "-c", script],
          securityContext: {
            allowPrivilegeEscalation: false,
            capabilities: { drop: ["ALL"] },
          },
          ...extra.container,
        },
      ],
      ...extra.spec,
    },
  };
  const made = kubectl([
    "run",
    pod,
    "--image",
    image,
    "--restart=Never",
    `--overrides=${JSON.stringify(overrides)}`,
  ]);

  if (!made.ok) return made.said;

  kubectl(["wait", "--for=jsonpath={.status.phase}=Succeeded", "--timeout=8m", `pod/${pod}`], {
    timeout: 10 * MINUTE,
  });

  const said = kubectl(["logs", pod]).said;

  kubectl(["delete", "pod", pod, "--ignore-not-found"]);

  return said;
};

/**
 * What runs in a process of its own to ask the service something: a
 * `kubectl port-forward` to its Service on a port the machine picks, each
 * request in turn, and the answers as one line of JSON.
 *
 * A port-forward is how the project's README reaches the service, and it is
 * the way that works. The cluster's own proxy to a Service does not, on EKS:
 * it calls the pod from the control plane's address in the network, which the
 * project's policy lets in no more than anything else, and the first run of
 * this stage timed out there. A port-forward arrives inside the pod.
 */
const FORWARDED = `
import { spawn } from "node:child_process";

const [service, asked] = process.argv.slice(-2);
const forward = spawn("kubectl", ["port-forward", "service/" + service, ":80"], {
  stdio: ["ignore", "pipe", "pipe"],
});
const port = await new Promise((resolve) => {
  forward.stdout.on("data", (chunk) => {
    const found = /127\\.0\\.0\\.1:(\\d+)/.exec(String(chunk));

    if (found !== null) resolve(found[1]);
  });
  forward.on("exit", () => resolve(""));
  setTimeout(() => resolve(""), 60000);
});
const one = async (request) => {
  const answer = await fetch("http://127.0.0.1:" + port + request.path, {
    method: request.method ?? "GET",
    headers: request.body === undefined ? {} : { "content-type": "application/json" },
    body: request.body === undefined ? undefined : JSON.stringify(request.body),
    signal: AbortSignal.timeout(30000),
  });

  return { status: answer.status, body: await answer.text() };
};
const answers =
  port === ""
    ? []
    : await JSON.parse(asked).reduce(
        async (before, request) => [
          ...(await before),
          await one(request).catch((error) => ({ status: 0, body: String(error) })),
        ],
        Promise.resolve([]),
      );

forward.kill();
console.log(JSON.stringify(answers));
process.exit(0);
`;

/**
 * What runs in a process of its own to keep the service asking its database:
 * a port-forward, and the records listed every two seconds, until the file
 * it is handed is there or ten minutes have gone.
 *
 * It ends itself, by the file. Stopped from outside, it would leave its
 * port-forward running: on Windows a process that is killed takes none of
 * the processes it started with it.
 */
const BUSY = `
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const [service, path, stop] = process.argv.slice(-3);
const forward = spawn("kubectl", ["port-forward", "service/" + service, ":80"], {
  stdio: ["ignore", "pipe", "ignore"],
});
const port = await new Promise((resolve) => {
  forward.stdout.on("data", (chunk) => {
    const found = /127\\.0\\.0\\.1:(\\d+)/.exec(String(chunk));

    if (found !== null) resolve(found[1]);
  });
  forward.on("exit", () => resolve(""));
  setTimeout(() => resolve(""), 60000);
});
const until = Date.now() + 10 * 60 * 1000;
const asking = async () => {
  if (port === "" || existsSync(stop) || Date.now() > until) return;

  await fetch("http://127.0.0.1:" + port + path, { signal: AbortSignal.timeout(5000) }).then(
    (answer) => answer.arrayBuffer(),
    () => undefined,
  );
  await new Promise((resolve) => setTimeout(resolve, 2000));

  return asking();
};

await asking();
forward.kill();
process.exit(0);
`;

/**
 * The service kept asking its database while `during` runs, and what
 * `during` came to.
 *
 * The database is asked how many connections it holds from the cluster and
 * how many of those are encrypted. The Rust service keeps its connections
 * open. The TypeScript one closes each ten seconds after it was last used,
 * and nothing uses one while a pod to ask from is found a machine and an
 * image: asked then, the database holds none, and "0 of 0 encrypted" is no
 * finding at all.
 */
const whileAsked = (during) => {
  const stop = join(work, "busy.stop");

  rmSync(stop, { force: true });

  const busy = spawn(
    process.execPath,
    ["--input-type=module", "--eval", BUSY, name, "/tasks", stop],
    { cwd: work, env, stdio: "ignore" },
  );

  try {
    return during();
  } finally {
    writeFileSync(stop, "");
    // Let go of, and not waited for: it sees the file within seconds, and
    // the stage has nothing more to ask of it.
    busy.unref();
  }
};

/** A Service's answers to these requests, through a port-forward. None, if it could not be reached. */
const through = (requests, service = name) => {
  const ran = spawnSync(
    process.execPath,
    ["--input-type=module", "--eval", FORWARDED, service, JSON.stringify(requests)],
    { cwd: work, env, encoding: "utf8", timeout: 3 * MINUTE, killSignal: "SIGTERM" },
  );

  return /^\[.*\]$/m.test(ran.stdout ?? "") ? JSON.parse(ran.stdout.trim().split("\n").at(-1)) : [];
};

const check = () => {
  const replicas = kubectl([
    "get",
    `deployment/${name}`,
    "--output",
    "jsonpath={.status.readyReplicas}/{.spec.replicas}",
  ]).stdout;

  found(
    "two of two servers are ready",
    replicas === "2/2" ? undefined : `the deployment has ${replicas}`,
  );

  if (fronted) {
    const fronts = kubectl([
      "get",
      `deployment/${frontName}`,
      "--output",
      "jsonpath={.status.readyReplicas}/{.spec.replicas}",
    ]).stdout;

    found(
      "every pod that serves the app is ready",
      /^([1-9]\d*)\/\1$/.test(fronts) ? undefined : `the deployment has ${fronts}`,
    );
  }

  const addresses = kubectl([
    "get",
    "nodes",
    "--output",
    'jsonpath={range .items[*]}{.metadata.name}{"="}{.status.addresses[?(@.type=="ExternalIP")].address}{"\\n"}{end}',
  ]).stdout;
  const exposed = addresses
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.trim().endsWith("="));

  found(
    "no machine of the cluster has an address the internet can reach",
    addresses !== "" && exposed.length === 0 ? undefined : `nodes: "${addresses}"`,
  );

  const [written] = through([
    { method: "POST", path: "/tasks", body: { title: "Written on AWS" } },
  ]);
  const id = captured(written?.body ?? "", /"id":"([^"]+)"/);
  // An id that was never given would be found in any answer at all.
  const read = () => (id === "" ? undefined : through([{ path: `/tasks/${id}` }])[0]);
  const held = (answer) => answer?.status === 200 && answer.body.includes(id);

  found(
    "a record is written through the Service and read back",
    written?.status === 201 && held(read())
      ? undefined
      : `written: ${JSON.stringify(written)}\nread: ${JSON.stringify(read())}`,
  );

  if (fronted) {
    // Through the tier the load balancer will send to, by the Service in
    // front of it: the page, and the record just written, asked for behind
    // /api as the page itself asks.
    const [page, listed] = through([{ path: "/" }, { path: `/api/tasks/${id}` }], frontName);

    found(
      "the pods that serve the app answer with its page, and hand /api on to the service",
      isThePage(page) && id !== "" && held(listed)
        ? undefined
        : `the page: ${JSON.stringify(page)}\nthe record, behind /api: ${JSON.stringify(listed)}`,
    );
  }

  const serving = kubectl(["logs", `deployment/${name}`, "--tail", "50"]).said;

  // The Rust driver says the protocol and stops there. The TypeScript one
  // goes on to name the key exchange, which is asked of it below.
  found(
    "the server says its connection to the database is encrypted",
    /Postgres at DATABASE_URL, encrypted in transit \(TLSv1\.3[,)]/.test(serving)
      ? undefined
      : serving,
  );

  if (fronted) {
    found(
      "and that the key exchange it was made with is the post-quantum one",
      serving.includes(`encrypted in transit (TLSv1.3, ${POST_QUANTUM}: post-quantum)`)
        ? undefined
        : serving,
    );
  }

  // The database's own account, asked from a pod beside the service. This
  // pod is only an observer, and does not check the certificate.
  const sql = [
    "show ssl_groups",
    "show ssl_min_protocol_version",
    "show server_version",
    "select count(*) filter (where s.ssl) || ' of ' || count(*) from pg_stat_ssl s join pg_stat_activity a using (pid) where a.client_addr is not null and a.pid <> pg_backend_pid() and a.usename = 'app'",
    "select coalesce(string_agg(distinct s.version, ','), 'none') from pg_stat_ssl s join pg_stat_activity a using (pid) where a.client_addr is not null and a.usename = 'app'",
  ];
  const observer = [
    // The address holds no password. psql takes one from here, and the
    // file is the password and nothing else. (First run on 10 December 2026.)
    'export PGPASSWORD="$(cat "$DATABASE_PASSWORD_FILE")"',
    'url="${DATABASE_URL%%\\?*}?sslmode=require"',
    'host="${url#*@}"',
    'host="${host%%:*}"',
    `psql "$url" --tuples-only --no-align ${sql.map((statement) => `--command "${statement}"`).join(" ")}`,
    "echo =====",
    'echo | openssl s_client -connect "$host:5432" -starttls postgres -groups X25519 2>&1 | tail -n 30',
    "echo =====",
    `echo | openssl s_client -connect "$host:5432" -starttls postgres -groups ${POST_QUANTUM} 2>&1 | tail -n 60`,
    "echo =====",
    // What the database does with a client that asks for no TLS at all. It
    // is asked and not read from a setting: PostgreSQL 18 on RDS does not
    // show `rds.force_ssl` to a client, and what matters is what happens.
    'psql "${DATABASE_URL%%\\?*}?sslmode=disable" --tuples-only --no-align --command "select 1" 2>&1 | tail -n 3',
  ].join("\n");
  const [answers = "", classical = "", postQuantum = "", plain = ""] = whileAsked(() =>
    inPod("formation-proof-observer", "postgres:18", observer, withPassword()),
  ).split("=====");
  const [groups, minimum, version, encrypted, protocols] = answers
    .trim()
    .split("\n")
    .map((line) => line.trim());

  console.log(
    `\n  the database, asked: PostgreSQL ${version}, ssl_groups ${groups}, at least ${minimum}, ${encrypted} connections from the cluster encrypted (${protocols})\n`,
  );

  found("the database is PostgreSQL 18", /^18\./.test(version ?? "") ? undefined : answers);
  found(
    "the database accepts the post-quantum key exchange and no other",
    groups === POST_QUANTUM ? undefined : `ssl_groups is "${groups}"\n${answers}`,
  );
  found(
    "the database refuses anything older than TLS 1.3, and anything without TLS",
    minimum === "TLSv1.3" && /no encryption/.test(plain) && !/^1$/m.test(plain)
      ? undefined
      : `ssl_min_protocol_version is "${minimum}", and a client that asked for no TLS was answered: ${plain.trim()}`,
  );
  found(
    "every connection the database holds from the cluster is encrypted",
    /^([1-9]\d*) of \1$/.test(encrypted ?? "") && protocols === "TLSv1.3"
      ? undefined
      : `it counts ${encrypted}, over ${protocols}`,
  );
  // The control: without it, a connection being made would show nothing
  // about which key exchange made it.
  found(
    "a client offering a classical key exchange alone is turned away",
    /handshake failure|alert|no peer certificate available/i.test(classical) &&
      !/Server certificate/i.test(classical)
      ? undefined
      : classical,
  );
  found(
    "a client offering the post-quantum key exchange is let in",
    new RegExp(`group: ${POST_QUANTUM}`, "i").test(postQuantum) ? undefined : postQuantum,
  );

  // The TypeScript template's own database code, on Node 26, with the same
  // URL and the same certificates the Rust service has. The Rust driver does
  // not say which key exchange was used, and Node does.
  const ca = captured(
    kubectl(["get", "configmap", "--output", "name"]).stdout,
    /configmap\/(\S+-database-ca-\S+)/,
  );
  const node = inPod(
    "formation-proof-node",
    "node:26-slim",
    [
      // Somewhere a pod that is not root may write, for the files and for
      // what npm keeps.
      "export HOME=/tmp/home && mkdir -p /tmp/home /tmp/work && cp /source/* /tmp/work/ && cd /tmp/work",
      "npm init --yes > /dev/null",
      "npm install --silent pg @electric-sql/pglite tsx > /dev/null 2>&1",
      "node --version",
      "npx tsx check.mts",
    ].join(" && "),
    withPassword({
      container: {
        volumeMounts: [
          { name: "source", mountPath: "/source" },
          { name: "database-ca", mountPath: "/etc/database-ca", readOnly: true },
        ],
      },
      spec: {
        volumes: [
          { name: "source", configMap: { name: "formation-proof-node" } },
          { name: "database-ca", configMap: { name: ca } },
        ],
      },
    }),
  );

  found(
    "the TypeScript template's database code connects to it, checks its certificate, and names the key exchange",
    node.includes(
      `CONNECTED  Postgres at DATABASE_URL, encrypted in transit (TLSv1.3, ${POST_QUANTUM}: post-quantum), password read from DATABASE_PASSWORD_FILE`,
    )
      ? undefined
      : node,
  );

  // Every pod replaced, the ones that serve the app with the servers where
  // there are any, and the record asked for again.
  const replaced = [
    kubectl([
      "delete",
      "pod",
      "--selector",
      `app.kubernetes.io/name=${name},app.kubernetes.io/component in (api,web)`,
    ]),
    rolledOut(),
  ].find((result) => !result.ok);

  found(
    "the record is still there when every pod has been replaced",
    replaced === undefined && held(read())
      ? undefined
      : `${replaced?.said ?? ""}\n${JSON.stringify(read())}`,
  );

  return true;
};

/**
 * What a pod of this script's own is given so as to sign in to the
 * database, added to whatever else it mounts: what the project's own
 * overlay gives its server (deploy/kubernetes/aws). The address, which
 * Terraform says and which holds no password; the password, as a file
 * mounted from Secrets Manager by the class the overlay made; and the
 * service account AWS lets read that secret, which the pod has to run as.
 *
 * Written with the change that moved the password to Secrets Manager, from
 * the overlay's own words, and first run on 10 December 2026. It leans on the
 * first release having been applied, which is what makes the service
 * account and the class.
 */
const withPassword = (extra = {}) => ({
  container: {
    ...extra.container,
    env: [
      { name: "DATABASE_URL", value: output("database_address") },
      { name: "DATABASE_PASSWORD_FILE", value: "/etc/database-password/password" },
      ...(extra.container?.env ?? []),
    ],
    volumeMounts: [
      ...(extra.container?.volumeMounts ?? []),
      { name: "database-password", mountPath: "/etc/database-password", readOnly: true },
    ],
  },
  spec: {
    ...extra.spec,
    serviceAccountName: `${name}-database`,
    volumes: [
      ...(extra.spec?.volumes ?? []),
      {
        name: "database-password",
        csi: {
          driver: "secrets-store.csi.k8s.io",
          readOnly: true,
          volumeAttributes: { secretProviderClass: `${name}-database` },
        },
      },
    ],
  },
});

/** The two files the node pod runs: the template's database code as it is, and a few lines that use it. */
const nodeSource = () => {
  const made = kubectl([
    "create",
    "configmap",
    "formation-proof-node",
    `--from-file=database.ts=${join(root, "packages", "project", "templates", "service", "base", "src", "database.ts")}`,
    `--from-literal=check.mts=${[
      // As the server opens it: the address and the file the password is
      // read from, both from the environment. (First run on 10 December 2026.)
      'import { openConfiguredDatabase } from "./database.ts";',
      "",
      "try {",
      "  const db = await openConfiguredDatabase();",
      '  await db.client.query("select 1");',
      "  console.log(`CONNECTED  ${db.description}`);",
      "  await db.close();",
      "} catch (cause) {",
      "  console.log(`REFUSED    ${cause instanceof Error ? cause.message : String(cause)}`);",
      "}",
      "",
    ].join("\n")}`,
    "--dry-run=client",
    "--output",
    "json",
  ]);

  return kubectl(["apply", "--filename", "-"], { input: made.stdout });
};

// ---- The way in ------------------------------------------------------------------------

// An authority that signs whatever it is handed, for thirty days, and the two
// kinds of certificate it signs. `copy_extensions` carries the name a server's
// request asks for into its certificate.
const OPENSSL_CONFIG = [
  "[ req ]",
  "distinguished_name = named",
  "[ named ]",
  "[ ca ]",
  "default_ca = proof",
  "[ proof ]",
  "dir = ./ca",
  "database = $dir/index.txt",
  "new_certs_dir = $dir/new",
  "serial = $dir/serial",
  "crlnumber = $dir/crlnumber",
  "certificate = ./authority.pem",
  "private_key = ./authority.key",
  "default_md = sha256",
  "default_days = 30",
  "default_crl_days = 30",
  "policy = any",
  "unique_subject = no",
  "copy_extensions = copy",
  "[ any ]",
  "commonName = supplied",
  "organizationalUnitName = optional",
  "organizationName = optional",
  "countryName = optional",
  "[ caller ]",
  "basicConstraints = CA:FALSE",
  "keyUsage = digitalSignature",
  "extendedKeyUsage = clientAuth",
  "[ server ]",
  "basicConstraints = CA:FALSE",
  "keyUsage = digitalSignature, keyEncipherment",
  "extendedKeyUsage = serverAuth",
  "",
].join("\n");

/**
 * The certificates the way in is tried with, made in `doorDir`: an authority
 * of this run's own, a certificate for the name the load balancer answers
 * to, and callers with a good certificate, one the authority took back, one
 * past its date, and one signed by an authority the load balancer is never
 * told of. Undefined when they were made, and what OpenSSL said when not.
 */
const certificates = () => {
  // The last one made: all of them are there, from an earlier run of the stage.
  if (existsSync(join(doorDir, "outsider.pem"))) return undefined;

  rmSync(join(doorDir, "ca"), { recursive: true, force: true });
  mkdirSync(join(doorDir, "ca", "new"), { recursive: true });
  writeFileSync(join(doorDir, "ca", "index.txt"), "");
  writeFileSync(join(doorDir, "ca", "serial"), "1000\n");
  writeFileSync(join(doorDir, "ca", "crlnumber"), "1000\n");
  writeFileSync(join(doorDir, "ca.cnf"), OPENSSL_CONFIG);

  const openssl = (args) =>
    sh("openssl", args, {
      cwd: doorDir,
      env: {
        ...env,
        // An OpenSSL may be pointed at a configuration that is not there, and
        // then does nothing at all. This one is.
        OPENSSL_CONF: join(doorDir, "ca.cnf"),
        // A subject begins with a slash, which a Unix shell on Windows
        // rewrites as a path to a file.
        MSYS_NO_PATHCONV: "1",
        MSYS2_ARG_CONV_EXCL: "*",
      },
    });
  const key = (who) => [
    "ecparam",
    "-name",
    "prime256v1",
    "-genkey",
    "-noout",
    "-out",
    `${who}.key`,
  ];
  const authority = (who, subject) => [
    key(who),
    [
      "req",
      "-x509",
      "-new",
      "-key",
      `${who}.key`,
      "-sha256",
      "-days",
      "30",
      "-subj",
      subject,
      "-addext",
      "basicConstraints=critical,CA:TRUE",
      "-addext",
      "keyUsage=critical,keyCertSign,cRLSign",
      "-out",
      `${who}.pem`,
    ],
  ];
  const request = (who, subject, extension = []) => [
    key(who),
    ["req", "-new", "-key", `${who}.key`, "-subj", subject, ...extension, "-out", `${who}.csr`],
  ];
  const signed = (who, kind, dates = []) => [
    "ca",
    "-batch",
    "-config",
    "ca.cnf",
    "-notext",
    "-extensions",
    kind,
    ...dates,
    "-in",
    `${who}.csr`,
    "-out",
    `${who}.pem`,
  ];
  const callers = "/C=US/O=Formation Proof/OU=Callers";

  return [
    ...authority("authority", "/C=US/O=Formation Proof/CN=Formation Proof Authority"),
    ...authority("stranger", "/C=US/O=Somebody Else/CN=An Authority Nobody Named"),
    ...request("server", `/CN=${DOOR_DOMAIN}`, ["-addext", `subjectAltName=DNS:${DOOR_DOMAIN}`]),
    signed("server", "server"),
    ...request("caller", `${callers}/${CALLER}`),
    signed("caller", "caller"),
    ...request("revoked", `${callers}/CN=TESTER.REVOKED.0000000002`),
    signed("revoked", "caller"),
    ["ca", "-batch", "-config", "ca.cnf", "-revoke", "revoked.pem"],
    ["ca", "-batch", "-config", "ca.cnf", "-gencrl", "-out", "revoked-list.pem"],
    ...request("expired", `${callers}/CN=TESTER.EXPIRED.0000000003`),
    // A month that is over, whenever this is run.
    signed("expired", "caller", ["-startdate", "20240101000000Z", "-enddate", "20240201000000Z"]),
    ...request("outsider", "/C=US/O=Somebody Else/CN=TESTER.OUTSIDER.0000000004"),
    [
      "x509",
      "-req",
      "-in",
      "outsider.csr",
      "-CA",
      "stranger.pem",
      "-CAkey",
      "stranger.key",
      "-CAcreateserial",
      "-days",
      "30",
      "-sha256",
      "-out",
      "outsider.pem",
    ],
  ].reduce((problem, args) => {
    // The first that fails is the one to read; what follows it only fails for it.
    if (problem !== undefined) return problem;

    const made = openssl(args);

    return made.ok ? undefined : `openssl ${args.join(" ")}\n${made.said}`;
  }, undefined);
};

/** A folder renamed, tried again for a while where something has a hand in it. Undefined when it moved. */
const moved = (from, to, tries = 5) => {
  try {
    renameSync(from, to);

    return undefined;
  } catch (cause) {
    if (tries === 0) return String(cause);

    // A scanner, or a folder that is being synced, lets go in a moment.
    pause(2000);

    return moved(from, to, tries - 1);
  }
};

/**
 * The project, made the one `formation create --auth client-certificate`
 * writes, in the place of the one that asks nobody who they are.
 *
 * Created afresh and not edited into shape: what is being proven is what
 * `create` writes for somebody who asks for it. What Terraform knows of the
 * stack, and what its apply wrote for the overlay, are carried over, since
 * the stack is the same one. The project it replaces is kept beside it.
 * Undefined when it was done, and what went wrong when not.
 */
const signingIn = () => {
  // Done by an earlier run of the stage.
  if (existsSync(openProject)) return undefined;

  const made = join(doorDir, "project");

  rmSync(made, { recursive: true, force: true });
  mkdirSync(made, { recursive: true });

  const created = sh(
    process.execPath,
    [
      join(root, "packages", "cli", "dist", "bin.js"),
      "create",
      name,
      "--template",
      template,
      "--auth",
      "client-certificate",
    ],
    { cwd: made },
  );

  if (!created.ok) return created.said;

  const fresh = join(made, name);
  const carried = [
    ["deploy", "terraform", "aws", "terraform.tfstate"],
    ["deploy", "terraform", "aws", "terraform.tfstate.backup"],
    ["deploy", "terraform", "aws", "terraform.tfvars"],
    ["deploy", "terraform", "aws", ".terraform"],
    // Which providers made the stack. Left behind, the `init` that follows
    // would choose again, and a provider released since would show as a
    // plan that is not empty for a reason that is not the way in's.
    ["deploy", "terraform", "aws", ".terraform.lock.hcl"],
    ["deploy", "kubernetes", "aws", "terraform.env"],
    ["deploy", "kubernetes", "aws", "database-ca.pem"],
  ].filter((parts) => existsSync(join(project, ...parts)));

  try {
    carried.forEach((parts) =>
      cpSync(join(project, ...parts), join(fresh, ...parts), { recursive: true }),
    );
  } catch (cause) {
    return String(cause);
  }

  const aside = moved(project, openProject);

  if (aside !== undefined) return aside;

  const inPlace = moved(fresh, project);

  if (inPlace === undefined) return undefined;

  // Put back, so that the state is where `down` looks for it. Where that
  // fails too, it is said where the state is: `down` looks there as well.
  const back = moved(openProject, project);

  return back === undefined
    ? inPlace
    : `${inPlace}\nAnd the project could not be put back: ${back}\nWhat Terraform knows of the stack is in ${openProject}.`;
};

/**
 * What runs in a process of its own to call the way in: each request in
 * turn, by the load balancer's address, under the name its certificate is
 * for, and the answers as one line of JSON. A request that is refused is
 * answered with what refused it.
 *
 * `settle` is asked first, every ten seconds for up to five minutes by the
 * clock, until it is answered 200: a load balancer takes a while to find new
 * servers healthy, and a caller turned away for that would read as one
 * turned away for who they are. Where it never is, nobody else is asked:
 * every answer after would be the same silence, read eleven ways.
 */
const CALLERS = `
import { readFileSync } from "node:fs";
import { request as plainly } from "node:http";
import { request } from "node:https";
import { join } from "node:path";

const [folder, address, name, asked] = process.argv.slice(-4);
const pem = (file) => readFileSync(join(folder, file));
const as = (who) => (who === undefined ? {} : { cert: pem(who + ".pem"), key: pem(who + ".key") });
const one = (spec) =>
  new Promise((resolve) => {
    const answered = (answer) => {
      const socket = answer.socket;
      const how =
        typeof socket.getProtocol === "function"
          ? socket.getProtocol() + " " + socket.getCipher().name
          : "no TLS";

      Array.fromAsync(answer).then(
        (chunks) =>
          resolve({ status: answer.statusCode, body: Buffer.concat(chunks).toString(), how }),
        (error) => resolve({ refused: error.code ?? error.message }),
      );
    };
    const options = {
      host: address,
      port: spec.port ?? 443,
      path: spec.path ?? "/whoami",
      method: spec.method ?? "GET",
      headers: {
        host: name,
        ...(spec.body === undefined ? {} : { "content-type": "application/json" }),
        ...spec.headers,
      },
      timeout: 20000,
      agent: false,
    };
    const sent =
      spec.port === 80
        ? plainly(options, answered)
        : request(
            { ...options, servername: name, ca: pem("authority.pem"), ...as(spec.as), ...spec.tls },
            answered,
          );

    sent.on("timeout", () => sent.destroy(new Error("no answer in 20 seconds")));
    sent.on("error", (error) => resolve({ refused: error.code ?? error.message }));
    sent.end(spec.body === undefined ? undefined : JSON.stringify(spec.body));
  });
const { settle, cases } = JSON.parse(asked);
const until = Date.now() + 5 * 60 * 1000;
// Settled is the way in answering as it will go on answering: with a server
// behind it, 200. Asked with "nobody", the other thing it can settle to: it
// answers, over TLS, and has no server to hand the request to. (No backticks
// in here: this is inside a string that is one.)
const steady = (answer) =>
  settle.nobody === true ? answer.status >= 500 : answer.status === 200;
const settled = async () => {
  const answer = await one(settle);

  if (steady(answer)) return { ok: true };

  if (Date.now() > until) return { ok: false, last: answer };

  await new Promise((resolve) => setTimeout(resolve, 10000));

  return settled();
};
const ready = await settled();
const answers = ready.ok
  ? await cases.reduce(
      async (before, spec) => [...(await before), await one(spec)],
      Promise.resolve([]),
    )
  : [];

console.log(JSON.stringify({ ready, answers }));
`;

/**
 * The way in's answers to these callers, in the order asked, and what stood
 * in the way of asking them if anything did: the way in never settling, or
 * the script that asks not finishing. Twelve minutes is five to settle, and
 * every caller taking the twenty seconds a request is given.
 */
const calling = (address, cases, settle) => {
  const ran = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      CALLERS,
      doorDir,
      address,
      DOOR_DOMAIN,
      JSON.stringify({ settle, cases }),
    ],
    { cwd: work, env, encoding: "utf8", timeout: 12 * MINUTE, killSignal: "SIGTERM" },
  );
  const line = (ran.stdout ?? "").trim().split("\n").at(-1) ?? "";

  if (!line.startsWith("{")) {
    return {
      problem: `the script that calls did not finish:\n${lastLines(`${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error === undefined ? "" : String(ran.error)}`)}`,
      answers: [],
    };
  }

  const { ready, answers } = JSON.parse(line);

  return {
    problem: ready.ok
      ? undefined
      : `asked ${JSON.stringify(settle)} every ten seconds for five minutes, it never answered ${settle.nobody === true ? "that it has no server to hand a request to (a status of 500 or more)" : "200"}. The last answer: ${JSON.stringify(ready.last)}`,
    answers,
  };
};

/**
 * An answer, to print beside a finding that did not hold. Where there was
 * none it says so in words: `JSON.stringify(undefined)` is `undefined`, which
 * is how a finding is told it held.
 */
const shown = (answer) => JSON.stringify(answer) ?? "nothing was answered";

// What is not the load balancer turning a caller away: nothing there to ask,
// nothing heard back, or this side declining the load balancer's own
// certificate. Each of them ends a request as a refusal does, and counted as
// one would pass every caller's finding with no load balancer asked at all.
const NOT_A_REFUSAL =
  /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|no answer|UNABLE_TO|DEPTH_ZERO|SELF_SIGNED|CERT_|ERR_TLS_CERT)/;

/**
 * The project's servers as the cluster has them now, and whether each is
 * ready and staying. Or, asked for `web`, the pods that serve its app.
 */
const servers = (component = "api") => {
  const listed = kubectl([
    "get",
    "pods",
    "--selector",
    `app.kubernetes.io/name=${name},app.kubernetes.io/component=${component}`,
    "--output",
    "json",
  ]);

  return !listed.ok
    ? []
    : JSON.parse(listed.stdout).items.map((pod) => ({
        name: pod.metadata.name,
        address: pod.status.podIP ?? "",
        image: pod.spec.containers[0].image,
        // One being replaced is still Running, and still has its address,
        // for as long as it takes to stop.
        serving:
          pod.metadata.deletionTimestamp === undefined &&
          (pod.status.conditions ?? []).some(
            (condition) => condition.type === "Ready" && condition.status === "True",
          ),
      }));
};

const door = () => {
  if (!needs("openssl answers", sh("openssl", ["version"], { cwd: work }))) return false;

  // Asked before anything is made or moved: a way in is added to a stack,
  // and in a folder no stack was made in the next thing to go wrong would be
  // a certificate handed to AWS in no region anybody chose.
  const region = output("region");

  if (
    !found(
      "Terraform says which region the stack is in",
      /^[a-z0-9-]+$/.test(region)
        ? undefined
        : `terraform output region said "${region}". Is ${work} the folder a stack was made in?`,
    )
  ) {
    return false;
  }

  // Who may reach the way in is who may reach the cluster, read from what
  // an earlier stage wrote in the project's terraform.tfvars. With nothing
  // there the line written below would be `door_access_cidrs = ` and no
  // more, and Terraform would stop at its grammar and not at the question.
  if (
    !found(
      "the project's terraform.tfvars says who may reach the cluster, which is who may reach the way in",
      kept("api_access_cidrs") === ""
        ? `${variablesFile} has no line for api_access_cidrs. The stage that makes the stack writes it: run that one in ${work} first, or write the line.`
        : undefined,
    )
  ) {
    return false;
  }

  mkdirSync(doorDir, { recursive: true });

  if (
    !found(
      "an authority of this run's own, a certificate for the name, and four callers' certificates",
      certificates(),
    ) ||
    !found(
      `the project is the one formation create ${name} --template ${template} --auth client-certificate writes, with what Terraform knows carried over`,
      signingIn(),
    )
  ) {
    return false;
  }

  if (!existsSync(certificateFile)) {
    const imported = sh(
      "aws",
      [
        "acm",
        "import-certificate",
        "--region",
        region,
        "--certificate",
        "fileb://server.pem",
        "--private-key",
        "fileb://server.key",
        "--certificate-chain",
        "fileb://authority.pem",
        "--tags",
        `Key=project,Value=${name}`,
        "--query",
        "CertificateArn",
        "--output",
        "text",
      ],
      { cwd: doorDir },
    );

    if (!needs("aws acm import-certificate: the certificate for the name", imported)) return false;

    // Kept, because Terraform does not know of it: `down` deletes it by this.
    writeFileSync(certificateFile, `${imported.stdout}\n`);
  }

  const certificate = readFileSync(certificateFile, "utf8").trim();
  const doorVariablesFile = join(terraformDir, "door.auto.tfvars");
  /** The project's door.auto.tfvars: a way in, and whether it asks callers for a certificate. */
  const doorVariables = (asking) =>
    [
      `domain          = "${DOOR_DOMAIN}"`,
      `certificate_arn = "${certificate}"`,
      // Who may reach the way in has to be said once there is one. It is
      // who may reach the cluster: this machine, which is where every caller
      // below calls from.
      `door_access_cidrs = ${kept("api_access_cidrs")}`,
      ...(asking
        ? [
            'client_ca_bundle = "authorities.pem"',
            `client_issuers = ${JSON.stringify(PROOF_ISSUERS)}`,
            'client_revocation_lists = ["revoked.pem"]',
          ]
        : []),
      "",
    ].join("\n");
  const doorEnv = () => {
    const file = join(doorOverlayDir, "door.env");

    return existsSync(file) ? readFileSync(file, "utf8") : "there is no door.env";
  };
  const applied = (title) => {
    const ran = terraform(["apply", "-auto-approve", "-input=false"], {
      live: true,
      timeout: 60 * MINUTE,
    });

    if (!found(title, ran.ok ? undefined : "it did not finish: see what it printed above")) {
      return false;
    }

    // 0 is nothing to do, 2 is something to do, 1 is an error.
    const again = terraform(["plan", "-detailed-exitcode", "-input=false", "-no-color"]);

    found(
      `after it, a second terraform plan finds nothing to do`,
      again.ok ? undefined : again.said,
    );

    return true;
  };
  /** Where the way in is, once Terraform has made it. Asked for each time, since it is not there before. */
  const addressed = () => {
    const address = output("door_address");

    // Asked of nothing, a request goes to this machine, is refused there,
    // and every caller the load balancer should refuse reads as refused.
    return found(
      "Terraform says where the way in is",
      /^[a-z0-9.-]+$/i.test(address)
        ? undefined
        : `terraform output door_address said "${address}"`,
    )
      ? address
      : undefined;
  };
  // The service's own, behind /api where an app is in front. The tier in
  // front has a /health too, which says nothing of the service: settled by
  // that, the first caller could arrive before a restarted service does.
  const health = { path: outside("/health") };

  if (
    !needs(
      "terraform init, in the project that signs callers in",
      terraform(["init", "-input=false"]),
    )
  ) {
    return false;
  }

  // ---- A way in that asks nobody for a certificate
  //
  // Done unless the authorities are named already, which is a stage that
  // stopped part way through: that one goes on from the authorities. A
  // stage that ran to its end took them away again as its last step, and a
  // second run of it begins here, as the first did.
  const named =
    existsSync(doorVariablesFile) &&
    readFileSync(doorVariablesFile, "utf8").includes("client_ca_bundle");
  const unasked = () => {
    writeFileSync(doorVariablesFile, doorVariables(false));
    console.log("\n  terraform apply, with a domain and a certificate: the load balancer.\n");

    if (!applied("terraform apply, with a domain, a certificate and who may reach it")) {
      return false;
    }

    // The load balancer's own record of who asked it for what, asked of AWS:
    // that it was told to write one, to the bucket Terraform made.
    const logging = sh(
      "aws",
      [
        "elbv2",
        "describe-load-balancer-attributes",
        "--region",
        region,
        "--load-balancer-arn",
        sh(
          "aws",
          [
            "elbv2",
            "describe-load-balancers",
            "--region",
            region,
            "--names",
            `${name.slice(0, 27)}-door`,
            "--query",
            "LoadBalancers[0].LoadBalancerArn",
            "--output",
            "text",
          ],
          { cwd: work },
        ).stdout,
        "--query",
        "Attributes[?Key=='access_logs.s3.enabled' || Key=='access_logs.s3.bucket'].Value",
        "--output",
        "text",
      ],
      { cwd: work },
    );

    found(
      "AWS says the load balancer writes its requests to the bucket Terraform made for them",
      logging.ok &&
        logging.stdout.split(/\s+/).includes("true") &&
        logging.stdout.split(/\s+/).includes(output("door_logs"))
        ? undefined
        : logging.said,
    );

    found(
      "the apply wrote door.env beside the overlay with the way in, naming a target group, that nothing is checked, and no header yet",
      /^\s*target_group=arn:/m.test(doorEnv()) &&
        /^\s*checks=nothing\s*$/m.test(doorEnv()) &&
        /^\s*subject_header=\s*$/m.test(doorEnv()) &&
        /^\s*issuer_header=\s*$/m.test(doorEnv()) &&
        /^\s*issuers=\s*$/m.test(doorEnv())
        ? undefined
        : doorEnv(),
    );

    const kustomization = join(overlayDir, "kustomization.yaml");

    writeFileSync(
      kustomization,
      readFileSync(kustomization, "utf8").replace(/newTag: "[^"]+"/, `newTag: "${DOOR_TAG}"`),
    );

    // The registry keeps a tag as it was first pushed and refuses a second
    // push of it, so a release an earlier run of the stage pushed is left.
    const pushed = sh(
      "aws",
      [
        "ecr",
        "describe-images",
        "--region",
        region,
        "--repository-name",
        output("registry").split("/").slice(1).join("/"),
        "--image-ids",
        `imageTag=${DOOR_TAG}`,
      ],
      { cwd: work },
    ).ok;
    const password = pushed
      ? { ok: true, stdout: "" }
      : sh("aws", ["ecr", "get-login-password", "--region", region]);

    if (
      !needs(
        pushed
          ? `release ${DOOR_TAG} is in the registry, from an earlier run of the stage`
          : "aws ecr get-login-password",
        password,
      ) ||
      !inTurn([...(pushed ? [] : pushing(password.stdout)), UNBOUND, ...applying("aws-door")])
    ) {
      return false;
    }

    // A new server may be a while in coming: a machine to put it on, and an
    // image to fetch. So it is what it says that is waited for, for up to
    // five minutes, and not a rollout timing out, which a slow start does too.
    const saying = (tries) => {
      const said = servers()
        .filter((pod) => pod.image.endsWith(`:${DOOR_TAG}`))
        .map(
          (pod) =>
            `${kubectl(["logs", pod.name, "--tail", "20"]).said}\n${kubectl(["logs", pod.name, "--previous", "--tail", "20"]).said}`,
        )
        .join("\n");

      if (/CLIENT_CERT_SUBJECT_HEADER/.test(said) || tries === 0) return said;

      pause(15000);

      return saying(tries - 1);
    };
    const said = saying(20);
    const rollout = kubectl(
      ["rollout", "status", `deployment/${name}`, "--namespace", name, "--timeout=30s"],
      { timeout: 2 * MINUTE },
    );

    found(
      "behind a load balancer that checks no certificates, the servers that go by one do not start, and say why",
      !rollout.ok && /CLIENT_CERT_SUBJECT_HEADER/.test(said)
        ? undefined
        : `kubectl rollout status: ${rollout.said}\nthe new servers said:\n${said}`,
    );

    const address = addressed();

    if (address === undefined) return false;

    // The servers still up are the ones that ask nobody, from before the
    // way in. They are no longer behind the Service, and so not behind the
    // way in: the overlay has every Service ask for the mark of what the
    // load balancer checks, and they were started before there was one. The
    // servers that carry the mark are the ones that did not start. So the
    // way in answers, and has no server to hand a request for the service
    // to: 503 from the load balancer itself, or in front of an app, where
    // the pods that serve it do start, whatever those answer when the
    // service behind them is not there.
    const { problem, answers } = calling(address, [{ ...health, port: 80 }, health], {
      ...health,
      nobody: true,
    });
    const [plain, unserved] = answers;

    if (
      !found(
        "the way in answers over HTTPS, under the certificate for the name, and has no server to hand a request to",
        problem,
      )
    ) {
      return false;
    }

    found(
      "a request for the service is answered by no server, while the only ones marked for this load balancer are the ones that did not start",
      unserved?.status >= 500 ? undefined : shown(unserved),
    );

    // Not answering at all is the answer wanted here, a timeout included.
    found("nothing answers on port 80", plain?.refused !== undefined ? undefined : shown(plain));

    return true;
  };

  if (named) {
    console.log(
      "\n  The way in was made, and its first half asked, by an earlier run of the stage. Going on from the authorities.\n",
    );
  } else if (!unasked()) {
    return false;
  }

  // ---- The authorities named

  copyFileSync(join(doorDir, "authority.pem"), join(terraformDir, "authorities.pem"));
  copyFileSync(join(doorDir, "revoked-list.pem"), join(terraformDir, "revoked.pem"));
  writeFileSync(doorVariablesFile, doorVariables(true));
  console.log("\n  terraform apply, with the authorities callers' certificates are signed by.\n");

  if (
    !applied(
      "terraform apply -var client_ca_bundle -var client_issuers -var client_revocation_lists",
    )
  ) {
    return false;
  }

  found(
    "door.env names the header the load balancer writes a caller's certificate in, and says certificates are checked",
    new RegExp(`^\\s*subject_header=${SUBJECT_HEADER}\\s*$`, "m").test(doorEnv()) &&
      /^\s*checks=certificates\s*$/m.test(doorEnv())
      ? undefined
      : doorEnv(),
  );
  found(
    "and the header it writes the certificate's issuer in, with the issuers whose certificates sign people in",
    new RegExp(`^\\s*issuer_header=${ISSUER_HEADER}\\s*$`, "m").test(doorEnv()) &&
      doorEnv().includes(`issuers=${JSON.stringify(PROOF_ISSUERS)}`)
      ? undefined
      : doorEnv(),
  );

  // The three lines the top of the project's overlay gives for a change of
  // what the load balancer checks, of which the apply above was the first.
  // Nothing is restarted: the mark of what is checked is a label on every
  // pod, a new one is a change to the pods, and each tier is replaced by
  // the apply, reading its settings as it starts.
  if (
    !inTurn([
      UNBOUND,
      [
        "kubectl apply --kustomize deploy/kubernetes/aws-door, now that it names the header",
        () => kubectl(["apply", "--kustomize", "deploy/kubernetes/aws-door"]),
      ],
      [
        "told the header, the servers that go by a certificate start, with no restart asked for",
        rolledOut,
      ],
    ])
  ) {
    return false;
  }

  // And what is behind the way in is only what was started for a load
  // balancer that checks certificates: each Service asks its pods for that
  // mark. It is the Service that is asked, and not the pods counted: the
  // ones just replaced are a while in going, and are behind nothing.
  const marks = deployments.map(
    (service) =>
      `${service}=${
        kubectl([
          "get",
          "service",
          service,
          "--namespace",
          name,
          "--output",
          "jsonpath={.spec.selector.door-checks}",
        ]).stdout
      }`,
  );

  found(
    "every Service sends only to pods started for a load balancer that checks certificates",
    marks.every((mark) => mark.endsWith("=certificates")) ? undefined : marks.join(", "),
  );

  // ---- Who is let in

  const address = addressed();

  if (address === undefined) return false;

  // Who a caller is, asked of the service: behind /api where an app is in front.
  const who = { path: outside("/whoami") };
  const good = { ...who, as: "caller" };
  const claiming = { ...who, headers: { [SUBJECT_HEADER]: SOMEBODY_ELSE } };
  const { problem, answers } = calling(
    address,
    [
      who,
      good,
      { ...good, ...claiming },
      {
        ...good,
        headers: {
          [SUBJECT_HEADER.toLowerCase()]: [SOMEBODY_ELSE, "CN=AND.ANOTHER.8888888888"],
          "X-Amzn-Mtls-Clientcert": "not a certificate",
        },
      },
      // The issuer's header, to the pattern of the subject's above: a caller
      // with a good certificate names another issuer the service counts.
      // First run against AWS on 10 December 2026, where the caller was let
      // in under their certificate's own issuer.
      { ...good, headers: { [ISSUER_HEADER]: CLAIMED_ISSUER } },
      { ...who, as: "revoked" },
      { ...who, as: "expired" },
      { ...who, as: "outsider" },
      claiming,
      {
        ...good,
        path: outside("/tasks"),
        method: "POST",
        body: { title: "Written through the way in" },
      },
      { ...good, ...health, tls: { maxVersion: "TLSv1.2" } },
      {
        ...good,
        ...health,
        // Offered in earnest: left at its defaults, the client refuses to
        // speak TLS 1.1 itself, and that would read as the load balancer's doing.
        tls: { minVersion: "TLSv1", maxVersion: "TLSv1.1", ciphers: "DEFAULT@SECLEVEL=0" },
      },
      // The app's page, where there is an app. Last, so that the answers
      // before it are the same ones in the same places either way.
      ...(fronted ? [{ ...good, path: "/" }] : []),
    ],
    { ...good, ...health },
  );

  // Nobody was asked where this did not hold, so nothing below could be read.
  if (
    !found(
      "the way in answers a caller with a good certificate, once its servers are found healthy",
      problem,
    )
  ) {
    return false;
  }

  const [
    nobody,
    known,
    claimed,
    claimedTwice,
    claimedIssuer,
    takenBack,
    pastDate,
    outsider,
    claimedByNobody,
    written,
    modern,
    old,
    page,
  ] = answers;
  const refused = (answer) =>
    typeof answer?.refused === "string" && !NOT_A_REFUSAL.test(answer.refused)
      ? undefined
      : shown(answer);
  const told = (answer) =>
    answer?.status === 200 &&
    answer.body.includes(CALLER) &&
    !answer.body.includes("SOMEBODY") &&
    !answer.body.includes("ANOTHER")
      ? undefined
      : shown(answer);

  found("a caller with no certificate is refused while the connection is made", refused(nobody));
  found("so is one whose certificate the authority took back", refused(takenBack));
  found("so is one whose certificate is past its date", refused(pastDate));
  found("so is one whose certificate an authority nobody named signed", refused(outsider));
  found(
    `a caller with a good certificate is told by ${outside("/whoami")} who they are`,
    told(known),
  );
  found(
    "and under which authority, which is the one the service was told of",
    known?.status === 200 && known.body.includes(PROOF_ISSUER) ? undefined : shown(known),
  );
  found(
    "the same caller claiming in the load balancer's header to be somebody else is still themselves",
    told(claimed),
  );
  found(
    "and claiming it twice, in lower case, with a certificate header of their own",
    told(claimedTwice),
  );
  // The load balancer's own has to win. Handed on in place of its own, the
  // caller's header has them let in under the issuer they chose, which is in
  // the answer. Handed on beside its own, it is two headers and the caller is
  // nobody: not a hole, and not a load balancer that wrote over it either,
  // so it fails here and says which.
  found(
    "the same caller naming another listed issuer in the load balancer's header is let in under their certificate's own",
    claimedIssuer?.status === 200 &&
      claimedIssuer.body.includes(CALLER) &&
      claimedIssuer.body.includes(PROOF_ISSUER) &&
      !claimedIssuer.body.includes(CLAIMED_ISSUER)
      ? undefined
      : shown(claimedIssuer),
  );
  found(
    "a caller with no certificate who claims to be somebody is refused like any other",
    refused(claimedByNobody),
  );
  found(
    "a caller with a good certificate writes a record through the way in",
    written?.status === 201 ? undefined : shown(written),
  );

  if (fronted) {
    found(
      "a caller with a good certificate is served the app's page",
      isThePage(page) ? undefined : shown(page),
    );
  }

  const recordedAs = kubectl([
    "logs",
    "--selector",
    `app.kubernetes.io/name=${name},app.kubernetes.io/component=api`,
    "--tail",
    "200",
    "--prefix=false",
  ])
    .said.split("\n")
    .filter((line) => line.includes('"operation"'));

  found(
    "the record of who changed what names them",
    recordedAs.some((line) => line.includes(CALLER)) ? undefined : recordedAs.join("\n"),
  );
  found(
    "TLS 1.2 is accepted",
    modern?.status === 200 && /^TLSv1\.2/.test(modern.how) ? undefined : shown(modern),
  );
  found("TLS 1.1 is not", refused(old));

  // From a container, because the machine's own OpenSSL may be older than
  // the key exchange: the one in this image is the one that asked the
  // database the same thing.
  const offered = sh(
    "docker",
    [
      "run",
      "--rm",
      "--volume",
      `${doorDir}:/p:ro`,
      "postgres:18",
      "sh",
      "-c",
      `echo | openssl s_client -connect ${address}:443 -servername ${DOOR_DOMAIN} -CAfile /p/authority.pem -cert /p/caller.pem -key /p/caller.key -groups ${POST_QUANTUM} 2>&1`,
    ],
    { cwd: work, timeout: 5 * MINUTE },
  );

  found(
    "a client offering the post-quantum key exchange alone is given it",
    new RegExp(`Negotiated TLS1\\.3 group: ${POST_QUANTUM}`).test(offered.said)
      ? undefined
      : lastLines(offered.said, 30),
  );

  // The load balancer is believed about who is calling, so nothing else may
  // reach a server to say. The port is the one the template's servers listen
  // on. The server asked for is one that is ready and staying, and is looked
  // for again afterwards: not reaching one that had gone shows nothing.
  //
  // In front of an app there are two tiers to try. The pods that serve it
  // pass on whatever header they are sent, so reaching one of those is
  // reaching the service with a name of the stranger's choosing.
  const knocked = (component, port, path) => {
    const target = servers(component).find((pod) => pod.serving && pod.address !== "");

    if (target === undefined) return `no pod of the ${component} tier that is ready was found`;

    const knock = `if timeout 8 bash -c 'exec 3<>/dev/tcp/${target.address}/${port} && printf "GET ${path} HTTP/1.1\\r\\nHost: x\\r\\n${SUBJECT_HEADER}: ${SOMEBODY_ELSE}\\r\\nConnection: close\\r\\n\\r\\n" >&3 && cat <&3'; then echo; echo ANSWERED; else echo NOT REACHED; fi`;
    const stranger = inPod("formation-proof-stranger", "postgres:18", knock);

    return !servers(component).some((pod) => pod.serving && pod.address === target.address)
      ? `the pod asked for (${target.name}) went away while it was asked for, so this shows nothing`
      : /NOT REACHED/.test(stranger) && !stranger.includes("SOMEBODY")
        ? undefined
        : stranger;
  };

  found(
    "a pod that is not the project's cannot reach a server to tell it who is calling",
    knocked("api", 3000, "/whoami"),
  );

  if (fronted) {
    found(
      "nor a pod that serves the app, which would pass on what it was told",
      knocked("web", 8080, "/api/whoami"),
    );
  }

  // ---- The check taken off again
  //
  // What the target group and the listener are replaced for (the project's
  // door.tf). The servers running now believe the header that names a
  // caller's certificate. Terraform alone is applied, with the authorities
  // taken away, and nothing is done to the cluster: this is the moment
  // between the two, which the three lines are there to make safe. A
  // caller with no certificate, who writes the header, has to be answered
  // by no server. Answered by one, they would be told they are whoever they
  // wrote.
  //
  // It is the last thing the stage does, and the stage is left there: a way
  // in that checks nothing, with nothing behind it. A second run of the
  // stage finds no authorities named and begins from that.
  writeFileSync(doorVariablesFile, doorVariables(false));
  console.log("\n  terraform apply, with the authorities taken away again.\n");

  if (!applied("terraform apply, with client_ca_bundle taken away")) return false;

  found(
    "door.env says nothing is checked, names no header, and names another target group than the one the servers are bound to",
    /^\s*checks=nothing\s*$/m.test(doorEnv()) &&
      /^\s*subject_header=\s*$/m.test(doorEnv()) &&
      /^\s*target_group=arn:\S+-door\//m.test(doorEnv())
      ? undefined
      : doorEnv(),
  );

  const off = addressed();

  if (off === undefined) return false;

  const pretended = calling(off, [claiming, { ...claiming, path: outside("/tasks") }], {
    ...health,
    nobody: true,
  });

  if (
    !found(
      "with the check taken off and the overlay not yet applied, the way in answers and has no server to hand a request to",
      pretended.problem,
    )
  ) {
    return false;
  }

  found(
    "a caller with no certificate who writes the header is answered by no server, though the servers that would believe it are still running",
    pretended.answers.length === 2 &&
      pretended.answers.every((answer) => answer?.status >= 500) &&
      servers().some((pod) => pod.serving)
      ? undefined
      : `${pretended.answers.map(shown).join("\n")}\nservers still running: ${servers().filter((pod) => pod.serving).length}`,
  );

  return true;
};

/**
 * The certificate for the way in's name, deleted. AWS goes on saying it is in
 * use for a while after the listener that used it is gone, so that answer is
 * waited out, for six minutes. One already gone is one deleted. Its region is
 * read off its own name: by now Terraform has nothing left to say it.
 */
const forgetting = (arn, tries = 12) => {
  const deleted = sh(
    "aws",
    ["acm", "delete-certificate", "--certificate-arn", arn, "--region", arn.split(":")[3] ?? ""],
    { cwd: work },
  );

  if (/ResourceNotFound/.test(deleted.said)) return { ...deleted, ok: true };

  if (deleted.ok || tries === 0 || !/ResourceInUse/.test(deleted.said)) return deleted;

  pause(30000);

  return forgetting(arn, tries - 1);
};

const down = () => {
  // Where swapping the project in failed half way, what Terraform knows is in
  // the folder the old project was moved to, and nothing is where it is
  // looked for. Put back, or nothing below would find anything to destroy.
  if (
    !existsSync(project) &&
    existsSync(openProject) &&
    !found(
      "the project is back where the state is looked for, after a swap that failed",
      moved(openProject, project),
    )
  ) {
    return false;
  }

  const registry = existsSync(join(terraformDir, "terraform.tfstate")) ? output("registry") : "";

  if (registry !== "") {
    sh("docker", ["logout", registry.split("/")[0]], { cwd: work });
    // The release that is deployed, and the one before the way in if there was one.
    [overlayDir, join(openProject, "deploy", "kubernetes", "aws")]
      .filter((directory) => existsSync(join(directory, "kustomization.yaml")))
      .forEach((directory) =>
        sh("docker", ["rmi", "--force", `${registry}:${tagOf(directory)}`], { cwd: work }),
      );
  }

  const region = existsSync(join(terraformDir, "terraform.tfstate")) ? output("region") : "";

  // A state with nothing in it is a stack already destroyed, by an earlier
  // `down` that stopped after it. The apply below is of the whole
  // configuration: run again over nothing, it would make the stack a second
  // time in order to destroy it.
  const known = existsSync(join(terraformDir, "terraform.tfstate"))
    ? terraform(["state", "list"])
    : { ok: true, stdout: "" };
  const standing = !(known.ok && known.stdout === "");
  const destroying = () => {
    // The way down the project's README gives. As created, the database cannot
    // be deleted, so a destroy on its own would stop there.
    writeFileSync(join(terraformDir, "terraform.tfvars"), variables(true));
    console.log("\n  terraform apply, with disposable = true, and then terraform destroy.\n");

    const declared = terraform(["apply", "-auto-approve", "-input=false"], {
      live: true,
      timeout: 60 * MINUTE,
    });

    // An apply is of the whole configuration. Over a stack whose first apply
    // stopped part way it tries again to make what failed, stops where that
    // stopped, and has then declared nothing: the first run of this against
    // such a stack destroyed nothing and left all of it billed. So what holds a
    // destroy back is declared disposable by name, of whatever was made. One
    // that was never made is not named: naming it would make it.
    const narrowed = declared.ok
      ? undefined
      : (() => {
          const made = terraform(["state", "list"]).stdout.split(/\r?\n/);
          const held = HELD.filter((address) => made.includes(address));

          console.log(
            `\n  That apply did not finish, so the stack was never whole. Declaring disposable only what holds a destroy back: ${held.length === 0 ? "nothing of it was made" : held.join(", ")}.\n`,
          );

          return held.length === 0
            ? { ok: true }
            : terraform(
                [
                  "apply",
                  "-auto-approve",
                  "-input=false",
                  ...held.map((address) => `-target=${address}`),
                ],
                { live: true, timeout: 60 * MINUTE },
              );
        })();

    // It is a finding either way: a whole stack's apply finishes. Only when
    // nothing could be declared is there no point in going on to destroy.
    found(
      "terraform apply -var disposable=true",
      declared.ok
        ? undefined
        : narrowed?.ok === true
          ? "it did not finish as a whole: see what it printed above. What holds a destroy back was declared disposable by name instead"
          : "it did not finish, and neither did declaring the database and the registry disposable by name: see what it printed above",
    );

    if (!declared.ok && narrowed?.ok !== true) return false;

    const destroyed = terraform(["destroy", "-auto-approve", "-input=false"], {
      live: true,
      timeout: 60 * MINUTE,
    });

    if (
      !found(
        "terraform destroy",
        destroyed.ok
          ? undefined
          : "it did not finish: see what it printed above, and do not delete the folder, which holds the state",
      )
    ) {
      return false;
    }

    return true;
  };

  if (!standing) {
    console.log("\n  Terraform's state has nothing in it: the stack is already destroyed.\n");
  } else if (!destroying()) {
    return false;
  }

  // The certificate for the way in's name was handed to AWS by this script
  // and not by Terraform, which has just destroyed the one thing that used
  // it. Where it cannot be deleted the folder is kept, since the file that
  // says which certificate it is is in it.
  const forgotten =
    !existsSync(certificateFile) ||
    needs(
      "aws acm delete-certificate: the certificate made for the way in",
      forgetting(readFileSync(certificateFile, "utf8").trim()),
    );

  // Not asked for a second time by a `down` run again.
  if (forgotten) rmSync(certificateFile, { force: true });

  // What AWS itself says still carries the project's tag. The tagging API
  // goes on listing some things for a while after they are gone, so what it
  // lists is shown and is for a person to read, not a verdict.
  //
  // A role may be allowed to make and destroy all of this and not to ask the
  // tagging API anything (`tag:GetResources`). Its refusal has no output
  // either, and the first whole run printed "nothing" for one: an answer
  // that was never given is said to be that, and not good news.
  const left = sh(
    "aws",
    [
      "resourcegroupstaggingapi",
      "get-resources",
      "--tag-filters",
      `Key=project,Values=${name}`,
      "--query",
      "ResourceTagMappingList[].ResourceARN",
      "--output",
      "text",
      ...(region === "" ? [] : ["--region", region]),
    ],
    { cwd: work },
  );

  // One thing is expected to be listed, and is not a leak: the project's
  // key. A destroy does not delete a key. It asks KMS to, and KMS keeps it,
  // unusable, for the days it was told to wait (seven, for a stack declared
  // disposable), and the tagging API is expected to list it for all of
  // them, since its tags are still on it. So each key in the list is asked
  // of KMS, and one that is waiting to be deleted is said to be that, with
  // the day it goes. A key in any other state was not asked to be deleted
  // and is left like anything else, and so is one KMS would not answer
  // about: neither is taken for good news.
  //
  // First run on 10 December 2026, where the key was listed, waiting to be
  // deleted, and was told apart from what else was listed.
  const arns = left.ok ? left.stdout.split(/\s+/).filter((arn) => arn !== "") : [];
  const states = arns
    .filter((arn) => /^arn:[^:]+:kms:[^:]*:[^:]*:key\//.test(arn))
    .map((arn) => {
      const described = sh(
        "aws",
        [
          "kms",
          "describe-key",
          "--key-id",
          arn,
          "--query",
          "KeyMetadata.[KeyState,DeletionDate]",
          "--output",
          "text",
          ...(region === "" ? [] : ["--region", region]),
        ],
        { cwd: work },
      );
      const [state = "", until = ""] = described.ok ? described.stdout.split(/\s+/) : [];

      return { arn, state, until };
    });
  const waiting = states.filter(({ state }) => state === "PendingDeletion");
  const others = arns
    .filter((arn) => !waiting.some((key) => key.arn === arn))
    .map((arn) => {
      const key = states.find((known) => known.arn === arn);

      return key === undefined
        ? arn
        : `${arn}  (a key that is NOT waiting to be deleted: ${key.state === "" ? "KMS did not say what state it is in" : key.state})`;
    });

  const listed = !left.ok
    ? `AWS did not say (this role may not ask). Look for yourself.\n${left.said}`
    : others.length === 0
      ? "nothing"
      : `\n${others.join("\n")}`;

  console.log(`\n  still listed by AWS under the tag project=${name}: ${listed}\n`);

  if (waiting.length > 0) {
    console.log(
      `  and, as expected, the key it was encrypted with, which cannot be used and which KMS deletes on the day beside it:\n${waiting.map(({ arn, until }) => `${arn}  ${until}`).join("\n")}\n`,
    );
  }

  return forgotten;
};

// ---- Running it ------------------------------------------------------------------------

const run = {
  up,
  deploy,
  check: () =>
    needs("the pod that runs the TypeScript template's code has its two files", nodeSource()) &&
    check(),
  door,
  down,
};

console.log(`prove-aws: ${name}, kept in ${work}\n`);

// Run whole, `down` happens whatever the stages before it found. Run in
// stages, each stops at the first thing that did not hold.
const before = asked.filter((stage) => stage !== "down");
const reached = before.every((stage) => {
  console.log(`\n${stage}`);

  // A stage that throws has failed, and is not the end of the run: what
  // follows the stages, run whole, is everything being taken down.
  try {
    return run[stage]();
  } catch (cause) {
    return found(
      `the ${stage} stage ran to its end`,
      cause instanceof Error ? (cause.stack ?? String(cause)) : String(cause),
    );
  }
});

if (asked.includes("down")) {
  console.log("\ndown");

  if (down() && whole)
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}

const failures = findings.filter((finding) => finding.problem !== undefined);

console.log(
  `\nprove-aws: ${findings.length - failures.length} of ${findings.length} held in ${elapsed()}.${failures.length === 0 ? "" : `\n\nDid not hold:\n${failures.map((finding) => `  ${finding.title}`).join("\n")}`}${reached ? "" : "\nIt stopped before the end."}${asked.includes("down") ? "" : `\n\nEVERYTHING IS STILL UP AND BEING BILLED. To take it down: node scripts/prove-aws.mjs down --dir "${work}"`}`,
);

process.exitCode = failures.length === 0 && reached ? 0 : 1;
