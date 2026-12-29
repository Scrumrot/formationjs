import { existsSync, readFileSync } from "node:fs";
import { Server } from "node:net";
import { networkInterfaces } from "node:os";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { clientsIn } from "../dev/clients";
import type { DevClient } from "../dev/clients";
import { identityProvider } from "../dev/identity";

// The provider this project develops against (`dev/identity.ts`): every way it
// gives out a token, and where it can be reached from. That the service takes a
// program's token as it takes a person's is held beside this, in
// `client.test.ts`.

const NIGHTLY: DevClient = {
  id: "nightly",
  secret: "development-only-nightly",
  roles: ["maintainer"],
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const started = async (clients?: readonly DevClient[]) => {
  const provider = await identityProvider({
    port: 0,
    audience: "this-api",
    roles: [],
    lifetime: 600,
    ...(clients === undefined ? {} : { clients }),
  });

  onTestFinished(() => provider.close());

  return provider;
};

const asked = (
  issuer: string,
  form: Readonly<Record<string, string>>,
  headers: Readonly<Record<string, string>> = {},
): Promise<Response> =>
  fetch(`${issuer}/token`, { method: "POST", headers, body: new URLSearchParams(form) });

const AS_NIGHTLY = {
  grant_type: "client_credentials",
  client_id: NIGHTLY.id,
  client_secret: NIGHTLY.secret,
};

const claimsOf = (token: string): Readonly<Record<string, unknown>> =>
  JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Readonly<
    Record<string, unknown>
  >;

describe("a program signing in to the development provider", () => {
  it("is refused where dev.env names no client, and is told of no such way", async () => {
    const { issuer } = await started();
    const answer = await asked(issuer, AS_NIGHTLY);

    expect(answer.status).toBe(400);
    expect(await answer.json()).toMatchObject({ error: "unsupported_grant_type" });
    expect(await (await fetch(`${issuer}/.well-known/openid-configuration`)).json()).toMatchObject({
      grant_types_supported: ["authorization_code"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  });

  it("is given a token that says it is a program's, with the roles dev.env says and no others", async () => {
    const { issuer } = await started([NIGHTLY]);
    const answer = await asked(issuer, {
      ...AS_NIGHTLY,
      // None of these is the request's to say.
      sub: "somebody",
      roles: "owner",
      role: "owner",
      scope: "openid owner",
      audience: "another-api",
    });

    expect(answer.status).toBe(200);
    // No ID token: nobody signed in. No cookie, so the page is not signed in by it.
    expect(answer.headers.get("set-cookie")).toBeNull();

    const given = (await answer.json()) as Readonly<{ access_token: string }>;

    expect(Object.keys(given).sort()).toEqual(["access_token", "expires_in", "token_type"]);
    expect(claimsOf(given.access_token)).toMatchObject({
      iss: issuer,
      sub: "client:nightly",
      gty: "client-credentials",
      aud: "this-api",
      azp: "nightly",
      resource_access: { "this-api": { roles: ["maintainer"] } },
    });
  });

  it.each([
    ["a secret that is wrong", { client_secret: "development-only-nightlY" }],
    ["an empty secret", { client_secret: "" }],
    ["a name dev.env does not have", { client_id: "web" }],
  ])("is refused %s, in the same words", async (_what, wrong) => {
    const { issuer } = await started([NIGHTLY]);
    const answer = await asked(issuer, { ...AS_NIGHTLY, ...wrong });

    expect(answer.status).toBe(401);
    expect(await answer.json()).toEqual({
      error: "invalid_client",
      error_description: "dev.env names no client with this client_id and client_secret.",
    });
  });

  it("is not a page in a browser: one is refused with the right secret, and could not read the answer", async () => {
    const { issuer } = await started([NIGHTLY]);
    const page = await asked(issuer, AS_NIGHTLY, { origin: "https://elsewhere.example" });

    expect(page.status).toBe(400);
    expect(await page.json()).toMatchObject({ error: "unauthorized_client" });
    expect(page.headers.get("access-control-allow-origin")).toBeNull();
    expect((await asked(issuer, AS_NIGHTLY)).headers.get("access-control-allow-origin")).toBeNull();
  });

  it.each(["client:nightly", " Client:nightly "])(
    "is nobody a person can sign in as: %j is refused at the page",
    async (sub) => {
      const { issuer } = await started([NIGHTLY]);
      const answer = await fetch(`${issuer}/authorize`, {
        method: "POST",
        redirect: "manual",
        body: new URLSearchParams({
          client_id: "web",
          redirect_uri: "http://localhost/",
          response_type: "code",
          code_challenge: "a-challenge",
          code_challenge_method: "S256",
          sub,
        }),
      });

      expect(answer.status).toBe(400);
      expect(answer.headers.get("location")).toBeNull();
    },
  );
});

describe("where the development provider is", () => {
  it("listens on this machine only, with clients or without", async () => {
    const listening = vi.spyOn(Server.prototype, "listen");
    const { issuer } = await started([NIGHTLY]);

    expect(listening.mock.calls.map(([port, host]) => [port, host])).toEqual([[0, "localhost"]]);

    // And asked at every address the machine has on a network, where it has one.
    const outside = Object.values(networkInterfaces())
      .flatMap((addresses) => addresses ?? [])
      .filter(({ family, internal }) => family === "IPv4" && !internal)
      .map(({ address }) => address);
    const reached = await Promise.all(
      outside.map((address) =>
        fetch(`http://${address}:${new URL(issuer).port}/jwks`, {
          signal: AbortSignal.timeout(5000),
        }).then(
          () => [address],
          () => [],
        ),
      ),
    );

    expect(reached.flat()).toEqual([]);
    expect((await fetch(`${issuer}/jwks`)).status).toBe(200);
  }, 20_000);

  it("goes by the number and not the name where it is told to, for its tokens as for its address", async () => {
    const listening = vi.spyOn(Server.prototype, "listen");
    const { issuer, jwks, close } = await identityProvider({
      host: "127.0.0.1",
      port: 0,
      audience: "this-api",
      roles: [],
      lifetime: 600,
    });

    onTestFinished(close);

    expect(listening.mock.calls.map(([port, host]) => [port, host])).toEqual([[0, "127.0.0.1"]]);
    expect(issuer).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(jwks).toBe(`${issuer}/jwks`);
    expect(await (await fetch(`${issuer}/.well-known/openid-configuration`)).json()).toMatchObject({
      issuer,
    });
  });

  it.each(["0.0.0.0", "::", "", "example.com"])(
    "is not started at %j, whatever a type says",
    async (host) => {
      const listening = vi.spyOn(Server.prototype, "listen");

      onTestFinished(() => listening.mockRestore());

      const started = identityProvider({
        host: host as "localhost",
        port: 0,
        audience: "this-api",
        roles: [],
        lifetime: 600,
      });

      // Where it did start, it is stopped before this says so.
      onTestFinished(() =>
        started.then(
          ({ close }) => close(),
          () => undefined,
        ),
      );
      await expect(started).rejects.toThrow("localhost or 127.0.0.1 and nowhere else");
      expect(listening).not.toHaveBeenCalled();
    },
  );

  it("is not started where OIDC_ISSUER names another provider", async () => {
    const listening = vi.spyOn(Server.prototype, "listen");

    vi.stubEnv("OIDC_ISSUER", "https://login.example.com/realms/ours");

    await expect(import("../dev/serve-identity")).rejects.toThrow(
      "OIDC_ISSUER names an identity provider",
    );
    expect(listening).not.toHaveBeenCalled();
  });
});

describe("the roles the development provider offers", () => {
  it("are all that a rule of formation.config.json names, who may make a move among them", async () => {
    // Beside this package's own manifest, or one folder up: see `serve-identity.ts`.
    const at = ["formation.config.json", "../formation.config.json"].find((path) =>
      existsSync(path),
    );
    // Without the mark some editors begin a file with, as the provider reads it.
    const { resources } = JSON.parse(
      readFileSync(at ?? "", "utf8").replace(/^\uFEFF/, ""),
    ) as Readonly<{
      resources: readonly Readonly<
        Record<"access" | "moves", Record<string, unknown> | undefined>
      >[];
    }>;
    const named = resources
      .flatMap(({ access, moves }) => [access, moves])
      .flatMap((rules) => Object.values(rules ?? {}))
      .flatMap((rule) => (Array.isArray(rule) ? rule.map(String) : []));
    const listening = vi.spyOn(Server.prototype, "listen");
    const saying = vi.spyOn(console, "log").mockImplementation(() => undefined);

    vi.stubEnv("OIDC_ISSUER", "");
    vi.stubEnv("IDENTITY_PORT", "0");
    vi.resetModules();
    await import("../dev/serve-identity");
    onTestFinished(() => {
      listening.mock.contexts.forEach((server) => (server as Server).close());
    });

    const issuer = /http:\/\/\S+/.exec(String(saying.mock.calls[0]?.[0]))?.[0] ?? "";
    const page = await fetch(
      `${issuer}/authorize?client_id=web&response_type=code&code_challenge=x&code_challenge_method=S256&redirect_uri=${encodeURIComponent("http://localhost/")}`,
    );
    const offered = [...(await page.text()).matchAll(/name="role" value="([^"]*)"/g)].map(
      ([, role]) => role,
    );

    expect(page.status).toBe(200);
    expect(offered.sort()).toEqual([...new Set(named)].sort());
  });
});

describe("the clients dev.env names", () => {
  it("are none until it names one", () => {
    expect(clientsIn("HOST=127.0.0.1\n")).toEqual([]);
    expect(clientsIn("DEV_CLIENTS=\n")).toEqual([]);
    expect(clientsIn(`# DEV_CLIENTS='${JSON.stringify([NIGHTLY])}'\n`)).toEqual([]);
    expect(clientsIn(`HOST=127.0.0.1\nDEV_CLIENTS='${JSON.stringify([NIGHTLY])}'\n`)).toEqual([
      NIGHTLY,
    ]);
  });

  it.each([
    ["not JSON", "nightly:hunter2", "is not JSON"],
    ["not a list", JSON.stringify(NIGHTLY), "is not a list"],
    ["a real secret", JSON.stringify([{ ...NIGHTLY, secret: "hunter2" }]), "begins with"],
    ["no roles", JSON.stringify([{ id: "a", secret: "development-only-hunter2" }]), '"roles"'],
    ["an odd name", JSON.stringify([{ ...NIGHTLY, id: "a b" }]), 'an "id"'],
    ["a word nothing reads", JSON.stringify([{ ...NIGHTLY, sub: "me" }]), "which nothing reads"],
    ["one name twice", JSON.stringify([NIGHTLY, NIGHTLY]), 'names "nightly" twice'],
  ])("are refused for %s, without repeating a secret", (_what, said, why) => {
    const reading = (): unknown => clientsIn(`DEV_CLIENTS='${said}'\n`);

    expect(reading).toThrow(why);
    expect(reading).not.toThrow(/hunter2/);
  });
});
