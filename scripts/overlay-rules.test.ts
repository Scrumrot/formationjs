import { describe, expect, it } from "vitest";

import {
  DOOR_CHECKS,
  DOOR_ISSUERS,
  builtFrom,
  doorFaults,
  identityFault,
  identityOffer,
  identityTold,
  overlayFaults,
  passwordFaults,
} from "./overlay-rules.mjs";

// The rules a built overlay is held to, tried on overlays written here: one
// that holds, and that one with a single thing taken out of it at a time.
//
// The journeys run these rules over what a created project really builds
// (clean-room.mjs, clean-room-rust.mjs, aws-stand-in.mjs), and there they
// only ever say "nothing wrong". That is worth something only if each rule
// is known to speak when its fault is there, and a journey cannot show that:
// a project with the fault in it is not one the templates make. So each
// fault is planted here, where planting one costs a line.
//
// Many of them are here because somebody got them past the rules as they
// were: a review wrote nine overlays that were plainly open and were found
// to hold. What those had in common is that each said its fault in a way
// the rules did not read, since a cluster reads what a policy leaves out as
// well as what it says. So the tests below go by what a cluster takes a
// policy to mean, and each of the nine is one of them.
//
// The overlays are written as objects and handed over as JSON, a document
// after another, which is YAML too: what is read is what `kubectl kustomize`
// writes, as text.

type Built = Readonly<Record<string, unknown>>;

/** The settings of a Deployment's pods, as far as a case here reaches into them. */
type Pods = Built & Readonly<{ containers: readonly Built[] }>;

/**
 * A Deployment as far as a case here reaches into one it was handed among
 * other objects: its name, its pod template, and its pods. Every Deployment
 * below is made in this file with all of these.
 */
type Deployed = Built &
  Readonly<{
    metadata: Built;
    spec: Built &
      Readonly<{
        template: Built & Readonly<{ metadata: Readonly<{ labels: Built }>; spec: Pods }>;
      }>;
  }>;

/** Finds a Deployment among what was built by its kind, which is how the rules find one. */
const isDeployment = (object: Built): object is Deployed => object.kind === "Deployment";

const SLUG = "depot";
const labels = { "app.kubernetes.io/name": SLUG };
const api = { ...labels, "app.kubernetes.io/component": "api" };

const namespace: Built = {
  apiVersion: "v1",
  kind: "Namespace",
  metadata: {
    name: SLUG,
    labels: {
      ...labels,
      "pod-security.kubernetes.io/enforce": "restricted",
      "pod-security.kubernetes.io/audit": "restricted",
      "pod-security.kubernetes.io/warn": "restricted",
    },
  },
};

const container = {
  name: "api",
  image: "depot:1",
  securityContext: {
    allowPrivilegeEscalation: false,
    readOnlyRootFilesystem: true,
    capabilities: { drop: ["ALL"] },
  },
  resources: {
    requests: { cpu: "50m", memory: "128Mi" },
    limits: { memory: "512Mi" },
  },
};

const pod = {
  securityContext: { runAsNonRoot: true, seccompProfile: { type: "RuntimeDefault" } },
  containers: [container],
  volumes: [{ name: "tmp", emptyDir: {} }],
};

const deployment: Built = {
  apiVersion: "apps/v1",
  kind: "Deployment",
  metadata: { name: SLUG, namespace: SLUG, labels },
  spec: {
    selector: { matchLabels: api },
    template: { metadata: { labels: api }, spec: pod },
  },
};

const service: Built = {
  apiVersion: "v1",
  kind: "Service",
  metadata: { name: SLUG, namespace: SLUG, labels },
  spec: { selector: api },
};

const dns = {
  to: [
    {
      namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } },
      podSelector: { matchLabels: { "k8s-app": "kube-dns" } },
    },
  ],
  ports: [
    { protocol: "UDP", port: 53 },
    { protocol: "TCP", port: 53 },
  ],
};

const provider = {
  to: [{ ipBlock: { cidr: "198.51.100.7/32" } }],
  ports: [{ protocol: "TCP", port: 443 }],
};

/** A policy of the project's, for every pod of it unless it says which. */
const policy = (
  spec: Readonly<Record<string, unknown>>,
  name = `${SLUG}-out`,
  kind = "NetworkPolicy",
): Built => ({
  apiVersion: "networking.k8s.io/v1",
  kind,
  metadata: { name, namespace: SLUG, labels },
  spec: { podSelector: { matchLabels: labels }, ...spec },
});

const out = (egress: readonly unknown[]): Built => policy({ policyTypes: ["Egress"], egress });
const in_ = (ingress: readonly unknown[], name = `${SLUG}-in`): Built =>
  policy({ policyTypes: ["Ingress"], ingress }, name);

/** What shuts every pod of the project's off, both ways, before anything is let. */
const shut = policy({ policyTypes: ["Ingress", "Egress"] }, `${SLUG}-default-deny`);

const text = (objects: readonly Built[]): string =>
  objects.map((object) => JSON.stringify(object)).join("\n---\n");

/** A Deployment of the project's whose pods are these. */
const running = (spec: unknown, annotations?: Readonly<Record<string, string>>): Built => ({
  ...deployment,
  spec: {
    selector: { matchLabels: labels },
    template: {
      metadata: { labels, ...(annotations === undefined ? {} : { annotations }) },
      spec,
    },
  },
});

/** The overlay that holds, with one container's worth of it changed. */
const withContainer = (changed: Readonly<Record<string, unknown>>): string =>
  text([namespace, shut, running({ ...pod, containers: [changed] })]);

/** The overlay that holds, with its pod's own settings changed. */
const withPod = (
  changed: Readonly<Record<string, unknown>>,
  annotations?: Readonly<Record<string, string>>,
): string => text([namespace, shut, running(changed, annotations)]);

const whole = [namespace, deployment, service, shut, out([dns, provider])];
const faults = (
  built: string,
  elsewhere: readonly string[] = [],
  told: readonly string[] = [],
): readonly string[] => overlayFaults(built, { slug: SLUG, elsewhere, dns: told });

