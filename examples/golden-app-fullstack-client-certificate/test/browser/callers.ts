import { roles } from "../../src/app";
import { at } from "./addresses";

// Who calls the project in this run, as far as the processes it starts have
// to be told. Here a proxy in front of the app says whose certificate a
// browser connected with, and on this machine there is neither. So the run
// starts something that stands where the proxy would (`proxy.ts`), as the
// development server does under `npm run dev`, and tells the service to
// believe the headers it writes, under the names `scripts/dev.mjs` uses.
//
// No browser here shows a certificate and nothing checks one. That is the
// proxy's work and no part of this project, whose part begins at the headers.

/** Something the run starts beside the service and the app, and the line it prints once it can be asked. */
export type Started = Readonly<{
  name: string;
  command: string;
  wait: Readonly<{ stdout: RegExp }>;
}>;

/** What `"auth"` in formation.config.json has to say for this run to be the one for it. */
export const WRITTEN_FOR: string | undefined = "client-certificate";

/** Whose certificate the browser is taken to have: made up, and as long as a real one's. */
export const SUBJECT = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";

/** And who issued it: the one authority the service is told to take a name from. */
const ISSUER = "CN=TEST ID CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";

const SUBJECT_HEADER = "x-browser-run-subject";
const ISSUER_HEADER = "x-browser-run-issuer";

/** Every header the proxy writes, and what it writes of that certificate. */
export const WRITTEN: Readonly<Record<string, string>> = {
  [SUBJECT_HEADER]: SUBJECT,
  [ISSUER_HEADER]: ISSUER,
};

/** Where the app is for a browser that shows its certificate, which is where the pages are opened. */
export const PAGES = at(8111);

/** And where it is for one that shows none. */
export const UNCERTIFIED = at(8112);

export const STARTED: readonly Started[] = [
  {
    name: "proxy",
    command: "node --import tsx test/browser/proxy.ts",
    wait: { stdout: /Standing in for the proxy/ },
  },
];

/** The two settings that name the headers: the service reads them, and what serves the app hands them on. */
const HEADERS: Readonly<Record<string, string>> = {
  CLIENT_CERT_SUBJECT_HEADER: SUBJECT_HEADER,
  CLIENT_CERT_ISSUER_HEADER: ISSUER_HEADER,
};

/** What the service is told, by the name of the setting. */
export const TOLD_SERVICE: Readonly<Record<string, string>> = {
  ...HEADERS,
  CLIENT_CERT_ISSUERS: JSON.stringify([ISSUER]),
  // Every role a rule of this project names, so that the run may do all that anybody may.
  CLIENT_CERT_ROLES: JSON.stringify({ [SUBJECT]: roles }),
};

/** What serves the app is told. */
export const TOLD_APP: Readonly<Record<string, string>> = HEADERS;
