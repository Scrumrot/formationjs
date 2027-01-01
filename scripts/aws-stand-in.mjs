// What can be checked of a created project's AWS deployment with no AWS
// account, for both clean-room journeys.
//
// Terraform for a cloud cannot be applied in CI: it needs an account, and
// makes things that cost money. So two narrower things are checked here, and
// the apply itself is done by hand (`scripts/prove-aws.mjs`):
//
//   terraformChecks   the project's own Terraform is formatted, is valid, and
//                     passes its own tests, which run against providers that
//                     make nothing
//
//   awsOverlay        the project's own overlay for AWS, deployed on a real
//                     cluster, with a stand-in for each thing Terraform would
//                     have made: a registry's name on the image, a
//                     Postgres whose certificate is signed by an authority the
//                     pods are handed, as RDS's is, the addresses that
//                     Postgres is at, as the network the overlay's policy
//                     lets the service out to, and the address this
//                     cluster's DNS answers at, as the one the policy lets
//                     names be asked of
//
//                     The database's password is the one thing stood in
//                     for by changing what is applied. On AWS a pod mounts
//                     it from Secrets Manager, through a driver the cluster
//                     here does not have and an account AWS would have to
//                     let in. So the overlay is built and held, as it is,
//                     to naming the secret Terraform named and to mounting
//                     it where the server reads its password
//                     (`passwordFaults`), and what is applied is that
//                     overlay with the one volume swapped for a Secret
//                     this makes, holding the stand-in database's password
//                     under the same file name. What that shows is the half
//                     the project's own files decide: that the server and
//                     the migration sign in with what is in that file and
//                     with nothing in their address. It does not show the
//                     driver, the role or the secret: only an apply does
//
//                     and then the overlay with a way in (aws-door), built
//                     and not applied: the load balancer is AWS's, and what
//                     binds pods to it is a kind of thing only an EKS
//                     cluster has. What is checked is that the facts
//                     Terraform writes land where the overlay says they do,
//                     and that the pods behind the way in are marked with
//                     what it checks of a caller
//
//                     For a project that goes by a certificate it is that
//                     overlay that is applied, since under the other its
//                     servers are told nothing and stop: with a stand-in
//                     for the kind of thing that binds pods, a door.env
//                     that says certificates are checked, and a stand-in for
//                     the load balancer in front (balancer-stand-in.mjs),
//                     which every request of the step goes through, as a
//                     caller with a certificate, with none, or with one
//                     signed by somebody else. Then the change of what the
//                     load balancer checks, by the three lines the
//                     overlay's own file gives for it (`checksChanged`)
//
// Both overlays are also held, as built, to what every overlay of a project
// has to hold (overlay-rules.mjs): the project's own namespace, what that
// namespace asks of a pod, and policies that let a pod out to somebody named.
//
// The second is where the two halves meet. Terraform writes two files, one
// of which holds the database's URL, the overlay mounts the other where the
// URL says it is, and all of that is strings in three languages. It also
// shows that the check the URL
// asks for is made: a database answering under another name is refused first.
//
// Each returns { kind: "held" } or { kind: "failed", why, output }, and
// neither depends on which journey is asking.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { BALANCER_PORT, CONTROL_PORT, VERIFY_HEADERS, askedThrough } from "./balancer-stand-in.mjs";
import {
  doorFaults,
  identityFault,
  identityOffer,
  builtFrom,
  identityTold,
  overlayFaults,
  passwordFaults,
} from "./overlay-rules.mjs";
import { overARegistry } from "./registry-faults.mjs";
import { NODE_PORT, serviceAsked } from "./rollout.mjs";

// By digest, and not by tag alone. A tag is whatever its publisher's account
// last pushed under it, so whoever holds that account can put another image
// behind `1.17.2` and every run after pulls it. A digest names the bytes. This
// one is the image the tag pointed to on 29 November 2026, when it was first
// pulled here, and still did on 11 December: before and after the days in
// December 2026 when HashiCorp's own build systems were broken into
// (HCSEC-2026-64). The tag stays in the name for whoever reads it; Docker
// goes by the digest. To move to a newer Terraform, change both.
export const TERRAFORM =
  "hashicorp/terraform:1.17.2@sha256:6e9c1e647c31a960dc9b59e13272f9111d90010c10b717f77ffb324767660475";

const POST_QUANTUM = "X25519MLKEM768";
const SECOND = 1000;
const MINUTE = 60 * SECOND;

const shOnce = (command, args, options = {}) => {
  const ran = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: options.timeout ?? 10 * MINUTE,
    // One it cannot refuse: see `sh` in clean-room-rust.mjs. Nothing here
    // makes anything on AWS that would be left behind.
    killSignal: "SIGKILL",
    input: options.input,
    windowsHide: true,
  });

  return {
    status: ran.status,
    stdout: ran.stdout ?? "",
    said: `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error === undefined ? "" : String(ran.error)}`,
  };
};

// Terraform is an image this pulls. Through `overARegistry`: a docker command a
// registry failed is run again (`scripts/registry-faults.mjs`).
const sh = overARegistry(shOnce, ({ said }) => said);

// The reader of YAML the CLI depends on, asked for from where the CLI is:
// nothing is added to the repository for this. What `kubectl kustomize`
// writes is read with it, because a value there is not always one line.
const { parseAllDocuments } = createRequire(
  new URL("../packages/cli/package.json", import.meta.url),
)("yaml");

/**
 * The one thing the overlays for AWS put outside the project's namespace:
 * the cluster's own setting that has policies enforced
 * (deploy/kubernetes/aws/network.yaml says why it is where it is).
 */
const ELSEWHERE = ["ConfigMap kube-system/amazon-vpc-cni"];

const held = { kind: "held" };
const failed = (why, output = "") => ({ kind: "failed", why, output });
const captured = (text, pattern) => pattern.exec(text)?.[1] ?? "";
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Until a check holds, for what takes a moment on a cluster. Resolves whether it ever did. */
const eventually = async (check, seconds) => {
  const deadline = Date.now() + seconds * SECOND;
  const attempt = async () => {
    const answer = await check();

    if (answer || Date.now() > deadline) return answer;
    await pause(SECOND);
    return attempt();
  };

  return attempt();
};

/**
 * Whether a project has a web app in front of its service, which is what
 * `fronted` below is told. Known by the file that serves it, so that a
 * template that gains one is checked without being named here, and looked for
 * in both places a template puts it: at the root, where the service is
 * TypeScript too, and in the app's own package (`web/`), where the root is a
 * crate. Looked for at the root alone, a Rust project with an app was taken
 * for one with none, and its way in held to nothing about where it leads.
 */
export const hasFront = (project) =>
  ["src", join("web", "src")].some((source) => existsSync(join(project, source, "web-server.ts")));

/**
 * `terraform fmt`, `validate` and `test` over the project's own files, in a
 * container. It works on a copy: Terraform writes its providers beside what it
 * reads, as root, and a project folder with root's files in it cannot be
 * removed by whoever made it. `cache` is a Docker volume the providers are
 * kept in between projects, since the AWS one is hundreds of megabytes.
 */
export const terraformChecks = ({ project, cache }) => {
  const ran = sh(
    "docker",
    [
      "run",
      "--rm",
      "--volume",
      `${join(project, "deploy")}:/src:ro`,
      "--volume",
      `${cache}:/plugins`,
      "--env",
      "TF_PLUGIN_CACHE_DIR=/plugins",
      "--env",
      "TF_IN_AUTOMATION=1",
      "--entrypoint",
      "sh",
      TERRAFORM,
      "-c",
      [
        "cp -r /src /work",
        "cd /work/terraform/aws",
        "terraform fmt -check -recursive -diff",
        "terraform init -backend=false -input=false -no-color > /tmp/init.txt 2>&1 || { cat /tmp/init.txt; exit 1; }",
        "terraform validate -no-color",
        "terraform test -no-color",
      ].join(" && "),
    ],
    { timeout: 15 * MINUTE },
  );

  if (ran.status !== 0) return failed("terraform did not pass the project's own files", ran.said);

  // A test file that was not found passes too, with nothing run.
  return /Success! [1-9]\d* passed, 0 failed/.test(ran.said)
    ? held
    : failed("terraform test ran no test of the project's", ran.said);
};

/** A target group's name, made up: nothing on a cluster in a container is bound to one. */
const MADE_UP_GROUP = "made-up:targetgroup/stand-in/0123456789abcdef";
/** The addresses a load balancer sends from, made up: a range set aside for writing about (RFC 5737). */
const MADE_UP_SENDERS = "198.51.100.0/24";

/**
 * In place of what only an EKS cluster has: the kind of thing that binds a
 * Service's pods to a load balancer's target group. It takes any object of
 * that kind and does nothing with it, since nothing here runs what would.
 * So the overlay with a way in can be applied whole, and what it binds is
 * there to be read back, and no load balancer is.
 */
const BINDINGS = {
  apiVersion: "apiextensions.k8s.io/v1",
  kind: "CustomResourceDefinition",
  metadata: { name: "targetgroupbindings.eks.amazonaws.com" },
  spec: {
    group: "eks.amazonaws.com",
    scope: "Namespaced",
    names: {
      kind: "TargetGroupBinding",
      plural: "targetgroupbindings",
      singular: "targetgroupbinding",
    },
    versions: [
      {
        name: "v1",
        served: true,
        storage: true,
        schema: {
          openAPIV3Schema: { type: "object", "x-kubernetes-preserve-unknown-fields": true },
        },
      },
    ],
  },
};

/**
 * What the project's own files say of the way in: the line Terraform writes
 * to door.env for each fact, with what it says left to fill in, the two
 * words it has for what the load balancer checks of a caller, and the names
 * of the two headers the load balancer writes a certificate in. Read from
 * the files and typed nowhere here, so that a change to either is a change
 * to what is built and to what is sent.
 */
