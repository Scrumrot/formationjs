import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import {
  FRONT_ASKED,
  FRONT_PORT,
  frontAsked,
  frontNaming,
  frontTelling,
  secondOverlay,
} from "./rollout.mjs";

// Nearly everything in that module needs a cluster, and is tried by the
// journeys that run it. What is here is the part that reads a file and
// touches nothing: how a release of a second version is written into a
// project's overlay for a cluster of its own.
//
// It is tried here because a journey cannot show it refusing. There it only
// ever meets the overlay a template writes, and says yes. What it is for is
// the overlay that changed under it: one more image than it was told of, one
// fewer, a tag that is not the first version's. Each of those deployed
// something other than a second version of the project, and the journey
// then reported on whatever that was.
//
// The overlays it is asked about first are the committed examples', one of
// each layout a template writes, so that what is held is the files there
// are and not ones described beside the test.

const overlayOf = (example: string): string =>
  readFileSync(
    fileURLToPath(
      new URL(`../examples/${example}/deploy/kubernetes/local/kustomization.yaml`, import.meta.url),
    ),
    "utf8",
  );

/** How many times a text says something. */
const said = (text: string, words: string): number => text.split(words).length - 1;

/** What an overlay's images are, written as a template writes them. */
const overlayWith = (images: readonly (readonly [name: string, tag: string])[]): string =>
  [
    "apiVersion: kustomize.config.k8s.io/v1beta1",
    "kind: Kustomization",
    'namespace: "depot"',
    "resources:",
    "  - ../base",
    ...(images.length === 0 ? [] : ["images:"]),
    ...images.flatMap(([name, tag]) => [
      `  - name: "${name}"`,
      `    newName: "${name}"`,
      `    newTag: ${tag}`,
    ]),
    "",
  ].join("\n");

