// What a created project's overlays have to hold once they are built,
// whichever overlay it is and whatever was edited on the way to it.
//
// A project's manifests are layers: a base, an overlay over it, patches and
// replacements over that. Each file can be right and what they add up to
// wrong: a `namespace` in the base that an overlay's own additions do not
// have, a container an overlay adds with no limit, a policy a replacement
// was meant to narrow and did not. So what is read here is what
// `kubectl kustomize` writes, which is what a cluster is handed, and not the
// files:
//
//   overlayFaults   everything is in the project's own namespace, that
//                   namespace holds its pods to the `restricted` Pod
//                   Security Standard, every pod meets it and says what it
//                   may use, every pod is shut off in both directions until
//                   a policy names who it may talk to, no policy names
//                   everybody or every port, names are asked of the
//                   cluster's DNS and of nothing else, and none still holds
//                   the words or the made-up address that stand in a file
//                   where a range is to be said, and a server told of a
//                   file of authorities to believe about its identity
//                   provider's certificate is handed that file, with a
//                   certificate in it
//
//   doorFaults      behind a load balancer, the pods are marked with what it
//                   checks of a caller, and every Service in front of them
//                   asks for that mark; and where the project has an app in
//                   front of its server, the load balancer leads to what
//                   serves the app and to nothing behind it
//
//   passwordFaults  on AWS, the database's password is read from Secrets
//                   Manager and from nowhere in the cluster: the secret
//                   Terraform names is mounted as a file that holds the
//                   password alone, by the server and the migration, which
//                   run as the one service account that may read it, and
//                   by no other pod
//
// Each takes what was built, as text, and returns what is wrong with it, as
// sentences: none is the answer wanted. They touch nothing, so they are
// tried with no cluster (overlay-rules.test.ts), and the clean-room journeys
// run them over what a created project really builds
// (clean-room.mjs, clean-room-rust.mjs, aws-stand-in.mjs).
//
// A cluster that enforces the standard is the judge of whether a pod meets
// it, and the journeys have one. The same rules are read here as well for
// what is built and never applied (the overlay with a way in), and so that
// a fault is named for what it is and not met as a pod that did not start.
//
// A policy is read here the way a cluster reads it, and that is where the
// care goes. What a policy leaves out is not nothing: a rule with no peers
// is everybody, one with no ports is every port, a selector with nothing in
// it is everything it could select, and a first and a last port are every
// port between. A rule that looked for `0.0.0.0/0` and for port 53 written
// out found none of those, and each is a way of saying the same thing.
import { createRequire } from "node:module";
import { isIP } from "node:net";

// The reader of YAML the CLI depends on, asked for from where the CLI is:
// nothing is added to the repository for this.
const { parseAllDocuments } = createRequire(
  new URL("../packages/cli/package.json", import.meta.url),
)("yaml");

const MODES = ["enforce", "audit", "warn"];
const WORKLOADS = ["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job"];

/** The label every pod of the project's carries, which is what its policies pick them by. */
const NAME = "app.kubernetes.io/name";

/** What `kubectl kustomize` wrote, as objects. */
export const builtFrom = (text) =>
  parseAllDocuments(text)
    .map((document) => document.toJS())
    .filter((object) => object !== null && typeof object === "object");

/**
 * What an overlay's file for who the servers believe (`identity.yaml`) comes
 * to once whoever deploys the project has done what the file says: the `#`
 * taken off the ConfigMap at its end, and each of `settings` written over
 * the example's on the line the file offers for it, with the second `#`
 * taken off a line that is offered behind two. No other line is touched, so
 * that what a journey applies is the project's own words.
 *
 * It is one of four things, and a journey stops at the first three:
 *
 * - `made`: the file already makes something as it was created. The only
 *   names that could be written there for somebody are made up, or an
 *   example's, and a project that came telling its servers to believe them
 *   would believe whoever reached it.
 * - `unoffered`: there is no ConfigMap behind a `#` to take it off.
 * - `lacking`, with `names`: the settings the file has no line for. A file
 *   that cannot be filled in for the provider a journey stands beside the
 *   cluster is one its README sends nobody to.
 * - `filled`, with `text`: the file, filled in.
 */
