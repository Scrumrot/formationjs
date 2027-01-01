import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  BY_TAG,
  answerOf,
  challengeOf,
  faultsOf,
  imagesInDockerfile,
  imagesInYaml,
  imagesUnder,
  questionsOf,
  referenceOf,
  tokenAddress,
} from "./check-base-images.mjs";

// `pnpm check:images` asks a registry, once a week, whether the images the
// templates are pinned to are still the ones their tags name. What it asks
// about and what it makes of the answer are decided by functions that touch
// nothing, and they are held here, where no registry is needed.
//
// Two things are held besides, with no network, on every run of the tests:
// that every image the templates name is pinned or is one that is meant not
// to be, and that a tag has one digest wherever it is written. The weekly
// run would say both, a week late and only on main. A template that gains an
// image by tag alone should fail the pull request that adds it.

type Image = Readonly<{
  kind: "pinned" | "floating" | "untagged" | "unread";
  where: string;
  text: string;
  name?: string;
  tag?: string;
  digest?: string;
}>;

const A = `sha256:${"a".repeat(64)}`;
const B = `sha256:${"b".repeat(64)}`;

const folders = ["templates", "parts"].map((folder) =>
  fileURLToPath(new URL(`../packages/project/${folder}`, import.meta.url)),
);
const root = fileURLToPath(new URL("../", import.meta.url));
const named = imagesUnder(folders, root) as readonly Image[];

const unique = <T>(list: readonly T[]): readonly T[] =>
  list.filter((entry, index) => list.indexOf(entry) === index);

describe("an image's name, taken apart", () => {
  it("reads a tag and a digest as pinned, on Docker Hub where no registry is said", () => {
    expect(referenceOf(`node:26-slim@${A}`)).toEqual({
      kind: "pinned",
      text: `node:26-slim@${A}`,
      name: "node",
      tag: "26-slim",
      digest: A,
      registry: "registry-1.docker.io",
      repository: "library/node",
    });
  });

  it("asks Docker Hub for a name of two parts as it is, and for its own names in full", () => {
    expect(referenceOf("rancher/k3s:v1.34.1-k3s1")).toMatchObject({
      kind: "floating",
      registry: "registry-1.docker.io",
      repository: "rancher/k3s",
    });
    expect(referenceOf("docker.io/library/debian:stable-slim")).toMatchObject({
      registry: "registry-1.docker.io",
      repository: "library/debian",
    });
    expect(referenceOf("docker.io/debian:stable-slim")).toMatchObject({
      repository: "library/debian",
    });
  });

  // A registry's port has a colon too, and is not a tag.
  it("takes a first part with a dot or a port for a registry", () => {
    expect(referenceOf(`registry.example.com/hardened/node:26@${A}`)).toMatchObject({
      kind: "pinned",
      name: "registry.example.com/hardened/node",
      tag: "26",
      registry: "registry.example.com",
      repository: "hardened/node",
    });
    expect(referenceOf("localhost:5000/node:26")).toMatchObject({
      kind: "floating",
      name: "localhost:5000/node",
      tag: "26",
      registry: "localhost:5000",
      repository: "node",
    });
    expect(referenceOf("localhost:5000/node")).toMatchObject({ kind: "untagged" });
  });

  it("has nothing to move an image with no tag to", () => {
    expect(referenceOf(`node@${A}`)).toMatchObject({ kind: "untagged", name: "node" });
    expect(referenceOf("node")).toMatchObject({ kind: "untagged" });
  });

  it.each([
    "node:${NODE_VERSION}-slim",
    "${NODE_IMAGE}",
    "node:26-slim@sha256:abc",
    `node:26-slim@${A}@${B}`,
    "Node:26",
    "node:26 slim",
    "",
  ])("does not take %j for a name", (text) => {
    expect(referenceOf(text)).toEqual({ kind: "unread", text });
  });
});

