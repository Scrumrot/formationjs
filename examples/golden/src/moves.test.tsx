import { createApp, memoryRepositories } from "@generated/app/app";
import type { Api, Viewer } from "@generated/app/web/pages";
import { pages } from "@generated/app/web/pages";
import { resources } from "@generated/app/web/resource-map";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

/**
 * The form of a resource whose state has moves: a proposal is a draft, then
 * proposed, then accepted or withdrawn (`schemas/proposal.json`). The form
 * offers every word of the field, as it does for any closed set, and the
 * service is what refuses a change that is not a move. What is held here is
 * what a person is then told: one sentence, and nothing saved. It is asked of
 * the service itself, so the 409 is the one its routes answer.
 */

afterEach(cleanup);

const VIEWER: Viewer = { kind: "signed-in", subject: "ana", roles: ["member", "moderator"] };

/** The service, asked as one person who holds every role its rules name. */
const serving = (): Api => {
  const app = createApp(memoryRepositories(), undefined, () =>
    Promise.resolve({
      kind: "identified",
      subject: "ana",
      issuer: "https://id.test",
      roles: ["member", "moderator"],
    }),
  );

  return {
    url: "/api",
    fetch: async (url, init) => app.request(String(url).replace(/^\/api/, ""), init),
  };
};

const Proposals = pages.find(({ path }) => path === "/proposals")?.Page;

/** Picks from a select as a person does: opened by its name, then the option by its own. */
const choose = async (
  user: ReturnType<typeof userEvent.setup>,
  label: RegExp,
  option: string,
): Promise<void> => {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: option }));
};

describe("the form of a resource whose state has moves", () => {
  it("says that a change of state is not a move when the service refuses it, and saves nothing", async () => {
    if (Proposals === undefined) throw new Error("There is no page of proposals.");

    const api = serving();
    const client = resources.proposals.clientFor(api);
    const made = await client.create({ title: "A longer lunch", status: "draft" });

    if (made.kind !== "created") throw new Error(`The create was answered "${made.kind}".`);

    const { id } = made.record;
    const user = userEvent.setup();

    render(<Proposals api={api} viewer={VIEWER} />);
    await screen.findByRole("cell", { name: "A longer lunch" });
    await user.click(screen.getByRole("button", { name: `Edit ${id}` }));
    await screen.findByRole("dialog", { name: "Edit proposal" });

    // From a draft, which only "proposed" follows.
    await choose(user, /Status/, "Accepted");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "That proposal cannot go from the state it is in to the one asked for, so nothing was saved.",
    );
    expect(await client.read(id)).toMatchObject({ kind: "found", record: { status: "draft" } });
    // The form is still open, holding what was asked for.
    expect(screen.getByRole("dialog", { name: "Edit proposal" })).toBeTruthy();

    // And a move that is one is saved, as any change is.
    await choose(user, /Status/, "Proposed");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await client.read(id)).toMatchObject({ kind: "found", record: { status: "proposed" } });
  });

  it("is told the words that may follow by the client, which the page does not yet draw", async () => {
    const client = resources.proposals.clientFor(serving());
    const made = await client.create({ title: "A longer lunch", status: "draft" });

    if (made.kind !== "created") throw new Error(`The create was answered "${made.kind}".`);

    expect(await client.revise(made.record.id, { status: "accepted" })).toEqual({
      kind: "not_a_move",
      field: "status",
      from: "draft",
      moves: ["proposed"],
    });
  });
});
