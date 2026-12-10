import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { hasFront, swapped } from "./aws-stand-in.mjs";

// Nearly everything in that module needs Docker and a cluster, and is tried
// by the journeys that run it. `hasFront` is the one thing in it that reads a
// project's files and nothing else, and what it answers decides whether a
// project's way in is held to leading to its app (`fronted`, in
// overlay-rules.mjs). The projects asked about are the committed examples,
// one of each layout a template writes: what this holds is that the script
// knows the layouts there are, and not ones described beside the test.

const example = (name: string): string =>
  fileURLToPath(new URL(`../examples/${name}`, import.meta.url));

describe("hasFront", () => {
  it("finds what serves the app at the root of a project whose service is TypeScript", () => {
    expect(hasFront(example("golden-app-fullstack"))).toBe(true);
  });

  // The root is the crate's, and the app is a package of its own. Looked for
  // at the root alone, each of these was a project with no app.
  it.each([
    "golden-app-axum-fullstack",
    "golden-app-axum-fullstack-oidc",
    "golden-app-axum-fullstack-client-certificate",
  ])("finds what serves the app in the app's own package: %s", (name) => {
    expect(hasFront(example(name))).toBe(true);
  });

  it.each(["golden-app", "golden-app-axum"])("finds none in a service alone: %s", (name) => {
    expect(hasFront(example(name))).toBe(false);
  });

  // A Rust project with an app and nothing in front of its service: the one
  // program serves the built app itself, so the way in leads to the service,
  // as it does for a service alone. Taken for a project with a front, its
  // way in would be held to finding pods the project does not have.
  it("finds none in a project whose service serves its app itself", () => {
    expect(hasFront(example("golden-app-axum-single"))).toBe(false);
  });
});

// What the journey applies in place of the overlay for AWS differs from it
// in one thing, and this is what says which: the volume a pod would have
// mounted from Secrets Manager, which a cluster with no AWS behind it cannot
// mount. Anything more that it changed would be something the journey shows
// of the stand-in and not of the project.
describe("swapped", () => {
  const fromAws = {
    driver: "secrets-store.csi.k8s.io",
    readOnly: true,
    volumeAttributes: { secretProviderClass: "depot-database" },
  };
  const making = (kind: string, name: string, volumes: readonly unknown[]): string =>
    JSON.stringify({
      apiVersion: kind === "Job" ? "batch/v1" : "apps/v1",
      kind,
      metadata: { name, namespace: "depot" },
      spec: { template: { spec: { volumes } } },
    });
  const built = [
    making("Deployment", "depot", [
      { name: "database-ca", configMap: { name: "depot-database-ca" } },
      { name: "database-password", csi: fromAws },
    ]),
    making("Job", "depot-migrate", [{ name: "renamed", csi: fromAws }]),
    // What serves an app mounts nothing from there, and is left alone.
    making("Deployment", "depot-web", [{ name: "tmp", emptyDir: {} }]),
    // Another driver's volume is not this one's to swap.
    making("Deployment", "depot-other", [
      { name: "disk", csi: { driver: "ebs.csi.eks.amazonaws.com" } },
    ]),
  ].join("\n---\n");

  it("swaps each volume mounted from Secrets Manager for a Secret, under the volume's own name", () => {
    const overlay = JSON.parse(swapped(built, "/deploy/kubernetes/aws-door") ?? "{}") as {
      resources: readonly string[];
      patches: readonly { patch: string }[];
    };

    expect(overlay.resources).toEqual(["../aws-door"]);
    expect(overlay.patches.map(({ patch }) => JSON.parse(patch) as unknown)).toEqual([
      {
        apiVersion: "apps/v1",
        kind: "Deployment",
        metadata: { name: "depot", namespace: "depot" },
        spec: {
          template: {
            spec: {
              volumes: [
                {
                  name: "database-password",
                  csi: null,
                  secret: { secretName: "aws-stand-in-password" },
                },
              ],
            },
          },
        },
      },
      {
        apiVersion: "batch/v1",
        kind: "Job",
        metadata: { name: "depot-migrate", namespace: "depot" },
        spec: {
          template: {
            spec: {
              volumes: [
                { name: "renamed", csi: null, secret: { secretName: "aws-stand-in-password" } },
              ],
            },
          },
        },
      },
    ]);
  });

  it("is nothing where no pod mounts one, which is an overlay there is nothing to stand in for", () => {
    expect(
      swapped(
        making("Deployment", "depot", [{ name: "tmp", emptyDir: {} }]),
        "/deploy/kubernetes/aws",
      ),
    ).toBe(undefined);
    expect(swapped("", "/deploy/kubernetes/aws")).toBe(undefined);
  });
});