const doorFacts = (textOf) => {
  const told = textOf("terraform/aws/kubernetes.tf");
  const bound = captured(told, /^\s*(\w+=)\$\{aws_lb_target_group\.door\[0\]\.arn\}$/m);
  const from = captured(told, /^\s*(\w+=)\$\{local\.door_network\}$/m);
  // What the load balancer checks of a caller, as the one word of two that
  // door.tf makes of it.
  const checked = captured(told, /^\s*(\w+=)\$\{local\.door_checks\}$/m);
  const words = /door_checks = local\.door_asks \? "([^"]+)" : "([^"]+)"/.exec(
    textOf("terraform/aws/door.tf"),
  );
  const [certificates = "", nothing = ""] = words?.slice(1) ?? [];
  // Two headers are written this way: the one a certificate's subject is
  // named in, and the one its issuer is. Each is read by the key the overlay
  // reads it by (`data.subject_header` and `data.issuer_header`, in
  // aws-door/kustomization.yaml), and not by which line comes first. Read by
  // their order, the two written against each other's key were told to the
  // servers and sent in a request the same wrong way round, and held.
  const headers = [...told.matchAll(/^\s*(\w+=)\$\{local\.door_asks \? "([^"]+)" : ""\}$/gm)];
  const written = (key) => headers.find((line) => line[1] === `${key}=`)?.slice(1) ?? [];
  const [named = "", header = ""] = written("subject_header");
  const [issuerNamed = "", issuerHeader = ""] = written("issuer_header");
  const listed = captured(told, /^\s*(\w+=)\$\{local\.door_asks \? jsonencode\(/m);

  const facts = {
    bound,
    from,
    checked,
    certificates,
    nothing,
    named,
    header,
    issuerNamed,
    issuerHeader,
    listed,
  };

  return Object.values(facts).includes("")
    ? failed(
        `the project's files do not say what this reads from them about the way in: the target group is written as "${bound}", the addresses as "${from}", what is checked as "${checked}", which is "${certificates}" or "${nothing}", the header as "${named}", and its name is "${header}", the issuer's header as "${issuerNamed}", and its name is "${issuerHeader}", the issuers as "${listed}"`,
      )
    : { kind: "read", ...facts };
};

/**
 * door.env as Terraform would have written it, for a load balancer that
 * checks callers' certificates (`asks`) or one that does not.
 */
const doorEnv = (facts, { group, network, asks, issuers }) =>
  `${facts.bound}${group}\n${facts.from}${network}\n${facts.checked}${asks ? facts.certificates : facts.nothing}\n${facts.named}${asks ? facts.header : ""}\n${facts.issuerNamed}${asks ? facts.issuerHeader : ""}\n${facts.listed}${asks ? issuers : ""}\n`;

/**
 * The headers the load balancer Terraform makes names a caller's certificate
 * in, as the project's files have them: `{ subject, issuer }`, or `undefined`
 * where the files do not say. For whoever sends a request as that load
 * balancer would have.
 */
export const doorHeaders = (project) => {
  const facts = doorFacts((path) => readFileSync(join(project, "deploy", path), "utf8"));

  return facts.kind === "read" ? { subject: facts.header, issuer: facts.issuerHeader } : undefined;
};

/**
 * The overlay with a way in, built from made-up facts in place of the ones
 * Terraform writes to door.env, twice: with a load balancer that checks
 * callers' certificates, and with one that does not.
 *
 * It is built and not applied, so this says nothing of what a load balancer
 * does. It holds the strings: that the line Terraform writes for each fact is
 * the key the overlay reads it by, and that each ends up in the one place
 * meant for it. The header's name matters most. A project that goes by a
 * caller's certificate has to be handed an empty one while nothing checks
 * certificates, because its server refuses to start on that and would
 * otherwise believe a header anybody can write.
 *
 * Whose certificates count is carried the same way, and held the same way:
 * the header the issuer is named in and the list of issuers arrive together
 * or are both empty, which is what the server asks of them.
 */
const doorOverlay = ({ inCluster, kubectl, textOf, slug, dns, fronted, tokens }) => {
  const facts = doorFacts(textOf);

  if (facts.kind !== "read") return facts;

  const { certificates, nothing, header, issuerHeader } = facts;
  const group = MADE_UP_GROUP;
  const network = MADE_UP_SENDERS;
  // Two of them, with spaces in their names, as real ones have: long enough
  // that what builds the overlay folds the list over more than one line,
  // which is how a real list comes out and is the case to hold.
  const issuers = JSON.stringify([
    "CN=Made Up Authority,O=Stand-In,C=US",
    "CN=Made Up Second Authority,OU=Certification Authorities,O=Stand-In,C=US",
  ]);
  const built = (asks) => {
    const written = inCluster(["sh", "-c", "cat > /deploy/kubernetes/aws-door/door.env"], {
      input: doorEnv(facts, { group, network, asks, issuers }),
    });

    return written.status === 0 ? kubectl(["kustomize", "/deploy/kubernetes/aws-door"]) : written;
  };
  // What a project that goes by a certificate is told a setting is: the value
  // under that name in a ConfigMap's data, as the cluster would read it. One
  // that does not has no such setting, and nothing to check.
  //
  // Read as YAML and not as a line of text. A long value is folded over
  // several lines and quoted one way or another, and the text of its first
  // line is neither the whole of it nor what the server is handed.
  //
  // One written as nothing at all (`NAME: null`) is handed back as that, and
  // not as no setting: which it may be depends on whose project this is, and
  // is said below.
  const setting = (text, name = "CLIENT_CERT_SUBJECT_HEADER") =>
    parseAllDocuments(text)
      .map((document) => document.toJS()?.data?.[name])
      .find((value) => value !== undefined);
  // What the server may be told the header is behind a load balancer that
  // checks no certificates. No such setting, for a project that does not go
  // by one. An empty string, for one that does: it is told, and does not
  // start on it.
  //
  // And nothing at all (`NAME: null`), only for a project that checks tokens
  // and was given its ConfigMap by this step. The overlay writes the header's
  // name into the ConfigMap of that name, where such a project has no such
  // key, and with no certificates checked there is no name to write. A
  // cluster keeps no such key (tried on the k3s these journeys run: `kubectl
  // apply` takes it, and the ConfigMap it makes does not hold the name), so a
  // pod is not handed one. For any other project it is not what its files
  // say, and is a fault as it always was.
  const untold = tokens ? [undefined, null, ""] : [undefined, ""];
  const [asking, unasked] = [built(true), built(false)];

  inCluster(["rm", "-f", "/deploy/kubernetes/aws-door/door.env"]);

  if (asking.status !== 0 || unasked.status !== 0) {
    return failed("the overlay with a way in does not build", `${asking.said}\n${unasked.said}`);
  }

  if (!asking.stdout.includes(`targetGroupARN: ${group}\n`)) {
    return failed("the pods are not bound to the target group Terraform names", asking.stdout);
  }

  // Built both ways, and each held to what every overlay holds and to what
  // this one adds: that a pod is behind the way in only while it carries
  // the word for what the load balancer checks now. It is what keeps a
  // server that believes a header from being reached once nobody vouches
  // for the header, and it is two replacements in a file, which is easy to
  // lose one of.
  const faults = [
    [asking, certificates],
    [unasked, nothing],
  ].flatMap(([built, checks]) =>
    [
      ...overlayFaults(built.stdout, { slug, elsewhere: ELSEWHERE, dns }),
      ...doorFaults(built.stdout, { slug, checks, fronted }),
    ].map((fault) => `behind a load balancer that checks ${checks}: ${fault}`),
  );

  if (faults.length > 0) {
    return failed(
      `the overlay with a way in builds to something that does not hold: ${faults.join("; ")}`,
      asking.stdout,
    );
  }

  if (!new RegExp(`name: ${slug}-from-door\n[^]*?cidr: ${network}\n`).test(asking.stdout)) {
    return failed(
      "the policy does not let in the addresses Terraform says the load balancer sends from",
      asking.stdout,
    );
  }

  if (![undefined, header].includes(setting(asking.stdout))) {
    return failed(
      `behind a load balancer that checks certificates, the server is told the header is ${setting(asking.stdout)}, and it is ${header}`,
    );
  }

  if (!untold.includes(setting(unasked.stdout))) {
    return failed(
      `behind a load balancer that checks no certificates, the server is told to believe the header ${setting(unasked.stdout)}`,
    );
  }

  // A project that goes by a certificate is the one told the subject's
  // header. It is told whose certificates count in the same breath, as the
  // list the server reads: the same text Terraform wrote, to the character,
  // however the overlay quotes or folds it on the way.
  const certified = setting(asking.stdout) !== undefined;
  const toldIssuers = setting(asking.stdout, "CLIENT_CERT_ISSUERS") ?? "";

  if (
    certified &&
    (setting(asking.stdout, "CLIENT_CERT_ISSUER_HEADER") !== issuerHeader ||
      toldIssuers !== issuers)
  ) {
    return failed(
      `behind a load balancer that checks certificates, the server is told the issuer's header is ${setting(asking.stdout, "CLIENT_CERT_ISSUER_HEADER")} and the issuers are ${toldIssuers}, and they are ${issuerHeader} and ${issuers}`,
    );
  }

  return ["CLIENT_CERT_ISSUER_HEADER", "CLIENT_CERT_ISSUERS"].every((name) =>
    untold.includes(setting(unasked.stdout, name)),
  )
    ? held
    : failed(
        `behind a load balancer that checks no certificates, the server is told whose certificates count: ${setting(unasked.stdout, "CLIENT_CERT_ISSUER_HEADER")}, ${setting(unasked.stdout, "CLIENT_CERT_ISSUERS")}`,
      );
};

/**
 * A private authority, and a certificate it signed for one name: what RDS's
 * are, in small. `named` is what the authority calls itself, in letters and
 * spaces.
 *
 * Exported for the journey of a project that checks tokens, which stands a
 * provider behind such an authority (`clean-room-rust.mjs`): what an
 * identity provider inside an organisation answers with is this too.
 */
export const certificates = (host, named = "a stand-in for the authority of RDS") => {
  const made = sh("docker", [
    "run",
    "--rm",
    "--entrypoint",
    "sh",
    "postgres:18",
    "-c",
    [
      "set -e",
      "cd /tmp",
      `openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj "/CN=${named}" -keyout ca.key -out ca.pem 2>/dev/null`,
      `openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj "/CN=${host}" -keyout server.key -out server.csr 2>/dev/null`,
      `echo "subjectAltName=DNS:${host}" > san.cnf`,
      "openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile san.cnf -out server.pem 2>/dev/null",
      "cat ca.pem",
      "echo =====",
      "cat server.pem",
      "echo =====",
      "cat server.key",
    ].join("; "),
  ]);
  const [authority = "", certificate = "", key = ""] = made.stdout
    .split("=====")
    .map((part) => `${part.trim()}\n`);

  return made.status === 0 && key.includes("PRIVATE KEY")
    ? { kind: "made", authority, certificate, key }
    : { kind: "failed", said: made.said };
};

const DATABASE = "aws-stand-in-database";
// The same database, under a name its certificate is not for.
const OTHER_NAME = "aws-stand-in-other-name";

// The name Terraform would have for the secret RDS keeps the password in. No
// such secret is anywhere: what is held is that the overlay names whatever
// terraform.env says, and this is what it is made to say.
const MADE_UP_SECRET = "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds!db-made-up-AbCdEf";

/** The driver a pod on AWS has its password mounted by, which this cluster does not have. */
const SECRETS_DRIVER = "secrets-store.csi.k8s.io";

/** The Secret that stands in for what that driver would have mounted, and the overlay that swaps it in. */
const PASSWORD_STAND_IN = "aws-stand-in-password";
const SWAPPED = "/deploy/kubernetes/aws-stand-in";

// The kind of thing that says which secret to mount, so that the overlay can
// be applied whole to a cluster that has never heard of it, as BINDINGS is
// for the way in. Nothing acts on one here.
const PROVIDED = {
  apiVersion: "apiextensions.k8s.io/v1",
  kind: "CustomResourceDefinition",
  metadata: { name: "secretproviderclasses.secrets-store.csi.x-k8s.io" },
  spec: {
    group: "secrets-store.csi.x-k8s.io",
    scope: "Namespaced",
    names: {
      kind: "SecretProviderClass",
      plural: "secretproviderclasses",
      singular: "secretproviderclass",
    },
    versions: [
      {
        name: "v1",
        served: true,
        storage: true,
        schema: {
          openAPIV3Schema: { type: "object", "x-kubernetes-preserve-unknown-fields": true },
        },
      },
    ],
  },
};

/**
 * An overlay over one for AWS that differs from it in one thing: every
 * volume a pod would have mounted from Secrets Manager is a Secret of this
 * cluster's instead, under the same volume's name, so that what is mounted,
 * where, and what the server is told to read are all the project's own.
 *
 * Which volumes those are is read from what the overlay built to, and not
 * written here: a project that renamed its volume, or gave a third pod one,
 * is swapped as it is. Nothing, where no pod mounts such a volume, which is
 * an overlay `passwordFaults` has already refused.
 */
export const swapped = (built, over) => {
  const patches = builtFrom(built).flatMap((object) => {
    const volumes = (object.spec?.template?.spec?.volumes ?? []).filter(
      (volume) => volume?.csi?.driver === SECRETS_DRIVER,
    );

    return volumes.length === 0
      ? []
      : [
          {
            patch: JSON.stringify({
              apiVersion: object.apiVersion,
              kind: object.kind,
              metadata: { name: object.metadata?.name, namespace: object.metadata?.namespace },
              spec: {
                template: {
                  spec: {
                    volumes: volumes.map((volume) => ({
                      name: volume.name,
                      // `null` takes the driver's half away: a volume is
                      // one kind of thing.
                      csi: null,
                      secret: { secretName: PASSWORD_STAND_IN },
                    })),
                  },
                },
              },
            }),
          },
        ];
  });

  return patches.length === 0
    ? undefined
    : JSON.stringify({
        apiVersion: "kustomize.config.k8s.io/v1beta1",
        kind: "Kustomization",
        resources: [over.replace("/deploy/kubernetes/", "../")],
        patches,
      });
};

/** The stand-in for RDS: a Postgres that accepts what the project's Terraform has RDS accept. */
const database = ({ certificate, key }) => {
  const labels = { app: DATABASE };
  const service = (name) => ({
    apiVersion: "v1",
    kind: "Service",
    metadata: { name },
    spec: { selector: labels, ports: [{ port: 5432 }] },
  });

  return {
    apiVersion: "v1",
    kind: "List",
    items: [
      {
        apiVersion: "v1",
        kind: "Secret",
        metadata: { name: `${DATABASE}-tls` },
        stringData: { "server.pem": certificate, "server.key": key },
      },
      {
        apiVersion: "apps/v1",
        kind: "Deployment",
        metadata: { name: DATABASE },
        spec: {
          replicas: 1,
          selector: { matchLabels: labels },
          template: {
            metadata: { labels },
            spec: {
              // Postgres reads a key that is root's only if its own group may
              // read it and nobody else may: 999 is the image's `postgres`.
              securityContext: { fsGroup: 999 },
              containers: [
                {
                  name: "postgres",
                  image: "postgres:18",
                  args: [
                    ["ssl", "on"],
                    ["ssl_cert_file", "/tls/server.pem"],
                    ["ssl_key_file", "/tls/server.key"],
                    ["ssl_groups", POST_QUANTUM],
                    ["ssl_min_protocol_version", "TLSv1.3"],
                  ].flatMap(([name, value]) => ["-c", `${name}=${value}`]),
                  env: ["USER", "PASSWORD", "DB"].map((name) => ({
                    name: `POSTGRES_${name}`,
                    value: "app",
                  })),
                  volumeMounts: [{ name: "tls", mountPath: "/tls", readOnly: true }],
                  readinessProbe: {
                    exec: { command: ["pg_isready", "--username", "app", "--host", "127.0.0.1"] },
                    periodSeconds: 2,
                  },
                },
              ],
              volumes: [
                { name: "tls", secret: { secretName: `${DATABASE}-tls`, defaultMode: 0o440 } },
              ],
            },
          },
        },
      },
      service(DATABASE),
      service(OTHER_NAME),
    ],
  };
};

// ---- The load balancer, for a project that goes by a certificate ----------------------
//
// The stand-in itself is balancer-stand-in.mjs, which says what of AWS's it
// does and on whose word. What is here is putting it on the journey's
// cluster where the load balancer would be, and walking a project behind it.
//
// Where, and why there: in a pod of the cluster, in `default`, outside the
// project's namespace as the load balancer is outside its cluster. From
// there it sends to the pods of the Service the binding names, from an
// address of its own, and that address is what door.env says the load
// balancer sends from: the one fact Terraform writes about the load
// balancer's addresses (`network`) is the stand-in's, so that the
// project's own policy for the way in is what lets it in, and nothing added
// here is. A program on this machine could not have been that: what reaches
// a pod from outside the cluster arrives from whatever address the
// cluster's proxy gives it, which is nobody's to write in a policy. Callers
// reach the stand-in from this machine, through the one port of the
// cluster's that its container publishes (`NODE_PORT`), which nothing else
// of the project's has open while this runs.

/** What every object the stand-in is made of is called. */
const BALANCER = "balancer-stand-in";

/** The Node the stand-in runs on, under a name of this step's, where it is not an image the cluster already holds. */
const BALANCER_NODE = "registry.formation.test/balancer-stand-in:node";

/**
 * The target groups Terraform would make when what is checked is changed,
 * and changed back: one of each kind, named as door.tf names them (`-door`
 * while nothing is checked, `-cert` while certificates are), and each new,
 * which is what a group of the other kind always is.
 */
const OFF_GROUP = "made-up:targetgroup/stand-in-door/0123456789abcdee";
const ON_GROUP = "made-up:targetgroup/stand-in-cert/0123456789abcded";

/** The stand-in's program, which is handed to its pod whole, as a file. */
const PROGRAM = new URL("./balancer-stand-in.mjs", import.meta.url);

/**
 * A command, not waited on: a promise of `{ status, stdout, said }`, as `sh`
 * gives. For what the stand-in is asked while it runs: a request through it
 * goes on from this process while the cluster is told the third line, and a
 * command that held the process would stop the asking for the very seconds
 * it is there to cover.
 */
const running = (command, args, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      windowsHide: true,
      timeout: options.timeout ?? 10 * MINUTE,
      killSignal: "SIGKILL",
    });
    const collected = (stream) => {
      const chunks = [];

      stream.on("data", (chunk) => chunks.push(chunk));
      return () => Buffer.concat(chunks).toString("utf8");
    };
    const stdout = collected(child.stdout);
    const stderr = collected(child.stderr);

    child.once("error", (cause) =>
      resolve({ status: null, stdout: stdout(), said: String(cause) }),
    );
    child.once("close", (status) =>
      resolve({ status, stdout: stdout(), said: `${stdout()}${stderr()}` }),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });

/** Whether an image of this machine's can run `node`. */
const runsNode = (image) =>
  image !== undefined &&
  sh("docker", ["run", "--rm", "--entrypoint", "node", image, "--version"], { timeout: MINUTE })
    .status === 0;

/**
 * The Node a project's own files build on (`ARG NODE_IMAGE`, digest and
 * all), where it has one, and the one formation's own TypeScript service
 * builds on where it has none, which is a Rust project with no app or with
 * its app inside the one image. Read and not written here, for the reason
 * `serveKeysBeside` in sign-ins.mjs gives: a name put together from a tag is
 * whatever the tag names today.
 */
const nodeOf = (project) =>
  [
    join(project, "Dockerfile"),
    join(project, "web", "Dockerfile"),
    fileURLToPath(
      new URL("../packages/project/templates/service/base/Dockerfile", import.meta.url),
    ),
  ]
    .filter((file) => existsSync(file))
    .map((file) => /^ARG NODE_IMAGE=(\S+)$/m.exec(readFileSync(file, "utf8"))?.[1])
    .find((found) => found !== undefined);

/** The stand-in, as the cluster is handed it: what it may read, its files, its program, its pod, and its port. */
const balancerObjects = ({ image, made, group }) => {
  const labels = { app: BALANCER };

  return {
    apiVersion: "v1",
    kind: "List",
    items: [
      {
        apiVersion: "v1",
        kind: "ServiceAccount",
        metadata: { name: BALANCER, namespace: "default" },
      },
      // What the controller for AWS's load balancers reads to know where a
      // target group sends, and no more: bindings, the Services they name,
      // and the pods ready behind them. Read-only.
      {
        apiVersion: "rbac.authorization.k8s.io/v1",
        kind: "ClusterRole",
        metadata: { name: BALANCER },
        rules: [
          { apiGroups: ["eks.amazonaws.com"], resources: ["targetgroupbindings"], verbs: ["list"] },
          { apiGroups: [""], resources: ["services"], verbs: ["get"] },
          { apiGroups: ["discovery.k8s.io"], resources: ["endpointslices"], verbs: ["list"] },
        ],
      },
      {
        apiVersion: "rbac.authorization.k8s.io/v1",
        kind: "ClusterRoleBinding",
        metadata: { name: BALANCER },
        roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "ClusterRole", name: BALANCER },
        subjects: [{ kind: "ServiceAccount", name: BALANCER, namespace: "default" }],
      },
      // Its certificate and key, and the trust store. The key is the
      // stand-in's own, made for this run, and goes with the cluster.
      {
        apiVersion: "v1",
        kind: "Secret",
        metadata: { name: `${BALANCER}-files`, namespace: "default" },
        stringData: {
          "certificate.pem": made.server.certificate,
          "key.pem": made.server.key,
          "bundle.pem": made.bundle,
        },
      },
      {
        apiVersion: "v1",
        kind: "ConfigMap",
        metadata: { name: `${BALANCER}-program`, namespace: "default" },
        data: { "balancer.mjs": readFileSync(PROGRAM, "utf8") },
      },
      {
        apiVersion: "v1",
        kind: "Pod",
        metadata: { name: BALANCER, namespace: "default", labels },
        spec: {
          serviceAccountName: BALANCER,
          containers: [
            {
              name: "balancer",
              image,
              // Imported into the cluster: there is nowhere to pull it from.
              imagePullPolicy: "Never",
              command: ["node", "/balancer/balancer.mjs"],
              env: [
                { name: "BALANCER_FILES", value: "/balancer-files" },
                { name: "BALANCER_CHECKS", value: "certificates" },
                { name: "BALANCER_GROUP", value: group },
              ],
              ports: [{ containerPort: BALANCER_PORT }],
              readinessProbe: { tcpSocket: { port: BALANCER_PORT }, periodSeconds: 1 },
              securityContext: {
                runAsUser: 1000,
                runAsNonRoot: true,
                allowPrivilegeEscalation: false,
                readOnlyRootFilesystem: true,
                capabilities: { drop: ["ALL"] },
                seccompProfile: { type: "RuntimeDefault" },
              },
              volumeMounts: [
                { name: "program", mountPath: "/balancer", readOnly: true },
                { name: "files", mountPath: "/balancer-files", readOnly: true },
              ],
            },
          ],
          volumes: [
            { name: "program", configMap: { name: `${BALANCER}-program` } },
            { name: "files", secret: { secretName: `${BALANCER}-files` } },
          ],
        },
      },
      // Where callers reach it: the port the cluster's container publishes.
      {
        apiVersion: "v1",
        kind: "Service",
        metadata: { name: BALANCER, namespace: "default" },
        spec: {
          type: "NodePort",
          selector: labels,
          ports: [{ port: 443, targetPort: BALANCER_PORT, nodePort: NODE_PORT }],
        },
      },
    ],
  };
};

/** Each of the stand-in's objects, by kind and name, to take away. */
const BALANCER_MADE = [
  ["pod", BALANCER],
  ["service", BALANCER],
  ["secret", `${BALANCER}-files`],
  ["configmap", `${BALANCER}-program`],
  ["serviceaccount", BALANCER],
];

/**
 * The stand-in, up, on a cluster that holds the project's images: resolves
 * `{ kind: "up", at, port }`, its pod's address and the port of this
 * machine's it is reached at, or a failure. Its first listener checks
 * certificates and forwards to `group`.
 *
 * On a Node the cluster already holds where it can: the project's server's
 * image, or its app's, where either is Node's. Otherwise the Node the
 * project's files name is imported under a name of this step's. A journey
 * of a Rust service has no Node in its cluster, and that is the one import
 * this adds.
 */
const balancerUp = async ({ inCluster, kubectl, cluster, project, images, made, group, work }) => {
  const held = images.find(({ local }) => runsNode(local));
  const node = held === undefined ? nodeOf(project) : undefined;
  const archive = join(work, "balancer-node.tar");
  const present = (name) => sh("docker", ["image", "inspect", name]).status === 0;
  const imported =
    held !== undefined
      ? undefined
      : node === undefined
        ? { status: 1, said: "no Dockerfile here or of formation's names a Node to run it on" }
        : [
            () => (present(node) ? { status: 0, said: "" } : sh("docker", ["pull", node])),
            () => sh("docker", ["tag", node, BALANCER_NODE]),
            () => sh("docker", ["save", "--output", archive, BALANCER_NODE]),
            () => sh("docker", ["cp", archive, `${cluster}:/balancer-node.tar`]),
            () => {
              rmSync(archive, { force: true });
              return inCluster(["ctr", "images", "import", "/balancer-node.tar"]);
            },
            () => inCluster(["rm", "-f", "/balancer-node.tar"]),
          ].reduce((before, next) => (before.status === 0 ? next() : before), {
            status: 0,
            said: "",
          });

  if (imported !== undefined && imported.status !== 0) {
    return failed("the stand-in for the load balancer has no Node to run on", imported.said);
  }

  const applied = kubectl(["apply", "--filename", "-"], {
    input: JSON.stringify(balancerObjects({ image: held?.pushed ?? BALANCER_NODE, made, group })),
  });
  const ready =
    applied.status === 0
      ? kubectl([
          "wait",
          "--for=condition=Ready",
          "--timeout=120s",
          `pod/${BALANCER}`,
          "--namespace",
          "default",
        ])
      : applied;
  const at = kubectl([
    "get",
    "pod",
    BALANCER,
    "--namespace",
    "default",
    "--output",
    "jsonpath={.status.podIP}",
  ]).stdout.trim();
  const port = Number(
    sh("docker", ["port", cluster, `${NODE_PORT}/tcp`])
      .stdout.trim()
      .split("\n")[0]
      ?.split(":")
      .pop(),
  );

  if (ready.status !== 0 || !/^\d+(\.\d+){3}$/.test(at)) {
    return failed(
      "the stand-in for the load balancer did not come up",
      `${ready.said}\n${kubectl(["logs", BALANCER, "--namespace", "default"]).said}\n${kubectl(["get", "pod", BALANCER, "--namespace", "default", "--output", "jsonpath={.status.containerStatuses}"]).said}`,
    );
  }

  return Number.isInteger(port) && port > 0
    ? { kind: "up", at, port }
    : failed(`the cluster's container does not publish port ${NODE_PORT}`);
};

/** The stand-in taken away, and the name its Node was imported under. */
const balancerDown = (kubectl) => {
  BALANCER_MADE.forEach(([kind, name]) =>
    kubectl(["delete", kind, name, "--namespace", "default", "--ignore-not-found", "--wait=false"]),
  );
  ["clusterrolebinding", "clusterrole"].forEach((kind) =>
    kubectl(["delete", kind, BALANCER, "--ignore-not-found"]),
  );
  sh("docker", ["rmi", "--force", BALANCER_NODE]);
};

/**
 * The stand-in's listener replaced, as an apply of the project's Terraform
 * replaces the real one: told from inside its own pod, on a port nothing
 * else reaches. Resolves the listener it then has, as it says, or a
 * failure.
 */
const listenerReplaced = (kubectl, listener) => {
  const told = kubectl([
    "exec",
    BALANCER,
    "--namespace",
    "default",
    "--",
    "node",
    "--eval",
    `fetch("http://127.0.0.1:${CONTROL_PORT}/listener", { method: "PUT", body: ${JSON.stringify(JSON.stringify(listener))} }).then((answer) => answer.text()).then((text) => console.log(text), (cause) => { console.log(String(cause)); process.exit(1); });`,
  ]);
  const now = (() => {
    try {
      return JSON.parse(told.stdout);
    } catch {
      return undefined;
    }
  })();

  return now?.checks === listener.checks && now?.group === listener.group
    ? held
    : failed(
        `the stand-in's listener was not replaced with ${JSON.stringify(listener)}`,
        told.said,
      );
};

/**
 * Who callers are taken for behind the stand-in, as the project says at
 * `/whoami`: what the load balancer is for. Resolves held, or the first
 * thing that is not as it has to be.
 *
 *   ask        `(as) => (method, path, lines, body)`: a request through the
 *              stand-in, as a caller holding `as` or nothing
 *   made       the run's certificates and names (`madeForARun`)
 *   forged     lines a caller writes to be somebody else: somebody else's
 *              name under the headers the load balancer writes, in two
 *              cases and twice, and the names a cluster of one's own goes by
 *   api        where the project's API is, behind the way in
 *   create     { path, body }: a record to write, at that path behind the
 *              way in
 *
 * In this order, each a claim of the README's:
 *
 *   - somebody with a certificate the listed authority signed writes a
 *     record, reads it back, and is the subject in their certificate, under
 *     that authority, as the load balancer writes both
 *   - the same caller, sending somebody else's name, is still themself
 *   - a caller under an authority the load balancer trusts and the project
 *     does not list is nobody, and cannot read the record, even sending the
 *     listed authority's name as their issuer: the case `client_issuers` is
 *     for, which the README says is the request that shows outright whether
 *     a load balancer hands a caller's issuer on
 *   - a caller with no certificate, and one with a certificate of another
 *     organisation's, are refused while the connection is made, sending
 *     whatever they send, and never answered
 */
const behindBalancer = async ({ ask, made, forged, api, create }) => {
  const whoami = (as, lines = []) => ask(as)("GET", `${api}/whoami`, lines);
  const said = (answer) =>
    answer.code === 0 ? `nothing (${answer.text})` : `${answer.code}: ${answer.text.slice(0, 200)}`;
  const isPerson = (answer) =>
    answer.body?.kind === "identified" &&
    answer.body.subject === made.subject &&
    answer.body.issuer === made.issuer;
  // The first request there is, asked until something other than a 502
  // answers it, for a minute and a half. Every pod is new here, and so are
  // the policies between them: on a cluster that enforces those, the network
  // takes a moment to learn that a new pod is one the server's policy lets
  // in, and until it has, what stands before the server answers 502 for a
  // server it could not reach. `frontAnswers` (in `rollout.mjs`) waits out
  // the same moment for a cluster of one's own; nothing did here, and a
  // runner that asked four seconds after the pods were made was answered so.
  // Only that answer is waited out, and only here: a server that is reached
  // and refuses is a failure at once, and one that is still not reached after
  // the wait is the failure it was.
  const reached = async (until) => {
    const answer = await ask(made.person)("POST", create.path, [], create.body);

    if (answer.code !== 502 || Date.now() >= until) return answer;

    await pause(SECOND);

    return reached(until);
  };
  const written = await reached(Date.now() + 90 * SECOND);
  const id = written.body?.id;
  const read = id === undefined ? undefined : await ask(made.person)("GET", `${create.path}/${id}`);

  if (written.code < 200 || written.code > 299 || read?.code !== 200 || read.body?.id !== id) {
    return failed(
      "behind the stand-in for the load balancer, somebody with a good certificate did not write a record and read it back",
      `${said(written)}\n${read === undefined ? "" : said(read)}`,
    );
  }

  const known = await whoami(made.person);

  if (!isPerson(known)) {
    return failed(
      `behind the stand-in for the load balancer, a caller with a good certificate is not ${made.subject} under ${made.issuer}, as the load balancer writes them: ${said(known)}`,
    );
  }

  const forging = await whoami(made.person, forged);

  if (!isPerson(forging)) {
    return failed(
      `behind the stand-in for the load balancer, a caller with a good certificate who wrote ${made.forged} in its headers was not taken for themself: ${said(forging)}`,
    );
  }

  const unlisted = await ask(made.unlisted)("GET", `${create.path}/${id}`, forged);
  const unlistedWho = await whoami(made.unlisted, forged);

  if (unlisted.code !== 401 || unlistedWho.body?.kind !== "anonymous") {
    return failed(
      `behind the stand-in for the load balancer, a caller under an authority it trusts and the project does not list, writing the listed one's name, was answered ${said(unlisted)} for the record, and ${said(unlistedWho)} for who they are`,
    );
  }

  const refused = await [
    ["no certificate", undefined],
    ["a certificate another organisation's authority signed", made.stranger],
  ].reduce(async (before, [what, as]) => {
    const found = await before;

    if (found !== undefined) return found;

    const answer = await whoami(as, forged);

    return answer.code === 0 ? undefined : `a caller with ${what} was answered ${said(answer)}`;
  }, Promise.resolve(undefined));

  return refused === undefined
    ? held
    : failed(
        `behind the stand-in for the load balancer, ${refused}, and not refused while the connection was made`,
      );
};

/**
 * The three lines the overlay with a way in gives for changing what the load
 * balancer checks, read from the top of its own file, and held to being the
 * README's three. `undefined` where either does not hold them.
 */
const threeLines = (textOf, readme) => {
  const found = /three lines, in this\n# order:\n#\n#   (.+)\n#   (.+)\n#   (.+)\n/.exec(
    textOf("kubernetes/aws-door/kustomization.yaml"),
  );
  const lines = found?.slice(1) ?? [];
  const inReadme = readme.split("\n").map((line) => line.trim());

  return lines.length === 3 && lines.every((line) => inReadme.includes(line)) ? lines : undefined;
};

