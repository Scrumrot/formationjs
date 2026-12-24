import { createApp, memoryRepositories } from "@generated/app/app";
import type { Api, Viewer } from "@generated/app/web/pages";
import { pages } from "@generated/app/web/pages";
import { resources } from "@generated/app/web/resource-map";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The pages of a resource with record rules: a topic is its members' to
 * change and its owner's to delete, and anybody signed in may read it. Each
 * button is held against the service itself: offered where the service does
 * what it asks, and left out where the service answers 403.
 */

afterEach(cleanup);

const SUBJECTS = ["ana", "ben", "cleo"] as const;

type Subject = (typeof SUBJECTS)[number];

/** One service, asked by three people: who is asking is in a header, as a token would be. */
const serving = () => {
  const app = createApp(memoryRepositories(), undefined, (header) =>
    Promise.resolve({
      kind: "identified",
      subject: header("x-subject") ?? "",
      issuer: "https://id.test",
      roles: ["member"],
    }),
  );

  return (subject: Subject): Api => ({
    url: "/api",
    fetch: async (url, init) =>
      app.request(String(url).replace(/^\/api/, ""), {
        ...init,
        headers: { ...Object.fromEntries(new Headers(init?.headers)), "x-subject": subject },
      }),
  });
};

const TOPICS: readonly Readonly<{ by: Subject; title: string; members: readonly string[] }>[] = [
  { by: "ana", title: "Both hers", members: ["ana"] },
  { by: "ben", title: "Shared", members: ["ben", "ana"] },
  { by: "ben", title: "His alone", members: ["ben"] },
  { by: "ana", title: "Made and left", members: ["ben"] },
];

const Topics = pages.find(({ path }) => path === "/topics")?.Page;

const seen = async (viewer: Viewer, api: Api): Promise<ReturnType<typeof userEvent.setup>> => {
  if (Topics === undefined) throw new Error("There is no page of topics.");

  render(<Topics api={api} viewer={viewer} />);
  await screen.findByRole("cell", { name: "Shared" });

  return userEvent.setup();
};

const offered = (title: string): readonly string[] =>
  within(screen.getByRole("cell", { name: title }).closest("tr") ?? document.body)
    .getAllByRole("button")
    .map((button) => button.textContent ?? "");

const stocked = async () => {
  const as = serving();
  const made = await TOPICS.reduce<Promise<readonly Readonly<{ id: string; title: string }>[]>>(
    async (before, { by, title, members }) => {
      const all = await before;
      const reply = await resources.topics
        .clientFor(as(by))
        .create({ title, members: [...members] });

      if (reply.kind !== "created") throw new Error(`The create was answered "${reply.kind}".`);

      return [...all, reply.record];
    },
    Promise.resolve([]),
  );

  return { as, made };
};

describe("the pages of a resource whose records say whose they are", () => {
  it.each(SUBJECTS)(
    "offer %s what the service would do, and nothing it would refuse",
    async (subject) => {
      const { as, made } = await stocked();

      await seen({ kind: "signed-in", subject, roles: ["member"] }, as(subject));

      const buttons = made.map(({ title }) => offered(title));
      const client = resources.topics.clientFor(as(subject));
      // Asked last, since a delete that is not refused is done.
      const answered = await made.reduce<Promise<readonly (readonly string[])[]>>(
        async (before, { id }) => {
          const all = await before;
          const revised = await client.revise(id, {});
          const removed = await client.remove(id);

          return [
            ...all,
            [
              "View",
              ...(revised.kind === "forbidden" ? [] : ["Edit"]),
              ...(removed.kind === "forbidden" ? [] : ["Remove"]),
            ],
          ];
        },
        Promise.resolve([]),
      );

      expect(buttons).toEqual(answered);
    },
  );

  it("offer Edit on the record in view by the same rule", async () => {
    const { as, made } = await stocked();
    const user = await seen({ kind: "signed-in", subject: "ana", roles: [] }, as("ana"));
    const openOn = async (title: string): Promise<HTMLElement> => {
      const id = made.find((topic) => topic.title === title)?.id ?? "";

      await user.click(screen.getByRole("button", { name: `View ${id}` }));

      return screen.findByRole("dialog");
    };
    const his = await openOn("His alone");

    expect(within(his).queryByRole("button", { name: /^Edit/ })).toBeNull();
    await user.click(within(his).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(await openOn("Shared")).getByRole("button", { name: /^Edit/ })).toBeTruthy();
  });

  // The page goes by the record as it was read, and says so nowhere.
  it("leave out Edit of a record that became the viewer's since, until the list is read again", async () => {
    const { as, made } = await stocked();
    const id = made.find(({ title }) => title === "His alone")?.id ?? "";
    const viewer: Viewer = { kind: "signed-in", subject: "ana", roles: [] };

    await seen(viewer, as("ana"));

    const added = await resources.topics
      .clientFor(as("ben"))
      .revise(id, { members: ["ben", "ana"] });

    expect(added.kind).toBe("revised");
    expect(offered("His alone")).toEqual(["View"]);
    // The service does not go by what the page read.
    expect((await resources.topics.clientFor(as("ana")).revise(id, {})).kind).toBe("revised");

    cleanup();
    await seen(viewer, as("ana"));
    expect(offered("His alone")).toEqual(["View", "Edit"]);
  });

  // A role the rule asks for and the viewer lacks is every record's answer.
  it("offer Remove on none to somebody who may remove nothing", async () => {
    const { as } = await stocked();

    await seen({ kind: "signed-in", subject: "ana", roles: [] }, as("ana"));
    expect(offered("Both hers")).toEqual(["View", "Edit"]);
  });

  // Hiding what somebody may do is the worse fault: they are told nothing.
  it("offer both where the app does not know the viewer's name", async () => {
    const { as } = await stocked();

    await seen({ kind: "signed-in", subject: "", roles: ["member"] }, as("ana"));
    TOPICS.forEach(({ title }) => expect(offered(title)).toEqual(["View", "Edit", "Remove"]));
  });
});
