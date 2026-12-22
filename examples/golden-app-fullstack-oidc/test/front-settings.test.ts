import { describe, expect, it } from "vitest";

import { SENT_ON, pageFor, policyFor, sentOn } from "../src/front";
import { sentOnFrom, speaksTo, told, unsaid, unusable } from "../src/front-settings";

// What the deployed app is told about signing in, by the process that serves
// it (`src/front-settings.ts`), and what that lets the page speak to.
// `sign-in.test.tsx` is the app acting on what it is told.
//
// And which of a request's headers the service behind it is sent, in a
// project that checks tokens: the token's, and no other that could say who
// is calling. `front.test.ts` holds what is sent on to the list. This holds
// the list to the project.

const SETTINGS = {
  OIDC_ISSUER: "https://sso.example.mil/realms/app",
  OIDC_CLIENT_ID: "depot-web",
  // The service's, in the same ConfigMap. None of the app's business.
  OIDC_AUDIENCE: "depot-api",
  OIDC_JWKS_URL: "https://sso.example.mil/realms/app/protocol/openid-connect/certs",
};

describe("what the deployed app is told", () => {
  it("is where to sign in and as what, and nothing else that was set", () => {
    expect(told(SETTINGS)).toEqual({
      "oidc-issuer": "https://sso.example.mil/realms/app",
      "oidc-client-id": "depot-web",
    });
  });

  it("includes what to ask for, where that is set", () => {
    expect(told({ ...SETTINGS, OIDC_SCOPE: "openid profile" })["oidc-scope"]).toBe(
      "openid profile",
    );
  });

  it("says nothing at all of a setting that is not set, so the app keeps what it was built with", () => {
    expect(told({ OIDC_ISSUER: "", OIDC_CLIENT_ID: undefined })).toEqual({});
  });

  it("reaches the page under the names the app reads", () => {
    const page = pageFor("<html><head></head></html>", "n", told(SETTINGS));

    expect(page).toContain(
      '<meta name="oidc-issuer" content="https://sso.example.mil/realms/app" />',
    );
    expect(page).toContain('<meta name="oidc-client-id" content="depot-web" />');
    expect(page).not.toContain("depot-api");
  });
});

describe("where the deployed app may send requests", () => {
  it("is the provider's origin, beside its own", () => {
    expect(speaksTo(SETTINGS)).toEqual(["https://sso.example.mil"]);
    expect(policyFor("n", speaksTo(SETTINGS))).toContain(
      "connect-src 'self' https://sso.example.mil;",
    );
  });

  it("is also whatever its deployment adds: a provider that takes a code somewhere else", () => {
    expect(
      speaksTo({ ...SETTINGS, WEB_CONNECT: "https://auth.example.mil https://files.example.mil" }),
    ).toEqual(["https://sso.example.mil", "https://auth.example.mil", "https://files.example.mil"]);
  });

  it("is nowhere else, where no provider is named or the name is not an address", () => {
    expect(speaksTo({})).toEqual([]);
    expect(speaksTo({ OIDC_ISSUER: "not an address" })).toEqual([]);
  });

  it("is told one provider with the service, whatever a file left around the setting", () => {
    const fromFile = { ...SETTINGS, OIDC_ISSUER: ` ${SETTINGS.OIDC_ISSUER}\r\n` };

    expect(told(fromFile)["oidc-issuer"]).toBe(SETTINGS.OIDC_ISSUER);
    expect(speaksTo({ ...fromFile, WEB_CONNECT: "\thttps://auth.example.mil\n" })).toEqual([
      "https://sso.example.mil",
      "https://auth.example.mil",
    ]);
    expect(told({ ...SETTINGS, OIDC_CLIENT_ID: " \n" })).not.toHaveProperty("oidc-client-id");
    expect(unsaid({ ...SETTINGS, OIDC_CLIENT_ID: " \n" })).toHaveLength(1);
  });
});