/**
 * The change of what the load balancer checks, both ways, by the overlay's
 * three lines, with the stand-in in front: off, and then on again.
 *
 * The first line is `terraform apply`, which cannot be run here. What it
 * changes is stood in for, and that is all that is: the stand-in's listener
 * replaced with one that checks what the apply would have it check and sends
 * to a target group that is new and that nothing is bound to, which is what
 * door.tf says the apply does, and door.env written as the apply writes it.
 * The second and third lines are the project's, run as its file words them,
 * with the one difference every deploy of this step has: the third applies
 * the overlay with the database's password swapped in (`swapped`), which is
 * the overlay with a way in and that one volume.
 *
 * Between each line and the next, and all through the third, somebody is
 * asked for by a caller writing somebody else's name in the headers: with no
 * certificate while nothing is checked, and with a good one while
 * certificates are. Nobody may be taken for the name they wrote, at any
 * point. And where the README says what is answered, it is held to that:
 * `503` from the first line until the third has bound servers that were
 * started for what is checked now, and, with the check off, `503` once the
 * third is over for a project of one program, and the `502` of what serves
 * an app for a request to the server it can no longer reach.
 *
 * First, a control. A listener changed where it stood (checking nothing, and
 * sending to the group the servers that believe the header are bound to),
 * which is what door.tf replaces the listener and the group together to keep
 * from happening: that caller is taken for whoever they wrote. Without it,
 * every answer below being nobody would not show that anything here could
 * see the harm.
 *
 * Off, a project that goes by a certificate has nothing to go by, and its
 * new servers do not start: the README says so. The third line is over,
 * here, once one of them has stopped and been started again, and what
 * serves an app, which does start, has rolled out. On, it is over once
 * every Deployment has rolled out.
 */
