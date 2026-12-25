import {
  Alert,
  AlertTitle,
  AppBar,
  Box,
  Button,
  Container,
  Tab,
  Tabs,
  Toolbar,
  Typography,
} from "@mui/material";
import { useMemo } from "react";
import type { ReactElement } from "react";

import { API_URL } from "./api";
import { InboxPage } from "./inbox/InboxPage";
import type { Api, AppPage, Navigation } from "./pages";
import { authentication, pages } from "./pages";
import { RecordsPage } from "./RecordsPage";
import { go, linkTo, usePath } from "./router";
import type { Session } from "./session";
import { SIGNS_IN, useSession } from "./session";

// The app around the pages: its bar, its navigation, and what is drawn in
// place of a page when there is none to draw. This file is the project's own.
//
// The generated pages are not listed here. `./pages` is generated from
// formation.config.json and holds one for every resource, with who each is
// shown to, so a resource that is added turns up under Records without this
// file changing. Three things are this app's own: it opens on what is waiting
// for the viewer (`./inbox/InboxPage`), a thread is drawn there and not by its
// generated page, and the navigation has Inbox, Threads and Records in it and
// not a tab for each resource.

const TITLE = "Bellpull";

const INBOX = "/";

/** The one resource that is worked in and not only looked up. */
const THREADS = "/threads";

const RECORDS = "/records";

type Ready = Extract<Session, { kind: "ready" }>;

/**
 * How a page changes page: this app's own router, handed to every page.
 * Nothing generated imports `./router`, so replacing that file with a router
 * of your choosing means changing this line and no page.
 */
const NAVIGATION: Navigation = { go, linkTo };

/**
 * What a path asks for: one of the pages, one record of a page that has a
 * page for one, what is waiting, a thread, the list of the other pages, or
 * nothing this app has.
 */
type Asked =
  | Readonly<{ kind: "inbox"; page: AppPage }>
  | Readonly<{
      kind: "thread";
      page: AppPage;
      record: NonNullable<AppPage["record"]>;
      id: string;
    }>
  | Readonly<{ kind: "records" }>
  | Readonly<{ kind: "page"; page: AppPage }>
  | Readonly<{
      kind: "record";
      page: AppPage;
      record: NonNullable<AppPage["record"]>;
      /** The record's key, as text. */
      id: string;
    }>
  | Readonly<{ kind: "nothing" }>;

/**
 * A segment of a path as the text it stands for, or `undefined` for one that
 * stands for none ("%" and then not two hex digits, say). An address is
 * whatever somebody typed, so this is an answer and not an exception.
 */
const decoded = (segment: string): string | undefined => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
};

/**
 * What a path asks for. A page is at its own path, and one of its records is
 * one segment under it: `/tasks`, and `/tasks/42`. Anything deeper is
 * nothing here.
 */
const askedAt = (path: string): Asked => {
  const page = pages.find((candidate) => candidate.path === path);
  const owner = pages.find(
    (candidate) => candidate.record !== undefined && path.startsWith(`${candidate.path}/`),
  );
  const segment = owner === undefined ? "" : path.slice(owner.path.length + 1);
  const id = segment === "" || segment.includes("/") ? undefined : decoded(segment);

  return page !== undefined
    ? { kind: "page", page }
    : owner?.record === undefined || id === undefined
      ? { kind: path === RECORDS ? "records" : "nothing" }
      : {
          kind: owner.path === THREADS ? "thread" : "record",
          page: owner,
          record: owner.record,
          id,
        };
};

type ShownProps = Readonly<{
  asked: Exclude<Asked, { kind: "nothing" }>;
  /** The pages found under Records, of those this viewer is shown. */
  records: readonly AppPage[];
  session: Ready;
  url: string;
}>;