describe("the images a Dockerfile fetches", () => {
  it("reads each stage's through the arguments declared above the first, once each", () => {
    expect(
      imagesInDockerfile(
        [
          `ARG NODE_IMAGE=node:26-slim@${A}`,
          `ARG RUNTIME_IMAGE=debian:stable-slim@${B}`,
          "FROM ${NODE_IMAGE} AS build",
          "FROM ${NODE_IMAGE} AS dependencies",
          "FROM $RUNTIME_IMAGE",
          "COPY --from=build /app/dist ./dist",
          "COPY --from=0 /app/package.json ./",
        ].join("\n"),
      ),
    ).toEqual([`node:26-slim@${A}`, `debian:stable-slim@${B}`]);
  });

  // What the templates did, and the reason they no longer do: the image is
  // whatever the two lines come to, and a digest on the second would have
  // made the first say nothing.
  it("reads an image made of another argument as what it comes to", () => {
    expect(
      imagesInDockerfile(
        [
          "ARG NODE_VERSION=26",
          "ARG NODE_IMAGE=node:${NODE_VERSION}-slim",
          "FROM ${NODE_IMAGE}",
        ].join("\r\n"),
      ),
    ).toEqual(["node:26-slim"]);
  });

  it("reads an image said outright, for a platform, and what a stage copies out of another image", () => {
    expect(
      imagesInDockerfile(
        [
          "FROM --platform=linux/amd64 rust:1-slim AS build",
          "FROM scratch",
          "COPY --from=build /app/target/release/app /app",
          "COPY --from=busybox:1.37 /bin/busybox /bin/busybox",
          "# COPY --from=alpine:3 /etc/passwd /etc/passwd",
        ].join("\n"),
      ),
    ).toEqual(["rust:1-slim", "busybox:1.37"]);
  });

  it("leaves an argument with nothing to fall back on as it is written, to be reported", () => {
    const [image, other] = imagesInDockerfile(
      ["ARG BASE", "FROM ${BASE}", "FROM ${OTHER:-debian:stable-slim}"].join("\n"),
    );

    expect(referenceOf(image ?? "")).toEqual({ kind: "unread", text: "${BASE}" });
    expect(other).toBe("debian:stable-slim");
  });

  // An argument declared inside a stage is that stage's, and no `FROM` sees it.
  it("does not read a stage's own argument into a FROM", () => {
    expect(
      imagesInDockerfile(
        ["FROM node:26 AS build", "ARG BASE=debian:13", "FROM ${BASE}"].join("\n"),
      ),
    ).toEqual(["node:26", "${BASE}"]);
  });
});

describe("the images a YAML file names", () => {
  it("reads a compose file's as what it is when nothing is set, and leaves the project's own out", () => {
    expect(
      imagesInYaml(
        [
          "services:",
          "  db:",
          "    image: ${POSTGRES_IMAGE:-postgres:18}",
          "  api:",
          "    build: .",
          '    image: "{{slug}}"',
          "  cache:",
          "    image: ${CACHE_IMAGE}",
        ].join("\n"),
      ),
    ).toEqual(["postgres:18", "${CACHE_IMAGE}"]);
  });

  it("reads a manifest's and a workflow's, quoted or not, and not a job that is called image", () => {
    expect(
      imagesInYaml(
        [
          "      containers:",
          "        - image: postgres:18 # the Debian one",
          '          name: "postgres"',
          "        - name: other",
          `          image: 'busybox:1.37@${A}'`,
          "  # image: alpine:3",
          "  image:",
          "    runs-on: ubuntu-latest",
          "    services:",
          "      postgres:",
          "        image: postgres:18",
        ].join("\r\n"),
      ),
    ).toEqual(["postgres:18", `busybox:1.37@${A}`]);
  });
});

describe("what is asked of a registry", () => {
  const images: readonly Image[] = [
    { where: "a/Dockerfile", ...referenceOf(`node:26-slim@${A}`) },
    { where: "b/Dockerfile", ...referenceOf(`node:26-slim@${A}`) },
    { where: "b/Dockerfile", ...referenceOf("busybox:1.37") },
    { where: "b/compose.yaml", ...referenceOf("postgres:18") },
    { where: "c/Dockerfile", ...referenceOf("${BASE}") },
    { where: "c/Dockerfile", ...referenceOf(`debian@${B}`) },
  ];

  it("asks once for each tag, and not about one that is meant to be named by tag", () => {
    expect(questionsOf(images, { "postgres:18": "a reason" })).toEqual([
      {
        name: "node",
        tag: "26-slim",
        registry: "registry-1.docker.io",
        repository: "library/node",
      },
      {
        name: "busybox",
        tag: "1.37",
        registry: "registry-1.docker.io",
        repository: "library/busybox",
      },
    ]);
  });

  it("finds nothing wrong where every digest is the one its tag names", () => {
    expect(
      faultsOf(
        images.slice(0, 2),
        { "node:26-slim": { kind: "current", digest: A } },
        { "postgres:18": "a reason" },
      ),
    ).toEqual([]);
  });

  it("names each place a digest is stale, with the tag and the digest to put", () => {
    expect(
      faultsOf(images.slice(0, 2), { "node:26-slim": { kind: "current", digest: B } }),
    ).toEqual([
      `  a/Dockerfile: node:26-slim is pinned to ${A}, and the tag now names another image. Put node:26-slim@${B}`,
      `  b/Dockerfile: node:26-slim is pinned to ${A}, and the tag now names another image. Put node:26-slim@${B}`,
    ]);
  });

  it("fails an image named by tag alone, with the digest to put, unless it is meant to be", () => {
    const answers = {
      "busybox:1.37": { kind: "current", digest: B },
      "postgres:18": { kind: "current", digest: B },
    };

    expect(faultsOf(images.slice(2, 4), answers, { "postgres:18": "a reason" })).toEqual([
      `  b/Dockerfile: busybox:1.37 is named by its tag alone. Put busybox:1.37@${B}`,
    ]);
    // And with nothing meant to be, both.
    expect(faultsOf(images.slice(2, 4), answers, {})).toHaveLength(2);
  });

  // Not being told is not the same as the tag not having moved.
  it("fails where the registry did not answer, or was never asked", () => {
    expect(
      faultsOf(images.slice(0, 1), {
        "node:26-slim": { kind: "unanswered", why: "it answered 503" },
      }),
    ).toEqual([
      "  a/Dockerfile: node:26-slim: its registry did not say what the tag names (it answered 503)",
    ]);
    expect(faultsOf(images.slice(0, 1), {})).toEqual([
      "  a/Dockerfile: node:26-slim: its registry did not say what the tag names (it was not asked)",
    ]);
  });

  it("fails a name it cannot read and an image with no tag", () => {
    expect(faultsOf(images.slice(4), {})).toEqual([
      '  c/Dockerfile: "${BASE}" is not an image\'s name that this can read',
      `  c/Dockerfile: debian@${B} has no tag, so nothing says which image it is meant to be or what to move it to`,
    ]);
  });
});