describe("what a built overlay is held to", () => {
  it("finds nothing wrong with one that holds", () => {
    expect(faults(text(whole))).toEqual([]);
  });

  it("reads what was built as text, the way a cluster is handed it", () => {
    expect(builtFrom(text(whole))).toHaveLength(5);
    expect(builtFrom("")).toEqual([]);
    // An overlay that builds to nothing is not one with nothing wrong.
    expect(faults("")).toEqual(["nothing was built", `there is no Namespace called ${SLUG}`]);
  });

  describe("a namespace of the project's own", () => {
    it("has to be there, by the project's name", () => {
      expect(faults(text(whole.slice(1)))).toContain(`there is no Namespace called ${SLUG}`);
      expect(
        faults(
          text([{ ...namespace, metadata: { ...(namespace.metadata as object), name: "other" } }]),
        ),
      ).toEqual(
        expect.arrayContaining([
          `there is no Namespace called ${SLUG}`,
          "a Namespace called other is made besides the project's",
        ]),
      );
    });

    it.each(["enforce", "audit", "warn"])(
      "has to hold its pods to the restricted standard: %s",
      (mode) => {
        const label = `pod-security.kubernetes.io/${mode}`;
        const kept = Object.fromEntries(
          Object.entries((namespace.metadata as { labels: Record<string, string> }).labels).filter(
            ([key]) => key !== label,
          ),
        );
        const without = { ...namespace, metadata: { name: SLUG, labels: kept } };
        const weaker = {
          ...namespace,
          metadata: { name: SLUG, labels: { ...kept, [label]: "baseline" } },
        };

        expect(faults(text([without, ...whole.slice(1)]))).toEqual([
          `the Namespace ${SLUG} does not ${mode} the restricted Pod Security Standard: ${label} is undefined`,
        ]);
        expect(faults(text([weaker, ...whole.slice(1)]))).toEqual([
          `the Namespace ${SLUG} does not ${mode} the restricted Pod Security Standard: ${label} is baseline`,
        ]);
      },
    );

    it("has to hold everything the overlay makes", () => {
      const nowhere = { ...service, metadata: { name: SLUG, labels } };
      const elsewhere = { ...service, metadata: { name: SLUG, namespace: "default", labels } };

      expect(faults(text([namespace, deployment, shut, nowhere]))).toEqual([
        `Service ${SLUG} is in no namespace, which on a cluster is \`default\`, and not in ${SLUG}`,
      ]);
      expect(faults(text([namespace, deployment, shut, elsewhere]))).toEqual([
        `Service default/${SLUG} is in the namespace default, and not in ${SLUG}`,
      ]);
    });

    it("lets out of it only what is named as being elsewhere, by kind, namespace and name", () => {
      const setting: Built = {
        apiVersion: "v1",
        kind: "ConfigMap",
        metadata: { name: "amazon-vpc-cni", namespace: "kube-system" },
      };
      const known = ["ConfigMap kube-system/amazon-vpc-cni"];

      expect(faults(text([...whole, setting]), known)).toEqual([]);
      expect(faults(text([...whole, setting]))).toHaveLength(1);
      // Being let out is for that one thing, not for its namespace.
      expect(
        faults(
          text([...whole, { ...setting, metadata: { name: "other", namespace: "kube-system" } }]),
          known,
        ),
      ).toEqual([
        `ConfigMap kube-system/other is in the namespace kube-system, and not in ${SLUG}`,
      ]);
    });
  });

  describe("a pod the restricted standard admits", () => {
    const refused = (built: string, ...found: readonly string[]): void => {
      expect(faults(built)).toEqual(found.map((fault) => `Deployment ${SLUG}/${SLUG}: ${fault}`));
    };

    it("says it does not run as root", () => {
      refused(
        withPod({ ...pod, securityContext: { seccompProfile: { type: "RuntimeDefault" } } }),
        'its container "api" does not say runAsNonRoot',
      );
      refused(
        withPod({ ...pod, securityContext: { ...pod.securityContext, runAsUser: 0 } }),
        "runs as root (runAsUser: 0)",
      );
      // Said for the whole pod, "may run as root" is refused there, and a
      // container that says otherwise for itself does not make it good.
      refused(
        withPod({
          ...pod,
          securityContext: { ...pod.securityContext, runAsNonRoot: false },
          containers: [
            { ...container, securityContext: { ...container.securityContext, runAsNonRoot: true } },
          ],
        }),
        "says it may run as root (runAsNonRoot: false)",
      );
    });

    it("keeps the runtime's seccomp profile", () => {
      refused(
        withPod({ ...pod, securityContext: { runAsNonRoot: true } }),
        'its container "api" does not keep the runtime\'s seccomp profile',
      );
      refused(
        withPod({
          ...pod,
          securityContext: { runAsNonRoot: true, seccompProfile: { type: "Unconfined" } },
        }),
        "sets its seccomp profile to Unconfined",
        'its container "api" does not keep the runtime\'s seccomp profile',
      );
      // The pod's own is refused where it is said, whatever a container
      // then says for itself.
      refused(
        withPod({
          ...pod,
          securityContext: { runAsNonRoot: true, seccompProfile: { type: "Unconfined" } },
          containers: [
            {
              ...container,
              securityContext: {
                ...container.securityContext,
                seccompProfile: { type: "RuntimeDefault" },
              },
            },
          ],
        }),
        "sets its seccomp profile to Unconfined",
      );
    });

    it("gains nothing, and keeps no capability", () => {
      refused(
        withContainer({ ...container, securityContext: { capabilities: { drop: ["ALL"] } } }),
        'its container "api" may gain privileges',
      );
      refused(
        withContainer({ ...container, securityContext: { allowPrivilegeEscalation: false } }),
        'its container "api" does not drop every capability',
      );
      refused(
        withContainer({
          ...container,
          securityContext: {
            allowPrivilegeEscalation: false,
            capabilities: { drop: ["ALL"], add: ["NET_ADMIN"] },
          },
        }),
        'its container "api" adds the capabilities NET_ADMIN',
      );
      refused(
        withContainer({
          ...container,
          securityContext: { ...container.securityContext, privileged: true },
        }),
        'its container "api" is privileged',
      );
    });

    it("takes nothing of the machine it runs on", () => {
      refused(withPod({ ...pod, hostNetwork: true }), "asks for hostNetwork");
      refused(
        withPod({ ...pod, volumes: [{ name: "machine", hostPath: { path: "/" } }] }),
        'mounts the volume "machine", which is not of a kind it may',
      );
      refused(
        withContainer({ ...container, ports: [{ containerPort: 3000, hostPort: 3000 }] }),
        'its container "api" takes a port of the machine\'s',
      );
      // 0 is a file's way of saying none, and the standard takes it so.
      refused(withContainer({ ...container, ports: [{ containerPort: 3000, hostPort: 0 }] }));
    });

    // The four a review put on one pod, which the rules took: none of them
    // is among the fields `restricted` adds, and all are among the ones
    // `baseline` refuses, which `restricted` begins from.
    it("does not loosen what the kernel holds it to: sysctls, /proc, AppArmor, SELinux", () => {
      const context = pod.securityContext;

      refused(
        withPod({
          ...pod,
          securityContext: {
            ...context,
            sysctls: [{ name: "kernel.msgmax", value: "1" }],
            appArmorProfile: { type: "Unconfined" },
            seLinuxOptions: { type: "spc_t" },
          },
          containers: [
            {
              ...container,
              securityContext: { ...container.securityContext, procMount: "Unmasked" },
            },
          ],
        }),
        "sets its AppArmor profile to Unconfined",
        "asks for the SELinux type spc_t",
        "changes kernel.msgmax, a setting of the machine's kernel",
        'its container "api" mounts /proc as Unmasked, with nothing of it hidden',
      );
      // Each of them where a container says it for itself.
      refused(
        withContainer({
          ...container,
          securityContext: {
            ...container.securityContext,
            appArmorProfile: { type: "Unconfined" },
            seLinuxOptions: { type: "spc_t", user: "system_u", role: "system_r" },
          },
        }),
        'its container "api" sets its AppArmor profile to Unconfined',
        'its container "api" asks for the SELinux type spc_t',
        'its container "api" sets its SELinux user',
        'its container "api" sets its SELinux role',
      );
      // And what the standard does let a pod say of each.
      refused(
        withPod({
          ...pod,
          securityContext: {
            ...context,
            sysctls: [{ name: "net.ipv4.ip_unprivileged_port_start", value: "0" }],
            appArmorProfile: { type: "RuntimeDefault" },
            seLinuxOptions: { type: "container_t" },
          },
          containers: [
            {
              ...container,
              securityContext: { ...container.securityContext, procMount: "Default" },
            },
          ],
        }),
      );
    });

    it("does not loosen it by the older ways either: an annotation, a Windows setting, a probe aimed elsewhere", () => {
      const annotation = "container.apparmor.security.beta.kubernetes.io/api";

      refused(
        withPod(pod, { [annotation]: "unconfined" }),
        `sets an AppArmor profile to unconfined (${annotation})`,
      );
      refused(withPod(pod, { [annotation]: "runtime/default" }));
      refused(withPod(pod, { [annotation]: "localhost/ours" }));
      refused(
        withPod({
          ...pod,
          securityContext: { ...pod.securityContext, windowsOptions: { hostProcess: true } },
        }),
        "asks to be a process of the machine's",
      );
      refused(
        withContainer({
          ...container,
          livenessProbe: { httpGet: { path: "/", port: 80, host: "169.254.169.254" } },
          lifecycle: { preStop: { tcpSocket: { port: 22, host: "10.0.0.1" } } },
        }),
        'its container "api" asks 169.254.169.254 and not itself, in livenessProbe.httpGet',
        'its container "api" asks 10.0.0.1 and not itself, in lifecycle.preStop.tcpSocket',
      );
      refused(
        withContainer({ ...container, readinessProbe: { httpGet: { path: "/", host: "" } } }),
      );
    });

    it("is held to it whatever makes the pod: a Job and a StatefulSet as a Deployment", () => {
      const bare = { ...container, securityContext: {} };
      const made = (kind: string): Built => ({
        kind,
        metadata: { name: "made", namespace: SLUG },
        spec: { template: { metadata: { labels }, spec: { ...pod, containers: [bare] } } },
      });

      ["Job", "StatefulSet"].forEach((kind) => {
        expect(faults(text([namespace, shut, made(kind)]))).toEqual([
          `${kind} ${SLUG}/made: its container "api" may gain privileges`,
          `${kind} ${SLUG}/made: its container "api" does not drop every capability`,
        ]);
      });
    });

    it("holds a container that runs before the others to the same, and one put in to look around", () => {
      expect(
        faults(
          withPod({ ...pod, initContainers: [{ name: "first", image: "depot:1", resources: {} }] }),
        ),
      ).toEqual(
        expect.arrayContaining([
          `Deployment ${SLUG}/${SLUG}: its container "first" may gain privileges`,
          `Deployment ${SLUG}/${SLUG}: its container "first" has no limit on its memory`,
        ]),
      );
      expect(
        faults(withPod({ ...pod, ephemeralContainers: [{ name: "looking", image: "depot:1" }] })),
      ).toEqual([
        `Deployment ${SLUG}/${SLUG}: its container "looking" may gain privileges`,
        `Deployment ${SLUG}/${SLUG}: its container "looking" does not drop every capability`,
      ]);
    });
  });

  describe("what a pod may use", () => {
    it.each([
      [{ requests: { memory: "128Mi" }, limits: { memory: "512Mi" } }, "asks for no processor"],
      [{ requests: { cpu: "50m" }, limits: { memory: "512Mi" } }, "asks for no memory"],
      [{ requests: { cpu: "50m", memory: "128Mi" } }, "has no limit on its memory"],
    ])("has to be said: %j", (resources, fault) => {
      expect(faults(withContainer({ ...container, resources }))).toEqual([
        `Deployment ${SLUG}/${SLUG}: its container "api" ${fault}`,
      ]);
    });

    it("is not asked to limit its processor: a pod over its share is slowed, and one with a limit is slowed when the machine is idle too", () => {
      expect(container.resources.limits).not.toHaveProperty("cpu");
      expect(faults(withContainer(container))).toEqual([]);
    });
  });

  // A pod is shut off, in a direction, from the moment a policy that
  // selects it names that direction. Until one does it reaches everything
  // and is reached by everything, and every other policy only adds to that.
  describe("pods that are shut off until something says who they may talk to", () => {
    const nothing = (type: string, shut_: string): string =>
      `nothing shuts ${SLUG}'s pods off from ${shut_}: no NetworkPolicy in ${SLUG} selects every pod with the label app.kubernetes.io/name=${SLUG} and names ${type}`;
    const open = (type: string, shut_: string): string =>
      `Deployment ${SLUG}/${SLUG}: its pods are not shut off from ${shut_}: no NetworkPolicy selects them and names ${type}`;
    const without = whole.filter((object) => object !== shut);

    it("has to be said, both ways, for every pod of the project's: the policy taken away", () => {
      // The other policy still selects every pod and names Egress, so what
      // goes out is still shut. What comes in is not.
      expect(faults(text(without))).toEqual([
        nothing("Ingress", "what comes in"),
        open("Ingress", "what comes in"),
      ]);
      // With no policy at all, neither is.
      expect(faults(text([namespace, deployment, service]))).toEqual([
        nothing("Ingress", "what comes in"),
        nothing("Egress", "what goes out"),
        open("Ingress", "what comes in"),
        open("Egress", "what goes out"),
      ]);
    });

    it("is both directions, each named, and a policy with no `policyTypes` names what a cluster takes it to", () => {
      const only = (spec: Readonly<Record<string, unknown>>): readonly string[] =>
        faults(text([namespace, deployment, policy(spec, `${SLUG}-default-deny`)]));

      expect(only({ policyTypes: ["Ingress"] })).toEqual([
        nothing("Egress", "what goes out"),
        open("Egress", "what goes out"),
      ]);
      // Left out, or written as a list of none, it is Ingress alone where
      // the policy has no egress rules: an empty `egress` is not a rule.
      [{}, { policyTypes: [] }, { egress: [] }].forEach((spec) => {
        expect(only(spec)).toEqual([
          nothing("Egress", "what goes out"),
          open("Egress", "what goes out"),
        ]);
      });
      // And Egress as well where it has one.
      expect(only({ egress: [dns] })).toEqual([]);
    });

    it("is every pod with the project's label, and not the ones a narrower policy picks", () => {
      const narrow = {
        ...shut,
        spec: { podSelector: { matchLabels: api }, policyTypes: ["Ingress", "Egress"] },
      };
      const byExpression = {
        ...shut,
        spec: {
          podSelector: {
            matchLabels: labels,
            matchExpressions: [
              { key: "app.kubernetes.io/component", operator: "In", values: ["api"] },
            ],
          },
          policyTypes: ["Ingress", "Egress"],
        },
      };

      // This Deployment's own pods are shut off by it. A pod of the
      // project's that is something else (the migrations) would not be.
      [narrow, byExpression].forEach((narrower) => {
        expect(faults(text([namespace, deployment, narrower]))).toEqual([
          nothing("Ingress", "what comes in"),
          nothing("Egress", "what goes out"),
        ]);
      });
      // Every pod of the namespace is every pod of the project's, and more.
      expect(
        faults(
          text([
            namespace,
            deployment,
            { ...shut, spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"] } },
          ]),
        ),
      ).toEqual([]);
      // In another namespace it shuts off nothing here, and is itself in
      // the wrong place.
      expect(
        faults(
          text([
            namespace,
            deployment,
            { ...shut, metadata: { name: "elsewhere", namespace: "default" } },
          ]),
        ),
      ).toEqual([
        "NetworkPolicy default/elsewhere is in the namespace default, and not in depot",
        nothing("Ingress", "what comes in"),
        nothing("Egress", "what goes out"),
        open("Ingress", "what comes in"),
        open("Egress", "what goes out"),
      ]);
    });

    it("is every pod the overlay makes, the one that carries none of the project's labels among them", () => {
      const odd: Built = {
        apiVersion: "v1",
        kind: "Pod",
        metadata: { name: "odd", namespace: SLUG },
        spec: pod,
      };

      expect(faults(text([...whole, odd]))).toEqual([
        `Pod ${SLUG}/odd: its pods are not shut off from what comes in: no NetworkPolicy selects them and names Ingress`,
        `Pod ${SLUG}/odd: its pods are not shut off from what goes out: no NetworkPolicy selects them and names Egress`,
      ]);
      expect(
        faults(text([...whole, { ...odd, metadata: { name: "odd", namespace: SLUG, labels } }])),
      ).toEqual([]);
    });
  });

  describe("where a policy lets a pod out to", () => {
    const let_ = (rule: unknown, told: readonly string[] = []): readonly string[] =>
      faults(text([namespace, deployment, shut, out([rule])]), [], told);
    const named = (...found: readonly string[]): readonly string[] =>
      found.map((fault) => `NetworkPolicy ${SLUG}/${SLUG}-out: its egress rule 1 ${fault}`);
    const NAMES = "lets names be asked of something other than the cluster's DNS";
    const EVERY_PORT = "is for every port there is: it names none, or all of them";
    const machines = (cidr: string): string =>
      `lets out to ${cidr} without taking 169.254.0.0/16 out of it, where a machine's metadata is served`;

    it("is somebody: a rule with ports and no destination is every address there is", () => {
      expect(let_({ ports: provider.ports })).toEqual(
        named("names no destination, which is anywhere"),
      );
      expect(let_({ to: [], ports: provider.ports })).toEqual(
        named("names no destination, which is anywhere"),
      );
      expect(let_({ to: [{}], ports: provider.ports })).toEqual(
        named("has an empty destination, which is anywhere"),
      );
      // Written as nothing, a peer is one with nothing in it.
      expect(let_({ to: [null], ports: provider.ports })).toEqual(
        named("has an empty destination, which is anywhere"),
      );
    });

    it("is not every pod in every namespace: an empty selector is everything it could select", () => {
      // As a review wrote it, with no ports: every port of every pod there
      // is, and port 53 of them among those.
      expect(let_({ to: [{ namespaceSelector: {} }] })).toEqual(
        named(
          EVERY_PORT,
          "lets out to every namespace there is: its namespaceSelector is empty",
          NAMES,
        ),
      );
      expect(let_({ to: [{ namespaceSelector: {} }], ports: provider.ports })).toEqual(
        named("lets out to every namespace there is: its namespaceSelector is empty"),
      );
      // Narrowed to some pods, it is still those pods in every namespace.
      expect(
        let_({
          to: [{ namespaceSelector: {}, podSelector: { matchLabels: { app: "x" } } }],
          ports: provider.ports,
        }),
      ).toEqual(named("lets out to every namespace there is: its namespaceSelector is empty"));
      // Written with the two lists it could have, and nothing in either.
      expect(
        let_({
          to: [{ namespaceSelector: { matchLabels: {}, matchExpressions: [] } }],
          ports: provider.ports,
        }),
      ).toEqual(named("lets out to every namespace there is: its namespaceSelector is empty"));
    });

    it("picks a namespace by its name, which nobody can put on another", () => {
      const byLabel =
        "lets out to namespaces picked by a label and not by name (kubernetes.io/metadata.name): whichever are given the label";
      const to = (namespaceSelector: unknown): unknown => ({
        to: [{ namespaceSelector }],
        ports: provider.ports,
      });

      expect(let_(to({ matchLabels: { "kubernetes.io/metadata.name": "observability" } }))).toEqual(
        [],
      );
      expect(
        let_(
          to({
            matchExpressions: [
              { key: "kubernetes.io/metadata.name", operator: "In", values: ["a", "b"] },
            ],
          }),
        ),
      ).toEqual([]);
      expect(let_(to({ matchLabels: { team: "platform" } }))).toEqual(named(byLabel));
      // Every namespace but one is every namespace, near enough.
      expect(
        let_(
          to({
            matchExpressions: [
              { key: "kubernetes.io/metadata.name", operator: "NotIn", values: ["kube-system"] },
            ],
          }),
        ),
      ).toEqual(named(byLabel));
      expect(
        let_(to({ matchExpressions: [{ key: "nobody-has-this", operator: "DoesNotExist" }] })),
      ).toEqual(named(byLabel));
    });

    it("names its ports: none is every port, and so is a first and a last that take in all of them", () => {
      const inside = { to: [{ ipBlock: { cidr: "10.0.0.0/8" } }] };

      // Both as a review wrote them. Port 53 is among every port, so each
      // is also names asked of the whole of a private range.
      expect(let_(inside)).toEqual(named(EVERY_PORT, NAMES));
      expect(let_({ ...inside, ports: [{ protocol: "UDP", port: 1, endPort: 65535 }] })).toEqual(
        named(EVERY_PORT, NAMES),
      );
      // An entry that names a protocol and no port is every port of it.
      expect(let_({ ...inside, ports: [{ protocol: "UDP" }] })).toEqual(named(EVERY_PORT, NAMES));
      expect(let_({ ...inside, ports: [] })).toEqual(named(EVERY_PORT, NAMES));
      // A few ports with 53 between the first and the last of them.
      expect(let_({ ...inside, ports: [{ protocol: "UDP", port: 50, endPort: 60 }] })).toEqual(
        named(NAMES),
      );
      // And a few with it outside them, which is nobody's fault.
      expect(let_({ ...inside, ports: [{ protocol: "TCP", port: 8000, endPort: 8010 }] })).toEqual(
        [],
      );
      // To the project's own pods as much as to anybody.
      expect(let_({ to: [{ podSelector: { matchLabels: api } }] })).toEqual(
        named(EVERY_PORT, NAMES),
      );
    });

    it("is not the address a machine's metadata is served at, however the range comes to hold it", () => {
      const to = (...blocks: readonly unknown[]): unknown => ({
        to: blocks.map((ipBlock) => ({ ipBlock })),
        ports: provider.ports,
      });
      const privates = ["10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "172.16.0.0/12"];

      expect(let_(to({ cidr: "0.0.0.0/0" }))).toEqual(named(machines("0.0.0.0/0")));
      expect(let_(to({ cidr: "0.0.0.0/0", except: ["10.0.0.0/8"] }))).toEqual(
        named(machines("0.0.0.0/0")),
      );
      // The internet and nothing else, which a project's own file gives as
      // the widest thing to write for a provider with no addresses of its
      // own: every private range taken out, and the machine's.
      expect(
        let_(to({ cidr: "0.0.0.0/0", except: [...privates, "169.254.0.0/16", "192.168.0.0/16"] })),
      ).toEqual([]);
      expect(let_(to({ cidr: "0.0.0.0/0", except: ["10.0.0.0/8", "169.254.0.0/16"] }))).toEqual([]);
      // Every address there is, said as its two halves: neither is
      // `0.0.0.0/0`, and the second holds the machine's range whole.
      expect(let_(to({ cidr: "0.0.0.0/1" }, { cidr: "128.0.0.0/1" }))).toEqual(
        named(machines("128.0.0.0/1")),
      );
      // As a review wrote it, with no ports besides.
      expect(
        let_({ to: [{ ipBlock: { cidr: "0.0.0.0/1" } }, { ipBlock: { cidr: "128.0.0.0/1" } }] }),
      ).toEqual(named(EVERY_PORT, machines("128.0.0.0/1"), NAMES));
      // The halves with the machine's range taken out are the internet
      // again, as above.
      expect(
        let_(to({ cidr: "0.0.0.0/1" }, { cidr: "128.0.0.0/1", except: ["169.254.0.0/16"] })),
      ).toEqual([]);
      // Taking out one address of it is not taking it out.
      expect(let_(to({ cidr: "0.0.0.0/0", except: ["169.254.169.254/32"] }))).toEqual(
        named(machines("0.0.0.0/0")),
      );
      // The address itself, and a range around it.
      expect(let_(to({ cidr: "169.254.169.254/32" }))).toEqual(
        named(machines("169.254.169.254/32")),
      );
      expect(let_(to({ cidr: "169.0.0.0/8" }))).toEqual(named(machines("169.0.0.0/8")));
      // And where AWS serves the same over IPv6.
      expect(let_(to({ cidr: "::/0" }))).toEqual(
        named(
          "lets out to ::/0 without taking fd00:ec2::254/128 out of it, where a machine's metadata is served",
        ),
      );
      expect(let_(to({ cidr: "::/0", except: ["fd00:ec2::254/128"] }))).toEqual([]);
    });

    it("is the cluster's DNS and nothing else, where it is names that are asked", () => {
      expect(let_(dns)).toEqual([]);
      // Every pod of the namespace the DNS is in, and not the DNS's.
      expect(
        let_({
          ...dns,
          to: [
            {
              namespaceSelector: {
                matchLabels: { "kubernetes.io/metadata.name": "kube-system" },
              },
            },
          ],
        }),
      ).toEqual(named(NAMES));
      // The DNS's pods, and somebody else beside them.
      expect(let_({ ...dns, to: [...dns.to, { podSelector: {} }] })).toEqual(named(NAMES));
      expect(let_({ ports: dns.ports })).toEqual(named("names no destination, which is anywhere"));
    });

    // On AWS what answers names is not pods. It is one address, which AWS
    // documents and Terraform works out, and whoever builds the overlay
    // says which it is. Any `/32` used to be taken for it.
    it("is the one address a cluster is said to answer names at, and no other address", () => {
      const TOLD = "172.20.0.10/32";
      const at = (...cidrs: readonly string[]): unknown => ({
        ...dns,
        to: cidrs.map((cidr) => ({ ipBlock: { cidr } })),
      });
      const unasked = `no policy lets names be asked at ${TOLD}, which this cluster is said to answer them at`;

      expect(let_(at(TOLD), [TOLD])).toEqual([]);
      // Somebody's DNS server on the internet, as a review wrote it: one
      // address, and not this cluster's.
      expect(let_(at("8.8.8.8/32"))).toEqual(named(NAMES));
      expect(let_(at("8.8.8.8/32"), [TOLD])).toEqual([...named(NAMES), unasked]);
      expect(let_(at(TOLD, "8.8.8.8/32"), [TOLD])).toEqual(named(NAMES));
      // The right address, with nobody having said it is the cluster's.
      expect(let_(at(TOLD))).toEqual(named(NAMES));
      // The Services' whole range, which holds it: port 53 of every Service.
      expect(let_(at("172.20.0.0/16"), [TOLD])).toEqual([...named(NAMES), unasked]);
      // A range is not an address, whoever says it is where names are
      // answered.
      expect(let_(at("172.20.0.0/16"), ["172.20.0.0/16"])).toEqual(named(NAMES));
      // Not filled in at all: no name is then asked where the cluster
      // answers, and the base's rule finds no pods to let through.
      expect(let_(dns, [TOLD])).toEqual([unasked]);
      // A cache on the machine itself answers at an address of the
      // machine's own range, and is let where it is the one that was said.
      expect(let_(at("169.254.20.10/32"), ["169.254.20.10/32"])).toEqual([]);
      expect(let_(at("169.254.20.10/32"))).toEqual(named(machines("169.254.20.10/32"), NAMES));
    });

    it("is a range, and not the words that stand in a file until somebody says where", () => {
      const SAY = "say where the identity provider is: see deploy/kubernetes/base/identity.yaml";

      expect(let_({ ...provider, to: [{ ipBlock: { cidr: SAY } }] })).toEqual(
        named(`has "${SAY}" where a range of addresses belongs, which a cluster refuses`),
      );
      expect(let_({ ...provider, to: [{ ipBlock: { cidr: "198.51.100.7" } }] })).toEqual(
        named('has "198.51.100.7" where a range of addresses belongs, which a cluster refuses'),
      );
      expect(let_({ ...provider, to: [{ ipBlock: { cidr: "198.51.100.0/33" } }] })).toEqual(
        named('has "198.51.100.0/33" where a range of addresses belongs, which a cluster refuses'),
      );
      expect(let_({ ...provider, to: [{ ipBlock: { cidr: "2001:db8::/64" } }] })).toEqual([]);
      // What it takes out is held to the same.
      expect(
        let_({
          ...provider,
          to: [{ ipBlock: { cidr: "198.51.100.0/24", except: ["the private ones"] } }],
        }),
      ).toEqual(
        named('has "the private ones" where a range of addresses belongs, which a cluster refuses'),
      );
    });

    it("is not the made-up address a file holds until an overlay fills in the real one", () => {
      const unfilled =
        "still names 192.0.2.0/32, an address set aside for examples, where a real range was to be filled in";

      expect(let_({ ...provider, to: [{ ipBlock: { cidr: "192.0.2.0/32" } }] })).toEqual(
        named(unfilled),
      );
      // And of who is let in, which an overlay fills in the same way.
      expect(
        faults(
          text([
            namespace,
            deployment,
            shut,
            in_([{ from: [{ ipBlock: { cidr: "192.0.2.0/32" } }], ports: provider.ports }]),
          ]),
        ),
      ).toEqual([`NetworkPolicy ${SLUG}/${SLUG}-in: its ingress rule 1 ${unfilled}`]);
    });

    it("is held to the same in the kind of policy EKS adds, which takes names of hosts besides", () => {
      const eks = (egress: readonly unknown[]): readonly string[] =>
        faults(
          text([
            namespace,
            deployment,
            shut,
            policy({ policyTypes: ["Egress"], egress }, `${SLUG}-out`, "ApplicationNetworkPolicy"),
          ]),
        );

      expect(eks([{ to: [{ domainNames: ["sso.example.com"] }], ports: provider.ports }])).toEqual(
        [],
      );
      expect(eks([{ to: [{ ipBlock: { cidr: "0.0.0.0/0" } }], ports: provider.ports }])).toEqual([
        `ApplicationNetworkPolicy ${SLUG}/${SLUG}-out: its egress rule 1 ${machines("0.0.0.0/0")}`,
      ]);
      // It is not what shuts a pod off: only the kind every cluster has is
      // counted on for that.
      expect(
        faults(
          text([
            namespace,
            deployment,
            policy(
              { policyTypes: ["Ingress", "Egress"] },
              `${SLUG}-default-deny`,
              "ApplicationNetworkPolicy",
            ),
          ]),
        ),
      ).toHaveLength(4);
    });
  });

  // What comes in is judged as what goes out is. It was not judged at all:
  // a policy that let anybody in to the server was found to hold.
  describe("who a policy lets in", () => {
    const let_ = (...policies: readonly Built[]): readonly string[] =>
      faults(text([namespace, deployment, shut, ...policies]));
    const named = (...found: readonly string[]): readonly string[] =>
      found.map((fault) => `NetworkPolicy ${SLUG}/${SLUG}-in: its ingress rule 1 ${fault}`);
    const port = [{ protocol: "TCP", port: 3000 }];
    const most = (...cidrs: readonly string[]): string =>
      `the policies let in, between them, half of every address there is or more (${cidrs.join(", ")}): who is let in by address is a few ranges somebody can name`;

    it("is somebody, on a port: a rule with nothing in it is anybody, on every port", () => {
      // As a review wrote it, on the server's pods.
      expect(let_(in_([{}]))).toEqual(
        named(
          "names nobody it lets in, which is anybody",
          "is for every port there is: it names none, or all of them",
        ),
      );
      expect(let_(in_([{ ports: port }]))).toEqual(
        named("names nobody it lets in, which is anybody"),
      );
      expect(let_(in_([{ from: [{}], ports: port }]))).toEqual(
        named("lets in a peer that names nothing, which is anybody"),
      );
      expect(let_(in_([{ from: [{ namespaceSelector: {} }], ports: port }]))).toEqual(
        named("lets in every namespace there is: its namespaceSelector is empty"),
      );
      expect(
        let_(
          in_([{ from: [{ namespaceSelector: { matchLabels: { open: "yes" } } }], ports: port }]),
        ),
      ).toEqual(
        named(
          "lets in namespaces picked by a label and not by name (kubernetes.io/metadata.name): whichever are given the label",
        ),
      );
    });

    it("lets in the pods and the ranges somebody named", () => {
      expect(
        let_(
          in_([
            { from: [{ podSelector: { matchLabels: { ...labels, part: "web" } } }], ports: port },
          ]),
          in_(
            [
              {
                from: [
                  {
                    namespaceSelector: {
                      matchLabels: { "kubernetes.io/metadata.name": "ingress-nginx" },
                    },
                    podSelector: { matchLabels: { "app.kubernetes.io/name": "ingress-nginx" } },
                  },
                ],
                ports: port,
              },
            ],
            `${SLUG}-from-ingress`,
          ),
          // The load balancer's subnets, as the overlay with a way in has them.
          in_(
            [{ from: [{ ipBlock: { cidr: "10.0.128.0/22" } }], ports: port }],
            `${SLUG}-from-door`,
          ),
        ),
      ).toEqual([]);
    });

    it("is not every address there is, however that is said", () => {
      const from = (...blocks: readonly unknown[]): Built =>
        in_([{ from: blocks.map((ipBlock) => ({ ipBlock })), ports: port }]);

      // The load balancer's policy, widened as a review widened it.
      expect(let_(from({ cidr: "0.0.0.0/0" }))).toEqual([most("0.0.0.0/0")]);
      // The same as its two halves, in one rule.
      expect(let_(from({ cidr: "0.0.0.0/1" }, { cidr: "128.0.0.0/1" }))).toEqual([
        most("0.0.0.0/1", "128.0.0.0/1"),
      ]);
      // And in two policies, since policies add up.
      expect(
        let_(
          from({ cidr: "0.0.0.0/2" }),
          in_([{ from: [{ ipBlock: { cidr: "64.0.0.0/2" } }], ports: port }], `${SLUG}-more`),
        ),
      ).toEqual([most("0.0.0.0/2", "64.0.0.0/2")]);
      // In whatever order they are written: the later quarter first.
      expect(let_(from({ cidr: "128.0.0.0/2" }, { cidr: "0.0.0.0/2" }))).toEqual([
        most("128.0.0.0/2", "0.0.0.0/2"),
      ]);
      // With what a pod must not be let out to taken out of it, it is still
      // everybody: what is taken out is not who comes in.
      expect(let_(from({ cidr: "0.0.0.0/0", except: ["169.254.0.0/16", "10.0.0.0/8"] }))).toEqual([
        most("0.0.0.0/0"),
      ]);
      // A range counted twice is not twice the addresses.
      expect(
        let_(from({ cidr: "0.0.0.0/2" }, { cidr: "0.0.0.0/2" }, { cidr: "10.0.0.0/8" })),
      ).toEqual([]);
      // Nor is one inside another that begins where it does: an eighth, the
      // quarter that holds it, and another eighth are three eighths, and
      // added up as they are written they would be the half.
      expect(
        let_(from({ cidr: "64.0.0.0/3" }, { cidr: "64.0.0.0/2" }, { cidr: "128.0.0.0/3" })),
      ).toEqual([]);
      // Half of it taken out again is not half.
      expect(let_(from({ cidr: "0.0.0.0/1", except: ["0.0.0.0/2"] }))).toEqual([]);
      // Every private range there is, together, is nowhere near.
      expect(
        let_(from({ cidr: "10.0.0.0/8" }, { cidr: "172.16.0.0/12" }, { cidr: "192.168.0.0/16" })),
      ).toEqual([]);
      expect(let_(from({ cidr: "::/0" }))).toEqual([most("::/0")]);
    });
  });

  // A provider inside an organisation answers with a certificate the
  // organisation's own authority signed, and a server is told which by a
  // file: `OIDC_CA_FILE` in the ConfigMap it reads, and a second ConfigMap
  // mounted where that points. The two are filled in apart, and with one
  // and not the other the server stops as it starts, on a cluster, with the
  // reason in a pod's log. Each way of having one and not the other is
  // planted here.
  describe("the authorities a server is told to believe about its identity provider", () => {
    const FILE = "/etc/identity-ca/ca.pem";
    const PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
    const settings = (
      data: Readonly<Record<string, string>>,
      name = `${SLUG}-identity`,
    ): Built => ({
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name, namespace: SLUG },
      data,
    });
    const authorities = (data: Readonly<Record<string, string>>, among = SLUG): Built => ({
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name: `${SLUG}-identity-ca`, namespace: among },
      data,
    });
    /** The server as a created project's manifest writes it: told by one ConfigMap, handed the other as files. */
    const server = (
      mounts: readonly unknown[] = [
        { name: "identity-ca", mountPath: "/etc/identity-ca", readOnly: true },
      ],
      volumes: readonly unknown[] = [
        { name: "identity-ca", configMap: { name: `${SLUG}-identity-ca`, optional: true } },
      ],
    ): Built =>
      running({
        ...pod,
        containers: [
          {
            ...container,
            envFrom: [{ configMapRef: { name: `${SLUG}-identity`, optional: true } }],
            volumeMounts: mounts,
          },
        ],
        volumes: [...pod.volumes, ...volumes],
      });
    const built = (...objects: readonly Built[]): readonly string[] =>
      faults(text([namespace, shut, ...objects]));
    const told = (fault: string): readonly string[] => [
      `Deployment ${SLUG}/${SLUG}: its container "api" is told the authorities to believe about its identity provider are in ${FILE} (OIDC_CA_FILE), ${fault}`,
    ];

    it("finds nothing wrong where the server is told of a file and handed it, with a certificate in it", () => {
      expect(
        built(server(), settings({ OIDC_CA_FILE: FILE }), authorities({ "ca.pem": PEM })),
      ).toEqual([]);
      // However the folder was written.
      expect(
        built(
          server([{ name: "identity-ca", mountPath: "/etc/identity-ca/" }]),
          settings({ OIDC_CA_FILE: FILE }),
          authorities({ "ca.pem": PEM }),
        ),
      ).toEqual([]);
    });

    it("asks nothing of a project that names no file, which is most of them: the mount is there and nothing reads it", () => {
      expect(built(server())).toEqual([]);
      expect(built(server(), settings({ OIDC_ISSUER: "https://sso.example.test" }))).toEqual([]);
      expect(built(server(), settings({ OIDC_CA_FILE: "" }))).toEqual([]);
      // Nor of a ConfigMap of another name that says it: no server reads that one.
      expect(built(server(), settings({ OIDC_CA_FILE: FILE }, `${SLUG}-other`))).toEqual([]);
    });

    it("refuses a setting with no ConfigMap behind it: the second `#` taken off one and not the other", () => {
      expect(built(server(), settings({ OIDC_CA_FILE: FILE }))).toEqual(
        told(
          `and the ConfigMap ${SLUG}-identity-ca it mounts there is not made in ${SLUG}: the folder has nothing in it`,
        ),
      );
    });

    it("refuses the ConfigMap made in another namespace, which an overlay with none of its own does to one that says none", () => {
      expect(
        built(
          server(),
          settings({ OIDC_CA_FILE: FILE }),
          authorities({ "ca.pem": PEM }, "default"),
        ),
      ).toEqual([
        // Said once by the rule that holds everything to the project's
        // namespace, and once here for what it does to the server.
        `ConfigMap default/${SLUG}-identity-ca is in the namespace default, and not in ${SLUG}`,
        ...told(
          `and the ConfigMap ${SLUG}-identity-ca it mounts there is not made in ${SLUG}: the folder has nothing in it`,
        ),
      ]);
    });

    it("refuses a file that is not the one the setting names, or that holds no certificate", () => {
      const lacking = told(
        `and the ConfigMap ${SLUG}-identity-ca holds no certificate under ca.pem`,
      );

      // The file under another name.
      expect(
        built(server(), settings({ OIDC_CA_FILE: FILE }), authorities({ "authority.pem": PEM })),
      ).toEqual(lacking);
      // And as it is offered, with the three dots never written over: the
      // lines around a certificate are there and none is between them. What
      // is held here is that base64 is. Whether that can be read as a
      // certificate is the server's to say, as it starts.
      expect(
        built(
          server(),
          settings({ OIDC_CA_FILE: FILE }),
          authorities({
            "ca.pem": "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n",
          }),
        ),
      ).toEqual(lacking);
      expect(
        built(server(), settings({ OIDC_CA_FILE: FILE }), authorities({ "ca.pem": "" })),
      ).toEqual(lacking);
      expect(built(server(), settings({ OIDC_CA_FILE: FILE }), authorities({}))).toEqual(lacking);
    });

    it("refuses a server that mounts nothing where the setting points, or something that is not a ConfigMap", () => {
      const both = [settings({ OIDC_CA_FILE: FILE }), authorities({ "ca.pem": PEM })];

      expect(built(server([]), ...both)).toEqual(told("and mounts nothing there"));
      // Mounted, and somewhere else.
      expect(built(server([{ name: "identity-ca", mountPath: "/etc/ssl" }]), ...both)).toEqual(
        told("and mounts nothing there"),
      );
      expect(
        built(
          server(undefined, [{ name: "identity-ca", emptyDir: {} }]),
          settings({ OIDC_CA_FILE: FILE }),
          authorities({ "ca.pem": PEM }),
        ),
      ).toEqual(told("and what it mounts at /etc/identity-ca is not a ConfigMap"));
    });

    it("asks nothing of the pods that serve an app, which read the same settings and fetch no keys", () => {
      // A project with an app in front has a second Deployment, told the
      // provider by the one ConfigMap so that the page names the provider
      // the servers believe. It is handed no file, and wants none.
      const web = { ...labels, "app.kubernetes.io/component": "web" };
      const front: Built = {
        ...deployment,
        metadata: { name: `${SLUG}-web`, namespace: SLUG, labels: web },
        spec: {
          selector: { matchLabels: web },
          template: {
            metadata: { labels: web },
            spec: {
              ...pod,
              containers: [
                {
                  ...container,
                  name: "web",
                  envFrom: [{ configMapRef: { name: `${SLUG}-identity`, optional: true } }],
                },
              ],
            },
          },
        },
      };
      const both = [settings({ OIDC_CA_FILE: FILE }), authorities({ "ca.pem": PEM })];

      expect(built(server(), front, ...both)).toEqual([]);
      // The server beside it is still held.
      expect(built(server([]), front, ...both)).toEqual(told("and mounts nothing there"));
    });

    it("holds every container that reads the settings, and none that does not", () => {
      const beside = running({
        ...pod,
        containers: [
          { ...container, name: "web" },
          { ...container, envFrom: [{ configMapRef: { name: `${SLUG}-identity` } }] },
        ],
      });

      expect(
        built(beside, settings({ OIDC_CA_FILE: FILE }), authorities({ "ca.pem": PEM })),
      ).toEqual(told("and mounts nothing there"));
    });
  });

  it("makes no way in of its own: a Service is how pods are found inside the cluster", () => {
    const typed = (spec: Readonly<Record<string, unknown>>): readonly string[] =>
      faults(text([...whole, { ...service, spec: { selector: api, ...spec } }]));

    expect(typed({ type: "ClusterIP" })).toEqual([]);
    expect(typed({ type: "LoadBalancer" })).toEqual([
      `Service ${SLUG}/${SLUG} is of type LoadBalancer, which is a way in from outside the cluster`,
    ]);
    expect(typed({ type: "NodePort" })).toEqual([
      `Service ${SLUG}/${SLUG} is of type NodePort, which is a way in from outside the cluster`,
    ]);
    expect(typed({ externalIPs: ["203.0.113.7"] })).toEqual([
      `Service ${SLUG}/${SLUG} takes addresses from outside the cluster (externalIPs)`,
    ]);
  });
});