describe("secondOverlay", () => {
  // A project of one image, in each language: the image is named as the
  // project is on a cluster.
  it.each([
    ["golden-app", "formationjs-example-golden-app"],
    ["golden-app-fullstack", "formationjs-example-golden-app-fullstack"],
    ["golden-app-axum", "golden-app-axum"],
    // An app as well, and still one image: the service serves it.
    ["golden-app-axum-single", "golden-app-axum-single"],
  ])("changes the one tag of a project with one image: %s", (example, slug) => {
    const written = overlayOf(example);
    const second = secondOverlay(written, [slug]);

    expect(second.kind).toBe("written");
    expect(said(second.text, "newTag: second")).toBe(1);
    expect(said(second.text, "newTag: local")).toBe(0);
    // And nothing else: put back, it is the project's file to the character.
    expect(second.text.replace("newTag: second", "newTag: local")).toBe(written);
  });

  // The Rust whole app: the service's image, and one that serves the app.
  // This is the overlay the rule was first written against one tag for, and
  // refused.
  //
  // The last of them is named by more characters than a project's name
  // keeps on a cluster (`SLUG_LENGTH`, in packages/project), so its images
  // are named by the 43 it keeps.
  it.each([
    ["golden-app-axum-fullstack", "golden-app-axum-fullstack"],
    ["golden-app-axum-fullstack-oidc", "golden-app-axum-fullstack-oidc"],
    ["golden-app-axum-fullstack-client-certificate", "golden-app-axum-fullstack-client-certificat"],
  ])("changes both tags of a project whose app is an image of its own: %s", (example, slug) => {
    const written = overlayOf(example);
    const second = secondOverlay(written, [slug, `${slug}-web`]);

    expect(second.kind).toBe("written");
    expect(said(second.text, "newTag: second")).toBe(2);
    expect(said(second.text, "newTag: local")).toBe(0);
    expect(second.text.replaceAll("newTag: second", "newTag: local")).toBe(written);
  });

  // Told of one image where the overlay tags two: the second would be
  // deployed at a tag nobody built it under.
  it("refuses an overlay that tags an image it was not told of", () => {
    const second = secondOverlay(overlayOf("golden-app-axum-fullstack"), [
      "golden-app-axum-fullstack",
    ]);

    expect(second.kind).toBe("refused");
    expect(second.why).toContain("says it 2 times");
  });

  // Told of two where the overlay has one: the app's image is not something
  // this overlay deploys, so changing a tag is not a release of it.
  it("refuses an overlay that does not name an image it was told of", () => {
    const second = secondOverlay(overlayOf("golden-app-axum"), [
      "golden-app-axum",
      "golden-app-axum-web",
    ]);

    expect(second.kind).toBe("refused");
    expect(second.why).toContain("golden-app-axum-web (which it does not name)");
  });

  it("refuses an overlay that names no image at all", () => {
    const second = secondOverlay(overlayWith([]), ["depot"]);

    expect(second.kind).toBe("refused");
    expect(second.why).toContain("depot (which it does not name)");
  });

  it("refuses an overlay with nothing in it", () => {
    expect(secondOverlay("", ["depot"]).kind).toBe("refused");
  });

  // What was deployed first was not the first version, so what follows it
  // is not a second version over the first.
  it.each([
    ["the one image", [["depot", '"1.4.0"']], ["depot"], "depot (tagged 1.4.0)"],
    [
      "the app's image, beside a server's that is",
      [
        ["depot", "local"],
        ["depot-web", '"1.4.0"'],
      ],
      ["depot", "depot-web"],
      "depot-web (tagged 1.4.0)",
    ],
    [
      "the server's image, beside an app's that is",
      [
        ["depot", "latest"],
        ["depot-web", "local"],
      ],
      ["depot", "depot-web"],
      "depot (tagged latest)",
    ],
  ] as const)("refuses a tag that is not `local` on %s", (_, images, names, named) => {
    const second = secondOverlay(overlayWith(images), names);

    expect(second.kind).toBe("refused");
    expect(second.why).toContain(named);
  });

  // The count comes out right and the images are the wrong ones: two tags
  // are `local`, and one of them is on something else. Counting alone let
  // this through.
  it("refuses two `local` tags when one is on an image it was not told of", () => {
    const second = secondOverlay(
      overlayWith([
        ["depot", "local"],
        ["depot-worker", "local"],
      ]),
      ["depot", "depot-web"],
    );

    expect(second.kind).toBe("refused");
    expect(second.why).toContain("depot-web (which it does not name)");
  });

  it("refuses an image that is listed twice", () => {
    const second = secondOverlay(
      overlayWith([
        ["depot", "local"],
        ["depot", "local"],
      ]),
      ["depot"],
    );

    expect(second.kind).toBe("refused");
    expect(second.why).toContain("depot (tagged local and local)");
  });

  // Every image it was told of carries the tag, and a third does too: that
  // one would be moved to a tag nothing was built under.
  it("refuses a third image tagged `local` beside the two it was told of", () => {
    const second = secondOverlay(
      overlayWith([
        ["depot", "local"],
        ["depot-web", "local"],
        ["depot-worker", "local"],
      ]),
      ["depot", "depot-web"],
    );

    expect(second.kind).toBe("refused");
    expect(second.why).toContain("says it 3 times");
  });

  // The tag is right and is not written the way the change is made: read as
  // YAML it is `local`, and the text that is replaced is not there. Said,
  // and not deployed unchanged as if it were a second version.
  it("refuses a tag that is `local` written another way", () => {
    const second = secondOverlay(overlayWith([["depot", '"local"']]), ["depot"]);

    expect(second.kind).toBe("refused");
    expect(second.why).toContain("says it 0 times");
  });

  it("changes each tag where they are as a template writes them", () => {
    const second = secondOverlay(
      overlayWith([
        ["depot", "local"],
        ["depot-web", "local"],
      ]),
      ["depot", "depot-web"],
    );

    expect(second).toEqual({
      kind: "written",
      text: overlayWith([
        ["depot", "second"],
        ["depot-web", "second"],
      ]),
    });
  });
});