describe("a registry's answers", () => {
  it("reads where a token is asked for from what a 401 says", () => {
    const challenge = challengeOf(
      'Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:library/node:pull"',
    );

    expect(challenge).toEqual({
      realm: "https://auth.docker.io/token",
      service: "registry.docker.io",
      scope: "repository:library/node:pull",
    });
    expect(tokenAddress(challenge ?? { realm: "" })).toBe(
      "https://auth.docker.io/token?service=registry.docker.io&scope=repository%3Alibrary%2Fnode%3Apull",
    );
    // A registry that says only where is asked there and for nothing more.
    expect(tokenAddress({ realm: "https://registry.example.com/token" })).toBe(
      "https://registry.example.com/token",
    );
  });

  it.each([null, "", 'Basic realm="registry"', 'Bearer service="registry.docker.io"'])(
    "has nowhere to ask for one when the 401 says %j",
    (header) => {
      expect(challengeOf(header)).toBeUndefined();
    },
  );

  it("takes a digest only from an answer that held one", () => {
    expect(answerOf(200, A)).toEqual({ kind: "current", digest: A });
    expect(answerOf(404, null)).toEqual({ kind: "unanswered", why: "it answered 404" });
    expect(answerOf(200, null)).toEqual({ kind: "unanswered", why: "it answered with no digest" });
    expect(answerOf(200, "sha256:abc")).toEqual({
      kind: "unanswered",
      why: "it answered with no digest",
    });
  });
});

describe("the templates as they are", () => {
  it("names every image it is built on by a tag and a digest", () => {
    const built = named.filter((image) => image.where.endsWith("Dockerfile"));

    // Five files: the Node service's, the Rust service's, the Java
    // service's, the one image of the Rust project that serves its own app,
    // and the image that serves the app of the one that does not.
    expect(unique(built.map((image) => image.where))).toHaveLength(5);
    expect(built.filter((image) => image.kind !== "pinned")).toEqual([]);
  });

  it("names nothing by tag alone but what is meant to be, each with why", () => {
    expect(
      named
        .filter((image) => image.kind !== "pinned")
        .filter((image) => !(image.kind === "floating" && `${image.name}:${image.tag}` in BY_TAG))
        .map((image) => `${image.where}: ${image.text}`),
    ).toEqual([]);
    // And nothing is still excused that no template names any more.
    expect(
      Object.keys(BY_TAG).filter(
        (tagged) => !named.some((image) => `${image.name}:${image.tag}` === tagged),
      ),
    ).toEqual([]);
    Object.values(BY_TAG).forEach((why) => expect(why.length).toBeGreaterThan(40));
  });

  // Two digests for one tag is two images where a reader was told of one:
  // the Rust projects build their app on the Node line the Node projects run.
  it("pins a tag to one digest, wherever it is written", () => {
    const digests = named
      .filter((image) => image.kind === "pinned")
      .reduce<Readonly<Record<string, readonly string[]>>>(
        (soFar, image) => ({
          ...soFar,
          [`${image.name}:${image.tag}`]: unique([
            ...(soFar[`${image.name}:${image.tag}`] ?? []),
            image.digest ?? "",
          ]),
        }),
        {},
      );

    expect([...Object.keys(digests)].sort()).toEqual([
      "amazoncorretto:17-al2023-headless",
      "amazoncorretto:17-al2023-jdk",
      "debian:stable-slim",
      "node:26-slim",
      "rust:1-slim",
    ]);
    Object.values(digests).forEach((each) => expect(each).toHaveLength(1));
  });

  it("asks a registry about the five images they are built on, and about nothing else", () => {
    expect(
      [...questionsOf(named).map((question) => `${question.name}:${question.tag}`)].sort(),
    ).toEqual([
      "amazoncorretto:17-al2023-headless",
      "amazoncorretto:17-al2023-jdk",
      "debian:stable-slim",
      "node:26-slim",
      "rust:1-slim",
    ]);
  });
});