/** One page, handed how to reach the service, who is looking, and how to go elsewhere. */
const Shown = ({ asked, records, session, url }: ShownProps): ReactElement => {
  // The same object until one of the two changes: a page takes a new one as a
  // reason to load again.
  const api = useMemo<Api>(() => ({ url, fetch: session.fetch }), [url, session.fetch]);

  switch (asked.kind) {
    case "page":
      return <asked.page.Page api={api} viewer={session.viewer} navigation={NAVIGATION} />;
    case "record":
      return (
        <asked.record.Page
          api={api}
          viewer={session.viewer}
          navigation={NAVIGATION}
          id={asked.id}
        />
      );
    case "inbox":
    case "thread":
      return (
        <InboxPage
          api={api}
          thread={asked.kind === "thread" ? asked.id : undefined}
          viewer={session.viewer.kind === "signed-in" ? session.viewer.subject : undefined}
          navigation={NAVIGATION}
        />
      );
    case "records":
      return <RecordsPage pages={records} navigation={NAVIGATION} />;
  }
};

/** Whether this viewer is shown what a path asks for. A list and one of its records have a rule each. */
const permittedTo = (asked: Asked, session: Ready, records: readonly AppPage[]): boolean => {
  switch (asked.kind) {
    // What is waiting is in threads, so it is for whoever is shown those.
    case "inbox":
    case "page":
      return asked.page.shownTo(session.viewer);
    case "record":
    case "thread":
      return asked.record.shownTo(session.viewer);
    case "records":
      return records.length > 0;
    case "nothing":
      return false;
  }
};

/** The tab a path is under, or `false`, which is the one value Tabs takes for "none of these". */
const tabOf = (asked: Asked): string | false => {
  switch (asked.kind) {
    case "page":
    case "record":
      return asked.page.path === THREADS ? THREADS : RECORDS;
    case "inbox":
    case "thread":
      return INBOX;
    case "records":
      return RECORDS;
    case "nothing":
      return false;
  }
};

/** What is said in place of a page, where the path the browser is at has none to draw. */
const noPage = (path: string, withheld: boolean): ReactElement =>
  pages.length === 0 ? (
    <Alert severity="info">
      No resource of this project has a page yet. Add one to formation.config.json and run npm run
      sync.
    </Alert>
  ) : withheld ? (
    // The page is there and this viewer is not shown it. Said as that, and
    // not as a page that does not exist: they may have been sent the address.
    <Alert severity="warning">You are not permitted to see this page.</Alert>
  ) : (
    <Alert severity="info">There is no page at {path}.</Alert>
  );

type BodyProps = Readonly<{ session: Session; url: string; path: string }>;

/**
 * Everything under the bar, which is a different thing for each state the
 * session can be in. A `switch` with no default, so that a state added to
 * `Session` does not compile until it is given something to draw.
 */
const body = ({ session, url, path }: BodyProps): ReactElement => {
  switch (session.kind) {
    case "starting":
      return (
        <Container component="main" sx={{ py: 3 }}>
          <Typography role="status" sx={{ color: "text.secondary" }}>
            {session.said ?? "Finding out who you are..."}
          </Typography>
        </Container>
      );
    case "signed-out":
      return (
        <Container component="main" sx={{ py: 3 }}>
          <Alert
            severity={session.said === undefined ? "info" : "warning"}
            action={
              <Button color="inherit" size="small" onClick={session.signIn}>
                Sign in
              </Button>
            }
          >
            {session.said ?? "Sign in to go on."}
          </Alert>
        </Container>
      );
    case "ready": {
      const shown = pages.filter((page) => page.shownTo(session.viewer));
      const threads = pages.find((page) => page.path === THREADS);
      const asked: Asked =
        path === INBOX && threads !== undefined ? { kind: "inbox", page: threads } : askedAt(path);
      const records = shown.filter((page) => page.path !== THREADS);
      const permitted = permittedTo(asked, session, records);
      // Each only where it leads to something this viewer is shown.
      const tabs = [
        ...(records.length < shown.length
          ? [
              { path: INBOX, title: "Inbox" },
              { path: THREADS, title: "Threads" },
            ]
          : []),
        ...(records.length > 0 ? [{ path: RECORDS, title: "Records" }] : []),
      ];
      const tab = tabOf(asked);

      return (
        <>
          <Box
            component="nav"
            aria-label="Pages"
            sx={{ borderBottom: 1, borderColor: "divider", bgcolor: "background.paper" }}
          >
            {/* In the same column as the page under it, so the names line up
                with what they open. */}
            <Container>
              <Tabs
                value={tabs.some(({ path: at }) => at === tab) ? tab : false}
                variant="scrollable"
                scrollButtons="auto"
              >
                {tabs.map(({ path: at, title }) => (
                  <Tab key={at} value={at} label={title} component="a" {...linkTo(at)} />
                ))}
              </Tabs>
            </Container>
          </Box>
          <Container component="main" sx={{ py: 3 }}>
            {asked.kind === "nothing" || !permitted ? (
              // Something is there and this viewer is not shown it, or
              // nothing is.
              noPage(path, asked.kind !== "nothing")
            ) : (
              // Keyed by where it is, so that going from one page to another
              // starts the new one from nothing and not from the last one's
              // list. The inbox is one page whichever thread is open in it: the
              // list beside a thread stays as it is when another is opened.
              <Shown
                key={asked.kind === "inbox" || asked.kind === "thread" ? INBOX : path}
                asked={asked}
                records={records}
                session={session}
                url={url}
              />
            )}
          </Container>
        </>
      );
    }
  }
};

