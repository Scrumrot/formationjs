import { Alert, Box, Link, Stack, Typography } from "@mui/material";
import type { ReactElement } from "react";

import type { Navigation } from "../pages";
import { Cord, CordItem } from "./Cord";
import type { WaitingQuestion } from "./timeline";
import type { WaitingState } from "./useWaiting";
import { asked, countWaiting } from "./words";

// What is waiting for the viewer, the longest wait first, each a way to the
// thread it was asked in.
//
// Formation gap: no list can be drawn as anything but a table.

export type QuestionListCardsProps = Readonly<{
  state: WaitingState;
  navigation: Navigation;
  /** The thread that is open beside this, where one is. */
  current?: string | undefined;
}>;

type RowProps = Pick<QuestionListCardsProps, "navigation" | "current"> &
  Readonly<{ waiting: WaitingQuestion; now: number }>;

const Row = ({ waiting: { question, subject, kind }, now, navigation, current }: RowProps) => (
  <CordItem pull={kind} top={5}>
    <Link
      {...navigation.linkTo(`/threads/${question.threadId}`)}
      {...(question.threadId === current ? { "aria-current": "page" as const } : {})}
      color="inherit"
      underline="hover"
      sx={{
        display: "block",
        fontWeight: 600,
        overflowWrap: "anywhere",
        "&[aria-current]": { color: "primary.main" },
      }}
    >
      {question.title}
    </Link>
    <Typography variant="body2" sx={{ color: "text.secondary", overflowWrap: "anywhere" }}>
      {asked(question, now)} in {subject}.
      {kind === "no-form" ? " This app has no form for it yet." : ""}
    </Typography>
  </CordItem>
);

const body = ({ state, navigation, current }: QuestionListCardsProps): ReactElement => {
  // The page's own heading by itself, and a thread's neighbour beside one.
  const level = current === undefined ? "h1" : "h2";

  switch (state.kind) {
    case "loading":
      return (
        <Typography role="status" sx={{ color: "text.secondary" }}>
          Looking for what is waiting...
        </Typography>
      );
    case "failed":
      return <Alert severity="error">{state.problem}</Alert>;
    case "loaded":
      return (
        <>
          <Typography
            variant={current === undefined ? "h5" : "subtitle1"}
            component={level}
            aria-live="polite"
          >
            {countWaiting(state.waiting.length)}
          </Typography>
          {state.problem !== undefined ? <Alert severity="warning">{state.problem}</Alert> : null}
          {state.waiting.length > 0 ? (
            <Cord label="What is waiting">
              {state.waiting.map((waiting) => (
                <Row
                  key={waiting.question.id}
                  waiting={waiting}
                  now={state.currentAt}
                  navigation={navigation}
                  current={current}
                />
              ))}
            </Cord>
          ) : (
            <Box sx={{ color: "text.secondary" }}>
              When an agent needs an answer, its question turns up here.
            </Box>
          )}
        </>
      );
  }
};

export const QuestionListCards = (props: QuestionListCardsProps) => (
  <Stack spacing={3}>{body(props)}</Stack>
);