describe("what the overlay with a way in is held to", () => {
  // `null` is a Service that asks for no mark: left out, it asks for the pods'.
  // Four of them, each in its place: a case below takes them apart by place,
  // and of a list any place may hold nothing.
  const marked = (
    checks: string | undefined,
    selects: string | null = checks ?? null,
  ): readonly [namespace: Built, deployment: Built, service: Built, binding: Built] => {
    const mark = checks === undefined ? {} : { [DOOR_CHECKS]: checks };
    const asked = selects === null ? {} : { [DOOR_CHECKS]: selects };

    return [
      namespace,
      {
        ...deployment,
        spec: {
          selector: { matchLabels: api },
          template: { metadata: { labels: { ...api, ...mark } }, spec: pod },
        },
      },
      { ...service, spec: { selector: { ...api, ...asked } } },
      {
        apiVersion: "eks.amazonaws.com/v1",
        kind: "TargetGroupBinding",
        metadata: { name: `${SLUG}-door`, namespace: SLUG },
        spec: { serviceRef: { name: SLUG, port: "http" } },
      },
    ];
  };
  // With nothing in front of the project's server, unless a case says there is.
  const door = (
    objects: readonly Built[],
    checks = "certificates",
    fronted = false,
  ): readonly string[] => doorFaults(text(objects), { slug: SLUG, checks, fronted });
  const unasked = (name: string): string =>
    `Service ${SLUG}/${name} selects pods marked ${DOOR_CHECKS}=undefined, and the load balancer checks certificates: a pod started for another answer stays behind it`;

  it("finds nothing wrong where the pods carry the mark and the Service asks for it", () => {
    expect(door(marked("certificates"))).toEqual([]);
    expect(door(marked("nothing"), "nothing")).toEqual([]);
  });

  describe("and the issuers that sign people in", () => {
    const LIST = '["CN=EXAMPLE ID CA-59,OU=PKI,OU=Example,O=Example Agency,C=US"]';
    const identity = (issuers: string | undefined): Built => ({
      apiVersion: "v1",
      kind: "ConfigMap",
      metadata: { name: `${SLUG}-identity`, namespace: SLUG },
      data: issuers === undefined ? {} : { CLIENT_CERT_ISSUERS: issuers },
    });
    // The overlay as built for a list, with the server's pods reading the
    // ConfigMap (or not), and carrying a list of their own (or none).
    const following = (
      issuers: string | undefined,
      carried: string | undefined,
      reads = true,
    ): readonly Built[] =>
      marked("certificates").map((object) =>
        object.kind === "Deployment"
          ? {
              ...object,
              spec: {
                selector: { matchLabels: api },
                template: {
                  metadata: {
                    labels: { ...api, [DOOR_CHECKS]: "certificates" },
                    ...(carried === undefined ? {} : { annotations: { [DOOR_ISSUERS]: carried } }),
                  },
                  spec: {
                    ...pod,
                    containers: [
                      {
                        ...container,
                        ...(reads
                          ? {
                              envFrom: [
                                { configMapRef: { name: `${SLUG}-identity`, optional: true } },
                              ],
                            }
                          : {}),
                      },
                    ],
                  },
                },
              },
            }
          : object,
      );
    const stale = `the pods of Deployment ${SLUG}/${SLUG} read the issuers that sign people in from the ConfigMap ${SLUG}-identity and do not carry the list it holds (${DOOR_ISSUERS}): a change of it would be applied and leave the servers running on the old one`;

    it("finds nothing wrong where the server's pods carry the list the ConfigMap holds", () => {
      expect(door([...following(LIST, LIST), identity(LIST)])).toEqual([]);
      // No issuers yet: the load balancer checks nothing, and both are empty.
      // Kustomize writes the empty one on a pod as nothing at all.
      expect(door([...following("", ""), identity("")])).toEqual([]);
      expect(door([...following("", undefined), identity("")])).toEqual([]);
    });

    it("refuses pods that read the list and do not carry it, or carry another", () => {
      expect(door([...following(LIST, undefined), identity(LIST)])).toEqual([stale]);
      expect(door([...following(LIST, "[]"), identity(LIST)])).toEqual([stale]);
      expect(door([...following("", LIST), identity("")])).toEqual([stale]);
    });

    // However a pod is handed what the ConfigMap holds, it read it once.
    describe("however the pods are handed the list", () => {
      const named = { name: `${SLUG}-identity` };
      /** The server's pods, reading nothing through `envFrom`, with this more said of them. */
      const handed = (more: (pod: Pods) => Built): readonly Built[] =>
        following(LIST, undefined, false).map((object) =>
          isDeployment(object)
            ? {
                ...object,
                spec: {
                  ...object.spec,
                  template: { ...object.spec.template, spec: more(object.spec.template.spec) },
                },
              }
            : object,
        );

      it.each([
        [
          "one key of it, as a variable",
          (spec: Pods): Built => ({
            ...spec,
            containers: spec.containers.map((each: Built) => ({
              ...each,
              env: [
                {
                  name: "CLIENT_CERT_ISSUERS",
                  valueFrom: { configMapKeyRef: { ...named, key: "CLIENT_CERT_ISSUERS" } },
                },
              ],
            })),
          }),
        ],
        [
          "a container that starts first",
          (spec: Built): Built => ({
            ...spec,
            initContainers: [
              {
                ...container,
                name: "beside",
                restartPolicy: "Always",
                envFrom: [{ configMapRef: named }],
              },
            ],
          }),
        ],
        [
          "files, in a volume of its own",
          (spec: Built): Built => ({ ...spec, volumes: [{ name: "identity", configMap: named }] }),
        ],
        [
          "files, projected among others",
          (spec: Built): Built => ({
            ...spec,
            volumes: [{ name: "settings", projected: { sources: [{ configMap: named }] } }],
          }),
        ],
      ])("refuses pods that read it as %s and do not carry it", (_how, more) => {
        expect(door([...handed(more), identity(LIST)])).toEqual([stale]);
      });

      it("refuses whatever else keeps pods running that reads it, and not a Job", () => {
        const other = (kind: string): readonly Built[] =>
          following(LIST, LIST).flatMap((object) =>
            isDeployment(object)
              ? [
                  object,
                  {
                    ...object,
                    kind,
                    metadata: { ...object.metadata, name: "beside" },
                    spec: {
                      ...object.spec,
                      template: {
                        ...object.spec.template,
                        metadata: { labels: object.spec.template.metadata.labels },
                      },
                    },
                  },
                ]
              : [object],
          );

        expect(door([...other("StatefulSet"), identity(LIST)])).toEqual([
          stale.replace(`Deployment ${SLUG}/${SLUG}`, `StatefulSet ${SLUG}/beside`),
        ]);
        expect(door([...other("Job"), identity(LIST)])).toEqual([]);
      });
    });

    it("asks nothing of pods that do not read it, or where no issuers are named at all", () => {
      expect(door([...following(LIST, undefined, false), identity(LIST)])).toEqual([]);
      expect(door([...following(undefined, undefined), identity(undefined)])).toEqual([]);
      expect(door(following(undefined, undefined))).toEqual([]);
    });
  });

  it("refuses pods that do not carry the mark for what the load balancer checks now", () => {
    expect(door(marked(undefined, "certificates"))).toEqual([
      `the pods of Deployment ${SLUG}/${SLUG} are marked ${DOOR_CHECKS}=undefined, and the load balancer checks certificates`,
    ]);
    // Built from a file that said the other thing.
    expect(door(marked("certificates"), "nothing")).toHaveLength(2);
  });

  // The one that matters most: the pods are replaced by a new mark either
  // way, and it is the Service not asking for it that would leave a server
  // which believes a header behind a load balancer that no longer vouches
  // for the header.
  it("refuses a Service that does not ask for the mark", () => {
    expect(door(marked("certificates", null))).toEqual([unasked(SLUG)]);
  });

  // The overlay writes the mark on what carries the project's label. So a
  // Service without that label is the one it leaves unmarked, and it finds
  // the same pods: which Services are held to the mark goes by what each
  // selects, and not by what it is labelled.
  it("refuses a second Service in front of the same pods that does not ask for it, whatever the Service is labelled", () => {
    const side = (selector: Readonly<Record<string, string>>): Built => ({
      apiVersion: "v1",
      kind: "Service",
      metadata: { name: "side", namespace: SLUG },
      spec: { selector, ports: [{ port: 80, targetPort: 3000 }] },
    });

    // As a review wrote it: the server's pods, by both their labels.
    expect(door([...marked("certificates"), side(api)])).toEqual([unasked("side")]);
    // By one of them, which is every pod of the project's.
    expect(door([...marked("certificates"), side(labels)])).toEqual([unasked("side")]);
    // Asking for the other answer's pods is asking for the wrong ones.
    expect(door([...marked("certificates"), side({ [DOOR_CHECKS]: "nothing" })])).toEqual([
      `Service ${SLUG}/side selects pods marked ${DOOR_CHECKS}=nothing, and the load balancer checks certificates: a pod started for another answer stays behind it`,
    ]);
    expect(
      door([...marked("certificates"), side({ ...api, [DOOR_CHECKS]: "certificates" })]),
    ).toEqual([]);
    // One for something no Deployment runs finds none of those pods, and
    // has no mark to ask for.
    expect(
      door([
        ...marked("certificates"),
        side({ ...labels, "app.kubernetes.io/component": "queue" }),
      ]),
    ).toEqual([]);
    expect(door([...marked("certificates"), side({})])).toEqual([]);
  });

  it("holds every Deployment to the mark, the one without the project's label as well", () => {
    const [, made] = marked("certificates");
    const other = {
      ...made,
      metadata: { name: "other", namespace: SLUG },
      spec: {
        selector: { matchLabels: { app: "other" } },
        template: { metadata: { labels: { app: "other" } }, spec: pod },
      },
    };

    expect(door([...marked("certificates"), other] as readonly Built[])).toEqual([
      `the pods of Deployment ${SLUG}/other are marked ${DOOR_CHECKS}=undefined, and the load balancer checks certificates`,
    ]);
  });

  it("refuses a Deployment that selects its own pods by the mark, which it could never change", () => {
    const [first, made, ...rest] = marked("certificates");
    const selecting = {
      ...made,
      spec: {
        selector: { matchLabels: { ...api, [DOOR_CHECKS]: "certificates" } },
        template: {
          metadata: { labels: { ...api, [DOOR_CHECKS]: "certificates" } },
          spec: pod,
        },
      },
    };

    expect(door([first, selecting, ...rest] as readonly Built[])).toEqual([
      `Deployment ${SLUG}/${SLUG} selects its own pods by ${DOOR_CHECKS}, which cannot be changed on a Deployment that exists`,
    ]);
  });

  it("wants one binding, to a Service in front of a Deployment the overlay makes", () => {
    const [first, made, served, binding] = marked("certificates");
    const bound = (name: string): Built => ({ ...binding, spec: { serviceRef: { name } } });

    expect(door([first, made, served] as readonly Built[])).toEqual([
      "0 target group bindings were built, and not one",
    ]);
    expect(door([first, made, served, bound("somebody-elses")] as readonly Built[])).toEqual([
      "the load balancer is bound to the Service somebody-elses, which is in front of no Deployment the overlay makes",
    ]);
    // Bound to a Service that is there and finds no pods of a Deployment's.
    expect(
      door([
        first,
        made,
        served,
        {
          ...served,
          metadata: { name: "empty", namespace: SLUG },
          spec: { selector: { app: "none" } },
        },
        bound("empty"),
      ] as readonly Built[]),
    ).toEqual([
      "the load balancer is bound to the Service empty, which is in front of no Deployment the overlay makes",
    ]);
  });

  // A project with an app in front of its server: a second Deployment, whose
  // pods serve the app, its Service, and the policy that lets the load
  // balancer's addresses in. The way in is to those pods and to no others.
  describe("where the project has an app in front of its server", () => {
    const web = { ...labels, "app.kubernetes.io/component": "web" };
    const mark = { [DOOR_CHECKS]: "certificates" };
    const [first, server, served] = marked("certificates");
    const front: Built = {
      ...deployment,
      metadata: { name: `${SLUG}-web`, namespace: SLUG, labels },
      spec: {
        selector: { matchLabels: web },
        template: { metadata: { labels: { ...web, ...mark } }, spec: pod },
      },
    };
    const fronting: Built = {
      ...service,
      metadata: { name: `${SLUG}-web`, namespace: SLUG, labels },
      spec: { selector: { ...web, ...mark } },
    };
    const bound = (name: string): Built => ({
      apiVersion: "eks.amazonaws.com/v1",
      kind: "TargetGroupBinding",
      metadata: { name: `${SLUG}-door`, namespace: SLUG },
      spec: { serviceRef: { name, port: "http" } },
    });
    /** The policy that lets the load balancer in, to the pods these labels pick. */
    const fromDoor = (picked: Readonly<Record<string, string>>): Built =>
      policy(
        {
          podSelector: { matchLabels: picked },
          policyTypes: ["Ingress"],
          ingress: [{ from: [{ ipBlock: { cidr: "198.51.100.0/24" } }] }],
        },
        `${SLUG}-from-door`,
      );
    const fronted = (binding: Built, let_: Built): readonly Built[] =>
      [first, server, served, front, fronting, binding, let_] as readonly Built[];
    /** What is wrong with it, asked by somebody who says the project has an app in front. */
    const way = (objects: readonly Built[]): readonly string[] =>
      door(objects, "certificates", true);
    const component = "app.kubernetes.io/component";
    const boundBehind = `the load balancer is bound to the Service ${SLUG}, which is in front of the pods of Deployment ${SLUG}/${SLUG}: the project has an app in front of its server, and the way in is to what serves the app and to nothing behind it`;
    const letBehind = `NetworkPolicy ${SLUG}/${SLUG}-from-door lets an address in to the pods of Deployment ${SLUG}/${SLUG}, which are behind what serves the app: the load balancer is let in to the app's pods and to no others`;

    it("finds nothing wrong where the load balancer is bound to the app's Service and let in to its pods", () => {
      expect(way(fronted(bound(`${SLUG}-web`), fromDoor(web)))).toEqual([]);
    });

    it("refuses a load balancer bound to the server's Service", () => {
      expect(way(fronted(bound(SLUG), fromDoor(web)))).toEqual([boundBehind]);
    });

    it("refuses a policy that lets the load balancer's addresses in to the server's pods", () => {
      expect(way(fronted(bound(`${SLUG}-web`), fromDoor(api)))).toEqual([letBehind]);
      // Picked by the project's label alone, it is every pod of the
      // project's, the server's among them.
      expect(way(fronted(bound(`${SLUG}-web`), fromDoor(labels)))).toEqual([letBehind]);
    });

    it("refuses a Service that finds both tiers, which is the server behind the way in all the same", () => {
      const both: Built = {
        ...service,
        metadata: { name: `${SLUG}-all`, namespace: SLUG, labels },
        spec: { selector: { ...labels, ...mark } },
      };

      expect(
        way([first, server, served, front, fronting, both, bound(`${SLUG}-all`), fromDoor(web)]),
      ).toEqual([
        `the load balancer is bound to the Service ${SLUG}-all, which is in front of the pods of Deployment ${SLUG}/${SLUG}: the project has an app in front of its server, and the way in is to what serves the app and to nothing behind it`,
      ]);
    });

    it("lets pods in to the server's, which is how the app asks it: only an address is the load balancer's", () => {
      const fromApp = policy(
        {
          podSelector: { matchLabels: api },
          policyTypes: ["Ingress"],
          ingress: [{ from: [{ podSelector: { matchLabels: web } }] }],
        },
        `${SLUG}-api-from-web`,
      );

      expect(
        way([...fronted(bound(`${SLUG}-web`), fromDoor(web)), fromApp] as readonly Built[]),
      ).toEqual([]);
    });

    // What says which Deployment serves the app is a label in what was
    // built, and what was built is what is doubted. So whoever asks says
    // that there is an app, and then exactly one Deployment is it.
    it("refuses an overlay with nothing marked as what serves the app, when the project has one", () => {
      const none = `the project has an app in front of its server, and no Deployment's pods are marked ${component}=web: nothing that was built is known to be what serves the app, so nothing holds the way in to it`;
      // The mark spelled another way on the app's pods, and the load
      // balancer led to the server: read from the overlay alone, this is a
      // project with no app, and its server is where the way in may lead.
      const renamed = { ...labels, [component]: "frontend" };
      const walkedPast = [
        first,
        server,
        served,
        {
          ...front,
          spec: {
            selector: { matchLabels: renamed },
            template: { metadata: { labels: { ...renamed, ...mark } }, spec: pod },
          },
        },
        { ...fronting, spec: { selector: { ...renamed, ...mark } } },
        bound(SLUG),
        fromDoor(api),
      ] as readonly Built[];

      expect(way(walkedPast)).toEqual([none]);
      // Asked as of a project with no app, the same overlay holds: which is
      // why it is not left to the overlay to say.
      expect(door(walkedPast)).toEqual([]);
      // And one whose app is served by something that is no Deployment.
      expect(
        way([
          first,
          server,
          served,
          { ...front, kind: "StatefulSet" },
          fronting,
          bound(SLUG),
          fromDoor(api),
        ] as readonly Built[]),
      ).toEqual([none]);
    });

    it("refuses an overlay with two things marked as what serves the app", () => {
      // The server's pods given the app's mark as well, selected by a label
      // of their own, and the load balancer bound to them: nothing is then
      // behind the app, read from the overlay, and the server is the way in.
      const tier = { ...labels, tier: "server" };
      const relabelled = {
        ...deployment,
        spec: {
          selector: { matchLabels: tier },
          template: { metadata: { labels: { ...web, ...tier, ...mark } }, spec: pod },
        },
      };

      expect(
        way([
          first,
          relabelled,
          { ...service, spec: { selector: { ...tier, ...mark } } },
          front,
          fronting,
          bound(SLUG),
          fromDoor(tier),
        ] as readonly Built[]),
      ).toEqual([
        `the project has an app in front of its server, and the pods of 2 Deployments are marked ${component}=web (Deployment ${SLUG}/${SLUG}, Deployment ${SLUG}/${SLUG}-web): one of them serves the app, and the way in is held to that one by the mark`,
      ]);
    });

    it("finds nothing more wrong with exactly one, which is the overlay as it is created", () => {
      expect(way(fronted(bound(`${SLUG}-web`), fromDoor(web)))).toEqual([]);
    });

    it("refuses an address let in to a third Deployment's pods too, whoever it is for", () => {
      // A worker with a policy of its own. Nothing tells its address from a
      // load balancer's, and behind a way in the rule is kept whole.
      const worker = { ...labels, [component]: "worker" };

      expect(
        way([
          ...fronted(bound(`${SLUG}-web`), fromDoor(web)),
          {
            ...deployment,
            metadata: { name: `${SLUG}-worker`, namespace: SLUG, labels },
            spec: {
              selector: { matchLabels: worker },
              template: { metadata: { labels: { ...worker, ...mark } }, spec: pod },
            },
          },
          policy(
            {
              podSelector: { matchLabels: worker },
              policyTypes: ["Ingress"],
              ingress: [{ from: [{ ipBlock: { cidr: "10.0.0.0/24" } }] }],
            },
            `${SLUG}-worker-metrics`,
          ),
        ] as readonly Built[]),
      ).toEqual([
        `NetworkPolicy ${SLUG}/${SLUG}-worker-metrics lets an address in to the pods of Deployment ${SLUG}/${SLUG}-worker, which are behind what serves the app: the load balancer is let in to the app's pods and to no others`,
      ]);
    });

    it("still refuses a way in to the server where pods are marked as the app's and nobody said there is one", () => {
      expect(door(fronted(bound(SLUG), fromDoor(web)))).toEqual([boundBehind]);
    });

    it("holds a project with no app to none of it: its server is what the way in leads to", () => {
      expect(door([first, server, served, bound(SLUG), fromDoor(api)] as readonly Built[])).toEqual(
        [],
      );
    });
  });

  it("says so where no Deployment of the project's was built at all", () => {
    expect(
      doorFaults(text([namespace]), { slug: SLUG, checks: "nothing", fronted: false }),
    ).toEqual(expect.arrayContaining([`no Deployment of ${SLUG}'s was built`]));
  });

  it("says so where whoever asked did not say whether the project has an app in front", () => {
    // Left out, it would be taken for no, and the overlay held to less.
    expect(
      // @ts-expect-error `fronted` is left out on purpose: this is the mistake the rules have to name.
      doorFaults(text(marked("certificates")), { slug: SLUG, checks: "certificates" }),
    ).toEqual([
      "it was not said whether the project has an app in front of its server (`fronted`), which is what the way in is held to",
    ]);
  });
});