const checksChanged = async ({
  ours,
  kubectl,
  inCluster,
  cluster,
  applying,
  slug,
  facts,
  network,
  issuers,
  bound,
  ask,
  made,
  forged,
  api,
  lines,
  deployments,
}) => {
  const [terraform = "", unbind = "", apply = ""] = lines;

  // What is run for each line, from how it is worded: the first stood in
  // for, the second as it is, and the third with the one swap.
  if (
    !terraform.startsWith("terraform ") ||
    !unbind.startsWith(`kubectl delete targetgroupbinding ${slug}-door `) ||
    apply !== "kubectl apply --kustomize deploy/kubernetes/aws-door"
  ) {
    return failed(
      `the three lines for changing what the load balancer checks are not the ones this stands in for and runs: ${JSON.stringify(lines)}`,
    );
  }

  const whoami = (as) => ask(as)("GET", `${api}/whoami`, forged);
  const said = (answer) =>
    answer.code === 0 ? `nothing (${answer.text})` : `${answer.code}: ${answer.text.slice(0, 160)}`;
  // What a caller who writes somebody else's name is answered while the
  // listener checks what it checks, held to never being that somebody, and
  // to `answered` where that is said. A caller with no certificate, while
  // nothing is checked: one with a good one, and one with none, while
  // certificates are.
  const asked = async (checks, where, answered) => {
    const callers = checks === "nothing" ? [undefined] : [made.person, undefined];
    const answers = await Promise.all(callers.map((as) => whoami(as)));
    const fault = answers
      .map((answer, index) => {
        const certified = callers[index] !== undefined;
        const taken =
          answer.body?.kind === "identified" &&
          (!certified || answer.body.subject !== made.subject);

        return taken
          ? `${where}, a caller with ${certified ? "a good certificate" : "no certificate"} who wrote ${made.forged} in the headers was taken for ${answer.body.subject}`
          : checks === "certificates" && !certified && answer.code !== 0
            ? `${where}, a caller with no certificate was answered ${said(answer)}, and not refused while the connection was made`
            : answered !== undefined &&
                certified === (checks === "certificates") &&
                answer.code !== answered
              ? `${where}, a caller was answered ${said(answer)}, and the README says ${answered}`
              : undefined;
      })
      .find((found) => found !== undefined);

    return fault;
  };
  // Asked again and again while `work` runs, and once more after it is
  // over: the first fault, or what `work` came to.
  const whileRunning = async (work, checks, where) => {
    const over = work.then(() => true);
    const next = async () => {
      const ended = await Promise.race([over, pause(250).then(() => false)]);
      const fault = await asked(checks, where);

      if (fault !== undefined) return { fault };
      return ended ? { result: await work } : next();
    };

    return next();
  };
  const doorSays = (asks, group) =>
    inCluster(["sh", "-c", "cat > /deploy/kubernetes/aws-door/door.env"], {
      input: doorEnv(facts, { group, network, asks, issuers }),
    });
  // The servers started for a load balancer that checks nothing: one of them
  // has stopped, said why, and been started again.
  const stoppedOnce = () =>
    ours([
      "get",
      "pods",
      "--selector",
      `app.kubernetes.io/name=${slug},app.kubernetes.io/component=api,door-checks=${facts.nothing}`,
      "--output",
      "jsonpath={.items[*].status.containerStatuses[*].restartCount}",
    ])
      .stdout.trim()
      .split(" ")
      .some((count) => Number(count) >= 1);
  const kubectlRunning = (args) =>
    running("docker", ["exec", "--interactive", cluster, "kubectl", ...args]);
  // Every Deployment named rolled out, one after another.
  const rolledOut = (names, from) =>
    names.reduce(async (before, name) => {
      const done = await before;

      return done.status !== 0
        ? done
        : kubectlRunning([
            "rollout",
            "status",
            `deployment/${name}`,
            "--namespace",
            slug,
            "--timeout=240s",
          ]);
    }, Promise.resolve(from));
  const thirdLine = (checks) =>
    (async () => {
      const applied = await kubectlRunning(["apply", "--kustomize", applying]);

      if (applied.status !== 0) return applied;
      if (checks === "nothing") {
        // What serves an app in front of the server does start, and is
        // waited for too: what the way in answers once it is up is what the
        // README is held to below.
        return (await eventually(async () => stoppedOnce(), 120))
          ? rolledOut(
              deployments.filter((name) => name !== slug),
              applied,
            )
          : {
              status: 1,
              said: "no server started for a load balancer that checks nothing stopped within two minutes",
            };
      }

      return rolledOut(deployments, applied);
    })();
  const bindingNames = () =>
    ours([
      "get",
      `targetgroupbinding/${slug}-door`,
      "--output",
      "jsonpath={.spec.targetGroupARN}",
    ]).stdout.trim();
  const phase = async ({ checks, group, word }) => {
    const replaced = listenerReplaced(kubectl, { checks, group });
    const told = doorSays(checks === "certificates", group);

    if (replaced.kind !== "held") return replaced;
    if (told.status !== 0)
      return failed("door.env could not be written as the apply writes it", told.said);

    const first = await asked(
      checks,
      `turning the check ${word}, after the first line (the stand-in's)`,
      503,
    );

    if (first !== undefined) return failed(first);

    const unbound = kubectl(unbind.split(" ").slice(1));

    if (unbound.status !== 0) return failed(`the second line did not run: ${unbind}`, unbound.said);

    const second = await asked(checks, `turning the check ${word}, after the second line`, 503);

    if (second !== undefined) return failed(second);

    const third = await whileRunning(
      thirdLine(checks),
      checks,
      `turning the check ${word}, during the third line`,
    );

    if (third.fault !== undefined) return failed(third.fault);
    if (third.result.status !== 0) {
      return failed(
        `turning the check ${word}, the third line did not finish: ${apply}`,
        third.result.said,
      );
    }
    if (bindingNames() !== group) {
      return failed(
        `turning the check ${word}, the third line left the servers bound to "${bindingNames()}", and the new target group is ${group}`,
      );
    }

    const after = await asked(
      checks,
      `turning the check ${word}, after the third line`,
      // Off, a project of one program answers nothing, and an app's front,
      // which has started, answers `502` for the server it cannot reach:
      // what the README says of each.
      checks === "nothing" ? (deployments.length > 1 ? 502 : 503) : undefined,
    );

    return after === undefined ? held : failed(after);
  };

  // The control, before anything of the README's is done. The first run of
  // this journey failed here, with the subject written in two cases: the
  // servers took that caller for nobody, since a header that arrives twice
  // is not read. Which is why `forged` names each header once.
  const changedInPlace = listenerReplaced(kubectl, { checks: "nothing", group: bound });

  if (changedInPlace.kind !== "held") return changedInPlace;

  const believed = await whoami(undefined);

  if (believed.body?.kind !== "identified" || believed.body.subject !== made.forged) {
    return failed(
      `the control: behind a listener changed where it stood, to check nothing and still send to the servers that believe the header, a caller with no certificate who wrote ${made.forged} was answered ${said(believed)}, and not taken for that name. Without that, nothing below shows the order keeps anything away`,
    );
  }

  const off = await phase({ checks: "nothing", group: OFF_GROUP, word: "off" });

  if (off.kind !== "held") return off;

  const on = await phase({ checks: "certificates", group: ON_GROUP, word: "on again" });

  if (on.kind !== "held") return on;

  // Back where it started, with servers started for what is checked now.
  const back = await ask(made.person)("GET", `${api}/whoami`, forged);

  return back.body?.kind === "identified" && back.body.subject === made.subject
    ? held
    : failed(
        `with the check on again, a caller with a good certificate was answered ${said(back)}`,
      );
};

