import { CircleAlertIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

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

const TITLE = "@formationjs/example-golden-app-fullstack-shadcn-oidc";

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

/** The column everything is in: the bar, the names of the pages, and the page under them. */
const COLUMN = "mx-auto w-full max-w-6xl px-4 sm:px-6";

type SaidProps = Readonly<{
  /** Something to know, something that stands in the way, or something wrong. */
  kind: "info" | "warning" | "error";
  children: ReactNode;
}>;

/** One of each kind, so that a kind added above is given its mark here. */
const MARKS: Readonly<Record<SaidProps["kind"], ReactElement>> = {
  info: <InfoIcon />,
  warning: <TriangleAlertIcon />,
  error: <CircleAlertIcon />,
};

/** What the app says in place of a page. */
const Said = ({ kind, children }: SaidProps) => (
  <Alert variant={kind === "error" ? "destructive" : "default"}>
    {MARKS[kind]}
    <AlertDescription className="text-current">{children}</AlertDescription>
  </Alert>
);

/** What is said in place of a page, where the path the browser is at has none to draw. */
const noPage = (path: string, withheld: boolean): ReactElement =>
  pages.length === 0 ? (
    <Said kind="info">
      No resource of this project has a page yet. Add one to formation.config.json and run npm run
      sync.
    </Said>
  ) : withheld ? (
    // The page is there and this viewer is not shown it. Said as that, and
    // not as a page that does not exist: they may have been sent the address.
    <Said kind="warning">You are not permitted to see this page.</Said>
  ) : (
    <Said kind="info">There is no page at {path}.</Said>
  );

/** How much of the name beside it is left in view, so that a list that goes on is seen to. */
const BESIDE = 24;

/**
 * Keeps the name of the open page in view, in a list of them that is wider
 * than the screen: a page may be reached by a link in another one, or by the
 * browser's own Back, with its name off either end.
 *
 * Worked out and not left to `scrollIntoView`, which moves the page under the
 * list as well.
 */
const useOpenInView = (open: string): RefObject<HTMLDivElement | null> => {
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const shown = list.current?.getBoundingClientRect();
    const name = list.current?.querySelector('[data-state="active"]')?.getBoundingClientRect();

    if (list.current !== null && shown !== undefined && name !== undefined) {
      const [before, after] = [name.left - BESIDE - shown.left, name.right + BESIDE - shown.right];

      list.current.scrollLeft += before < 0 ? before : Math.max(after, 0);
    }
  }, [open]);

  return list;
};

type PageNamesProps = Readonly<{
  /** The pages this viewer is shown. */
  shown: readonly AppPage[];
  /** The path of the one that is open, or nothing where none of them is. */
  open: string;
}>;

/** The names of the pages, each a link to one. */
const PageNames = ({ shown, open }: PageNamesProps) => {
  const list = useOpenInView(open);

  return (
    <nav aria-label="Pages" className="border-b">
      {/* In the same column as the page under it, so the names line up
          with what they open: each has its own room inside, which the
          margin takes back. The list scrolls by itself where it is
          wider than the screen. */}
      <Tabs
        ref={list}
        value={open}
        // Moving along the names with the arrow keys opens none of them:
        // each is a page to load.
        activationMode="manual"
        className={`${COLUMN} overflow-x-auto`}
      >
        <TabsList className="-mx-2">
          {shown.map((page) => (
            // A link that is a tab: somewhere to go for whatever reads
            // `href`. What Radix gives a button is taken back, the kind
            // of button and the id of a panel this page does not have.
            <TabsTrigger
              key={page.path}
              value={page.path}
              asChild
              type={undefined}
              aria-controls={undefined}
              onKeyDown={(event) => {
                // A link is opened by Enter and a tab by the space bar too.
                if (event.key === " ") {
                  event.preventDefault();
                  go(page.path);
                }
              }}
            >
              <a {...linkTo(page.path)}>{page.title}</a>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </nav>
  );
};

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
        <main className={`${COLUMN} py-6`}>
          <p role="status" className="text-sm text-muted-foreground">
            {session.said ?? "Finding out who you are..."}
          </p>
        </main>
      );
    case "signed-out":
      return (
        <main className={`${COLUMN} py-6`}>
          <Said kind={session.said === undefined ? "info" : "warning"}>
            <p>{session.said ?? "Sign in to go on."}</p>
            <Button size="sm" className="mt-2" onClick={session.signIn}>
              Sign in
            </Button>
          </Said>
        </main>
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
          {/* A record's page is under its list's name. No value where the viewer
              has no such page, which is none of them. */}
          <PageNames
            shown={shown}
            open={asked.kind !== "nothing" && shown.includes(asked.page) ? asked.page.path : ""}
          />
          <main className={`${COLUMN} py-6`}>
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
          </main>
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
    // The colours are `styles.css`'s, light or dark, and none is named here.
    <div className="min-h-svh">
      <header className="border-b">
        <div
          className={`${COLUMN} flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 py-2 sm:flex-nowrap`}
        >
          {/* On a phone who is signed in has a line of their own, under the rest. */}
          <span className="mr-auto min-w-0 truncate max-sm:flex-1 font-semibold tracking-tight">
            {TITLE}
          </span>
          {session.kind === "ready" && session.name !== undefined ? (
            // Whole, on as many lines as it takes. A certificate's subject is long, and
            // the end of it is what tells one person from another.
            <span className="min-w-0 text-sm wrap-anywhere text-muted-foreground max-sm:order-last max-sm:w-full sm:text-right">
              {session.name}
            </span>
          ) : null}
          {session.kind === "ready" && session.signOut !== undefined ? (
            <Button variant="outline" size="sm" onClick={session.signOut}>
              Sign out
            </Button>
          ) : null}
        </div>
      </header>
      {unanswered !== undefined ? (
        <main className={`${COLUMN} py-6`}>
          <Alert variant="destructive">
            <CircleAlertIcon />
            <AlertTitle>This app cannot sign anyone in</AlertTitle>
            <AlertDescription>
              <p>
                formation.config.json says the service asks who is calling (&quot;auth&quot;: &quot;
                {unanswered}&quot;), and src/web/session.ts signs nobody in. Every request would be
                refused. Make src/web/session.ts sign people in the way the service checks them.
              </p>
            </AlertDescription>
          </Alert>
        </main>
      ) : (
        body({ session, url, path })
      )}
    </div>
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