// A project that asks who is calling leaves one file to whoever deploys it,
// in each overlay: who its servers believe. A journey fills that file in as
// its README says to, and what it then applies has to be the project's own
// words with the journey's addresses in them, and nothing else. These are
// that filling in, tried on files written here as the templates write them.
describe("the file an overlay leaves to say who the servers believe", () => {
  const offered = [
    "# Who the servers believe: yours to say.",
    "#",
    "# Take the `#` off what is at the end of this file.",
    "#",
    "# apiVersion: v1",
    "# kind: ConfigMap",
    "# metadata:",
    `#   name: "${SLUG}-identity"`,
    `#   namespace: "${SLUG}"`,
    "# data:",
    "#   OIDC_ISSUER: https://sso.example.com/realms/app",
    `#   OIDC_AUDIENCE: "${SLUG}"`,
    "#   OIDC_JWKS_URL: https://sso.example.com/realms/app/protocol/openid-connect/certs",
    "#   # For development only, and a second `#` to take off.",
    "#   # OIDC_JWKS_UNENCRYPTED: keycloak.sso.svc:8080",
    "",
  ].join("\n");
  const settings = {
    OIDC_ISSUER: "https://sso.example.test/realms/journey",
    OIDC_JWKS_URL: "http://172.18.0.3:8787/keys",
  };

  it("takes the `#` off the ConfigMap and nothing above it, and writes each setting on its own line", () => {
    const offer = identityOffer(offered, settings);

    expect(offer.kind).toBe("filled");
    expect(offer.text?.split("\n")).toEqual([
      "# Who the servers believe: yours to say.",
      "#",
      "# Take the `#` off what is at the end of this file.",
      "#",
      "apiVersion: v1",
      "kind: ConfigMap",
      "metadata:",
      `  name: "${SLUG}-identity"`,
      `  namespace: "${SLUG}"`,
      "data:",
      '  OIDC_ISSUER: "https://sso.example.test/realms/journey"',
      // Not asked for, so the file's own word for it stays.
      `  OIDC_AUDIENCE: "${SLUG}"`,
      '  OIDC_JWKS_URL: "http://172.18.0.3:8787/keys"',
      "  # For development only, and a second `#` to take off.",
      // Still behind its second `#`: nobody asked for it.
      "  # OIDC_JWKS_UNENCRYPTED: keycloak.sso.svc:8080",
      "",
    ]);
  });

  it("takes the second `#` off a line that is offered behind two, where that setting is asked for", () => {
    const offer = identityOffer(offered, { OIDC_JWKS_UNENCRYPTED: "172.18.0.3:8787" });

    expect(offer.text).toContain('\n  OIDC_JWKS_UNENCRYPTED: "172.18.0.3:8787"\n');
    expect(offer.text).not.toContain("keycloak.sso.svc");
  });

  it("writes over no line where nothing is asked for: the file's own names are what is applied", () => {
    const offer = identityOffer(offered);

    expect(offer.text).toContain("\n  OIDC_ISSUER: https://sso.example.com/realms/app\n");
    expect(identityOffer(offered, {})).toEqual(offer);
  });

  it("fills in a file that builds to a ConfigMap telling the servers what was asked", () => {
    const { text: filled = "" } = identityOffer(offered, settings);

    expect(identityTold(filled, SLUG)).toEqual({
      OIDC_ISSUER: "https://sso.example.test/realms/journey",
      OIDC_AUDIENCE: SLUG,
      OIDC_JWKS_URL: "http://172.18.0.3:8787/keys",
    });
  });

  it("leaves what is offered behind two as an object of its own behind one, where only its setting is asked for", () => {
    // The authorities to believe about a provider's certificate are offered
    // as a setting and a second ConfigMap, each behind a second `#`. Asked
    // for the setting alone, the file names a file no ConfigMap holds, which
    // is the fault `overlayFaults` then finds in what is built.
    const withAuthorities = [
      offered.trimEnd(),
      "#   # OIDC_CA_FILE: /etc/identity-ca/ca.pem",
      "# # ---",
      "# # apiVersion: v1",
      "# # kind: ConfigMap",
      "# # metadata:",
      `# #   name: "${SLUG}-identity-ca"`,
      "",
    ].join("\n");
    const { text: filled = "" } = identityOffer(withAuthorities, {
      OIDC_CA_FILE: "/etc/identity-ca/ca.pem",
    });

    expect(filled).toContain('\n  OIDC_CA_FILE: "/etc/identity-ca/ca.pem"\n');
    expect(filled).toContain(
      `\n# ---\n# apiVersion: v1\n# kind: ConfigMap\n# metadata:\n#   name: "${SLUG}-identity-ca"\n`,
    );
    expect(identityTold(filled, SLUG)).toMatchObject({ OIDC_CA_FILE: "/etc/identity-ca/ca.pem" });
    // And asked for nothing, both stay where they were: nothing is told.
    expect(identityTold(identityOffer(withAuthorities).text ?? "", SLUG)).not.toHaveProperty(
      "OIDC_CA_FILE",
    );
  });

  it("says so where the file already makes something as it was created", () => {
    const made = identityOffer(offered.replace("# apiVersion: v1", "apiVersion: v1"), settings);

    expect(made).toEqual({ kind: "made" });
    expect(identityFault("deploy/kubernetes/aws/identity.yaml", made)).toBe(
      "as it is created, deploy/kubernetes/aws/identity.yaml already makes something: the project came telling its servers who to believe",
    );
  });

  it("says so where there is no ConfigMap behind a `#`, as in a project that asks nobody", () => {
    // Written out further in, as an example and not as an offer.
    const described = "# Nothing to tell.\n#\n#   apiVersion: v1\n#   kind: ConfigMap\n";
    const unoffered = identityOffer(described, settings);

    expect(unoffered).toEqual({ kind: "unoffered" });
    expect(identityFault("deploy/kubernetes/aws/identity.yaml", unoffered)).toBe(
      "deploy/kubernetes/aws/identity.yaml offers no ConfigMap to take the # off",
    );
  });

  it("names the settings the file has no line for", () => {
    const lacking = identityOffer(offered, {
      ...settings,
      OIDC_SCOPE: "openid",
      OIDC_CA_FILE: "x",
    });

    expect(lacking).toEqual({ kind: "lacking", names: ["OIDC_SCOPE", "OIDC_CA_FILE"] });
    expect(identityFault("deploy/kubernetes/aws/identity.yaml", lacking)).toBe(
      "deploy/kubernetes/aws/identity.yaml offers no line for OIDC_SCOPE, OIDC_CA_FILE",
    );
  });
});

