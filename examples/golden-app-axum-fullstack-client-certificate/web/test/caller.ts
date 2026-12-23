import type { Viewer } from "../src/web/pages";

// Who the tests of the app call the project's service as, and what the
// service has to be told to know them (`./service.ts` starts it with that).
//
// This project's service goes by a certificate
// (`"auth": "client-certificate"`, in formation.config.json): a proxy in
// front of it checks the caller's, and says whose it was and who issued it
// in two headers, which is all the service ever has of one (`src/auth.rs`).
// A test has no proxy and no certificate. So the service is started told
// which two headers to read and whose certificates count, as it is where it
// is deployed, and a test that is somebody writes those headers itself, the
// way the proxy would.
//
// The service does not start without the first of those settings, and says
// which it missed: a test that starts it with nothing fails with that
// sentence, and not with every request answered as nobody's.
//
// It is the one file here that is written for the way this project asks who
// is calling. Change `"auth"` in the config, and this is the file to change
// with it.

export type Caller = Readonly<{
  /** What the service is started with so that it can know them: settings, by name. */
  settings: Readonly<Record<string, string>>;
  /** Who the app is told is looking. */
  viewer: Viewer;
  /** Sends a request as them. */
  fetch: typeof fetch;
}>;

/** The header the service is told a certificate's subject is in. A test's own: no proxy writes it. */
export const SUBJECT_HEADER = "x-test-client-subject";

/** And the one its issuer is in. */
export const ISSUER_HEADER = "x-test-client-issuer";

/** Somebody for a test to be: a certificate's subject, made up, written as a proxy writes one. */
export const JANE = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";

/** The authority whose certificates sign people in here, made up like Jane. */
export const PEOPLE = "CN=TEST ID CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";

/**
 * What the service is started with to go by those two headers, with these
 * people holding these roles: each setting as `src/auth.rs` reads it.
 *
 * Told whose certificates count, as a deployed service is: what the tests
 * ask is the service behind the check, and not behind the arrangement
 * without one.
 */
export const toldOf = (
  roles: Readonly<Record<string, readonly string[]>>,
): Readonly<Record<string, string>> => ({
  CLIENT_CERT_SUBJECT_HEADER: SUBJECT_HEADER,
  CLIENT_CERT_ISSUER_HEADER: ISSUER_HEADER,
  CLIENT_CERT_ISSUERS: JSON.stringify([PEOPLE]),
  CLIENT_CERT_ROLES: JSON.stringify(roles),
});

/**
 * A request's headers as the proxy leaves them: whatever was sent under the
 * two names thrown away, and, for a certificate of Jane's, what the proxy
 * knows written in their place. Without one, nothing is.
 */
export const asTheProxy = (sent: HeadersInit | undefined, certified: boolean): Headers => {
  const headers = new Headers(sent);

  headers.delete(SUBJECT_HEADER);
  headers.delete(ISSUER_HEADER);

  if (certified) {
    headers.set(SUBJECT_HEADER, JANE);
    headers.set(ISSUER_HEADER, PEOPLE);
  }

  return headers;
};

/**
 * Jane, holding every role the project's rules name (`roles`), so that what
 * the tests of the app are about is the app and not who was let in: the
 * service told so, and each request sent with what the proxy would have
 * written of her certificate.
 */
export const caller = (roles: readonly string[]): Promise<Caller> =>
  Promise.resolve({
    settings: toldOf({ [JANE]: roles }),
    viewer: { kind: "signed-in", subject: JANE, roles },
    fetch: (input, init) => fetch(input, { ...init, headers: asTheProxy(init?.headers, true) }),
  });