export const identityOffer = (text, settings = {}) => {
  const lines = text.split("\n");
  const begins = lines.indexOf("# apiVersion: v1");
  const taken = begins < 0 ? [] : lines.slice(begins).map((line) => line.replace(/^# ?/, ""));
  const lineOf = (name) => (line) =>
    line.startsWith(`  ${name}: `) || line.startsWith(`  # ${name}: `);
  const names = Object.keys(settings).filter((name) => !taken.some(lineOf(name)));
  const filled = taken.map((line) => {
    const name = Object.keys(settings).find((setting) => lineOf(setting)(line));

    return name === undefined ? line : `  ${name}: ${JSON.stringify(settings[name])}`;
  });

  return lines.some((line) => line !== "" && !line.startsWith("#"))
    ? { kind: "made" }
    : begins < 0
      ? { kind: "unoffered" }
      : names.length > 0
        ? { kind: "lacking", names }
        : { kind: "filled", text: [...lines.slice(0, begins), ...filled].join("\n") };
};

/** Why a file was not filled in, by what `identityOffer` found: one for each kind but `filled`. */
const NOT_FILLED = {
  made: (path) =>
    `as it is created, ${path} already makes something: the project came telling its servers who to believe`,
  unoffered: (path) => `${path} offers no ConfigMap to take the # off`,
  lacking: (path, { names }) => `${path} offers no line for ${names.join(", ")}`,
};

/** What a journey says of a file `identityOffer` did not fill in, naming the file as the project does. */
export const identityFault = (path, offer) => NOT_FILLED[offer.kind](path, offer);

/**
 * The settings a built overlay tells the project's servers who to believe
 * by: the data of the ConfigMap the servers read, which is the one of this
 * name in the project's own namespace and no other. One that landed in
 * another namespace is not read, and nothing says so, which is why the
 * namespace is asked for here. Nothing, where there is no such ConfigMap.
 *
 * Read as YAML and not as lines of text: a value is written bare, or in
 * quotes of one kind or the other, or folded over several lines, and what
 * the server is handed is what all of those come to.
 */
export const identityTold = (text, slug) =>
  builtFrom(text).find(
    (object) =>
      object.kind === "ConfigMap" &&
      object.metadata?.name === `${slug}-identity` &&
      object.metadata?.namespace === slug,
  )?.data ?? {};

const called = (object) =>
  `${object.kind} ${object.metadata?.namespace === undefined ? "" : `${object.metadata.namespace}/`}${object.metadata?.name}`;

/** Absent, for a field a file may leave out or write as nothing: a cluster reads both the same. */
const absent = (value) => value === undefined || value === null;

/**
 * The pod a workload makes, as what the pod is called by (`metadata`) and
 * what it is (`spec`), or nothing for what makes none.
 */
const podOf = (object) => {
  if (object.kind === "Pod") return { metadata: object.metadata, spec: object.spec };
  if (object.kind === "CronJob") return object.spec?.jobTemplate?.spec?.template;

  return WORKLOADS.includes(object.kind) ? object.spec?.template : undefined;
};

// What the Pod Security Standards refuse a pod for, field by field, as
// https://kubernetes.io/docs/concepts/security/pod-security-standards/ lists
// them: everything `baseline` refuses, and what `restricted` refuses on top.
// The lists below are that page's, read on the day this was written, and not
// anybody's memory of it. A field the page gains is one to add here.

/** The volumes `restricted` lets a pod mount: nothing of the machine's. */
const VOLUMES = [
  "configMap",
  "csi",
  "downwardAPI",
  "emptyDir",
  "ephemeral",
  "persistentVolumeClaim",
  "projected",
  "secret",
];

/**
 * The settings of the kernel `baseline` lets a pod change: the ones that are
 * the pod's own and no other pod's on the machine. The last nine came in
 * with later clusters (1.27 to 1.37), and one older than that refuses them,
 * out loud.
 */
const SYSCTLS = [
  "kernel.shm_rmid_forced",
  "net.ipv4.ip_local_port_range",
  "net.ipv4.ip_unprivileged_port_start",
  "net.ipv4.tcp_syncookies",
  "net.ipv4.ping_group_range",
  "net.ipv4.ip_local_reserved_ports",
  "net.ipv4.tcp_keepalive_time",
  "net.ipv4.tcp_fin_timeout",
  "net.ipv4.tcp_keepalive_intvl",
  "net.ipv4.tcp_keepalive_probes",
  "net.ipv4.tcp_rmem",
  "net.ipv4.tcp_wmem",
  "net.ipv4.tcp_slow_start_after_idle",
  "net.ipv4.tcp_notsent_lowat",
];

/** The SELinux types `baseline` lets a pod ask for: a container's, and no other kind of process's. */
const SELINUX_TYPES = ["container_t", "container_init_t", "container_kvm_t", "container_engine_t"];

/** The profiles a pod may ask for, of seccomp and of AppArmor alike: the runtime's, or one on the machine. */
const PROFILES = ["RuntimeDefault", "Localhost"];

/** Where an AppArmor profile was said before pods had a field for it: one annotation a container. */
const APPARMOR_ANNOTATION = "container.apparmor.security.beta.kubernetes.io/";

/** Every place a container says where something of its own is asked: the host there is the pod's, or it is somebody else's. */
const HOSTS = [
  ...["livenessProbe", "readinessProbe", "startupProbe"].map((probe) => [probe]),
  ["lifecycle", "postStart"],
  ["lifecycle", "preStop"],
].flatMap((path) => ["httpGet", "tcpSocket"].map((how) => [...path, how, "host"]));

const at = (object, path) => path.reduce((within, key) => within?.[key], object);

/**
 * What a `securityContext` says that the standards refuse wherever it is
 * said, for the whole pod or for one container: the three settings that
 * loosen what the kernel and the runtime hold a container to.
 */
const loosened = (context) => [
  ...(context.windowsOptions?.hostProcess === true
    ? ["asks to be a process of the machine's"]
    : []),
  ...(absent(context.appArmorProfile?.type) || PROFILES.includes(context.appArmorProfile.type)
    ? []
    : [`sets its AppArmor profile to ${context.appArmorProfile.type}`]),
  ...(absent(context.seLinuxOptions?.type) ||
  context.seLinuxOptions.type === "" ||
  SELINUX_TYPES.includes(context.seLinuxOptions.type)
    ? []
    : [`asks for the SELinux type ${context.seLinuxOptions.type}`]),
  ...["user", "role"]
    .filter(
      (field) => !absent(context.seLinuxOptions?.[field]) && context.seLinuxOptions[field] !== "",
    )
    .map((field) => `sets its SELinux ${field}`),
];

/** What the `restricted` standard would refuse a pod for, by the fields it reads. */
const standardFaults = ({ metadata, spec: pod }) => {
  const whole = pod.securityContext ?? {};
  const ofPod = [
    ...["hostNetwork", "hostPID", "hostIPC"]
      .filter((field) => pod[field] === true)
      .map((field) => `asks for ${field}`),
    ...(pod.volumes ?? [])
      .filter((volume) => !Object.keys(volume).some((kind) => VOLUMES.includes(kind)))
      .map((volume) => `mounts the volume "${volume.name}", which is not of a kind it may`),
    ...(whole.runAsUser === 0 ? ["runs as root (runAsUser: 0)"] : []),
    // Said for the whole pod, these two are refused there, whatever each
    // container then says for itself.
    ...(whole.runAsNonRoot === false ? ["says it may run as root (runAsNonRoot: false)"] : []),
    ...(absent(whole.seccompProfile?.type) || PROFILES.includes(whole.seccompProfile.type)
      ? []
      : [`sets its seccomp profile to ${whole.seccompProfile.type}`]),
    ...loosened(whole),
    ...(whole.sysctls ?? [])
      .filter((sysctl) => !SYSCTLS.includes(sysctl.name))
      .map((sysctl) => `changes ${sysctl.name}, a setting of the machine's kernel`),
    ...Object.entries(metadata?.annotations ?? {})
      .filter(
        ([key, value]) =>
          key.startsWith(APPARMOR_ANNOTATION) &&
          value !== "runtime/default" &&
          !String(value).startsWith("localhost/"),
      )
      .map(([key, value]) => `sets an AppArmor profile to ${value} (${key})`),
  ];
  const ofContainers = [
    ...(pod.initContainers ?? []),
    ...(pod.containers ?? []),
    ...(pod.ephemeralContainers ?? []),
  ].flatMap((container) => {
    const own = container.securityContext ?? {};
    const profile = (own.seccompProfile ?? whole.seccompProfile)?.type;
    const added = (own.capabilities?.add ?? []).filter((name) => name !== "NET_BIND_SERVICE");

    return [
      ...((own.runAsNonRoot ?? whole.runAsNonRoot) === true ? [] : ["does not say runAsNonRoot"]),
      ...(own.runAsUser === 0 ? ["runs as root (runAsUser: 0)"] : []),
      ...(PROFILES.includes(profile) ? [] : ["does not keep the runtime's seccomp profile"]),
      ...(own.allowPrivilegeEscalation === false ? [] : ["may gain privileges"]),
      ...(own.privileged === true ? ["is privileged"] : []),
      ...((own.capabilities?.drop ?? []).includes("ALL") ? [] : ["does not drop every capability"]),
      ...(added.length === 0 ? [] : [`adds the capabilities ${added.join(", ")}`]),
      // 0 is how a file says "none", and the standard takes it for that.
      ...((container.ports ?? []).some((port) => !absent(port.hostPort) && port.hostPort !== 0)
        ? ["takes a port of the machine's"]
        : []),
      ...loosened(own),
      ...(absent(own.procMount) || own.procMount === "Default"
        ? []
        : [`mounts /proc as ${own.procMount}, with nothing of it hidden`]),
      ...HOSTS.filter((path) => !absent(at(container, path)) && at(container, path) !== "").map(
        (path) => `asks ${at(container, path)} and not itself, in ${path.slice(0, -1).join(".")}`,
      ),
    ].map((fault) => `its container "${container.name}" ${fault}`);
  });

  return [...ofPod, ...ofContainers];
};

/** What a container is promised and what it may not pass: both requests, and a ceiling on memory. */
const resourceFaults = ({ spec: pod }) =>
  [...(pod.initContainers ?? []), ...(pod.containers ?? [])].flatMap((container) =>
    [
      ["requests", "cpu", "asks for no processor"],
      ["requests", "memory", "asks for no memory"],
      ["limits", "memory", "has no limit on its memory"],
    ]
      .filter(([kind, of]) => container.resources?.[kind]?.[of] === undefined)
      .map(([, , fault]) => `its container "${container.name}" ${fault}`),
  );

// Addresses. A range is read as the addresses it holds, first to last, so
// that two ranges can be asked whether they meet and several how much they
// hold between them: `0.0.0.0/1` beside `128.0.0.0/1` is every address there
// is and neither says so, and `0.0.0.0/0` with one range taken out of it is
// not. Both families, as numbers too large for anything but a BigInt.

const BITS = { 4: 32n, 6: 128n };

const fourOf = (address) => address.split(".").reduce((sum, part) => sum * 256n + BigInt(part), 0n);

const sixOf = (address) => {
  // The last two groups may be written as an IPv4 address (::ffff:10.0.0.1).
  const tail = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  const written =
    tail === null
      ? address
      : `${tail[1]}${(fourOf(tail[2]) >> 16n).toString(16)}:${(fourOf(tail[2]) & 0xffffn).toString(16)}`;
  const [head, rest] = written.split("::");
  const groups = (part) => (part === undefined || part === "" ? [] : part.split(":"));
  const left = groups(head);
  const right = groups(rest);
  // `::` is as many groups of nothing as make eight.
  const all =
    rest === undefined
      ? left
      : [...left, ...Array.from({ length: 8 - left.length - right.length }, () => "0"), ...right];

  return all.reduce((sum, group) => sum * 65536n + BigInt(`0x${group}`), 0n);
};

/**
 * A range of addresses as a policy takes one (an address, and how much of
 * it is fixed), as the first and the last address it holds. Nothing, for
 * what is not a range, which a cluster refuses the whole policy for.
 */
const spanOf = (cidr) => {
  const [address, length, ...more] = String(cidr).split("/");
  const family = isIP(address);

  if (more.length > 0 || family === 0 || address.includes("%")) return undefined;
  if (!/^\d{1,3}$/.test(length ?? "") || BigInt(length) > BITS[family]) return undefined;

  const size = 1n << (BITS[family] - BigInt(length));
  const within = family === 4 ? fourOf(address) : sixOf(address);
  const from = within - (within % size);

  return { family, from, to: from + size - 1n };
};

const meets = (one, other) =>
  one.family === other.family && one.from <= other.to && other.from <= one.to;

/** A span with another taken out of it: none, one or two spans. */
const less = (span, hole) =>
  meets(span, hole)
    ? [
        ...(hole.from > span.from ? [{ ...span, to: hole.from - 1n }] : []),
        ...(hole.to < span.to ? [{ ...span, from: hole.to + 1n }] : []),
      ]
    : [span];

/** The addresses an `ipBlock` holds: its range, less each range it takes out. */
const heldBy = (ipBlock) => {
  const span = spanOf(ipBlock.cidr);

  return span === undefined
    ? []
    : (ipBlock.except ?? [])
        .flatMap((cidr) => spanOf(cidr) ?? [])
        .reduce((spans, hole) => spans.flatMap((kept) => less(kept, hole)), [span]);
};

/** How many addresses of one family some spans hold between them, one that is in two counted once. */
const counted = (spans, family) =>
  [...spans.filter((span) => span.family === family)]
    .sort((one, other) => (one.from < other.from ? -1 : one.from > other.from ? 1 : 0))
    .reduce(
      ({ count, upTo }, span) =>
        span.to <= upTo
          ? { count, upTo }
          : {
              count: count + span.to - (span.from > upTo ? span.from : upTo + 1n) + 1n,
              upTo: span.to,
            },
      { count: 0n, upTo: -1n },
    ).count;

/**
 * Whether some spans are, between them, half of every address there is or
 * more. No line here is the right one. This one is where it is because
 * nobody arrives at it by naming the networks they mean: every range set
 * aside for private networks, taken together, is under half of one percent
 * of the addresses there are.
 */
const mostOfEverything = (spans) =>
  [4, 6].some((family) => counted(spans, family) * 2n >= 1n << BITS[family]);

/**
 * The addresses set aside for examples (192.0.2.0/24, RFC 5737), which
 * nothing answers at. A project's files write one wherever an overlay is to
 * fill in a real range from what Terraform wrote, so one that is still
 * there once the overlay is built is a range nothing filled in.
 */
const UNFILLED = /^192\.0\.2\.\d+\/\d+$/;

/**
 * Where a machine serves what it knows of itself to whatever runs on it,
 * the credentials of its own role among it: the range every cloud uses, and
 * the one address AWS serves the same at over IPv6. A pod that reaches it
 * is the machine, as far as AWS can tell.
 */
const MACHINES_OWN = ["169.254.0.0/16", "fd00:ec2::254/128"];

// Ports. `ports` left out is every port, an entry with no `port` is every
// port of its protocol, and `port` with `endPort` is every port from the one
// to the other.

const EVERY_PORT = { from: 1, to: 65535 };

/** The ports a rule is for, each as a first and a last. */
const portsOf = (rule) =>
  (rule.ports ?? []).length === 0
    ? [EVERY_PORT]
    : rule.ports.flatMap((entry) => {
        if (absent(entry.port)) return [EVERY_PORT];

        const first = Number(entry.port);

        // A name is the port a pod gives that name to, which is not known
        // from here: it is nobody's every port, and it is not looked at.
        return Number.isInteger(first)
          ? [{ from: first, to: absent(entry.endPort) ? first : Number(entry.endPort) }]
          : [];
      });

const everyPort = (rule) => portsOf(rule).some(({ from, to }) => from <= 1 && to >= 65535);

/** Whether names can be asked by this rule: port 53, however the rule comes to hold it. */
const asksNames = (rule) => portsOf(rule).some(({ from, to }) => from <= 53 && 53 <= to);

// Selectors. One with nothing in it selects everything it could, and one
// that is left out selects nothing more than the other selector of its peer
// does.

/** The label a cluster gives every namespace under its own name, which nobody can put on another. */
const NAMED = "kubernetes.io/metadata.name";

const selectsAll = (selector) =>
  Object.keys(selector.matchLabels ?? {}).length === 0 &&
  (selector.matchExpressions ?? []).length === 0;

const byName = (selector) =>
  !absent(selector.matchLabels?.[NAMED]) ||
  (selector.matchExpressions ?? []).some(({ key, operator }) => key === NAMED && operator === "In");

const HOLDS = {
  In: (value, values) => values.includes(value),
  NotIn: (value, values) => !values.includes(value),
  Exists: (value) => value !== undefined,
  DoesNotExist: (value) => value === undefined,
};

/** Whether a selector selects what carries these labels, as a cluster works it out. */
const selects = (selector, labels) =>
  Object.entries(selector?.matchLabels ?? {}).every(([key, value]) => labels[key] === value) &&
  (selector?.matchExpressions ?? []).every(
    ({ key, operator, values }) => HOLDS[operator]?.(labels[key], values ?? []) === true,
  );

/**
 * Whether a policy is for every pod that carries the project's label, the
 * ones no file here makes among them: it picks by that label alone, or by
 * nothing, which is every pod of the namespace.
 */
const takesEvery = (policy, slug) =>
  (policy.spec?.podSelector?.matchExpressions ?? []).length === 0 &&
  Object.entries(policy.spec?.podSelector?.matchLabels ?? {}).every(
    ([key, value]) => key === NAME && value === slug,
  );

/**
 * The two directions of a policy, and what a cluster calls each. A pod is
 * shut off in a direction from the moment any policy that selects it names
 * that direction, and what it may then do is what the policies that select
 * it let, added up. `policyTypes` left out is Ingress, and Egress as well
 * where the policy has rules for it.
 */
const DIRECTIONS = [
  {
    rules: "ingress",
    peers: "from",
    type: "Ingress",
    shut: "what comes in",
    nobody: "names nobody it lets in, which is anybody",
    empty: "lets in a peer that names nothing, which is anybody",
    lets: "lets in",
  },
  {
    rules: "egress",
    peers: "to",
    type: "Egress",
    shut: "what goes out",
    nobody: "names no destination, which is anywhere",
    empty: "has an empty destination, which is anywhere",
    lets: "lets out to",
  },
];

const typesOf = (policy) =>
  (policy.spec?.policyTypes ?? []).length > 0
    ? policy.spec.policyTypes
    : ["Ingress", ...((policy.spec?.egress ?? []).length > 0 ? ["Egress"] : [])];

/**
 * Whether a peer of a policy is somewhere names may be asked and nothing
 * more: the cluster's DNS as pods, or one address that the cluster is
 * `told` to answer names at. One address and never a range, whoever said
 * it: a range on port 53 is every DNS server in it.
 */
const answersNames = (told) => (peer) =>
  (peer.namespaceSelector?.matchLabels?.[NAMED] === "kube-system" &&
    peer.podSelector?.matchLabels?.["k8s-app"] === "kube-dns") ||
  isToldAddress(told)(peer);

const isToldAddress = (told) => (peer) => {
  const span = spanOf(peer.ipBlock?.cidr);

  return (
    span !== undefined &&
    span.from === span.to &&
    told.includes(peer.ipBlock.cidr) &&
    (peer.ipBlock.except ?? []).length === 0
  );
};

/** Every address a policy lets names be asked at. */
const askedAt = (policy) =>
  (policy.spec?.egress ?? [])
    .filter(asksNames)
    .flatMap((rule) => (rule.to ?? []).flatMap((peer) => peer.ipBlock?.cidr ?? []));

/** What is wrong with one peer of a rule, whichever way the rule faces. */
const peerFaults =
  ({ rules, empty, lets }, told) =>
  (peer) => {
    const { ipBlock, namespaceSelector } = peer;

    return [
      ...(Object.values(peer).every(absent) ? [empty] : []),
      ...(absent(namespaceSelector) || !selectsAll(namespaceSelector)
        ? []
        : [`${lets} every namespace there is: its namespaceSelector is empty`]),
      // By a label of somebody's choosing, a namespace is let through from the
      // day it is given the label, by whoever may label it.
      ...(absent(namespaceSelector) || selectsAll(namespaceSelector) || byName(namespaceSelector)
        ? []
        : [
            `${lets} namespaces picked by a label and not by name (${NAMED}): whichever are given the label`,
          ]),
      ...(absent(ipBlock)
        ? []
        : [
            ...[ipBlock.cidr, ...(ipBlock.except ?? [])]
              .filter((cidr) => spanOf(cidr) === undefined)
              .map(
                (cidr) =>
                  `has "${cidr}" where a range of addresses belongs, which a cluster refuses`,
              ),
            ...(UNFILLED.test(String(ipBlock.cidr))
              ? [
                  `still names ${ipBlock.cidr}, an address set aside for examples, where a real range was to be filled in`,
                ]
              : []),
            // Going out only: the harm is in what a pod can ask for there.
            // The one address in it a pod may be let out to is one the
            // cluster is said to answer names at (a cache on the machine).
            ...(rules === "egress" && !isToldAddress(told)(peer)
              ? MACHINES_OWN.filter((range) =>
                  heldBy(ipBlock).some((span) => meets(span, spanOf(range))),
                ).map(
                  (range) =>
                    `${lets} ${ipBlock.cidr} without taking ${range} out of it, where a machine's metadata is served`,
                )
              : []),
          ]),
    ];
  };

/** What is wrong with what a policy lets through, in both directions. */
const policyFaults = (policy, told) =>
  DIRECTIONS.flatMap((direction) =>
    (policy.spec?.[direction.rules] ?? []).flatMap((written, index) => {
      // A rule or a peer written as nothing at all is one with nothing in it.
      const rule = written ?? {};
      const peers = (rule[direction.peers] ?? []).map((peer) => peer ?? {});

      return [
        ...(peers.length === 0 ? [direction.nobody] : []),
        ...(everyPort(rule) ? ["is for every port there is: it names none, or all of them"] : []),
        ...peers.flatMap(peerFaults(direction, told)),
        ...(direction.rules === "egress" &&
        asksNames(rule) &&
        peers.length > 0 &&
        !peers.every(answersNames(told))
          ? ["lets names be asked of something other than the cluster's DNS"]
          : []),
      ].map((fault) => `its ${direction.rules} rule ${index + 1} ${fault}`);
    }),
  );

/**
 * The kinds of policy read here: the one every cluster has, and the one EKS
 * in Auto Mode adds, which is the same with names of hosts as peers besides
 * (a peer of that kind is not looked at). Only the first is counted on to
 * shut a pod off, since only the first is on every cluster.
 */
const POLICIES = ["NetworkPolicy", "ApplicationNetworkPolicy"];

/** The setting that names a file of the authorities believed about an identity provider's certificate. */
const AUTHORITIES = "OIDC_CA_FILE";

/**
 * A certificate as PEM writes one, as far as its letters go: the two lines
 * around it, and between them base64 and nothing else. Not the three dots
 * a created project's file has there until somebody writes over them.
 * Whether what is there can be read as a certificate is the server's to
 * say, as it starts.
 */
const CERTIFICATE =
  /-----BEGIN CERTIFICATE-----\s*[A-Za-z0-9+/][A-Za-z0-9+/=\s]*-----END CERTIFICATE-----/;

/** A ConfigMap of this name in this namespace, among what was built. */
const configMap = (objects, name, namespace) =>
  objects.find(
    (object) =>
      object.kind === "ConfigMap" &&
      object.metadata?.name === name &&
      object.metadata?.namespace === namespace,
  );

/** Where a mount is, with no slash at its end: `/etc/x/` and `/etc/x` are one folder. */
const folderOf = (mounted) => String(mounted.mountPath).replace(/\/+$/, "");

/**
 * What is wrong with the file of authorities a built overlay's servers are
 * told of (`OIDC_CA_FILE`, in the ConfigMap they read their settings from):
 * nothing, where they are told of none, which is every project whose
 * provider a public authority vouches for.
 *
 * Told of one, a server reads it as it starts and stops if it cannot, so
 * each link between the setting and a certificate is held here, where a
 * broken one is a sentence and not a pod that restarts: the container that
 * reads the settings mounts something where the setting points, what it
 * mounts is a ConfigMap, that ConfigMap is made in the project's own
 * namespace (in another, the mount is a folder with nothing in it, and
 * nothing says so), and it holds a certificate under the file's name.
 *
 * Held of every container that reads the settings, but for the ones in the
 * pods that serve an app (`COMPONENT`, `FRONT`), where a project has those:
 * they read the same ConfigMap for the provider's name, to tell the page,
 * and fetch nothing from the provider themselves. A container that reads
 * the settings in any other pod is taken for a server, which is the safe
 * way to be wrong: what is said of it is then that it mounts nothing.
 *
 * It goes by a ConfigMap's keys being its files' names, as they are in what
 * a project is created with. A volume that names its files another way
 * (`items`) is not read, and would be found at fault here.
 */
const authoritiesFaults = (objects, slug) => {
  const settings = `${slug}-identity`;
  const told = configMap(objects, settings, slug)?.data?.[AUTHORITIES];

  if (absent(told) || told === "") return [];

  return objects.flatMap((object) => {
    const pod = podOf(object);

    return (pod?.metadata?.labels?.[COMPONENT] === FRONT ? [] : (pod?.spec?.containers ?? []))
      .filter((container) =>
        (container.envFrom ?? []).some((from) => from?.configMapRef?.name === settings),
      )
      .flatMap((container) => {
        const mount = (container.volumeMounts ?? []).find((mounted) =>
          told.startsWith(`${folderOf(mounted)}/`),
        );
        const named = (pod.spec.volumes ?? []).find((volume) => volume.name === mount?.name)
          ?.configMap?.name;
        const file = mount === undefined ? "" : told.slice(folderOf(mount).length + 1);
        const held = configMap(objects, named, object.metadata?.namespace);
        const fault =
          mount === undefined
            ? "and mounts nothing there"
            : absent(named)
              ? `and what it mounts at ${mount.mountPath} is not a ConfigMap`
              : held === undefined
                ? `and the ConfigMap ${named} it mounts there is not made in ${object.metadata?.namespace}: the folder has nothing in it`
                : CERTIFICATE.test(String(held.data?.[file] ?? ""))
                  ? undefined
                  : `and the ConfigMap ${named} holds no certificate under ${file}`;

        return fault === undefined
          ? []
          : [
              `${called(object)}: its container "${container.name}" is told the authorities to believe about its identity provider are in ${told} (${AUTHORITIES}), ${fault}`,
            ];
      });
  });
};

/**
 * What is wrong with a built overlay. `slug` is what the project's files
 * call things on a cluster, which is also its namespace. `elsewhere` is
 * what the overlay is known to put outside that namespace, each as
 * `Kind namespace/name`: the cluster's own setting the AWS overlay holds,
 * and nothing else.
 *
 * `dns` is the addresses the cluster is said to answer names at, where its
 * DNS is not pods a policy can select: on AWS, the one address Terraform
 * writes for the overlay, with `/32` after it. Names may then be asked at
 * that address, some policy has to let them be, and they may be asked at no
 * other: an address on port 53 that nobody said is this cluster's is
 * somebody's DNS server, wherever it is. With none said, names are asked of
 * the DNS's pods and of nothing else.
 *
 * Typed for its tests, which are typechecked (`pnpm typecheck:tests`): left
 * to be worked out, the two lists read as lists that can hold nothing.
 *
 * @param {string} text
 * @param {Readonly<{ slug: string, elsewhere?: readonly string[], dns?: readonly string[] }>} asked
 */
export const overlayFaults = (text, { slug, elsewhere = [], dns = [] }) => {
  const objects = builtFrom(text);
  const namespaces = objects.filter((object) => object.kind === "Namespace");
  const own = namespaces.find((object) => object.metadata?.name === slug);
  const rest = objects.filter((object) => object.kind !== "Namespace");
  const policies = rest.filter((object) => POLICIES.includes(object.kind));
  const shutting = rest.filter((object) => object.kind === "NetworkPolicy");
  const asked = policies.flatMap(askedAt);
  const shuts = (type, labels, namespace) => (policy) =>
    policy.metadata?.namespace === namespace &&
    typesOf(policy).includes(type) &&
    selects(policy.spec?.podSelector, labels);
  const letIn = policies.flatMap((policy) =>
    (policy.spec?.ingress ?? []).flatMap((rule) =>
      (rule?.from ?? []).filter((peer) => !absent(peer?.ipBlock)),
    ),
  );

  return [
    ...(objects.length === 0 ? ["nothing was built"] : []),
    ...(own === undefined ? [`there is no Namespace called ${slug}`] : []),
    ...namespaces
      .filter((object) => object !== own)
      .map((object) => `a Namespace called ${object.metadata?.name} is made besides the project's`),
    ...MODES.filter(
      (mode) =>
        own !== undefined &&
        own.metadata?.labels?.[`pod-security.kubernetes.io/${mode}`] !== "restricted",
    ).map(
      (mode) =>
        `the Namespace ${slug} does not ${mode} the restricted Pod Security Standard: pod-security.kubernetes.io/${mode} is ${own.metadata?.labels?.[`pod-security.kubernetes.io/${mode}`]}`,
    ),
    ...rest
      .filter(
        (object) => object.metadata?.namespace !== slug && !elsewhere.includes(called(object)),
      )
      .map(
        (object) =>
          `${called(object)} is ${object.metadata?.namespace === undefined ? "in no namespace, which on a cluster is `default`" : `in the namespace ${object.metadata.namespace}`}, and not in ${slug}`,
      ),
    // Shut off first, for every pod the project's label is on: the ones
    // these files make, and one made later that no file here has seen.
    // Every other policy only adds to what this one leaves, which is
    // nothing, and without it they add to everything.
    ...DIRECTIONS.filter(
      ({ type }) =>
        objects.length > 0 &&
        !shutting.some(
          (policy) =>
            policy.metadata?.namespace === slug &&
            typesOf(policy).includes(type) &&
            takesEvery(policy, slug),
        ),
    ).map(
      ({ type, shut }) =>
        `nothing shuts ${slug}'s pods off from ${shut}: no NetworkPolicy in ${slug} selects every pod with the label ${NAME}=${slug} and names ${type}`,
    ),
    ...rest.flatMap((object) => {
      const pod = podOf(object);

      return absent(pod?.spec)
        ? []
        : [
            ...standardFaults(pod),
            ...resourceFaults(pod),
            // And each pod that is made here, whatever it is labelled: one
            // that carries none of the project's labels is selected by none
            // of its policies, and reaches and is reached by everything.
            ...DIRECTIONS.filter(
              ({ type }) =>
                !shutting.some(shuts(type, pod.metadata?.labels ?? {}, object.metadata?.namespace)),
            ).map(
              ({ type, shut }) =>
                `its pods are not shut off from ${shut}: no NetworkPolicy selects them and names ${type}`,
            ),
          ].map((fault) => `${called(object)}: ${fault}`);
    }),
    ...policies.flatMap((policy) =>
      policyFaults(policy, dns).map((fault) => `${called(policy)}: ${fault}`),
    ),
    // Who is let in by address, over every rule of every policy at once,
    // since policies add up and half of everything can be said in two
    // places. Who is let out is not held to this: the one thing a server
    // may be let out to that is that wide is the internet on a port it
    // names, for a provider with no addresses of its own, and what it may
    // not reach there is said above.
    ...(mostOfEverything(letIn.flatMap((peer) => heldBy(peer.ipBlock)))
      ? [
          `the policies let in, between them, half of every address there is or more (${letIn.map((peer) => peer.ipBlock.cidr).join(", ")}): who is let in by address is a few ranges somebody can name`,
        ]
      : []),
    // An address the overlay was to ask names at and does not: no name is
    // then asked where this cluster answers.
    ...dns
      .filter((address) => !asked.includes(address))
      .map(
        (address) =>
          `no policy lets names be asked at ${address}, which this cluster is said to answer them at`,
      ),
    // A server told where its authorities are, and not handed them.
    ...authoritiesFaults(rest, slug),
    // A Service is how pods are found inside the cluster. One of another
    // type is a way in from outside it that the cluster makes on its own,
    // which nothing here checks a caller at.
    ...rest
      .filter((object) => object.kind === "Service")
      .flatMap((service) =>
        [
          ...(["NodePort", "LoadBalancer"].includes(service.spec?.type)
            ? [`is of type ${service.spec.type}, which is a way in from outside the cluster`]
            : []),
          ...((service.spec?.externalIPs ?? []).length === 0
            ? []
            : ["takes addresses from outside the cluster (externalIPs)"]),
        ].map((fault) => `${called(service)} ${fault}`),
      ),
  ];
};

/** The label a pod carries for what the load balancer in front of it checks of a caller. */
export const DOOR_CHECKS = "door-checks";

/** The annotation a server's pod carries for the issuers it was started with. */
export const DOOR_ISSUERS = "door-issuers";

/** The label that says which tier of the project a pod is. */
const COMPONENT = "app.kubernetes.io/component";

/** What that label says on the pods that serve an app, where a project has one in front of its server. */
const FRONT = "web";

/**
 * What is wrong with the overlay that has a way in, built from a door.env
 * that says the load balancer checks `checks` (`certificates`, or
 * `nothing`).
 *
 * The mark is what keeps a server started for one answer from staying
 * behind the way in once it is the other: a Service that did not ask for it
 * would go on selecting the servers that believe a header nobody vouches
 * for any more. So every Deployment has to put it on its pods, every
 * Service in front of a Deployment's pods has to ask for it, and it has to
 * be the word the file gave.
 *
 * Which Services those are is worked out from what each selects, and not
 * from what the Service itself is labelled: the overlay writes the mark by
 * the project's label, so a Service without that label is exactly the one
 * the overlay did not mark, and it finds the same pods.
 *
 * A project with an app in front of its server has two tiers of pods, and
 * the way in is to the first of them alone: what serves the app hands on
 * what is for the server, and the server is reached by nothing else. An
 * overlay that bound the load balancer to the server's Service, or let its
 * addresses in to the server's pods, would build, pass everything above,
 * and put the server on the internet with the app's front skipped. So where
 * some Deployment's pods serve an app, the Service the load balancer is
 * bound to finds no other Deployment's pods, and no policy lets an address
 * in to another's: a load balancer is no pod, and an address is the only
 * way a policy has of letting it in.
 *
 * Which Deployment serves the app is read from what was built, by the label
 * its pods carry, and what was built is the thing being doubted. Read from
 * there alone, the rule is walked past by taking the label off (no pods
 * serve an app, so there is nothing to be behind), by spelling it another
 * way, or by putting it on the server's pods as well and binding the load
 * balancer to those. So whoever asks says whether the project has an app in
 * front of its server (`fronted`), which they know from the template they
 * created it from and not from the overlay: and then exactly one Deployment
 * is what serves it. None is a fault, and so are two. It is still a label
 * that says which one. A project that moved it from the app's pods to the
 * server's, and the server's to the app's, is not caught here.
 *
 * An address let in to any pods but the app's is refused, whoever it is let
 * in for: a third Deployment (a worker, say) with an address of its own let
 * in to it is refused with the rest. That is a choice. Nothing here can
 * tell the address of a load balancer from another, and behind a way in
 * from the internet the one mistake this is for is worth refusing a few
 * sound arrangements over. A project that means such a policy keeps it out
 * of this overlay, or changes this rule where it reads it.
 *
 * And the issuers whose certificates sign people in. A server reads them
 * once, when it starts, from the ConfigMap `<slug>-identity`, and a
 * ConfigMap that changes under a running pod changes nothing in it. So
 * where that ConfigMap names issuers, every Deployment whose pods read it
 * carries the same list on its pod template (`door-issuers`), which is what
 * makes applying a new list replace the pods. Which Deployments those are
 * is read from what each container takes its environment from, and not from
 * a name, so one a project adds beside the server is held to it too.
 */
export const doorFaults = (text, { slug, checks, fronted }) => {
  const built = builtFrom(text);
  const deployments = built.filter((object) => object.kind === "Deployment");
  const services = built.filter((object) => object.kind === "Service");
  const bound = built
    .filter((object) => object.kind === "TargetGroupBinding")
    .map((object) => object.spec?.serviceRef?.name);
  // In front of a Deployment's pods: everything it selects by, the mark
  // aside, is on them. With no selector a Service finds no pods at all.
  const inFrontOf = (service) => (deployment) =>
    Object.keys(service.spec?.selector ?? {}).length > 0 &&
    Object.entries(service.spec.selector)
      .filter(([key]) => key !== DOOR_CHECKS)
      .every(([key, value]) => deployment.spec?.template?.metadata?.labels?.[key] === value);
  const inFront = services.filter((service) => deployments.some(inFrontOf(service)));
  const fronts = deployments.filter(
    (object) => object.spec?.template?.metadata?.labels?.[COMPONENT] === FRONT,
  );
  const behind =
    fronts.length === 0 ? [] : deployments.filter((object) => !fronts.includes(object));
  const identity = `${slug}-identity`;
  const issuers = built.find(
    (object) => object.kind === "ConfigMap" && object.metadata?.name === identity,
  )?.data?.CLIENT_CERT_ISSUERS;
  // Every way a pod is handed what that ConfigMap holds: all of it as its
  // environment (`envFrom`, which is how a created project's pods have it),
  // one key of it (`env[].valueFrom.configMapKeyRef`), or as files, in a
  // volume of its own or projected among others. In a container that starts
  // first as in one that serves, since a sidecar is written among the first
  // (`initContainers`, with `restartPolicy: Always`). A process reads its
  // environment once, and a server reads its settings once wherever they
  // are, so each of these is a pod left on the old list by a change of it.
  //
  // What is not looked for is a pod given the list some other way while it
  // also reads the ConfigMap (an `env` of the same name written over it):
  // that pod carries the ConfigMap's list and runs on another, and whoever
  // wired it so has taken the list out of this overlay's hands.
  const readsIssuers = (workload) => {
    const pod = workload.spec?.template?.spec ?? {};

    return (
      [...(pod.initContainers ?? []), ...(pod.containers ?? [])].some(
        (container) =>
          (container?.envFrom ?? []).some((from) => from?.configMapRef?.name === identity) ||
          (container?.env ?? []).some(
            (variable) => variable?.valueFrom?.configMapKeyRef?.name === identity,
          ),
      ) ||
      (pod.volumes ?? []).some(
        (volume) =>
          volume?.configMap?.name === identity ||
          (volume?.projected?.sources ?? []).some((source) => source?.configMap?.name === identity),
      )
    );
  };
  // Whatever keeps pods running, and not Deployments alone: the overlay
  // writes the list onto its Deployments, and a StatefulSet or a DaemonSet
  // somebody added that reads it is found here and not passed over. Not a
  // Job, whose pod reads what there is when it runs and is gone.
  const running = built.filter(
    (object) => WORKLOADS.includes(object.kind) && object.kind !== "Job",
  );
  const letsAnAddressIn = (policy) =>
    typesOf(policy).includes("Ingress") &&
    (policy.spec?.ingress ?? []).some((rule) =>
      (rule?.from ?? []).some((peer) => !absent(peer?.ipBlock)),
    );

  return [
    // Said by whoever asks, and not left to be taken for no: an overlay held
    // as if nothing were in front of its server is held to less.
    ...(typeof fronted === "boolean"
      ? []
      : [
          "it was not said whether the project has an app in front of its server (`fronted`), which is what the way in is held to",
        ]),
    ...(fronted === true && fronts.length !== 1
      ? [
          fronts.length === 0
            ? `the project has an app in front of its server, and no Deployment's pods are marked ${COMPONENT}=${FRONT}: nothing that was built is known to be what serves the app, so nothing holds the way in to it`
            : `the project has an app in front of its server, and the pods of ${fronts.length} Deployments are marked ${COMPONENT}=${FRONT} (${fronts.map(called).join(", ")}): one of them serves the app, and the way in is held to that one by the mark`,
        ]
      : []),
    ...behind.flatMap((object) => [
      ...services
        .filter((service) => bound.includes(service.metadata?.name) && inFrontOf(service)(object))
        .map(
          (service) =>
            `the load balancer is bound to the Service ${service.metadata?.name}, which is in front of the pods of ${called(object)}: the project has an app in front of its server, and the way in is to what serves the app and to nothing behind it`,
        ),
      ...built
        .filter(
          (policy) =>
            POLICIES.includes(policy.kind) &&
            policy.metadata?.namespace === object.metadata?.namespace &&
            letsAnAddressIn(policy) &&
            selects(policy.spec?.podSelector, object.spec?.template?.metadata?.labels ?? {}),
        )
        .map(
          (policy) =>
            `${called(policy)} lets an address in to the pods of ${called(object)}, which are behind what serves the app: the load balancer is let in to the app's pods and to no others`,
        ),
    ]),
    ...(deployments.length === 0 ? [`no Deployment of ${slug}'s was built`] : []),
    ...(bound.length === 1
      ? []
      : [`${bound.length} target group bindings were built, and not one`]),
    ...bound
      .filter((name) => !inFront.some((service) => service.metadata?.name === name))
      .map(
        (name) =>
          `the load balancer is bound to the Service ${name}, which is in front of no Deployment the overlay makes`,
      ),
    ...deployments
      .filter((object) => object.spec?.template?.metadata?.labels?.[DOOR_CHECKS] !== checks)
      .map(
        (object) =>
          `the pods of ${called(object)} are marked ${DOOR_CHECKS}=${object.spec?.template?.metadata?.labels?.[DOOR_CHECKS]}, and the load balancer checks ${checks}`,
      ),
    ...inFront
      .filter((object) => object.spec?.selector?.[DOOR_CHECKS] !== checks)
      .map(
        (object) =>
          `${called(object)} selects pods marked ${DOOR_CHECKS}=${object.spec?.selector?.[DOOR_CHECKS]}, and the load balancer checks ${checks}: a pod started for another answer stays behind it`,
      ),
    // A Deployment may not change what it selects by once it is made, and
    // one that selected by the mark would be refused on the day it changed.
    ...deployments
      .filter((object) => object.spec?.selector?.matchLabels?.[DOOR_CHECKS] !== undefined)
      .map(
        (object) =>
          `${called(object)} selects its own pods by ${DOOR_CHECKS}, which cannot be changed on a Deployment that exists`,
      ),
    // No list at all is a project that asks nobody for a certificate, or an
    // overlay with no way in, and there is nothing for a pod to follow.
    //
    // An empty list is carried by a pod that carries nothing. While the load
    // balancer checks no certificates the list is empty, and kustomize
    // writes an empty word into a place it has to make as nothing at all
    // (`door-issuers: null`, seen with 5.8.1), which a cluster keeps as no
    // annotation. That still follows the list: the annotation appears with
    // the first issuer and goes with the last, and the pods are replaced
    // both times.
    ...(absent(issuers)
      ? []
      : running
          .filter(readsIssuers)
          .filter(
            (object) =>
              (object.spec?.template?.metadata?.annotations?.[DOOR_ISSUERS] ?? "") !== issuers,
          )
          .map(
            (object) =>
              `the pods of ${called(object)} read the issuers that sign people in from the ConfigMap ${identity} and do not carry the list it holds (${DOOR_ISSUERS}): a change of it would be applied and leave the servers running on the old one`,
          )),
  ];
};

/** The driver a pod names to have a secret mounted from outside the cluster: the Secrets Store CSI driver. */
const SECRETS_DRIVER = "secrets-store.csi.k8s.io";

/** What the provider takes for "yes" where it is asked whether to use EKS Pod Identity, by AWS's page for it. */
const YES = ["true", "True", "TRUE", "t", "T"];

/** The one thing a piece of YAML says, or nothing where it is not YAML or says several. */
const saidBy = (text) => {
  const said = typeof text === "string" ? builtFrom(text) : [];

  return said.length === 1 ? said[0] : undefined;
};

/** Whether a URL has a password in it: after the user's name, or as `password=` in what follows the `?`. */
const holdsPassword = (url) =>
  URL.canParse(url) && (new URL(url).password !== "" || new URL(url).searchParams.has("password"));

/**
 * What is wrong with how the overlay for AWS gives the project's pods the
 * database's password, where `secret` is the name Terraform has for the
 * secret RDS keeps it in (its ARN, as terraform.env says it).
 *
 * The password is AWS's to keep and to change, and nothing in the cluster
 * holds it. So what is built has to say three things and nothing besides,
 * and each can be lost in an edit that still builds and still deploys:
 *
 * - Which secret, and what of it. One SecretProviderClass, in the project's
 *   namespace, names the secret Terraform named, and not the words that
 *   stand in the file where the name is written over. It takes the password
 *   out by its key and calls the file `password`. The provider writes the
 *   whole secret beside it whatever it is told, and that file is one the
 *   pods cannot read. Nothing else is mounted.
 * - Who reads it. The server and the migration mount it, read-only, and are
 *   told to read their password from that file. They run as the one service
 *   account the role is tied to (password.tf): as any other, AWS refuses
 *   the mount and the pod never starts, which a journey on a cluster with
 *   no AWS behind it would not see.
 * - Nobody else. No other pod runs as that account or mounts the secret:
 *   what serves an app in front of the server has no business signing in to
 *   the database, and would be able to. No pod is given a password another
 *   way, in the address it is told or from a Secret of the cluster's.
 *
 * It is not asked of an overlay that is not for AWS: the one for a cluster
 * of one's own mounts a Secret, and says so.
 */
export const passwordFaults = (text, { slug, secret }) => {
  const built = builtFrom(text);
  const account = `${slug}-database`;
  const classes = built.filter((object) => object.kind === "SecretProviderClass");
  const ours = classes.filter(
    (object) => object.metadata?.name === account && object.metadata?.namespace === slug,
  );
  const listed = ours.map((object) => saidBy(object.spec?.parameters?.objects));
  const named = listed.flatMap((objects) => (Array.isArray(objects) ? objects : []));
  const pods = built.flatMap((object) => {
    const pod = podOf(object);

    return absent(pod?.spec) ? [] : [{ object, pod: pod.spec }];
  });
  /** The volumes of a pod that are this secret, mounted from outside the cluster. */
  const mounted = (pod) =>
    (pod.volumes ?? []).filter((volume) => volume?.csi?.driver === SECRETS_DRIVER);
  const signsIn = ({ object }) =>
    (object.kind === "Deployment" && object.metadata?.name === slug) ||
    (object.kind === "Job" && object.metadata?.name === `${slug}-migrate`);
  const containersOf = (pod) => [...(pod.initContainers ?? []), ...(pod.containers ?? [])];
  const settingOf = (container, name) =>
    (container.env ?? []).find((variable) => variable?.name === name);

  return [
    ...(ours.length === 1 && classes.length === 1
      ? []
      : [
          `${classes.length} SecretProviderClasses were built, ${ours.length} of them called ${account} in the namespace ${slug}: there is to be that one and no other`,
        ]),
    ...ours.flatMap((object) => [
      ...(object.spec?.provider === "aws"
        ? []
        : [`${called(object)} asks ${object.spec?.provider} for the secret, and not aws`]),
      ...(YES.includes(object.spec?.parameters?.usePodIdentity)
        ? []
        : [
            `${called(object)} does not sign in to AWS as the pod's service account (usePodIdentity is ${object.spec?.parameters?.usePodIdentity}), which is the only way Terraform sets up`,
          ]),
    ]),
    ...(ours.length === 1 && named.length !== 1
      ? [
          `SecretProviderClass ${slug}/${account} names ${named.length} things to mount, and not the one secret`,
        ]
      : []),
    ...named.flatMap((object) => {
      const taken = Array.isArray(object?.jmesPath) ? object.jmesPath : [];

      return [
        ...(object?.objectName === secret
          ? []
          : [
              `it mounts the secret ${object?.objectName}, and Terraform says the database's password is in ${secret}`,
            ]),
        ...(absent(object?.objectType) || object.objectType === "secretsmanager"
          ? []
          : [`it asks for a ${object.objectType}, and not a secret of Secrets Manager`]),
        ...(taken.length === 1 &&
        taken[0]?.path === "password" &&
        taken[0]?.objectAlias === "password"
          ? []
          : [
              `it does not take the password alone out of the secret, as a file called password: jmesPath is ${JSON.stringify(object?.jmesPath)}`,
            ]),
        // The whole secret is written as well, under this name, whatever
        // is asked. Unreadable by anybody but root is all that can be asked
        // of it, and a file with the password's name would be it.
        ...(object?.filePermission === "0600" &&
        !absent(object?.objectAlias) &&
        object.objectAlias !== "password"
          ? []
          : [
              `the whole secret, which the provider writes beside the password, is a file the pods can read or one that takes the password's name: objectAlias is ${object?.objectAlias} and filePermission ${object?.filePermission}`,
            ]),
        // Said, and not left out: an entry that says nothing of who can
        // read it takes that from the whole secret it is read out of, which
        // only root can read. The servers do not run as root, so they would
        // not start, and the Secret that stands in for the mount on a
        // cluster with no driver would not show it.
        ...(taken.some((entry) => entry?.filePermission !== "0644")
          ? ["the password's file is not one a pod that does not run as root can read"]
          : []),
      ].map((fault) => `SecretProviderClass ${slug}/${account}: ${fault}`);
    }),
    ...(built.some(
      (object) =>
        object.kind === "ServiceAccount" &&
        object.metadata?.name === account &&
        object.metadata?.namespace === slug,
    )
      ? []
      : [`no ServiceAccount called ${account} is made in the namespace ${slug}`]),
    ...["Deployment", "Job"]
      .map((kind) => [kind, kind === "Job" ? `${slug}-migrate` : slug])
      .filter(
        ([kind, name]) =>
          !built.some((object) => object.kind === kind && object.metadata?.name === name),
      )
      .map(
        ([kind, name]) =>
          `no ${kind} called ${name} was built, which is one of the two that sign in to the database`,
      ),
    ...pods.flatMap(({ object, pod }) => {
      const volumes = mounted(pod);
      const reads = signsIn({ object });
      const mounts = containersOf(pod).flatMap((container) =>
        (container.volumeMounts ?? [])
          .filter((mount) => volumes.some((volume) => volume.name === mount?.name))
          .map((mount) => ({ container, mount })),
      );

      return [
        // Nobody else.
        ...(!reads && pod.serviceAccountName === account
          ? [
              `runs as ${account}, which is who AWS lets read the database's password, and it is neither the server nor the migration`,
            ]
          : []),
        ...(!reads && volumes.length > 0
          ? [
              "mounts a secret from outside the cluster, and it is neither the server nor the migration",
            ]
          : []),
        // The two that sign in.
        ...(reads && pod.serviceAccountName !== account
          ? [
              `runs as ${pod.serviceAccountName ?? "the namespace's default service account"}, and not as ${account}: AWS would refuse it the password`,
            ]
          : []),
        ...(reads &&
        !(
          volumes.length === 1 &&
          volumes[0].csi?.volumeAttributes?.secretProviderClass === account &&
          volumes[0].csi?.readOnly === true
        )
          ? [
              `does not mount the one secret ${account} names, read-only: ${JSON.stringify(volumes.map((volume) => volume.csi))}`,
            ]
          : []),
        ...(reads && volumes.length === 1 && mounts.length === 0
          ? ["has the secret as a volume and mounts it in no container"]
          : []),
        ...mounts.flatMap(({ container, mount }) => {
          const file = settingOf(container, "DATABASE_PASSWORD_FILE");

          return file?.value === `${mount.mountPath}/password` && mount.readOnly === true
            ? []
            : [
                `its container ${container.name} mounts the secret at ${mount.mountPath}${mount.readOnly === true ? "" : ", and not read-only"}, and is told to read its password from ${file?.value}`,
              ];
        }),
        // And no password any other way, for any pod.
        ...containersOf(pod).flatMap((container) => {
          const url = settingOf(container, "DATABASE_URL");

          return [
            ...(url !== undefined && !absent(url.valueFrom)
              ? [
                  `its container ${container.name} takes DATABASE_URL from something in the cluster (${Object.keys(url.valueFrom).join(", ")}), and on AWS nothing in the cluster holds it`,
                ]
              : []),
            ...(typeof url?.value === "string" && holdsPassword(url.value)
              ? [`its container ${container.name} is told a DATABASE_URL with a password in it`]
              : []),
            ...(settingOf(container, "DATABASE_PASSWORD_FILE") !== undefined &&
            typeof url?.value !== "string"
              ? [
                  `its container ${container.name} is told where its password is and is not told, as a value of its own, where its database is`,
                ]
              : []),
          ];
        }),
        ...(pod.volumes ?? [])
          .filter((volume) => volume?.secret?.secretName === account)
          .map(
            (volume) =>
              `mounts a Secret called ${account} as ${volume.name}: on AWS nobody makes one, and the pod would wait for it for ever`,
          ),
      ].map((fault) => `${called(object)}: ${fault}`);
    }),
    ...built
      .filter((object) => object.kind === "Secret" && object.metadata?.name === account)
      .map(
        (object) =>
          `${called(object)} is made: the database's password is not kept in the cluster on AWS`,
      ),
  ];
};