/**
 * The project's overlay for AWS, on a cluster that is already running and
 * already holds the project's local deployment (which is taken down first).
 *
 * Everything of the project's is in its own namespace, named as it is, and
 * is asked for there. The database standing in for RDS is not the
 * project's and is left in `default`: RDS is outside the cluster's
 * namespaces too, and taking the overlay down takes its namespace with it,
 * which this does between its two deploys.
 *
 *   project   the created project's folder
 *   cluster   the name of the k3s container, with the project's `deploy`
 *             folder at /deploy and `postgres:18` already imported
 *   image     the image the project's own Dockerfile built
 *   slug      what the project's files call things on a cluster
 *   work      a folder of this machine's to put an archive in
 *   create    { path, body }: a record to write through the Service
 *   fronted   whether the project has an app in front of its server, as
 *             whoever created it knows from the template: the overlay with a
 *             way in is then held to leading to what serves the app, and to
 *             having exactly one thing that does (`doorFaults`)
 *   front     for a project whose app is served from an image of its own
 *             (`web/Dockerfile`): that image, as it was built. It is then
 *             put under the registry's name too, with the tag the overlay
 *             gives it, and the pods that serve the app are waited for and
 *             held to running it. Left out, the project is taken to have
 *             the one image, and nothing is asked of any pod but a server
 *   identity  for a project whose servers are told an identity provider:
 *             { offered, added }, the settings they are told here. Terraform
 *             makes no provider, so this is not something it writes: it is
 *             the project's own file (`deploy/kubernetes/aws/identity.yaml`),
 *             which has to make nothing as created, and is then filled in
 *             as its README says to, with `offered` on the lines the file
 *             offers. `added` is written after those, as lines the file
 *             does not offer and whoever is asking has reason to add. Left
 *             out, the file is not read, and nothing is asked of it
 *   headers   what a request carries to be somebody's, for a project that
 *             asks who is calling. The record is then written and read from
 *             this machine and not by the cluster's proxy, which can be
 *             given no header (`serviceAsked`), and the same record asked
 *             for with none of them has to be refused
 *   door      for a project that goes by a certificate a proxy checked:
 *             { issuers, made, forged }, the names of the authorities whose
 *             certificates sign people in, the run's certificates
 *             (`madeForARun`), and lines a caller writes to be somebody
 *             else besides the load balancer's own headers. On AWS the
 *             proxy is the load balancer Terraform makes, and under the
 *             overlay for AWS alone such a project's servers are told
 *             nothing and stop. So the overlay applied is then the one with
 *             a way in (`deploy/kubernetes/aws-door`), with a door.env in
 *             place of the one Terraform writes, saying that certificates
 *             are checked, in which headers, whose count, and that the load
 *             balancer sends from the stand-in's address, with a stand-in
 *             for the kind of thing that binds pods to a load balancer, and
 *             with the stand-in for the load balancer in front, which every
 *             request of the step is sent through (`behindBalancer`). Then
 *             what it checks is changed by the overlay's three lines, off
 *             and on again (`checksChanged`). `headers` are not sent from
 *             here: they are what the load balancer writes for the run's
 *             person, for whoever asks from inside the cluster after this.
 *             Left out, the overlay for AWS is what is applied
 */