describe("who a built overlay tells the servers to believe", () => {
  const identity = (
    namespace: string | undefined,
    data: Readonly<Record<string, string>>,
  ): Built => ({
    apiVersion: "v1",
    kind: "ConfigMap",
    metadata: { name: `${SLUG}-identity`, ...(namespace === undefined ? {} : { namespace }) },
    data,
  });

  it("is the data of the ConfigMap the servers read, in the project's own namespace", () => {
    expect(identityTold(text([namespace, identity(SLUG, { OIDC_AUDIENCE: SLUG })]), SLUG)).toEqual({
      OIDC_AUDIENCE: SLUG,
    });
  });

  it("is nothing where that ConfigMap landed in another namespace, or in none", () => {
    // What an overlay with no `namespace` of its own does to a ConfigMap
    // that did not say one: the servers do not find it, and do not say so.
    expect(identityTold(text([identity("default", { OIDC_AUDIENCE: SLUG })]), SLUG)).toEqual({});
    expect(identityTold(text([identity(undefined, { OIDC_AUDIENCE: SLUG })]), SLUG)).toEqual({});
  });

  it("is nothing where no such ConfigMap was built", () => {
    expect(identityTold(text([namespace]), SLUG)).toEqual({});
  });

  it("reads a value as the server is handed it, however it was quoted or folded", () => {
    const issuers = '["CN=Made Up Authority,O=Stand-In,C=US","CN=Made Up Second Authority,C=US"]';
    const written = [
      "apiVersion: v1",
      "kind: ConfigMap",
      "metadata:",
      `  name: ${SLUG}-identity`,
      `  namespace: ${SLUG}`,
      "data:",
      '  CLIENT_CERT_ISSUERS: \'["CN=Made Up Authority,O=Stand-In,C=US","CN=Made Up Second',
      "    Authority,C=US\"]'",
      '  CLIENT_CERT_SUBJECT_HEADER: "x-client-subject"',
      "  CLIENT_CERT_ISSUER_HEADER: x-client-issuer",
      "",
    ].join("\n");

    expect(identityTold(written, SLUG)).toEqual({
      CLIENT_CERT_ISSUERS: issuers,
      CLIENT_CERT_SUBJECT_HEADER: "x-client-subject",
      CLIENT_CERT_ISSUER_HEADER: "x-client-issuer",
    });
  });
});

