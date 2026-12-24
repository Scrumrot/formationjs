import { expect, it, onTestFinished } from "vitest";

import { identityProvider } from "../dev/identity";
import { authentication, callerPath } from "../src/web/pages";

import { AUDIENCE, toldOf } from "./caller";
import { servedWith } from "./service";

// A program signing in as itself, and the service it then calls. The
// provider is the one this project develops against, and what checks its token is
// the real service, with `src/auth.rs`, told what a deployed one is told.
// Nothing in the service is written for a program: it is somebody with a name
// and roles, like anybody.

const NIGHTLY = { id: "nightly", secret: "development-only-nightly", roles: ["maintainer"] };

it.runIf(authentication !== undefined)(
  "takes a program's token as it takes a person's",
  async () => {
    const provider = await identityProvider({
      port: 0,
      audience: AUDIENCE,
      roles: [],
      lifetime: 600,
      clients: [NIGHTLY],
    });

    onTestFinished(() => provider.close());

    const { url } = await servedWith(toldOf(provider));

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