export const awsOverlay = async ({
  project,
  cluster,
  image,
  front,
  slug,
  work,
  create,
  fronted,
  identity,
  headers = {},
  door,
}) => {
  const inCluster = (args, options) =>
    sh("docker", ["exec", "--interactive", cluster, ...args], options);
  const kubectl = (args, options) => inCluster(["kubectl", ...args], options);
  // Asked of the project's own namespace. The lines of the deploy are not
  // run with this: they name it themselves, as the overlay's file words
  // them.
  const ours = (args, options) => kubectl(["--namespace", slug, ...args], options);
  const textOf = (path) => readFileSync(join(project, "deploy", path), "utf8");

  // What Terraform and the overlay say, read from the project's own files, so
  // that a change to either is a change to what is deployed here.
  const overlay = textOf("kubernetes/aws/kustomization.yaml");
  const tag = captured(overlay, /newTag: "([^"]+)"/);
  const told = textOf("terraform/aws/kubernetes.tf");
  const caPath = captured(told, /database_ca_path = "([^"]+)"/);
  // The lines Terraform writes to terraform.env, each with what it says left to fill in.
  const fact = captured(told, /^\s*(\w+=)\$\{aws_ecr_repository\.this\.repository_url\}$/m);
  const within = captured(told, /^\s*(\w+=)\$\{aws_vpc\.this\.cidr_block\}$/m);
  const names = captured(told, /^\s*(\w+=)\$\{local\.cluster_dns\}$/m);
  // Where the database is, which is a URL with no password in it, and
  // which secret holds the password.
  const where = captured(told, /^\s*(\w+=)\$\{local\.database_address\}$/m);
  const kept = captured(told, /^\s*(\w+=)\$\{local\.database_secret\}$/m);
  const query = captured(told, /"(\?sslmode=[^"]+)"/).replace("${local.database_ca_path}", caPath);

  if ([tag, caPath, query, fact, within, names, where, kept].includes("")) {
    return failed(
      `the project's files do not say what this reads from them: the tag is "${tag}", the certificates are at "${caPath}", the URL ends "${query}", the registry is written as "${fact}", the network as "${within}", the address of the cluster's DNS as "${names}", the database's address as "${where}", and the secret its password is in as "${kept}"`,
    );
  }

  // The tag of what serves the app, where that is an image of its own. One
  // registry holds both images and the tag is all that tells them apart, so
  // it is read by the image's name: the first `newTag` in the file is the
  // server's, which is `tag` above.
  const web = `${slug}-web`;
  const frontTag =
    front === undefined ? "" : captured(overlay, new RegExp(`name: "${web}"\\s+newTag: "([^"]+)"`));

  if (front !== undefined && (frontTag === "" || frontTag === tag)) {
    return failed(
      `the project's overlay for AWS does not give ${web}, the image that serves the app, a tag of its own: it is "${frontTag}", and the server's is "${tag}"`,
    );
  }

  // Who the servers are told to believe under this overlay, for a project
  // that is told a provider. As created the file has to make nothing: an
  // example's addresses are all that could be written there for somebody,
  // and servers started on those fetch keys from wherever that name leads.
  // Then it is filled in as the file itself says to, and what this adds is
  // written after it: the ConfigMap's `data` is the last of the file that
  // is not behind a `#` (what follows it is a second ConfigMap, offered and
  // not made), so a line after the last is one more setting. That it is,
  // and that every setting reaches the namespace the servers read, is held
  // below against what the overlay builds to.
  const IDENTITY = "kubernetes/aws/identity.yaml";
  const offer =
    identity === undefined ? undefined : identityOffer(textOf(IDENTITY), identity.offered);

  if (offer !== undefined && offer.kind !== "filled") {
    return failed(identityFault(`deploy/${IDENTITY}`, offer));
  }

  // None, or the one: the file as the cluster is handed it.
  const believing =
    offer === undefined
      ? []
      : [
          `${offer.text.trimEnd()}\n${Object.entries(identity.added)
            .map(([name, value]) => `  ${name}: ${JSON.stringify(value)}\n`)
            .join("")}`,
        ];
  // What Terraform says of the way in, for a project deployed behind it.
  const facts = door === undefined ? undefined : doorFacts(textOf);

  if (facts !== undefined && facts.kind !== "read") return facts;

  // Where the project and the load balancer meet: the headers the project's
  // Terraform tells its servers to read are the ones a load balancer that
  // verifies writes, as AWS's page names them. HTTP does not care for the
  // case of a name, and nor does this. A Terraform that named another header
  // would have servers that take every caller for nobody, which the walk
  // behind the stand-in shows too; this says which name is wrong.
  const misnamed =
    facts === undefined
      ? []
      : [
          [facts.header, VERIFY_HEADERS.subject],
          [facts.issuerHeader, VERIFY_HEADERS.issuer],
        ].filter(([told, written]) => told.toLowerCase() !== written.toLowerCase());

  if (misnamed.length > 0) {
    return failed(
      `the project's Terraform tells its servers to read ${misnamed.map(([told, written]) => `${told} where a load balancer that verifies writes ${written}`).join(", and ")}`,
    );
  }

  // The three lines for changing what the load balancer checks, which are
  // walked behind the stand-in after the deploy.
  const lines =
    facts === undefined
      ? undefined
      : threeLines(textOf, readFileSync(join(project, "README.md"), "utf8"));

  if (facts !== undefined && lines === undefined) {
    return failed(
      "deploy/kubernetes/aws-door/kustomization.yaml does not give the three lines for changing what the load balancer checks, or README.md does not give the same three",
    );
  }

  // Under the overlay for AWS alone nothing checks a certificate, so the
  // file there has to tell such a project's servers nothing, and offer
  // nothing to take a `#` off: whatever names it offered would be believed
  // of every request that reached a server.
  const unvouched = door === undefined ? undefined : identityOffer(textOf(IDENTITY));

  if (unvouched !== undefined && unvouched.kind !== "unoffered") {
    return failed(
      unvouched.kind === "made"
        ? identityFault(`deploy/${IDENTITY}`, unvouched)
        : `deploy/${IDENTITY} offers a project that goes by a certificate a ConfigMap to take the # off, where nothing in front of its servers checks one`,
    );
  }

  const issuers = door === undefined ? "" : JSON.stringify(door.issuers);
  // Which overlay is applied, and so which is taken down between the two
  // deploys: the one with a way in, for a project that is only whole behind
  // one.
  const OVERLAY = `/deploy/kubernetes/${door === undefined ? "aws" : "aws-door"}`;
  // What the servers have to be told by what is applied: the settings the
  // file was filled in with, or the load balancer's headers and whose
  // certificates count, as door.env says them.
  const toldHere =
    facts === undefined
      ? { ...identity?.offered, ...identity?.added }
      : {
          CLIENT_CERT_SUBJECT_HEADER: facts.header,
          CLIENT_CERT_ISSUER_HEADER: facts.issuerHeader,
          CLIENT_CERT_ISSUERS: issuers,
        };
  // The project's Service, asked as somebody where the project asks who is
  // calling. Nothing is opened until it is asked, and what it opens is shut
  // when this is over, however it ends.
  const service = serviceAsked({ cluster, slug, headers });

  // In place of the network Terraform makes: where this cluster puts its
  // pods, since the database standing in for RDS is one of them. The
  // overlay's policy lets the service out to these addresses and no others,
  // so a database it could not reach here would be one it was not let to.
  const network = kubectl([
    "get",
    "nodes",
    "--output",
    "jsonpath={.items[0].spec.podCIDR}",
  ]).stdout.trim();

  if (network === "") return failed("the cluster does not say where it puts its pods");

  // In place of the tenth address of the range Terraform gives the cluster's
  // Services: the address this cluster's DNS has, which is the same thing
  // here. The overlay lets names be asked there. On this cluster they are
  // let through by the base's policy as well, which names the DNS's pods,
  // so this holds that the fact lands in a policy the cluster accepts, and
  // not that EKS answers at it. That it does is AWS's documented
  // arrangement, and only an apply there shows it.
  const answers = kubectl([
    "get",
    "service",
    "kube-dns",
    "--namespace",
    "kube-system",
    "--output",
    "jsonpath={.spec.clusterIP}",
  ]).stdout.trim();

  if (answers === "") return failed("the cluster does not say where its DNS answers");

  // Where names may be asked, then: the rules for a built overlay hold it to
  // this one address, and to no other on port 53.
  const dns = [`${answers}/32`];

  const registry = `registry.formation.test/${slug}`;
  const pushed = `${registry}:${tag}`;
  // None, or the one: what serves the app, under the same registry's name.
  const pushedFront = front === undefined ? [] : [`${registry}:${frontTag}`];
  const archive = join(work, "aws-image.tar");
  // As Terraform writes it: who to sign in as, and no password.
  const urlTo = (host) => `postgres://app@${host}:5432/app${query}`;
  /** terraform.env, as Terraform would have written it for a database at `host`. */
  const toldOf = (host) =>
    inCluster(["sh", "-c", "cat > /deploy/kubernetes/aws/terraform.env"], {
      input: `${fact}${registry}\n${within}${network}\n${names}${dns[0]}\n${where}${urlTo(host)}\n${kept}${MADE_UP_SECRET}\n`,
    });
  // What the cluster holds and what its pods last said, for a failure to be
  // read by, and then what the cluster itself last said.
  //
  // Each is asked for half a minute and no longer. A cluster that has stopped
  // answering, which has happened on a runner, holds every one of these for
  // as long as it is let: at the ten minutes a command here has, the four of
  // them outlast the job, which is then stopped with the failure unsaid.
  // Twice a job has ended that way, at its limit and with nothing to read.
  // The cluster's own log is Docker's to give and does not go through the
  // cluster, so it is the one word of why that such a cluster still gives.
  const state = () =>
    [
      ...[
        ["get", "pods,jobs", "--output", "wide"],
        ["logs", `job/${slug}-migrate`, "--tail", "20"],
        ["logs", `deployment/${slug}`, "--tail", "20"],
        ...pushedFront.map(() => ["logs", `deployment/${web}`, "--tail", "20"]),
      ].map((line) => ours(line, { timeout: 30 * SECOND }).said),
      sh("docker", ["logs", "--tail", "40", cluster], { timeout: 30 * SECOND }).said,
    ].join("\n");
  const firstFailure = (results) => results.find((result) => result.status !== 0);
  /** A file of this machine's taken away, told as a command is: it is done as one of a list of them. */
  const removed = (path) => {
    rmSync(path, { force: true });

    return { status: 0, stdout: "", said: "" };
  };
  // What stands in for Secrets Manager, and is no part of a deploy on AWS,
  // where nothing is put in the cluster by hand: the namespace, and in it a
  // Secret holding the stand-in database's password under the name the
  // overlay calls the file. The namespace is made first because the Secret
  // has to be somewhere. Taking the overlay down took both.
  const passwordStoodIn = () =>
    firstFailure([
      kubectl(["apply", "--filename", "/deploy/kubernetes/base/namespace.yaml"]),
      kubectl(["delete", "secret", PASSWORD_STAND_IN, "--namespace", slug, "--ignore-not-found"]),
      kubectl([
        "create",
        "secret",
        "generic",
        PASSWORD_STAND_IN,
        "--namespace",
        slug,
        "--from-literal=password=app",
      ]),
    ]);
  // The deploy, as the overlay's own file words it, of the overlay with the
  // one volume swapped (`swapped`).
  const applied = () =>
    firstFailure([
      kubectl(["delete", "job", `${slug}-migrate`, "--namespace", slug, "--ignore-not-found"]),
      kubectl(["apply", "--kustomize", SWAPPED]),
    ]);
  const finished = () =>
    firstFailure([
      kubectl([
        "wait",
        "--for=condition=complete",
        "--timeout=10m",
        `job/${slug}-migrate`,
        "--namespace",
        slug,
      ]),
      kubectl(["rollout", "status", `deployment/${slug}`, "--namespace", slug, "--timeout=240s"]),
      // And the pods that serve the app, as the overlay's own file words it
      // for a project that has them in an image of their own.
      ...pushedFront.map(() =>
        kubectl(["rollout", "status", `deployment/${web}`, "--namespace", slug, "--timeout=240s"]),
      ),
    ]);

  try {
    // By the name a pod in another namespace finds it by, which is the name
    // its certificate has to be for.
    const made = certificates(`${DATABASE}.default`);

    if (made.kind === "failed") return failed("no certificate could be made", made.said);

    // In place of `terraform apply`: the image under the registry's name,
    // where the cluster can see it, the two files Terraform writes, and the
    // database.
    const prepared = firstFailure([
      kubectl(["delete", "--kustomize", "/deploy/kubernetes/local", "--wait=true"]),
      sh("docker", ["tag", image, pushed]),
      ...pushedFront.map((name) => sh("docker", ["tag", front, name])),
      sh("docker", ["save", "--output", archive, pushed, ...pushedFront]),
      sh("docker", ["cp", archive, `${cluster}:/aws-image.tar`]),
      // Each copy of the archive goes once nothing reads it again, and not
      // when all this is over: this machine's when it has been copied in,
      // and the cluster's when it has been unpacked. A journey has loaded
      // its images three times by now, on one disk.
      removed(archive),
      inCluster(["ctr", "images", "import", "/aws-image.tar"]),
      inCluster(["rm", "-f", "/aws-image.tar"]),
      // The database's address is the control's first: the same database
      // under a name its certificate is not for (below).
      toldOf(`${OTHER_NAME}.default`),
      inCluster(["sh", "-c", "cat > /deploy/kubernetes/aws/database-ca.pem"], {
        input: made.authority,
      }),
      // The kind of thing the overlay names the secret with, which this
      // cluster has to have heard of before it is handed one.
      kubectl(["apply", "--filename", "-"], { input: JSON.stringify(PROVIDED) }),
      kubectl([
        "wait",
        "--for=condition=established",
        "--timeout=60s",
        `customresourcedefinition/${PROVIDED.metadata.name}`,
      ]),
      // And what is not Terraform's to write: who the servers believe.
      ...believing.map((text) =>
        inCluster(["sh", "-c", `cat > /deploy/${IDENTITY}`], { input: text }),
      ),
      // For a project deployed behind the way in: the kind of thing the
      // overlay binds pods with, which this cluster has to have heard of
      // before it is handed one. The third file Terraform writes is below,
      // once the load balancer is there to say where it sends from.
      ...(facts === undefined
        ? []
        : [
            kubectl(["apply", "--filename", "-"], { input: JSON.stringify(BINDINGS) }),
            kubectl([
              "wait",
              "--for=condition=established",
              "--timeout=60s",
              `customresourcedefinition/${BINDINGS.metadata.name}`,
            ]),
          ]),
      kubectl(["apply", "--namespace", "default", "--filename", "-"], {
        input: JSON.stringify(database(made)),
      }),
      kubectl([
        "rollout",
        "status",
        `deployment/${DATABASE}`,
        "--namespace",
        "default",
        "--timeout=240s",
      ]),
    ]);

    if (prepared !== undefined) return failed("the stand-ins could not be set up", prepared.said);

    // For a project deployed behind the way in, the load balancer, stood in
    // for, in front of a target group nothing is bound to yet. Then the third
    // file Terraform writes, saying that certificates are checked, in which
    // headers, whose count, and that the load balancer sends from the
    // stand-in's own address, which is what the project's policy for the way
    // in then lets in.
    const balancer =
      facts === undefined
        ? undefined
        : await balancerUp({
            inCluster,
            kubectl,
            cluster,
            project,
            images: [
              { local: image, pushed },
              ...pushedFront.map((name) => ({ local: front, pushed: name })),
            ],
            made: door.made,
            group: MADE_UP_GROUP,
            work,
          });

    if (balancer !== undefined && balancer.kind !== "up") return balancer;

    const sendsFrom = balancer === undefined ? MADE_UP_SENDERS : `${balancer.at}/32`;
    const doorWritten =
      facts === undefined
        ? undefined
        : inCluster(["sh", "-c", "cat > /deploy/kubernetes/aws-door/door.env"], {
            input: doorEnv(facts, {
              group: MADE_UP_GROUP,
              network: sendsFrom,
              asks: true,
              issuers,
            }),
          });

    if (doorWritten !== undefined && doorWritten.status !== 0) {
      return failed("door.env could not be written as Terraform writes it", doorWritten.said);
    }

    // What the overlay adds up to, now that the files it is built on are
    // there, and before any of it is applied.
    const built = kubectl(["kustomize", "/deploy/kubernetes/aws"]);

    if (built.status !== 0) return failed("the overlay for AWS does not build", built.said);

    // Among them, that names may be asked at the one address Terraform
    // writes and at no other: an address the overlay did not fill in, or one
    // on port 53 that nobody said is this cluster's, is named here.
    // And that the database's password is read from the secret Terraform
    // named, by the server and the migration and by nothing else, with no
    // password anywhere in what was built.
    const faults = [
      ...overlayFaults(built.stdout, { slug, elsewhere: ELSEWHERE, dns }),
      ...passwordFaults(built.stdout, { slug, secret: MADE_UP_SECRET }),
    ];

    if (faults.length > 0) {
      return failed(
        `the overlay for AWS builds to something that does not hold: ${faults.join("; ")}`,
        built.stdout,
      );
    }

    // Who the servers believe is the file's to say, and a request of the
    // caller's is somebody's only under the settings it was filled in with.
    // So the two are held to be the same before anything is applied: a
    // setting that fell outside the ConfigMap, or a ConfigMap that landed in
    // another namespace (this overlay has no `namespace` of its own), would
    // otherwise show up below as servers that do not start, with nothing to
    // say the fault is in a file.
    //
    // For a project deployed behind the way in it is the other overlay that
    // tells them, from door.env. That one is built here too and held to the
    // same, and to what every overlay with a way in holds. And the overlay
    // for AWS alone is held to telling them nothing at all: with no load
    // balancer in front, a header's name there is anybody's word.
    const alone = identityTold(built.stdout, slug);

    if (facts !== undefined && Object.keys(alone).length > 0) {
      return failed(
        `the overlay for AWS, with no way in and so nothing that checks a certificate, tells the servers ${Object.keys(alone).join(", ")}`,
        built.stdout,
      );
    }

    const behind = facts === undefined ? built : kubectl(["kustomize", OVERLAY]);

    if (behind.status !== 0) {
      return failed("the overlay with a way in does not build", behind.said);
    }

    const doorway =
      facts === undefined
        ? []
        : [
            ...overlayFaults(behind.stdout, { slug, elsewhere: ELSEWHERE, dns }),
            ...passwordFaults(behind.stdout, { slug, secret: MADE_UP_SECRET }),
            ...doorFaults(behind.stdout, { slug, checks: facts.certificates, fronted }),
          ];

    if (doorway.length > 0) {
      return failed(
        `the overlay with a way in builds to something that does not hold: ${doorway.join("; ")}`,
        behind.stdout,
      );
    }

    const believed = identityTold(behind.stdout, slug);
    const mistold = Object.entries(toldHere).filter(([name, value]) => believed[name] !== value);

    if (mistold.length > 0) {
      return failed(
        facts === undefined
          ? `the overlay for AWS does not tell the servers ${mistold.map(([name, value]) => `${name}=${value}`).join(", ")} in the namespace they read, which is what deploy/${IDENTITY} was filled in to say`
          : `the overlay with a way in does not tell the servers ${mistold.map(([name, value]) => `${name}=${value}`).join(", ")} in the namespace they read, which is what door.env says of the load balancer: they are told ${JSON.stringify(believed)}`,
        behind.stdout,
      );
    }

    // What is applied: the overlay that was just held, with the volume a
    // pod would mount from Secrets Manager swapped for a Secret of this
    // cluster's. It is built from what the overlay built to, so it is
    // written once, and follows terraform.env when that is written again
    // below: the swap names the volume and nothing the facts decide.
    const swap = swapped(behind.stdout, OVERLAY);

    if (swap === undefined) {
      return failed(
        "the overlay mounts nothing from Secrets Manager, so there is nothing for this to stand in for",
        behind.stdout,
      );
    }

    const standing = firstFailure([
      inCluster(["mkdir", "-p", SWAPPED]),
      inCluster(["sh", "-c", `cat > ${SWAPPED}/kustomization.yaml`], { input: swap }),
    ]);

    if (standing !== undefined) {
      return failed("the stand-in for the mounted password could not be written", standing.said);
    }

    // First the control: the same database under a name its certificate is
    // not for, which is where terraform.env says it is so far. Without
    // this, a deploy that works would not show that anything was checked,
    // since a URL asking for no check works as well.
    const misnamed = firstFailure([passwordStoodIn(), applied()].filter(Boolean));

    if (misnamed !== undefined) return failed("the overlay could not be applied", misnamed.said);

    const refusal = () => ours(["logs", `job/${slug}-migrate`, "--tail", "20"]).said;
    const complete = () =>
      ours(["get", `job/${slug}-migrate`, "--output", "jsonpath={.status.succeeded}"]).stdout;
    const refused = await eventually(
      () => /certificate/i.test(refusal()) || complete() === "1",
      120,
    );

    if (complete() === "1") {
      return failed(
        "a database answering under a name its certificate is not for was not refused",
        state(),
      );
    }

    // Failing is not enough: a Job that cannot find the certificates fails
    // too, and that is a different mistake with a different cure.
    if (!refused) {
      return failed(
        "given a database under a name its certificate is not for, the migrate Job did not say it refused the certificate",
        state(),
      );
    }

    const cleared = firstFailure(
      [
        kubectl(["delete", "--kustomize", SWAPPED, "--wait=true"]),
        // Now the name the certificate is for.
        toldOf(`${DATABASE}.default`),
        passwordStoodIn(),
        applied(),
        finished(),
      ].filter(Boolean),
    );

    if (cleared !== undefined) {
      return failed(
        "the overlay did not deploy against a database whose certificate checks out",
        `${cleared.said}\n${state()}`,
      );
    }

    const ready = ours([
      "get",
      `deployment/${slug}`,
      "--output",
      "jsonpath={.status.readyReplicas}/{.spec.replicas}",
    ]).stdout.trim();

    if (ready !== "2/2") return failed(`the deployment has ${ready} servers ready`, state());

    // And they signed in with what was in the file: each says so in the
    // line it prints when it starts. Their address holds no password, so
    // that they are ready at all says the same, and this says it in the
    // project's own words. The whole log and not its last lines: the line
    // is the first a server prints, and whatever it has logged since
    // (each time the cluster asks whether it is ready, for one) is after it.
    const started = ours(["logs", `deployment/${slug}`]).said;

    if (!started.includes("password read from DATABASE_PASSWORD_FILE")) {
      return failed(
        "the servers do not say they read the database's password from the file the overlay mounts",
        started,
      );
    }

    const running = ours([
      "get",
      `deployment/${slug}`,
      "--output",
      "jsonpath={.spec.template.spec.containers[0].image}",
    ]).stdout.trim();

    if (running !== pushed) {
      return failed(`the servers run the image "${running}", and what was pushed is "${pushed}"`);
    }

    // The same two things of the pods that serve the app, where they are an
    // image of their own: that both are ready, and that what they run is
    // the image under the registry's name with the tag the overlay gives
    // it. The registry's address is written over every Deployment's image
    // by one replacement, so an overlay that left the tag off would have
    // them ask for the server's image, and start it.
    const served = pushedFront.map((name) => ({
      name,
      ready: ours([
        "get",
        `deployment/${web}`,
        "--output",
        "jsonpath={.status.readyReplicas}/{.spec.replicas}",
      ]).stdout.trim(),
      running: ours([
        "get",
        `deployment/${web}`,
        "--output",
        "jsonpath={.spec.template.spec.containers[0].image}",
      ]).stdout.trim(),
    }));
    const unserved = served.find((found) => found.ready !== "2/2" || found.running !== found.name);

    if (unserved !== undefined) {
      return failed(
        `the app's deployment has ${unserved.ready} pods ready and runs the image "${unserved.running}", and what was pushed for it is "${unserved.name}"`,
        state(),
      );
    }

    // What the cluster holds of the way in, for a project deployed behind
    // it: the binding, naming the target group door.env named. Nothing here
    // acts on it. That it is there, under the name the README's three lines
    // delete it by, and names that group, is what an apply can show.
    const binding =
      facts === undefined
        ? MADE_UP_GROUP
        : ours([
            "get",
            `targetgroupbinding/${slug}-door`,
            "--output",
            "jsonpath={.spec.targetGroupARN}",
          ]).stdout.trim();

    if (binding !== MADE_UP_GROUP) {
      return failed(
        `the cluster holds no binding ${slug}-door to the target group door.env names: it names "${binding}"`,
        state(),
      );
    }

    // Who the record is written and read as. For a project behind the way
    // in, by callers through the stand-in for the load balancer, with
    // certificates of theirs or none (`behindBalancer`). For any other:
    const throughService = async () => {
      // Through the Service: by way of the cluster's own proxy to it for a
      // project that asks nobody who is calling, and from this machine, with
      // what makes a request somebody's, for one that does (`serviceAsked`
      // has why there are two ways). For a project that checks tokens this is
      // where the servers are seen to reach the provider under this overlay's
      // policies: a token is checked against keys they fetch, and one they
      // could not fetch is answered 500.
      const written = await service.sent("create", create.path, create.body);
      const id = captured(written.stdout, /"id":"([^"]+)"/);
      const read = await service.read(`${create.path}/${id}`);

      if (written.status !== 0 || id === "" || !read.stdout.includes(id)) {
        return failed(
          "a record written through the Service was not read back",
          `${written.said}\n${read.said}`,
        );
      }

      // And the control, for a project that asks who is calling: the same
      // record, asked for the same way with nothing that says who is asking.
      // Without it a record read back shows that the servers answer, and not
      // that what they were told here is what they went by. One header is
      // sent, which names nobody, because it is having one to send that takes
      // a request the way somebody's went.
      const unnamed =
        Object.keys(headers).length === 0
          ? undefined
          : await serviceAsked({ cluster, slug, headers: { accept: "application/json" } }).read(
              `${create.path}/${id}`,
            );

      if (unnamed !== undefined && !/ answered 401: /.test(unnamed.said)) {
        return failed(
          "the record was asked for with nothing saying who was asking, and that was not refused as nobody's",
          unnamed.said,
        );
      }

      return held;
    };
    // The path behind the way in: where the project has an app in front of
    // its server, the way in leads to the app, and the API is under `/api`
    // there, as a browser asks it.
    const recordPath = `${fronted ? "/api" : ""}${create.path}`;
    const api = recordPath.slice(0, recordPath.lastIndexOf("/"));
    const ask = (as) =>
      askedThrough({ port: balancer?.port, authority: door?.made.server.authority, as });
    // What a caller writes to be somebody else: somebody else's name under
    // the headers the load balancer writes, by the names the project's
    // Terraform gives them, in two cases and twice over, and whatever
    // else whoever asked names.
    const forged =
      door === undefined
        ? []
        : [
            facts.header,
            door.made.forged,
            facts.header.toLowerCase(),
            door.made.forged,
            facts.issuerHeader,
            door.made.issuer,
            ...door.forged,
          ];
    const walked =
      balancer === undefined
        ? await throughService()
        : await behindBalancer({
            ask,
            made: door.made,
            forged,
            api,
            create: { path: recordPath, body: create.body },
          });

    if (walked.kind !== "held") {
      return balancer === undefined
        ? walked
        : {
            ...walked,
            output: `${walked.output}\n${state()}\n${kubectl(["logs", BALANCER, "--namespace", "default", "--tail", "40"]).said}`,
          };
    }

    // And what the database says of who is connected to it.
    const account = kubectl([
      "exec",
      `deployment/${DATABASE}`,
      "--namespace",
      "default",
      "--",
      "psql",
      "--username",
      "app",
      "--tuples-only",
      "--no-align",
      "--command",
      "select count(*) filter (where s.ssl), count(*) from pg_stat_ssl s join pg_stat_activity a using (pid) where a.client_addr is not null and a.usename is not null",
    ]).stdout.trim();
    // Signed-in connections only: PostgreSQL 18 lists one that is still
    // signing in, with no user and not yet marked as encrypted, and a pool
    // opening one while this was asked failed a run in CI.
    const [encrypted, connections] = account.split("|").map(Number);

    if (connections < 1 || encrypted !== connections) {
      return failed(
        `the stand-in database holds ${connections} connections from other pods, and ${encrypted} of them are encrypted: it answered "${account}"`,
      );
    }

    // For a project behind the way in, what is checked changed by the
    // overlay's three lines, off and on again, with the stand-in in front.
    const changed =
      balancer === undefined
        ? held
        : await checksChanged({
            ours,
            kubectl,
            inCluster,
            cluster,
            applying: SWAPPED,
            slug,
            facts,
            network: sendsFrom,
            issuers,
            bound: MADE_UP_GROUP,
            ask,
            made: door.made,
            // Each name once, and not the list above: a server takes a
            // header that arrives twice for nobody's, so the two cases of
            // the subject would make a caller nobody while nothing is
            // checked, and every answer of the walk would be nobody for that
            // reason and not for the order of the lines. Once is the way a
            // header would be believed.
            forged: [facts.header, door.made.forged, facts.issuerHeader, door.made.issuer],
            api,
            lines,
            deployments: fronted ? [slug, web] : [slug],
          });

    // With what the stand-in said of each connection and request, and the
    // project's own state, where it went wrong.
    if (changed.kind !== "held") {
      return {
        ...changed,
        output: `${changed.output}\n${state()}\n${kubectl(["logs", BALANCER, "--namespace", "default", "--tail", "40"]).said}`,
      };
    }

    // Last, while the two files the other overlay is built on are still there.
    return doorOverlay({
      inCluster,
      kubectl,
      textOf,
      slug,
      dns,
      fronted,
      // Whether this step gave the project a ConfigMap saying whose tokens
      // its servers believe: the one project in which the overlay with a
      // way in may write a header's name as nothing at all.
      tokens: identity !== undefined,
    });
  } finally {
    // The door a request was sent through as somebody, where one was: left
    // open, it would let anything on the cluster reach the servers.
    await service.close();
    // And the stand-in for the load balancer, where there was one, whatever
    // became of it.
    if (door !== undefined) balancerDown(kubectl);
    sh("docker", ["rmi", "--force", pushed, ...pushedFront]);
    rmSync(archive, { force: true });
    rmSync(join(work, "balancer-node.tar"), { force: true });
  }
};
