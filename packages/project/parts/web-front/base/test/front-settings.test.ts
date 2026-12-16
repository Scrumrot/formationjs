import { describe, expect, it } from "vitest";

import { SENT_ON, sentOn } from "../src/front";
import { sentOnFrom, told, unsaid } from "../src/front-settings";

// What the process that serves the app reads from its settings
// (`src/front-settings.ts`), in a project that asks nobody who they are: there
// is nothing to tell the app, and nothing that says who is calling for the
// service to be sent. `front.test.ts` holds what is sent on to the list. This
// holds the list to the project.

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

/** Settings of every other way of asking who is calling, left in a shell or a file that is shared. */
const ANOTHER_WAYS = {
  OIDC_ISSUER: "https://sso.example.mil/realms/app",
  OIDC_CLIENT_ID: "depot-web",
  CLIENT_CERT_SUBJECT_HEADER: "X-Amzn-Mtls-Clientcert-Subject",
  CLIENT_CERT_ISSUER_HEADER: "X-Amzn-Mtls-Clientcert-Issuer",
  CLIENT_CERT_VERIFIED_HEADER: "ssl-client-verify",
};

describe("what the deployed app is told", () => {
  it("is nothing, where nobody signs in", () => {
    expect(told({})).toEqual({});
    expect(told(ANOTHER_WAYS)).toEqual({});
    expect(unsaid({})).toEqual([]);
  });
});

describe("which headers the service is sent, where it asks nobody who is calling", () => {
  it("is what says what a request's body is, and nothing that says who sent it", () => {
    expect(sentOnFrom({})).toEqual({ kind: "valid", names: SENT_ON });
    // Whatever else is set where it runs: this project's service reads no
    // token and no header of a proxy's, so none is sent to it.
    expect(sentOnFrom(ANOTHER_WAYS)).toEqual({ kind: "valid", names: SENT_ON });
  });

  it("leaves a token, a proxy's word and a cookie where they arrived", () => {
    expect(
      sentOn(
        [
          ...["Host", "app.test", "Authorization", "Bearer a-token"],
          ...["X-Amzn-Mtls-Clientcert-Subject", "CN=SOMEBODY.ELSE,OU=STAFF,C=US"],
          ...["X-Amzn-Mtls-Clientcert-Issuer", "CN=An Authority,C=US"],
          ...["ssl-client-verify", "SUCCESS", "Cookie", "session=1"],
          ...["Content-Type", "application/json"],
        ],
        FROM,
        sendsOn(ANOTHER_WAYS),
      ),
    ).toEqual([
      ...["Host", "service.internal:3000", "Content-Type", "application/json"],
      ...ITS_OWN,
    ]);
  });

  it("is also what the deployment adds, which is how a service that came to read a header is sent it", () => {
    expect(sendsOn({ API_FORWARD_HEADERS: "Authorization, Accept-Language" })).toEqual([
      ...SENT_ON,
      "authorization",
      "accept-language",
    ]);
  });
});