export type FrameProps = Readonly<{
  session: Session;
  /** Where the service is. Left out, where the build says: `/api`. */
  url?: string;
  /**
   * How the service asks who is calling, where it asks and this app has no
   * way to answer. Given, that is all that is drawn: see `App`.
   */
  unanswered?: string;
}>;

/**
 * The app, given its session. Apart from `App` so that a test can draw it as
 * anybody, against a service of its own.
 */
export const Frame = ({ session, url = API_URL, unanswered }: FrameProps) => {
  const path = usePath();

  return (
    // The theme's own background, light or dark, and no grey of this file's.
    // Two things were seen in a browser. A grey named outright stays light
    // when everything drawn on it has turned light too, and the page cannot
    // be read. And a shade off white under a light theme (`grey.50`) is
    // enough to put MUI's own blue, which every outlined and text button here
    // is written in, under what text is read at: 4.41 to 1 there, and 4.6 on
    // the white the theme has. A colour for the page belongs in the theme
    // (`background.default`), where what is drawn on it can be held to it.
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default" }}>
      <AppBar position="static">
        <Container>
          <Toolbar disableGutters>
            <Typography variant="h6" component="div" sx={{ flexGrow: 1 }}>
              {TITLE}
            </Typography>
            {session.kind === "ready" && session.name !== undefined ? (
              <Typography variant="body2" sx={{ mr: 2 }}>
                {session.name}
              </Typography>
            ) : null}
            {session.kind === "ready" && session.signOut !== undefined ? (
              <Button color="inherit" onClick={session.signOut}>
                Sign out
              </Button>
            ) : null}
          </Toolbar>
        </Container>
      </AppBar>
      {unanswered !== undefined ? (
        <Container component="main" sx={{ py: 3 }}>
          <Alert severity="error">
            <AlertTitle>This app cannot sign anyone in</AlertTitle>
            formation.config.json says the service asks who is calling (&quot;auth&quot;: &quot;
            {unanswered}&quot;), and src/web/session.ts signs nobody in. Every request would be
            refused. Make src/web/session.ts sign people in the way the service checks them.
          </Alert>
        </Container>
      ) : (
        body({ session, url, path })
      )}
    </Box>
  );
};

/** The prop, where there is something to say. Left out and not passed as undefined. */
const withUnanswered = (asked: string | undefined): Pick<FrameProps, "unanswered"> =>
  asked === undefined ? {} : { unanswered: asked };

/** The app, as `main.tsx` puts it on the page. */
export const App = () => {
  const session = useSession();

  // The service asks who is calling and this app has no way to say. Every
  // request would be answered 401, on every page, so it is said once, as what
  // it is: the project's two halves have come apart. Decided here and not in
  // `Frame`, which draws whatever session it is handed: this is about the
  // session this app would make for itself.
  return <Frame session={session} {...(SIGNS_IN ? {} : withUnanswered(authentication))} />;
};