// On AWS the database's password is in Secrets Manager and nowhere in the
// cluster, and a pod reads it as a file mounted from there. A journey cannot
// see most of what can go wrong with that: its cluster has no AWS behind it,
// so the mount itself is stood in for, and an overlay that names the wrong
// secret, or runs the server as an account AWS would refuse, deploys there
// all the same. So what the overlay builds to is held here.
describe("how the overlay for AWS gives pods the database's password", () => {
  const SECRET =
    "arn:aws-us-gov:secretsmanager:us-gov-west-1:123456789012:secret:rds!db-0000-AbCdEf";
  const ACCOUNT = `${SLUG}-database`;
  const ADDRESS = "postgres://app@depot.example:5432/app?sslmode=verify-full";

  /** What the provider is told to mount, as the text it takes it as. */
  const objects = (changed: Readonly<Record<string, unknown>> = {}): string =>
    JSON.stringify([
      {
        objectName: SECRET,
        objectType: "secretsmanager",
        objectAlias: "secret.json",
        filePermission: "0600",
        jmesPath: [{ path: "password", objectAlias: "password", filePermission: "0644" }],
        ...changed,
      },
    ]);
  const provided = (
    parameters: Readonly<Record<string, unknown>> = {},
    metadata: Readonly<Record<string, unknown>> = {},
  ): Built => ({
    apiVersion: "secrets-store.csi.x-k8s.io/v1",
    kind: "SecretProviderClass",
    metadata: { name: ACCOUNT, namespace: SLUG, ...metadata },
    spec: {
      provider: "aws",
      parameters: { usePodIdentity: "true", objects: objects(), ...parameters },
    },
  });
  const account: Built = {
    apiVersion: "v1",
    kind: "ServiceAccount",
    metadata: { name: ACCOUNT, namespace: SLUG },
  };
  const volume = {
    name: "database-password",
    csi: {
      driver: "secrets-store.csi.k8s.io",
      readOnly: true,
      volumeAttributes: { secretProviderClass: ACCOUNT },
    },
  };
  const mount = { name: "database-password", mountPath: "/etc/database-password", readOnly: true };
  const settings = [
    { name: "DATABASE_URL", value: ADDRESS },
    { name: "DATABASE_PASSWORD_FILE", value: "/etc/database-password/password" },
  ];
  /** The pod of something that signs in to the database, with some of it changed. */
  const signingIn = (
    changed: Readonly<Record<string, unknown>> = {},
    inContainer: Readonly<Record<string, unknown>> = {},
  ): Readonly<Record<string, unknown>> => ({
    ...pod,
    serviceAccountName: ACCOUNT,
    volumes: [volume],
    containers: [{ ...container, env: settings, volumeMounts: [mount], ...inContainer }],
    ...changed,
  });
  const server = (spec: unknown = signingIn()): Built => ({
    ...deployment,
    spec: { selector: { matchLabels: api }, template: { metadata: { labels: api }, spec } },
  });
  const migration = (spec: unknown = signingIn()): Built => ({
    apiVersion: "batch/v1",
    kind: "Job",
    metadata: { name: `${SLUG}-migrate`, namespace: SLUG, labels },
    spec: { template: { metadata: { labels }, spec } },
  });
  /** What serves an app in front of the server: another Deployment, which signs in to nothing. */
  const front = (spec: unknown = pod): Built => ({
    ...deployment,
    metadata: { name: `${SLUG}-web`, namespace: SLUG, labels },
    spec: { selector: { matchLabels: labels }, template: { metadata: { labels }, spec } },
  });
  const held = (built: readonly Built[], secret = SECRET): readonly string[] =>
    passwordFaults(text(built), { slug: SLUG, secret });
  const sound = [namespace, account, provided(), server(), migration(), front()];
  /** The overlay that holds, with one of its six things replaced. */
  const withInstead = (index: number, object: Built): readonly Built[] =>
    sound.map((one, at) => (at === index ? object : one));

  it("finds nothing wrong with one that holds", () => {
    expect(held(sound)).toEqual([]);
  });

  // The words that stand in the file until the overlay is built are a name
  // too, as far as YAML goes: only what Terraform said is the secret.
  it("refuses a secret other than the one Terraform named, the file's own placeholder included", () => {
    expect(held(sound, "arn:another")).toEqual([
      `SecretProviderClass ${SLUG}/${ACCOUNT}: it mounts the secret ${SECRET}, and Terraform says the database's password is in arn:another`,
    ]);
    expect(
      held(withInstead(2, provided({ objects: objects({ objectName: "told-by-terraform" }) }))),
    ).toHaveLength(1);
  });

  it("wants the one class, in the project's namespace, asking AWS as the pod's own account", () => {
    expect(held(sound.filter((_, at) => at !== 2))[0]).toMatch(
      /^0 SecretProviderClasses were built/,
    );
    expect(held(withInstead(2, provided({}, { namespace: "default" })))[0]).toMatch(
      /^1 SecretProviderClasses were built, 0 of them called/,
    );
    expect(held([...sound, provided({}, { name: "another" })])[0]).toMatch(
      /^2 SecretProviderClasses were built, 1 of them called/,
    );
    // Left out, the provider signs in the older way, which nothing sets up.
    expect(held(withInstead(2, provided({ usePodIdentity: undefined })))).toEqual([
      `SecretProviderClass ${SLUG}/${ACCOUNT} does not sign in to AWS as the pod's service account (usePodIdentity is undefined), which is the only way Terraform sets up`,
    ]);
    expect(held(withInstead(2, provided({ usePodIdentity: "false" })))).toHaveLength(1);
    expect(
      held(
        withInstead(2, {
          ...provided(),
          spec: { ...(provided().spec as object), provider: "vault" },
        }),
      ),
    ).toEqual([`SecretProviderClass ${SLUG}/${ACCOUNT} asks vault for the secret, and not aws`]);
  });

  // The file the server reads is the password and nothing else. A class
  // that mounted the secret as AWS keeps it would hand the server JSON for
  // a password, and the database would refuse it.
  it.each([
    ["nothing is taken out of the secret", { jmesPath: undefined }],
    [
      "the user's name is taken out as well",
      {
        jmesPath: [
          { path: "username", objectAlias: "username", filePermission: "0644" },
          { path: "password", objectAlias: "password", filePermission: "0644" },
        ],
      },
    ],
    [
      "the password's file is called something else",
      { jmesPath: [{ path: "password", objectAlias: "db-password", filePermission: "0644" }] },
    ],
    [
      "another key is called the password",
      { jmesPath: [{ path: "username", objectAlias: "password", filePermission: "0644" }] },
    ],
  ])("refuses a class where %s", (_what, changed) => {
    const faults = held(withInstead(2, provided({ objects: objects(changed) })));

    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain("does not take the password alone out of the secret");
  });

  // An entry that says nothing of who can read its file takes that from the
  // whole secret, which only root can. The servers do not run as root, and
  // the Secret that stands in for the mount where there is no driver would
  // not show it, so the rule is what has to.
  it.each([
    ["says nothing of who can read it", { path: "password", objectAlias: "password" }],
    [
      "can be read by root alone",
      { path: "password", objectAlias: "password", filePermission: "0600" },
    ],
  ])("refuses a class whose file for the password %s", (_what, entry) => {
    const faults = held(withInstead(2, provided({ objects: objects({ jmesPath: [entry] }) })));

    expect(faults).toEqual([
      `SecretProviderClass ${SLUG}/${ACCOUNT}: the password's file is not one a pod that does not run as root can read`,
    ]);
  });

  // The provider writes the whole secret beside the password whatever it
  // is told, so it is held to a file the pods cannot read, under a name
  // that is not the password's.
  it.each([
    ["can be read by the pods", { filePermission: undefined }],
    ["can be read by everybody, said outright", { filePermission: "0644" }],
    ["is left under the secret's own name", { objectAlias: undefined }],
    ["takes the password's name", { objectAlias: "password" }],
  ])("refuses a class whose copy of the whole secret %s", (_what, changed) => {
    const faults = held(withInstead(2, provided({ objects: objects(changed) })));

    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain("the whole secret, which the provider writes beside the password");
  });

  it("refuses a class that mounts a second thing, or none, or what is not a list", () => {
    const second = JSON.stringify([...JSON.parse(objects()), { objectName: "another" }]);

    expect(held(withInstead(2, provided({ objects: second })))[0]).toBe(
      `SecretProviderClass ${SLUG}/${ACCOUNT} names 2 things to mount, and not the one secret`,
    );
    expect(held(withInstead(2, provided({ objects: "[]" })))).toHaveLength(1);
    expect(held(withInstead(2, provided({ objects: "not: a list" })))).toHaveLength(1);
    expect(held(withInstead(2, provided({ objects: undefined })))).toHaveLength(1);
  });

  // The role is tied to one service account (password.tf). A pod that runs
  // as any other is refused by AWS and never starts, which no cluster
  // without AWS behind it shows.
  it("refuses a server or a migration that does not run as the account AWS lets read the secret", () => {
    expect(held(withInstead(3, server(signingIn({ serviceAccountName: undefined }))))).toEqual([
      `Deployment ${SLUG}/${SLUG}: runs as the namespace's default service account, and not as ${ACCOUNT}: AWS would refuse it the password`,
    ]);
    expect(held(withInstead(4, migration(signingIn({ serviceAccountName: "default" }))))).toEqual([
      `Job ${SLUG}/${SLUG}-migrate: runs as default, and not as ${ACCOUNT}: AWS would refuse it the password`,
    ]);
    expect(held(sound.filter((_, at) => at !== 1))).toEqual([
      `no ServiceAccount called ${ACCOUNT} is made in the namespace ${SLUG}`,
    ]);
  });

  // The one that matters most: what serves an app in front of the server
  // is the pod the internet reaches, and it has no business with the
  // database's password.
  it("refuses any other pod that runs as that account, or mounts the secret", () => {
    expect(held(withInstead(5, front({ ...pod, serviceAccountName: ACCOUNT })))).toEqual([
      `Deployment ${SLUG}/${SLUG}-web: runs as ${ACCOUNT}, which is who AWS lets read the database's password, and it is neither the server nor the migration`,
    ]);
    expect(held(withInstead(5, front({ ...pod, volumes: [volume] })))).toEqual([
      `Deployment ${SLUG}/${SLUG}-web: mounts a secret from outside the cluster, and it is neither the server nor the migration`,
    ]);
  });

  it("refuses a server that mounts another class, or not read-only, or nowhere, or reads another file", () => {
    const other = {
      ...volume,
      csi: { ...volume.csi, volumeAttributes: { secretProviderClass: "another" } },
    };
    const written = { ...volume, csi: { ...volume.csi, readOnly: false } };

    expect(held(withInstead(3, server(signingIn({ volumes: [other] }))))[0]).toContain(
      `does not mount the one secret ${ACCOUNT} names, read-only`,
    );
    expect(held(withInstead(3, server(signingIn({ volumes: [written] }))))).toHaveLength(1);
    expect(held(withInstead(3, server(signingIn({ volumes: [] }))))).toHaveLength(1);
    expect(held(withInstead(3, server(signingIn({}, { volumeMounts: [] }))))).toEqual([
      `Deployment ${SLUG}/${SLUG}: has the secret as a volume and mounts it in no container`,
    ]);
    expect(
      held(
        withInstead(3, server(signingIn({}, { volumeMounts: [{ ...mount, readOnly: false }] }))),
      ),
    ).toHaveLength(1);
    // Told to read a file the mount does not make.
    expect(
      held(
        withInstead(
          3,
          server(
            signingIn(
              {},
              {
                env: [
                  settings[0],
                  { name: "DATABASE_PASSWORD_FILE", value: "/etc/database-password/secret.json" },
                ],
              },
            ),
          ),
        ),
      ),
    ).toEqual([
      `Deployment ${SLUG}/${SLUG}: its container api mounts the secret at /etc/database-password, and is told to read its password from /etc/database-password/secret.json`,
    ]);
    expect(held(withInstead(3, server(signingIn({}, { env: [settings[0]] }))))).toHaveLength(1);
  });

  // The base's own way, for a cluster with no AWS: a Secret of the
  // cluster's. Left in on AWS it is a password kept where this overlay
  // says none is, or a pod waiting for a Secret nobody makes.
  it("refuses a password given any other way: in the address, or from a Secret of the cluster's", () => {
    const inAddress = [
      { ...settings[0], value: "postgres://app:s3cret@depot.example/app" },
      settings[1],
    ];
    const fromSecret = [
      { name: "DATABASE_URL", valueFrom: { secretKeyRef: { name: ACCOUNT, key: "url" } } },
      settings[1],
    ];

    expect(held(withInstead(3, server(signingIn({}, { env: inAddress }))))).toEqual([
      `Deployment ${SLUG}/${SLUG}: its container api is told a DATABASE_URL with a password in it`,
    ]);
    expect(held(withInstead(3, server(signingIn({}, { env: fromSecret }))))).toEqual([
      `Deployment ${SLUG}/${SLUG}: its container api takes DATABASE_URL from something in the cluster (secretKeyRef), and on AWS nothing in the cluster holds it`,
      `Deployment ${SLUG}/${SLUG}: its container api is told where its password is and is not told, as a value of its own, where its database is`,
    ]);
    expect(
      held(
        withInstead(
          4,
          migration(
            signingIn({
              volumes: [volume, { name: "old", secret: { secretName: ACCOUNT } }],
            }),
          ),
        ),
      ),
    ).toEqual([
      `Job ${SLUG}/${SLUG}-migrate: mounts a Secret called ${ACCOUNT} as old: on AWS nobody makes one, and the pod would wait for it for ever`,
    ]);
    expect(
      held([
        ...sound,
        { apiVersion: "v1", kind: "Secret", metadata: { name: ACCOUNT, namespace: SLUG } },
      ]),
    ).toEqual([
      `Secret ${SLUG}/${ACCOUNT} is made: the database's password is not kept in the cluster on AWS`,
    ]);
  });

  it("says so where the server or the migration was not built at all", () => {
    expect(held(sound.filter((_, at) => at !== 4))).toEqual([
      `no Job called ${SLUG}-migrate was built, which is one of the two that sign in to the database`,
    ]);
    expect(held([])).toHaveLength(4);
  });
});