describe("what stops it before it serves anything", () => {
  it("is nothing, for a provider at an address and for none", () => {
    expect(unusable(SETTINGS)).toEqual([]);
    expect(unusable({})).toEqual([]);
    expect(unusable({ ...SETTINGS, OIDC_ISSUER: "http://localhost:9090/realms/dev\n" })).toEqual(
      [],
    );
  });

  it("is a provider that is not an address a browser goes to", () => {
    expect(unusable({ OIDC_ISSUER: "not an address" })).toEqual([
      expect.stringContaining('OIDC_ISSUER is "not an address". The app signs in there'),
    ]);
    // An address of a kind, with no origin: the page would be let speak to "null".
    expect(unusable({ OIDC_ISSUER: "urn:example:provider" })).toHaveLength(1);
    expect(unusable({ OIDC_ISSUER: "sso.example.mil/realms/app" })).toHaveLength(1);
    // And an address a browser goes to that a policy has no letters for.
    expect(unusable({ OIDC_ISSUER: "http://[::1]:9090/realms/dev" })).toHaveLength(1);
    expect(speaksTo({ OIDC_ISSUER: "http://[::1]:9090/realms/dev" })).toEqual([]);
  });

  it("is a provider with a name and a password in it, and the line does not repeat them", () => {
    const refused = unusable({ OIDC_ISSUER: "https://jane:hunter2@sso.example.mil/realms/app" });

    expect(refused).toEqual([expect.stringContaining("a name or a password in it, before an @")]);
    expect(refused.join(" ")).not.toContain("hunter2");
    expect(unusable({ OIDC_ISSUER: "https://jane@sso.example.mil" })).toHaveLength(1);
  });

  // What cannot be read cannot be asked whether it holds a password, and this
  // one does: the port is past what an address has.
  it("does not repeat a setting that is no address and has an @ in it", () => {
    const refused = unusable({
      OIDC_ISSUER: "https://admin:hunter2@sso.example.mil:99999/realms/app",
    });

    expect(refused).toEqual([expect.stringContaining("a name or a password in it, before an @")]);
    expect(refused.join(" ")).not.toContain("hunter2");
    expect(refused.join(" ")).not.toContain("sso.example.mil");
    // No @, nothing to keep back: it is shown, so that it can be put right.
    expect(unusable({ OIDC_ISSUER: "https://sso.example.mil:99999/realms/app" })).toEqual([
      expect.stringContaining("sso.example.mil:99999"),
    ]);
  });

  // A listed origin may begin `*.`; a provider is one place.
  it("is a provider at every host under a name, which the policy would then let the page speak to", () => {
    const settings = { OIDC_ISSUER: "https://*.example.mil/realms/app", OIDC_CLIENT_ID: "web" };

    expect(unusable(settings)).toEqual([
      expect.stringContaining("https://*.example.mil/realms/app"),
    ]);
    expect(speaksTo(settings)).toEqual([]);
  });

  it("is also what WEB_CONNECT lists that is not an origin, each said beside the provider's", () => {
    expect(
      unusable({
        OIDC_ISSUER: "urn:example:provider",
        WEB_CONNECT: "https://auth.example.mil/token",
      }),
    ).toHaveLength(2);
  });
});

describe("what is said when it starts", () => {
  it("is nothing, when it was told where to sign in and as what", () => {
    expect(unsaid(SETTINGS)).toEqual([]);
  });

  it("says that the app will sign nobody in at a provider over plain http that is not on this machine", () => {
    const elsewhere = { ...SETTINGS, OIDC_ISSUER: "http://sso.example.mil/realms/app" };

    expect(unsaid(elsewhere)).toEqual([expect.stringContaining("OIDC_ISSUER is over plain http")]);
    // Said, and not refused: the service may be told to take its tokens.
    expect(unusable(elsewhere)).toEqual([]);
    expect(unsaid({ ...SETTINGS, OIDC_ISSUER: "http://localhost:9090/realms/dev" })).toEqual([]);
    expect(unsaid({ ...SETTINGS, OIDC_ISSUER: "http://127.0.0.1:9090/realms/dev" })).toEqual([]);
  });

  it("names each setting it was not given, and what the app will do without it", () => {
    const said = unsaid({ OIDC_ISSUER: SETTINGS.OIDC_ISSUER });

    expect(said).toHaveLength(1);
    expect(said[0]).toContain("OIDC_CLIENT_ID is not set");
    expect(said[0]).toContain("VITE_OIDC_CLIENT_ID");
  });
});

