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
import type { Api, AppPage, Navigation } from "./pages";
import { authentication, pages } from "./pages";
import { go, linkTo, usePath } from "./router";
import type { Session } from "./session";
import { SIGNS_IN, useSession } from "./session";

// The app around the pages: its bar, its navigation, and what is drawn in
// place of a page when there is none to draw. This file is the project's own.
//
// The pages themselves are not listed here. `./pages` is generated from
// formation.config.json and holds one for every resource, with who each is
// shown to, so a resource that is added turns up in the navigation without
// this file changing. Change this file for how the app looks and is laid out.

const TITLE = "@formationjs/example-golden-app-fullstack-client-certificate";

type Ready = Extract<Session, { kind: "ready" }>;

/**
 * How a page changes page: this app's own router, handed to every page.
 * Nothing generated imports `./router`, so replacing that file with a router
 * of your choosing means changing this line and no page.
 */
const NAVIGATION: Navigation = { go, linkTo };

/**
 * What a path asks for: one of the pages, one record of a page that has a
 * page for one, or nothing this app has.
 */
type Asked =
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
      ? { kind: "nothing" }
      : { kind: "record", page: owner, record: owner.record, id };
};

type ShownProps = Readonly<{
  asked: Exclude<Asked, { kind: "nothing" }>;
  session: Ready;
  url: string;
}>;

/** One page, handed how to reach the service, who is looking, and how to go elsewhere. */
const Shown = ({ asked, session, url }: ShownProps) => {
  // The same object until one of the two changes: a page takes a new one as a
  // reason to load again.
  const api = useMemo<Api>(() => ({ url, fetch: session.fetch }), [url, session.fetch]);

  return asked.kind === "page" ? (
    <asked.page.Page api={api} viewer={session.viewer} navigation={NAVIGATION} />
  ) : (
    <asked.record.Page api={api} viewer={session.viewer} navigation={NAVIGATION} id={asked.id} />
  );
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
      // The root is the first page this viewer has, so the app opens on
      // something and not on a greeting.
      const asked: Asked =
        path === "/" && shown[0] !== undefined ? { kind: "page", page: shown[0] } : askedAt(path);
      // A list and one of its records are shown by rules of their own: who
      // may list is not always who may read one.
      const permitted =
        (asked.kind === "page" && asked.page.shownTo(session.viewer)) ||
        (asked.kind === "record" && asked.record.shownTo(session.viewer));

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
              {/* A record's page is under its list's name. `false` where the
                  viewer has no such tab, which is the one value Tabs takes
                  for "none of these". */}
              <Tabs
                value={
                  asked.kind !== "nothing" && shown.includes(asked.page) ? asked.page.path : false
                }
                variant="scrollable"
                scrollButtons="auto"
              >
                {shown.map((page) => (
                  <Tab
                    key={page.path}
                    value={page.path}
                    label={page.title}
                    component="a"
                    {...linkTo(page.path)}
                  />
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
              // list. A list is where its page is whatever path led to it
              // (the root leads to the first), and a record is at its own.
              <Shown
                key={asked.kind === "page" ? asked.page.path : path}
                asked={asked}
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
          {/* On a phone who is signed in has a line of their own, under the rest. */}
          <Toolbar
            disableGutters
            sx={{ columnGap: 2, flexWrap: { xs: "wrap", sm: "nowrap" }, py: { xs: 1, sm: 0 } }}
          >
            <Typography
              variant="h6"
              component="div"
              sx={{ flex: { xs: "1 1 0", sm: "1 1 auto" }, minWidth: 0, overflowWrap: "anywhere" }}
            >
              {TITLE}
            </Typography>
            {session.kind === "ready" && session.name !== undefined ? (
              // Whole, on as many lines as it takes. A certificate's subject is
              // long, and the end of it is what tells one person from another.
              // Left on one line it has made the page twice as wide as a phone.
              <Typography
                variant="body2"
                sx={{
                  minWidth: 0,
                  overflowWrap: "anywhere",
                  order: { xs: 1, sm: 0 },
                  width: { xs: "100%", sm: "auto" },
                }}
              >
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
