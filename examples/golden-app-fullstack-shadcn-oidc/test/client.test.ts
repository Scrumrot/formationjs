import { expect, it, onTestFinished } from "vitest";

import { identityProvider } from "../dev/identity";
import { authentication, createApp, memoryRepositories } from "../src/app";
import { identifyFrom } from "../src/auth";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";
import { callerPath } from "../src/web/pages";

// A program signing in as itself, and the service it then calls. The
// provider is the one this project develops against, and what checks its token is
// `src/auth.ts`, told what a deployed service is told.
// Nothing in the service is written for a program: it is somebody with a name
// and roles, like anybody.

const NIGHTLY = { id: "nightly", secret: "development-only-nightly", roles: ["maintainer"] };

it.runIf(authentication !== undefined)(
  "takes a program's token as it takes a person's",
  async () => {
    const provider = await identityProvider({
      port: 0,
      audience: "this-api",
      roles: [],
      lifetime: 600,
      clients: [NIGHTLY],
    });
    const service = await listen(
      createApp(
        memoryRepositories(),
        undefined,
        identifyFrom({
          OIDC_ISSUER: provider.issuer,
          OIDC_AUDIENCE: "this-api",
          OIDC_JWKS_URL: provider.jwks,
        }),
        () => {},
      ),
      LOCAL,
    );
    const url = `http://127.0.0.1:${service.port}`;

    onTestFinished(async () => {
      await service.close();
      await provider.close();
    });

    const signedIn = await fetch(`${provider.issuer}/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: NIGHTLY.id,
        client_secret: NIGHTLY.secret,
      }),
    });
    const { access_token: token } = (await signedIn.json()) as Readonly<{ access_token: string }>;
    const whoami = async (sent: string): Promise<Response> =>
      fetch(`${url}${callerPath ?? ""}`, { headers: { authorization: `Bearer ${sent}` } });

    expect(await (await whoami(token)).json()).toMatchObject({
      kind: "identified",
      subject: "client:nightly",
      roles: ["maintainer"],
    });

    // And is checked as hard: the same token saying another thing is nobody's.
    const [header = "", claims = "", signature = ""] = token.split(".");
    const other = Buffer.from(
      Buffer.from(claims, "base64url").toString("utf8").replaceAll("nightly", "another"),
    ).toString("base64url");

    expect(await (await whoami(`${header}.${other}.${signature}`)).json()).toEqual({
      kind: "anonymous",
    });
  },
);