describe("FRONT_ASKED", () => {
  // It is handed to `node -e` inside a pair of double quotes, through two
  // shells, by the journey that runs commands as lines (clean-room.mjs). A
  // character a shell reads inside double quotes would be read there, and
  // the program that reached the pod would be another one.
  it("holds nothing a shell reads inside double quotes", () => {
    expect(FRONT_ASKED).not.toMatch(/["$\\`\n]/);
  });

  it("asks what serves the app on the port it listens on when told nothing", () => {
    expect(FRONT_ASKED).toContain(`'http://127.0.0.1:${FRONT_PORT}'`);
    expect(FRONT_PORT).toBe(8080);
  });
});

describe("frontAsked", () => {
  // What a project that asks who is calling answers a list with is 401 to
  // nobody, so the journey of one sends the list's request as somebody. The
  // program is still handed through two shells inside double quotes.
  const somebody = { "x-client-subject": "CN=ME", "x-client-issuer": "CN=MY AUTHORITY" };
  /** The requests the program makes, run with a fetch that only writes them down. */
  const requests = async (
    program: string,
  ): Promise<readonly Readonly<{ url: string; headers: unknown }>[]> => {
    const made: { url: string; headers: unknown }[] = [];

    runInNewContext(program, {
      fetch: (url: string, options?: Readonly<{ headers?: unknown }>) => {
        made.push({ url, headers: options?.headers });

        return Promise.reject(new Error("asked, and that is all this looks at"));
      },
      console: { log: () => undefined },
    });
    await Promise.resolve();

    return made;
  };

  it("is the program a project that asks nobody is asked with, to the letter, when it is given no headers", () => {
    expect(frontAsked()).toBe(FRONT_ASKED);
    expect(frontAsked({})).toBe(FRONT_ASKED);
  });

  it("sends the headers with the request for the list, and asks for the page with none", async () => {
    const [page, list] = await requests(frontAsked(somebody));

    expect(page).toEqual({ url: `http://127.0.0.1:${FRONT_PORT}/`, headers: undefined });
    // `runInNewContext` makes the object in a realm of its own, so it is
    // compared as what it holds.
    expect(list?.url).toBe(`http://127.0.0.1:${FRONT_PORT}/api/tasks`);
    expect({ ...(list?.headers as object) }).toEqual(somebody);
  });

  it("holds nothing a shell reads inside double quotes, with a subject, an issuer or a token in it", () => {
    expect(frontAsked(somebody)).not.toMatch(/["$\\`\n]/);
    expect(frontAsked({ authorization: "Bearer aGVhZGVy.Ym9keQ.c2lnbmF0dXJl-_" })).not.toMatch(
      /["$\\`\n]/,
    );
  });

  // A quote would end the string the value is written in, and what came
  // after it would be the program's. Whoever calls this is told, and
  // nothing is run.
  it.each([
    ["a single quote", { "x-client-subject": "CN=O'Brien" }],
    ["a double quote", { "x-client-subject": 'CN="ME"' }],
    ["a dollar sign", { "x-client-subject": "CN=$HOME" }],
    ["a backslash", { "x-client-subject": "CN=ME\\" }],
    ["a backtick", { "x-client-subject": "CN=`id`" }],
    ["a line's end", { "x-client-subject": "CN=ME\nx: y" }],
    ["a name that is not one", { "x-client'subject": "CN=ME" }],
    ["nothing at all", { "x-client-subject": "" }],
  ])("refuses a header with %s in it", (_what, headers) => {
    expect(() => frontAsked(headers)).toThrow(/cannot be written into what is run inside a pod/);
  });
});

describe("frontTelling", () => {
  /** What the program prints, run against a page. */
  const printed = (name: string, html: string): Promise<string> =>
    new Promise((resolve) => {
      runInNewContext(frontTelling(name), {
        fetch: () => Promise.resolve({ text: () => Promise.resolve(html) }),
        console: { log: resolve },
      });
    });
  // As both programs that serve an app write it: one line of the page each.
  const page = [
    "<!doctype html>",
    '<meta name="csp-nonce" content="bm9uY2U=" />',
    '<meta name="oidc-issuer" content="https://sso.example.test/realms/journey" />',
    '<meta name="oidc-client-id" content="the-app" />',
    '<div id="root"></div>',
  ].join("\n");

  it("prints what the page is told under a name, and not what it is told under the next", async () => {
    expect(await printed("oidc-issuer", page)).toBe("https://sso.example.test/realms/journey");
    expect(await printed("oidc-client-id", page)).toBe("the-app");
  });

  // A pod that started without its settings serves a page that says
  // nothing, and that has to read as a word and not as an empty line.
  it("prints that the page is told nothing under a name it does not hold", async () => {
    expect(await printed("oidc-scope", page)).toBe("untold");
    expect(await printed("oidc-issuer", "<!doctype html>")).toBe("untold");
  });

  it("holds nothing a shell reads inside double quotes", () => {
    expect(frontTelling("oidc-issuer")).not.toMatch(/["$\\`\n]/);
  });

  it.each(["oidc issuer", "oidc'issuer", "Oidc-Issuer", ".*", ""])(
    "refuses to look for %j, which is not a plain name",
    (name) => {
      expect(() => frontTelling(name)).toThrow(/is not a name that can be looked for/);
    },
  );
});

describe("frontNaming", () => {
  // The program is run in a pod, by the Node of the app's image, against
  // what serves the app there. Here it is run as it is written, against a
  // stand-in for `fetch` that answers from a list of what is at each address:
  // the program is one line of text that no type checker or linter reads, and
  // the first place a slip in it would otherwise show is a cluster.
  type Served = Readonly<Record<string, readonly [status: number, text: string]>>;

  const at = `http://127.0.0.1:${FRONT_PORT}`;
  const page = (scripts: readonly string[]): string =>
    `<!doctype html><html><head>${scripts.join("")}</head><body><div id="root"></div></body></html>`;

  /** What the program prints, asked of an app that serves these. */
  const printed = (field: string, served: Served): Promise<readonly string[]> =>
    new Promise((resolve) => {
      runInNewContext(frontNaming(field), {
        URL,
        // Whatever is not served is a 404, as from the real one.
        fetch: (asked: string | URL) => {
          const [status, text] = served[String(asked)] ?? [404, "Not found"];

          return Promise.resolve({ status, text: () => Promise.resolve(text) });
        },
        // It prints once, at its end.
        console: { log: (...said: readonly unknown[]) => resolve(said.map(String)) },
      });
    });

  it("holds nothing a shell reads inside double quotes", () => {
    expect(frontNaming("reviewer")).not.toMatch(/["$\\`\n]/);
  });

  it("says a field is named when a script of the page holds it", async () => {
    // The page as the app's build writes it: one script, by a path from the root.
    expect(
      await printed("reviewer", {
        [`${at}/`]: [
          200,
          page(['<script type="module" crossorigin src="/assets/index-Iel5Z1L_.js"></script>']),
        ],
        [`${at}/assets/index-Iel5Z1L_.js`]: [200, "const a={title:1,reviewer:void 0};"],
      }),
    ).toEqual(["named"]);
  });

  it("says it is not named when no script of the page holds it, whatever the page itself says", async () => {
    expect(
      await printed("reviewer", {
        [`${at}/`]: [
          200,
          page([
            '<meta name="reviewer">',
            '<script type="module" src="/assets/index-DGXqEFQs.js"></script>',
          ]),
        ],
        [`${at}/assets/index-DGXqEFQs.js`]: [200, "const a={title:1};"],
      }),
    ).toEqual(["unnamed"]);
  });

  it("asks for every script the page names, the ones it loads ahead as well", async () => {
    expect(
      await printed("reviewer", {
        [`${at}/`]: [
          200,
          page([
            '<script type="module" src="/assets/index-1.js"></script>',
            '<link rel="modulepreload" href="/assets/forms-2.js">',
            '<link rel="stylesheet" href="/assets/index-3.css">',
          ]),
        ],
        [`${at}/assets/index-1.js`]: [200, "import './forms-2.js';"],
        [`${at}/assets/forms-2.js`]: [200, "const a={reviewer:void 0};"],
      }),
    ).toEqual(["named"]);
  });

  it("finds a script named by a path beside the page", async () => {
    expect(
      await printed("reviewer", {
        [`${at}/`]: [200, page(['<script type="module" src="./assets/index-1.js"></script>'])],
        [`${at}/assets/index-1.js`]: [200, "const a={reviewer:void 0};"],
      }),
    ).toEqual(["named"]);
  });

  // Neither answer, so that whoever asked reports a question that was not
  // answered and not a version that is the wrong one.
  it("says so where the page names no script", async () => {
    expect(await printed("reviewer", { [`${at}/`]: [200, page([])] })).toEqual([
      "the page names no script",
    ]);
  });

  it("says which script was not sent, and does not call the field unnamed", async () => {
    expect(
      await printed("reviewer", {
        [`${at}/`]: [200, page(['<script type="module" src="/assets/index-1.js"></script>'])],
      }),
    ).toEqual(['src="/assets/index-1.js answered 404']);
  });
});
