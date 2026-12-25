import { describe, expect, it } from "vitest";

import { executeCreate } from "./project.js";
import { create, errors, inDirectory, paths } from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// What a created project is deployed with, in either language: its image, its
// Kubernetes manifests, and its Terraform for AWS.
//
// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.

describe("what a created project is deployed with", () => {
  const manifests = [
    "deploy/kubernetes/base/kustomization.yaml",
    "deploy/kubernetes/base/api.yaml",
    "deploy/kubernetes/base/migrate.yaml",
    "deploy/kubernetes/local/kustomization.yaml",
    "deploy/kubernetes/local/postgres.yaml",
  ];
  const contentOf = (result: RunResult, path: string): string =>
    result.files.find((file) => file.path === path)?.content ?? "";

  it("names everything on a cluster by a name a cluster takes, whatever the package is called", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "shop",
        { ...create, name: "@acme/shop", dryRun: true },
        directory,
      );

      expect(errors(created)).toEqual([]);
      expect(paths(created)).toEqual(expect.arrayContaining(manifests));
      manifests.forEach((path) => {
        // With its slash: a database URL has an `@` of its own.
        expect(contentOf(created, path)).not.toContain("@acme/");
        expect(contentOf(created, path)).not.toContain("{{");
      });
      expect(contentOf(created, "deploy/kubernetes/base/api.yaml")).toContain("acme-shop");
      // Where the database is, with no password in it: that is a second
      // line, which the pods mount as a file.
      expect(contentOf(created, "deploy/kubernetes/local/kustomization.yaml")).toContain(
        "url=postgres://app@acme-shop-postgres:5432/app\n      - password=app\n",
      );
      // The package keeps its own name.
      expect(contentOf(created, "package.json")).toContain('"name": "@acme/shop"');
    }));

  it("migrates with the command each language's image has", () =>
    inDirectory(async (directory) => {
      const node = await executeCreate("a", { ...create, name: "shop", dryRun: true }, directory);
      const rust = await executeCreate(
        "b",
        { ...create, template: "rust-service", name: "my_shop", dryRun: true },
        directory,
      );

      expect(contentOf(node, "deploy/kubernetes/base/migrate.yaml")).toContain(
        'command: ["node", "dist/migrate.js"]',
      );
      // The binary is the crate, underscore and all. What the cluster calls it is not.
      expect(contentOf(rust, "deploy/kubernetes/base/migrate.yaml")).toContain(
        'command: ["my_shop", "migrate"]',
      );
      expect(contentOf(rust, "deploy/kubernetes/base/migrate.yaml")).toContain("my-shop-migrate");
    }));

  it("builds an image whose user is a number, which is what a cluster can check", () =>
    inDirectory(async (directory) => {
      const node = await executeCreate("a", { ...create, dryRun: true }, directory);
      const rust = await executeCreate(
        "b",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );

      expect(contentOf(node, "Dockerfile")).toMatch(/^USER \d+$/m);
      expect(contentOf(rust, "Dockerfile")).toMatch(/^USER \d+$/m);
    }));

  // The manifest says how long, and the program has to be one that reads it:
  // a setting no server looks at is a rollout that refuses requests, with
  // nothing in any file to show it. `scripts/rollout.mjs` asks a cluster.
  it("tells its servers how long to go on answering once told to stop, and they read it", () =>
    inDirectory(async (directory) => {
      const node = await Promise.all(
        (["hono", "express", "fastify"] as const).map((api) =>
          executeCreate(api, { ...create, api, dryRun: true }, directory),
        ),
      );
      const rust = await executeCreate(
        "rust",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );
      const setting = /- name: DRAIN_SECONDS\n\s+value: "\d+"/;

      node.forEach((created) => {
        expect(errors(created)).toEqual([]);
        expect(contentOf(created, "deploy/kubernetes/base/api.yaml")).toMatch(setting);
        // Read with the other settings, and refused there when it is no
        // number of seconds, where it was once taken for none.
        expect(contentOf(created, "src/settings.ts")).toContain(
          'said(environment, "DRAIN_SECONDS")',
        );
        expect(contentOf(created, "src/server.ts")).toContain("setTimeout(stop, serving.drain)");
        expect(contentOf(created, "src/server.ts")).toContain("listening.leave()");
        // Said on every answer from then on, by the listener each framework's
        // `listen.ts` puts in front of its own.
        expect(contentOf(created, "src/listen.ts")).toContain("closing(leaving.signal)");
        expect(contentOf(created, "src/timeout.ts")).toContain(
          'if (leaving.aborted) response.setHeader("Connection", "close")',
        );
      });
      expect(contentOf(rust, "deploy/kubernetes/base/api.yaml")).toMatch(setting);
      // Through the one reader every setting of the Rust program goes through
      // (`settings::Environment`), which is where the environment is asked.
      expect(contentOf(rust, "src/settings.rs")).toContain('said(setting, "DRAIN_SECONDS")');
      expect(contentOf(rust, "src/main.rs")).toContain("asked_to_stop(leaving, serving.drain)");
      expect(contentOf(rust, "src/settings.rs")).toContain("std::env::var_os(name)");
    }));

  // Past the time a pod is given to stop it is killed, with nothing said of
  // what it was in the middle of, and unless a manifest says otherwise that
  // time is 30 seconds: less than one request is given. So each manifest
  // says, and says more than its server takes at the outside. The sums are
  // each server's own (`src/server.ts`, `src/main.rs`, `src/web-server.ts`),
  // at the settings the manifest leaves it with: a request has 30 seconds,
  // and the app closes whatever it is still passing to the server after 30.
  it("gives a pod longer to stop than its server takes to", () =>
    inDirectory(async (directory) => {
      const numberIn = (text: string, pattern: RegExp): number => Number(pattern.exec(text)?.[1]);
      const grace = (manifest: string): number =>
        numberIn(manifest, /^ {6}terminationGracePeriodSeconds: (\d+)$/m);
      const drain = (manifest: string): number =>
        numberIn(manifest, /- name: DRAIN_SECONDS\n\s+value: "(\d+)"/);
      const node = contentOf(
        await executeCreate("a", { ...create, dryRun: true }, directory),
        "deploy/kubernetes/base/api.yaml",
      );
      const rust = contentOf(
        await executeCreate("b", { ...create, template: "rust-service", dryRun: true }, directory),
        "deploy/kubernetes/base/api.yaml",
      );
      const app = await executeCreate(
        "c",
        { ...create, template: "fullstack", dryRun: true },
        directory,
      );
      const web = contentOf(app, "deploy/kubernetes/base/web.yaml");

      // The drain, a request and a tenth, and a request again for the database.
      expect(grace(node)).toBeGreaterThan(drain(node) + 33 + 30);
      // The drain, a request and a second, a request again for work nobody
      // is waiting for, and 5 seconds for the database.
      expect(grace(rust)).toBeGreaterThan(drain(rust) + 31 + 30 + 5);
      // The drain, and the longest the server is waited on.
      expect(grace(web)).toBeGreaterThan(drain(web) + 30);
      // An app's server is the service's, and is given as long.
      expect(grace(contentOf(app, "deploy/kubernetes/base/api.yaml"))).toBe(grace(node));
    }));

  // None of them calls the Kubernetes API. Left to the default, each would
  // still be handed a token for it.
  it("gives no pod a token for the cluster it runs on", () =>
    inDirectory(async (directory) => {
      const node = await executeCreate("hono", { ...create, dryRun: true }, directory);
      const rust = await executeCreate(
        "rust",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );

      [node, rust].forEach((created) =>
        ["base/api.yaml", "base/migrate.yaml", "local/postgres.yaml"].forEach((manifest) => {
          const text = contentOf(created, `deploy/kubernetes/${manifest}`);

          // Once for the one pod each of these describes, in the pod's own
          // spec: beside the containers, not on one of them.
          expect(text.match(/^ {6}automountServiceAccountToken: false$/gm)).toHaveLength(1);
          expect(text).not.toContain("serviceAccountName");
        }),
      );
    }));

  // A budget that selects no pod protects none, and nothing says so: a drain
  // just takes both servers. So the budget's labels are held to the
  // Deployment's. `scripts/rollout.mjs` asks a cluster whether it is obeyed.
  it("lets one server at a time be taken away, and means its own servers by that", () =>
    inDirectory(async (directory) => {
      const node = await executeCreate("hono", { ...create, dryRun: true }, directory);
      const rust = await executeCreate(
        "rust",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );
      const selected = (manifest: string): readonly string[] =>
        [...manifest.matchAll(/matchLabels:\n((?: +app\.kubernetes\.io\/\S+: \S+\n)+)/g)].map(
          (match) => (match[1] ?? "").replace(/^ +/gm, ""),
        );

      [node, rust].forEach((created) => {
        const manifest = contentOf(created, "deploy/kubernetes/base/api.yaml");
        const [deployment, budget, ...others] = selected(manifest);

        expect(manifest).toMatch(/kind: PodDisruptionBudget\n[^]*\n {2}maxUnavailable: 1\n/);
        expect(deployment).toContain("app.kubernetes.io/component: api");
        expect(budget).toBe(deployment);
        expect(others).toEqual([]);
      });
    }));

  describe("on AWS", () => {
    const aws = [
      // The providers' versions and checksums, so that what a project applies
      // with is what was applied when this was checked.
      "deploy/terraform/aws/.terraform.lock.hcl",
      "deploy/terraform/aws/versions.tf",
      "deploy/terraform/aws/variables.tf",
      "deploy/terraform/aws/network.tf",
      "deploy/terraform/aws/cluster.tf",
      "deploy/terraform/aws/database.tf",
      "deploy/terraform/aws/registry.tf",
      // The key all of those are encrypted with, and who may use it.
      "deploy/terraform/aws/keys.tf",
      // How the pods come to hold the database's password, which is AWS's
      // to keep: what mounts it, and who is let read it.
      "deploy/terraform/aws/password.tf",
      // What is recorded about the deployment, and where it is kept.
      "deploy/terraform/aws/logs.tf",
      // What has to be said before any of it plans, ready to fill in.
      "deploy/terraform/aws/terraform.tfvars.example",
      "deploy/terraform/aws/kubernetes.tf",
      "deploy/terraform/aws/outputs.tf",
      "deploy/terraform/aws/tests/safe.tftest.hcl",
      "deploy/kubernetes/aws/kustomization.yaml",
      // That the project's policies are enforced there, and where its
      // database is: an overlay cannot be built without it.
      "deploy/kubernetes/aws/network.yaml",
      // Which secret the pods mount their password from, and the service
      // account they are let read it as.
      "deploy/kubernetes/aws/database.yaml",
      // Who the servers believe there, which the overlay lists whoever the
      // project asks.
      "deploy/kubernetes/aws/identity.yaml",
      // The way in from outside the cluster, and what it hands requests to.
      "deploy/terraform/aws/door.tf",
      "deploy/terraform/aws/door-target.tf",
      // What Terraform's tests name for authorities and for what they took
      // back: the configuration takes a checksum of each.
      "deploy/terraform/aws/tests/authorities.pem",
      "deploy/terraform/aws/tests/revoked.pem",
      "deploy/kubernetes/aws-door/kustomization.yaml",
      "deploy/kubernetes/aws-door/door.yaml",
      "deploy/kubernetes/aws-door/identity.yaml",
    ];
    // A pair and not a list: each test takes the two apart by place, and of a
    // list either place may hold nothing.
    const both = async (
      directory: string,
      name: string,
    ): Promise<readonly [node: RunResult, rust: RunResult]> =>
      Promise.all([
        executeCreate("a", { ...create, name, dryRun: true }, directory),
        executeCreate("b", { ...create, template: "rust-service", name, dryRun: true }, directory),
      ]);
    const captured = (text: string, pattern: RegExp): string => pattern.exec(text)?.[1] ?? "";

    // Terraform for a cloud cannot be applied in CI, so it is applied by hand,
    // once, from one project. That says something about the other language
    // only while the two are given the same files.
    it("is the same in either language, so that what is applied from one holds for the other", () =>
      inDirectory(async (directory) => {
        const [node, rust] = await both(directory, "shop");

        expect(errors(node)).toEqual([]);
        expect(errors(rust)).toEqual([]);
        expect(paths(node)).toEqual(expect.arrayContaining(aws));
        aws.forEach((path) => {
          expect(contentOf(node, path)).not.toBe("");
          expect(contentOf(rust, path)).toBe(contentOf(node, path));
        });
      }));

    it("calls what it makes by the name a cluster takes, and leaves no variable unfilled", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "@acme/shop");

        aws.forEach((path) => {
          expect(contentOf(node, path)).not.toContain("{{");
          expect(contentOf(node, path)).not.toContain("@acme/");
        });
        expect(contentOf(node, "deploy/terraform/aws/variables.tf")).toMatch(
          /variable "name" \{[^}]*default\s+= "acme-shop"/,
        );
        // The service account the pods read the database's password as is
        // named twice, in two languages, and AWS refuses a pod under any
        // other name: so both are the name a cluster takes, and the same.
        const password = contentOf(node, "deploy/terraform/aws/password.tf");
        const database = contentOf(node, "deploy/kubernetes/aws/database.yaml");

        expect(captured(password, /password_namespace\s+= "([^"]+)"/)).toBe("acme-shop");
        expect(captured(password, /password_service_account = "([^"]+)"/)).toBe(
          "acme-shop-database",
        );
        expect(database).toMatch(
          /kind: ServiceAccount\nmetadata:\n(?:\s*#.*\n)*\s+name: "acme-shop-database"\n(?:\s*#.*\n)*\s+namespace: "acme-shop"\n/,
        );
        expect(database).toMatch(
          /kind: SecretProviderClass\nmetadata:\n(?:\s*#.*\n)*\s+name: "acme-shop-database"\n(?:\s*#.*\n)*\s+namespace: "acme-shop"\n/,
        );
        // And nothing is put there by hand any longer.
        expect(contentOf(node, "deploy/kubernetes/aws/kustomization.yaml")).not.toContain(
          "kubectl create secret",
        );
      }));

    // Three places have to agree for a pod to find the certificates it checks
    // the database against: the URL Terraform puts out, the file it writes,
    // and where the overlay mounts that file. Each is a string in a different
    // language, and nothing but this holds them together.
    it("has Terraform and the overlay agree on where the database's certificates are", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const terraform = contentOf(node, "deploy/terraform/aws/kubernetes.tf");
        const overlay = contentOf(node, "deploy/kubernetes/aws/kustomization.yaml");
        const mounted = captured(overlay, /mountPath: (\S+)/);
        const [key = "", file = ""] = captured(overlay, /files:\s+- (\S+)/).split("=");

        expect(captured(terraform, /database_ca_path = "([^"]+)"/)).toBe(`${mounted}/${key}`);
        // The URL is put together where the file is written, and is told
        // to the overlay in it: no output holds one to copy by hand.
        expect(terraform).toContain("sslmode=verify-full&sslrootcert=${local.database_ca_path}");
        expect(terraform).toContain(`"\${local.overlay}/${file}"`);
        expect(terraform).toContain(`"\${local.overlay}/${captured(overlay, /envs:\s+- (\S+)/)}"`);
        expect(terraform).toContain('overlay = "${path.module}/../../kubernetes/aws"');
        // What the overlay reads from that file is what Terraform writes in it.
        expect(captured(overlay, /fieldPath: data\.(\w+)/)).toBe(
          captured(terraform, /^\s+(\w+)=\$\{aws_ecr_repository/m),
        );
        // All of it, and nothing the other side does not know of: the
        // registry, the network the database is in, and the one address
        // that answers the cluster's DNS.
        expect(
          [...overlay.matchAll(/fieldPath: data\.(\w+)/g)].map(([, key]) => key).sort(),
        ).toEqual(
          captured(terraform, /"overlay_facts" \{[^]*?<<-EOT\n([^]*?)\n\s+EOT/)
            .split("\n")
            .map((line) => line.trim().split("=")[0])
            .sort(),
        );
        expect(captured(terraform, /"overlay_facts" \{[^]*?<<-EOT\n([^]*?)\n\s+EOT/)).toMatch(
          /registry=.*\n\s+network=.*\n\s+dns=\$\{local\.cluster_dns\}\n\s+database=\$\{local\.database_address\}\n\s+database_secret=\$\{local\.database_secret\}$/,
        );
      }));

    // The way in is made by Terraform and bound to the pods by the cluster,
    // and what joins the two is a file of six lines. As with the database's
    // certificates, each side names them in its own language. Two of the six
    // are about who issued a caller's certificate, and a line one side wrote
    // and the other did not read would be a server never told whose
    // certificates count, which starts and believes every one of them. One
    // is what the load balancer checks, which the pods are marked with: not
    // read, and a server that believes a header stays behind a load
    // balancer that has stopped vouching for it.
    it("has Terraform and the overlay agree on what the cluster is told of the way in", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const terraform = contentOf(node, "deploy/terraform/aws/kubernetes.tf");
        const overlay = contentOf(node, "deploy/kubernetes/aws-door/kustomization.yaml");
        const written = [
          ...terraform.matchAll(/^\s+(\w+)=\$\{(?:aws_lb_target_group|local\.door)/gm),
        ]
          .map(([, key]) => key)
          .sort();
        const read = [...overlay.matchAll(/fieldPath: data\.(\w+)/g)].map(([, key]) => key).sort();

        expect(written).toEqual([
          "checks",
          "issuer_header",
          "issuers",
          "network",
          "subject_header",
          "target_group",
        ]);
        expect(read).toEqual(written);
        // One of two words, and the word follows the same fact the header's
        // name follows: whether the load balancer is asking.
        expect(contentOf(node, "deploy/terraform/aws/door.tf")).toContain(
          'door_checks = local.door_asks ? "certificates" : "nothing"',
        );
        expect(terraform).toContain(
          `"\${path.module}/../../kubernetes/aws-door/${captured(overlay, /envs:\s+- (\S+)/)}"`,
        );
        // It is everything the other overlay is, and the one resource of
        // AWS's own is bound to the Service the base makes.
        expect(overlay).toContain("  - ../aws\n");
        expect(contentOf(node, "deploy/kubernetes/aws-door/door.yaml")).toMatch(
          /kind: TargetGroupBinding\n[^]*?serviceRef:\n {4}name: "shop"\n {4}port: http\n/,
        );
      }));

    // The load balancer sends to the pods themselves, so the port its
    // security group is opened for, the port the policy lets it in on, and
    // the port the pods listen on are one number in three files.
    it("opens the way in to the port the pods it is bound to listen on", () =>
      inDirectory(async (directory) => {
        const [node, rust] = await both(directory, "shop");
        const app = await executeCreate(
          "c",
          { ...create, template: "fullstack", name: "shop", dryRun: true },
          directory,
        );
        const portOf = (result: RunResult): string =>
          captured(contentOf(result, "deploy/terraform/aws/door-target.tf"), /door_port = (\d+)/);
        const letIn = (result: RunResult): string =>
          captured(
            contentOf(result, "deploy/kubernetes/aws-door/door.yaml"),
            /kind: NetworkPolicy\n[^]*?port: (\d+)\n/,
          );
        const listens = (result: RunResult, manifest: string): string =>
          captured(contentOf(result, `deploy/kubernetes/base/${manifest}`), /containerPort: (\d+)/);

        expect(errors(app)).toEqual([]);
        [node, rust].forEach((result) => {
          expect(portOf(result)).toBe(listens(result, "api.yaml"));
          expect(letIn(result)).toBe(portOf(result));
        });
        // In front of an app, the way in is to what serves the app, and the
        // server stays behind it.
        expect(portOf(app)).toBe(listens(app, "web.yaml"));
        expect(letIn(app)).toBe(portOf(app));
        expect(portOf(app)).not.toBe(portOf(node));
        expect(contentOf(app, "deploy/kubernetes/aws-door/door.yaml")).toMatch(
          /serviceRef:\n {4}name: "shop-web"\n/,
        );
        expect(contentOf(app, "deploy/kubernetes/aws-door/door.yaml")).toContain(
          "app.kubernetes.io/component: web",
        );
        // The rest of the way in is the same files.
        expect(contentOf(app, "deploy/terraform/aws/door.tf")).toBe(
          contentOf(node, "deploy/terraform/aws/door.tf"),
        );
      }));

    // A server that goes by a header believes whoever writes it. Behind this
    // load balancer the header's name comes from Terraform, which leaves it
    // empty unless certificates are checked, and the server does not start on
    // an empty one. So the name must not be written into the project's own
    // files, where it would be there whatever the load balancer does.
    it("tells a project that goes by a certificate which header to read from Terraform alone", () =>
      inDirectory(async (directory) => {
        const made = await Promise.all(
          (["service", "fullstack", "rust-service", "rust-fullstack"] as const).map((template) =>
            executeCreate(
              template,
              { ...create, template, auth: "client-certificate", name: "shop", dryRun: true },
              directory,
            ),
          ),
        );
        const [open] = await both(directory, "shop");

        made.forEach((result) => {
          const identity = contentOf(result, "deploy/kubernetes/aws-door/identity.yaml");
          const settings = identity
            .split("\n")
            .filter((line) => !line.trimStart().startsWith("#"))
            .join("\n");

          expect(errors(result)).toEqual([]);
          expect(settings).toMatch(/kind: ConfigMap\nmetadata:\n {2}name: "shop-identity"\n/);
          expect(settings).toContain("  CLIENT_CERT_SUBJECT_HEADER: from-terraform\n");
          expect(settings).not.toContain("X-Amzn");
          expect(contentOf(result, "deploy/kubernetes/aws-door/kustomization.yaml")).toMatch(
            /name: "shop-identity"\n\s+fieldPaths:\n\s+- data\.CLIENT_CERT_SUBJECT_HEADER\n/,
          );
          // Whose certificates count goes the same way, and for the same
          // reason: the header's name and the issuers are written in from
          // Terraform (made where a project's own file does not hold them
          // yet), and the project's file says nothing of its own for either.
          ["CLIENT_CERT_ISSUER_HEADER", "CLIENT_CERT_ISSUERS"].forEach((setting) => {
            expect(contentOf(result, "deploy/kubernetes/aws-door/kustomization.yaml")).toMatch(
              new RegExp(
                `name: "shop-identity"\\n\\s+fieldPaths:\\n\\s+- data\\.${setting}\\n\\s+options:\\n\\s+create: true\\n`,
              ),
            );
            expect(
              settings
                .split("\n")
                .filter((line) => line.trimStart().startsWith(`${setting}:`))
                .filter((line) => line.trim() !== `${setting}: from-terraform`),
            ).toEqual([]);
          });
        });
        // And only when the load balancer is asking does Terraform name it,
        // or say who issues what it lets in.
        expect(contentOf(open, "deploy/terraform/aws/kubernetes.tf")).toMatch(
          /subject_header=\$\{local\.door_asks \? "X-Amzn-Mtls-Clientcert-Subject" : ""\}/,
        );
        expect(contentOf(open, "deploy/terraform/aws/kubernetes.tf")).toMatch(
          /issuer_header=\$\{local\.door_asks \? "X-Amzn-Mtls-Clientcert-Issuer" : ""\}/,
        );
        expect(contentOf(open, "deploy/terraform/aws/kubernetes.tf")).toMatch(
          /issuers=\$\{local\.door_asks \? jsonencode\(.*var\.client_issuers.*\) : ""\}/,
        );
        // Terraform refuses authorities with no issuers named: without that
        // the two lines above are empty beside a subject header that is not,
        // and the server starts believing every authority in the bundle.
        expect(contentOf(open, "deploy/terraform/aws/variables.tf")).toMatch(
          /variable "client_issuers" \{[^]*?\n\s+condition\s+= var\.client_ca_bundle == "" \|\| length\(var\.client_issuers\) > 0\n/,
        );
        // A project that asks nobody has no such setting to be told.
        expect(
          contentOf(open, "deploy/kubernetes/aws-door/identity.yaml")
            .split("\n")
            .filter((line) => line !== "" && !line.startsWith("#")),
        ).toEqual([]);
      }));

    it("keeps Terraform's state, which holds a password, out of the repository and out of an image", () =>
      inDirectory(async (directory) => {
        const results = await both(directory, "shop");

        results.forEach((result) => {
          expect(contentOf(result, ".gitignore")).toMatch(/^\*\.tfstate$/m);
          expect(contentOf(result, ".gitignore")).toMatch(/^\*\.tfstate\.\*$/m);
          expect(contentOf(result, ".gitignore")).toMatch(/^\.terraform\/$/m);
          expect(contentOf(result, ".dockerignore")).toMatch(/^deploy\/$/m);
        });
      }));

    // Where a deployment is, and who may reach its cluster, were once what a
    // project got by saying nothing: a region somebody else chose, and
    // every address on the internet. Terraform's own tests hold that an
    // apply told neither is refused (tests/safe.tftest.hcl). This holds
    // that no default has been written back in beside the variable, which
    // is one line and reads as a kindness.
    it("has no answer of its own for where it is or who may reach it", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const variables = contentOf(node, "deploy/terraform/aws/variables.tf");
        const variable = (name: string): string =>
          captured(variables, new RegExp(`\\nvariable "${name}" \\{\\n([^]*?)\\n\\}\\n`));
        const example = contentOf(node, "deploy/terraform/aws/terraform.tfvars.example");

        ["region", "api_access_cidrs"].forEach((name) => {
          expect(variable(name)).toContain("description");
          expect(variable(name)).not.toMatch(/^\s+default\s+=/m);
        });
        // An empty list is not nobody: EKS reads it as everybody.
        expect(variable("api_access_cidrs")).toContain(
          "condition     = length(var.api_access_cidrs) > 0",
        );
        // The way in is asked about only once there is one.
        expect(variable("door_access_cidrs")).toMatch(/^\s+default\s+= \[\]$/m);
        expect(variable("door_access_cidrs")).toContain(
          'condition     = var.domain == "" || length(var.door_access_cidrs) > 0',
        );
        // Each entry of either is a range, written as one.
        ["api_access_cidrs", "door_access_cidrs"].forEach((name) => {
          expect(variable(name)).toContain(
            `for block in var.${name} :\n      can(cidrnetmask(block)) && try(cidrhost(block, 0) == split("/", block)[0], false)`,
          );
        });
        // Anywhere is still an answer, for whoever writes it out. It is
        // nobody's default.
        expect(variables).not.toMatch(/default\s+= \[?"0\.0\.0\.0\/0"/);
        // The file to copy asks both, and gives neither an answer that
        // would be accepted: copied and not filled in, it is refused.
        expect(example).toMatch(/^region = ""$/m);
        expect(example).toMatch(/^api_access_cidrs = \[\]$/m);
        expect(contentOf(node, "deploy/kubernetes/aws/kustomization.yaml")).toContain(
          "cp terraform.tfvars.example terraform.tfvars",
        );
      }));

    // What is recorded: who asked the cluster's API server for what, what
    // connected to what in the network, who connected to the database, and
    // who asked the way in for what. Each is one argument on a resource,
    // and a deployment without it runs exactly as well. Terraform's tests
    // hold what a plan works out. This holds that each thing is told to
    // write its log, to somewhere Terraform made first: a log group AWS
    // makes for itself keeps everything for ever.
    it("records what the cluster, the network, the database and the way in are asked", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const of = (name: string): string => contentOf(node, `deploy/terraform/aws/${name}`);
        const logs = of("logs.tf");
        const groups = [
          ...logs.matchAll(/resource "aws_cloudwatch_log_group" "(\w+)" \{\n([^]*?)\n\}\n/g),
        ];

        expect(groups.map(([, name]) => name).sort()).toEqual([
          "cluster",
          "containers",
          "database",
          "network",
        ]);
        groups.forEach(([, , body]) => {
          expect(body).toContain("retention_in_days = var.log_retention_days");
          // Kept when the stack goes, unless it was declared disposable.
          expect(body).toMatch(/skip_destroy\s+= !var\.disposable/);
        });
        // The names AWS writes to, so that it finds the group and does not
        // make one of its own.
        expect(logs).toContain('name              = "/aws/eks/${var.name}/cluster"');
        expect(logs).toContain('name              = "/aws/rds/instance/${var.name}/${each.key}"');
        // What the containers print, the service's record of who changed
        // what among it, carried out of the cluster by AWS's add-on, into
        // the groups its Fluent Bit writes to, by the chart's names for them.
        expect(logs).toContain(
          'name              = "/aws/containerinsights/${var.name}/${each.key}"',
        );
        expect(logs).toContain('container_logs = ["application", "dataplane", "host"]');
        expect(logs).toContain('addon_name   = "amazon-cloudwatch-observability"');
        expect(logs).toMatch(/containerLogs\s+= \{ enabled = true \}/);
        expect(logs).toMatch(/depends_on = \[\n\s+aws_cloudwatch_log_group\.containers,/);
        expect(of("cluster.tf")).toMatch(/enabled_cluster_log_types = \[[^\]]*"audit"[^\]]*\]/);
        expect(of("cluster.tf")).toMatch(
          /depends_on = \[[^\]]*aws_cloudwatch_log_group\.cluster[^\]]*\]/,
        );
        expect(of("database.tf")).toContain(
          "enabled_cloudwatch_logs_exports = local.database_logs",
        );
        expect(of("database.tf")).toContain("depends_on = [aws_cloudwatch_log_group.database]");
        expect(of("database.tf")).toMatch(/name\s+= "log_connections"\n\s+value = "[a-z,]+"/);
        expect(logs).toMatch(/resource "aws_flow_log" "network" \{[^]*?traffic_type\s+= "ALL"/);
        // The way in's requests, always, and its connections where it asks
        // for certificates: the ones it refused are only there.
        expect(of("door.tf")).toMatch(
          /access_logs \{\n\s+bucket\s+= aws_s3_bucket\.door_logs\[0\]\.id\n\s+prefix\s+= "access"\n\s+enabled = true\n/,
        );
        expect(of("door.tf")).toMatch(
          /connection_logs \{\n\s+bucket\s+= aws_s3_bucket\.door_logs\[0\]\.id\n\s+prefix\s+= "connections"\n\s+enabled = local\.door_asks\n/,
        );
        // The bucket: nobody's but the account's, and gone only when the
        // stack was declared disposable.
        expect(logs).toContain("force_destroy = var.disposable");
        [
          "block_public_acls",
          "block_public_policy",
          "ignore_public_acls",
          "restrict_public_buckets",
        ].forEach((setting) => expect(logs).toMatch(new RegExp(`${setting}\\s+= true`)));
        expect(logs).toContain('"aws:SecureTransport"');
        expect(logs).toContain("days = var.log_retention_days");
        // GovCloud is another AWS: nothing here is named the commercial way.
        expect(logs).not.toContain("arn:aws:");
        expect(logs).not.toContain("amazonaws.com.cn");
      }));

    // What it is all encrypted with: a key in KMS that is the account's own.
    // Each thing that keeps data names it in one argument, and left without
    // that argument the thing is still encrypted, with a key AWS holds, and
    // the deployment runs exactly as well. Terraform's tests hold what a
    // plan works out. This holds that the argument is in each file, and
    // that the one bucket which must not be under the key is not put there
    // by somebody making the files agree.
    it("encrypts what it keeps with a key of the account's own, and the load balancer's logs without", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const of = (name: string): string => contentOf(node, `deploy/terraform/aws/${name}`);
        const keys = of("keys.tf");
        const logs = of("logs.tf");
        const encryptionOf = (text: string, bucket: string): string =>
          new RegExp(
            `resource "aws_s3_bucket_server_side_encryption_configuration" "${bucket}" \\{\\n([^]*?)\\n\\}\\n`,
          ).exec(text)?.[1] ?? "";

        // New key material every year, which KMS does not do unless asked.
        expect(keys).toContain("enable_key_rotation = true");
        // A key is never deleted at once, and waits the least KMS allows
        // only for a deployment that was declared disposable.
        expect(keys).toContain("deletion_window_in_days = var.disposable ? 7 : 30");
        // AWS's own policy for a key, which this one is written to be less
        // than.
        expect(keys).not.toContain('"kms:*"');
        expect(of("database.tf")).toMatch(/kms_key_id\s+= local\.key_arn/);
        expect(of("cluster.tf")).toMatch(
          /encryption_config \{\n\s+provider \{\n\s+key_arn = local\.key_arn\n/,
        );
        expect(of("registry.tf")).toMatch(/encryption_type = "KMS"\n\s+kms_key\s+= local\.key_arn/);
        [...logs.matchAll(/resource "aws_cloudwatch_log_group" "\w+" \{\n([^]*?)\n\}\n/g)].forEach(
          ([, body]) => expect(body).toMatch(/kms_key_id\s+= local\.key_arn/),
        );
        expect(encryptionOf(of("door.tf"), "door_trust")).toMatch(
          /sse_algorithm\s+= "aws:kms"\n\s+kms_master_key_id = local\.key_arn/,
        );
        // A load balancer writes its logs only to a bucket encrypted with
        // keys S3 holds. Under the project's key, they stop.
        expect(encryptionOf(logs, "door_logs")).toContain('sse_algorithm = "AES256"');
        expect(encryptionOf(logs, "door_logs")).not.toContain("kms");
        // GovCloud is another AWS: nothing here is named the commercial way.
        expect(keys).not.toContain("arn:aws:");
        expect(keys).not.toContain("amazonaws.com.cn");
      }));

    // The database's password is nowhere a project's files can put it: not
    // made by Terraform, so not in its state, not in an output, and not in
    // a Secret somebody makes from one. It was in all three, and a line
    // that brought any of them back would pass every other test here.
    it("leaves the database's password to AWS, and hands it to nobody", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const of = (name: string): string => contentOf(node, `deploy/terraform/aws/${name}`);
        const database = of("database.tf");
        const versions = of("versions.tf");
        // What is in force, without what is only said about it.
        const inForce = (text: string): string =>
          text
            .split("\n")
            .filter((line) => !line.trim().startsWith("#"))
            .join("\n");

        // RDS makes it and keeps it, under the project's key.
        expect(database).toMatch(/manage_master_user_password\s+= true\n/);
        expect(database).toMatch(/master_user_secret_kms_key_id = local\.key_arn\n/);
        expect(inForce(database)).not.toMatch(/^\s*password(_wo)?\s*=/m);
        // Terraform makes no password, and has no provider that would.
        [
          "database.tf",
          "password.tf",
          "kubernetes.tf",
          "outputs.tf",
          "versions.tf",
          ".terraform.lock.hcl",
        ].forEach((name) => {
          expect(inForce(of(name)), name).not.toContain("random");
        });
        // Nothing it hands on holds one: no output is one to be kept from
        // sight, and the address the overlay is told has a user and no more.
        expect(inForce(of("outputs.tf"))).not.toContain("sensitive");
        expect(of("outputs.tf")).not.toContain('output "database_url"');
        expect(of("kubernetes.tf")).toMatch(
          /"postgres:\/\/\$\{aws_db_instance\.this\.username\}",\n\s+"@\$\{aws_db_instance\.this\.address\}:/,
        );
        // The pods read it from where AWS keeps it, as one service account,
        // and the overlay has no Secret for it and no line that makes one.
        expect(of("password.tf")).toContain(
          'addon_name   = "aws-secrets-store-csi-driver-provider"',
        );
        expect(of("password.tf")).toContain('password_service_account = "shop-database"');
        expect(contentOf(node, "deploy/kubernetes/aws/database.yaml")).toMatch(
          /kind: ServiceAccount\nmetadata:\n(?:\s*#.*\n)*\s+name: "shop-database"\n/,
        );
        expect(contentOf(node, "deploy/kubernetes/aws/kustomization.yaml")).not.toContain(
          "create secret",
        );
        // Somewhere to keep the state that is encrypted and not on one
        // person's disk, written out and not in force.
        expect(versions).toMatch(/#\s+backend "s3" \{\n(?:\s*#.*\n)*?\s*#\s+encrypt\s+= true\n/);
        expect(
          versions
            .split("\n")
            .filter((line) => !line.trim().startsWith("#"))
            .join("\n"),
        ).not.toContain("backend");
      }));
  });
});