describe("which headers the service is sent, where it checks tokens", () => {
  /** Where a request came from, for what is sent on to be written with. */
  const FROM = { to: "service.internal:3000", peer: "10.1.2.3", proto: "http" } as const;
  /** What the front writes itself, on every request it hands on from there. */
  const ITS_OWN = [
    ...["X-Forwarded-For", "10.1.2.3", "X-Forwarded-Host", "app.test"],
    ...["X-Forwarded-Proto", "http"],
  ];
  /** What the settings make the list of what is sent on, for settings that are not refused. */
  const sendsOn = (settings: Readonly<Record<string, string | undefined>>): readonly string[] => {
    const list = sentOnFrom(settings);

    return list.kind === "valid" ? list.names : [];
  };

  it("is what says what a request's body is, and the token: by what the project is, with nothing set", () => {
    expect(sentOnFrom({})).toEqual({ kind: "valid", names: [...SENT_ON, "authorization"] });
    expect(sentOnFrom(SETTINGS)).toEqual(sentOnFrom({}));
  });

  it("carries a token to the service, and no other word of who is calling", () => {
    expect(
      sentOn(
        [
          ...["Host", "app.test", "Authorization", "Bearer a-token"],
          ...["X-Amzn-Mtls-Clientcert-Subject", "CN=SOMEBODY.ELSE,OU=STAFF,C=US"],
          ...["X-Client-Subject", "CN=SOMEBODY.ELSE,OU=STAFF,C=US", "Cookie", "session=1"],
          ...["Content-Type", "application/json"],
        ],
        FROM,
        // Told the headers a proxy writes too, as a shell or a file shared
        // with another project might: this one's service reads none of them.
        sendsOn({
          ...SETTINGS,
          CLIENT_CERT_SUBJECT_HEADER: "X-Amzn-Mtls-Clientcert-Subject",
          CLIENT_CERT_ISSUER_HEADER: "X-Amzn-Mtls-Clientcert-Issuer",
        }),
      ),
    ).toEqual([
      ...["Host", "service.internal:3000", "Authorization", "Bearer a-token"],
      ...["Content-Type", "application/json"],
      ...ITS_OWN,
    ]);
  });

  it("carries two tokens as two lines, which the service takes for none", () => {
    expect(
      sentOn(
        [
          ...["Host", "app.test", "Authorization", "Bearer theirs"],
          ...["AUTHORIZATION", "Bearer mine"],
        ],
        FROM,
        sendsOn(SETTINGS),
      ),
    ).toEqual([
      ...["Host", "service.internal:3000", "Authorization", "Bearer theirs"],
      ...["AUTHORIZATION", "Bearer mine"],
      ...ITS_OWN,
    ]);
  });

  it("is also what the deployment adds, and is refused for a name that could never be sent on", () => {
    expect(sendsOn({ ...SETTINGS, API_FORWARD_HEADERS: "If-None-Match, authorization" })).toEqual([
      ...SENT_ON,
      "authorization",
      "if-none-match",
    ]);
    expect(sentOnFrom({ ...SETTINGS, API_FORWARD_HEADERS: "x-forwarded-proto" })).toEqual({
      kind: "invalid",
      problems: [
        'API_FORWARD_HEADERS names "x-forwarded-proto" as a header to hand on to the service. It is a header written here, over whatever arrived under its name, and is never sent on as it came.',
      ],
    });
  });
});
