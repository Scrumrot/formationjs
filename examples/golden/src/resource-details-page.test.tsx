import type { OrderBody, OrderClient, OrderWire } from "@generated/resources/orders";
import {
  createMemoryOrderRepository,
  createOrderClient,
  createOrderRoutes,
} from "@generated/resources/orders";
import { OrderDetailsPage } from "@generated/resources/orders/OrderDetailsPage";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The page for one record, with what it is made of: the client it asks, the
 * routes that answer, and the component the record is drawn in, all generated
 * by one run of `formation resource --list page`.
 *
 * It is the page an address leads to, so what is tried here is what an
 * address can do to it: lead to a record, lead to nothing, change under it,
 * and be answered late. The page is handed its key as text, as whatever
 * routes an app would hand it one, and no router is in this file because none
 * is in the page.
 *
 * Like the suites beside it this runs once for every target stack, and names
 * no state library and no UI kit.
 */

afterEach(cleanup);

/** What stands between the client and the routes, and may answer in their place. */
type Between = (
  url: string,
  init: RequestInit | undefined,
  routes: (url: string, init?: RequestInit) => Promise<Response>,
) => Promise<Response>;

const straight: Between = (url, init, routes) => routes(url, init);

/** The generated routes over an in-memory repository, and the generated client calling them. */
const serving = (between: Between = straight): OrderClient => {
  const app = new Hono().route("/orders", createOrderRoutes(createMemoryOrderRepository()));
  const routes = async (url: string, init?: RequestInit): Promise<Response> =>
    app.request(url, init);

  return createOrderClient({ url: "/orders", fetch: (url, init) => between(url, init, routes) });
};

const orderFor = (name: string): OrderBody => ({
  customer: { name, email: `${name.split(" ")[0]?.toLowerCase() ?? "someone"}@example.com` },
  currency: "EUR",
  priority: 3,
  placedAt: "2026-03-04T05:06:00.000Z",
  deliverBy: "2026-03-10",
  express: false,
  discount: 5,
  lines: [{ sku: "ABC-1", quantity: 2, giftWrap: false }],
});

const stored = async (client: OrderClient, name: string): Promise<OrderWire> => {
  const reply = await client.create(orderFor(name));

  if (reply.kind !== "created") throw new Error(`The create was answered with "${reply.kind}".`);

  return reply.record;
};

/** A key no record has, of the shape a key has. */
const NOBODYS = "00000000-0000-4000-8000-000000000000";

const isRead = (init: RequestInit | undefined): boolean => (init?.method ?? "GET") === "GET";

const pause = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

describe("a page for one record", () => {
  it("says it is waiting, then draws the record it was handed the key of", async () => {
    const client = serving();
    const order = await stored(client, "Ada Lovelace");

    render(<OrderDetailsPage client={client} id={order.id} />);

    expect(screen.getByRole("status").textContent).toBe("Loading order...");
    expect(await screen.findByText("Ada Lovelace")).toBeDefined();
    // Nothing is still waiting, and nothing went wrong.
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Order");
  });

  it("asks for that one record, and for nothing else", async () => {
    const asked = vi.fn();
    const client = serving((url, init, routes) => {
      asked(init?.method ?? "GET", url);

      return routes(url, init);
    });
    const order = await stored(client, "Ada Lovelace");

    asked.mockClear();
    render(<OrderDetailsPage client={client} id={order.id} />);
    await screen.findByText("Ada Lovelace");

    expect(asked.mock.calls).toEqual([["GET", `/orders/${order.id}`]]);
  });

  it("says there is none where the address leads to no record, and draws none", async () => {
    render(<OrderDetailsPage client={serving()} id={NOBODYS} />);

    expect((await screen.findByRole("alert")).textContent).toContain("There is no order here.");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says so for a key no record could have, as for one no record has", async () => {
    render(<OrderDetailsPage client={serving()} id="not a key at all" />);

    expect((await screen.findByRole("alert")).textContent).toContain("There is no order here.");
  });

  it("says the server could not be reached, and asks again when told to", async () => {
    // The first time the record is asked for the server is not there, and
    // every time after it is.
    const down = vi.fn(() => false).mockReturnValueOnce(true);
    const client = serving((url, init, routes) =>
      isRead(init) && down() ? Promise.reject(new TypeError("Failed to fetch")) : routes(url, init),
    );
    const order = await stored(client, "Ada Lovelace");

    render(<OrderDetailsPage client={client} id={order.id} />);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "The server could not be reached.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Load again" }));

    expect(await screen.findByText("Ada Lovelace")).toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("draws the record its key now names, when the address changes under it", async () => {
    const client = serving();
    const ada = await stored(client, "Ada Lovelace");
    const grace = await stored(client, "Grace Hopper");
    const drawn = render(<OrderDetailsPage client={client} id={ada.id} />);

    await screen.findByText("Ada Lovelace");
    drawn.rerender(<OrderDetailsPage client={client} id={grace.id} />);

    // Not the last record under the new key, even for a moment: it says it
    // is waiting.
    expect(screen.queryByText("Ada Lovelace")).toBeNull();
    expect(screen.getByRole("status")).toBeDefined();
    expect(await screen.findByText("Grace Hopper")).toBeDefined();
  });

  it("does not draw an answer that arrives after the address has moved on", async () => {
    // The first record asked for is answered late: after the second, which is
    // asked for a moment later, has been answered and drawn.
    const kept = vi.fn(() => 0).mockReturnValueOnce(60);
    const client = serving(async (url, init, routes) => {
      const answer = await routes(url, init);

      await pause(isRead(init) ? kept() : 0);

      return answer;
    });
    const ada = await stored(client, "Ada Lovelace");
    const grace = await stored(client, "Grace Hopper");
    const drawn = render(<OrderDetailsPage client={client} id={ada.id} />);

    drawn.rerender(<OrderDetailsPage client={client} id={grace.id} />);
    await screen.findByText("Grace Hopper");
    // Both asked for, and the late answer given every chance to arrive and be
    // drawn over the record in view.
    await waitFor(() => expect(kept).toHaveBeenCalledTimes(2));
    await pause(120);

    expect(screen.queryByText("Ada Lovelace")).toBeNull();
    expect(screen.getByText("Grace Hopper")).toBeDefined();
  });

  it("has a link back to the list where it is handed one, which a click follows", async () => {
    const client = serving();
    const order = await stored(client, "Ada Lovelace");
    const followed = vi.fn((event: Readonly<{ preventDefault: () => void }>) =>
      event.preventDefault(),
    );

    render(
      <OrderDetailsPage
        client={client}
        id={order.id}
        back={{ href: "/orders", onClick: followed }}
      />,
    );

    const back = screen.getByRole("link", { name: "Orders" });

    // Somewhere to go for whatever reads `href`, and a click handed to
    // whoever routes the app.
    expect(back.getAttribute("href")).toBe("/orders");

    fireEvent.click(back);

    expect(followed).toHaveBeenCalledOnce();
  });

  it("has no link where it is handed none", async () => {
    const client = serving();
    const order = await stored(client, "Ada Lovelace");

    render(<OrderDetailsPage client={client} id={order.id} />);
    await screen.findByText("Ada Lovelace");

    expect(screen.queryByRole("link")).toBeNull();
  });
});
