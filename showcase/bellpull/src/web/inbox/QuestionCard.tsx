import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import { useEffect, useMemo, useRef } from "react";
import type { ReactElement } from "react";

import type { QuestionWire } from "../../resources/questions/client";
import type { Api } from "../pages";
import { kinds } from "./kinds";
import type { Answer, Kind } from "./kinds";
import { outcomeOf } from "./sending";
import type { QuestionState } from "./timeline";
import { called, standing } from "./words";

// One question: what is asked, where it stands, and under that the form to
// answer it or the answer it was given. The form and the answer are generated
// from the kind's schema. Everything around them is here.
//
// Formation gap: no generated view of a record with what points at it.

export type QuestionCardProps = Readonly<{
  api: Api;
  question: QuestionWire;
  state: QuestionState;
  viewer: string | undefined;
  /** When the thread was last current. */
  now: number;
  /** Whether this is the question whose form is open. */
  open: boolean;
  onOpen: () => void;
  onAnswered: (answer: Answer) => void;
}>;

type BodyProps = Omit<QuestionCardProps, "now">;

type QuestionAnswerFormProps = Pick<QuestionCardProps, "api" | "question" | "onAnswered"> &
  Readonly<{ kind: Kind }>;

/** The generated form for a kind of answer. Drawn with the question's id as its `key`. */
const QuestionAnswerForm = ({ api, kind, question, onAnswered }: QuestionAnswerFormProps) => {
  const client = useMemo(() => kind.clientFor(api), [kind, api]);

  useEffect(kind.reset, [kind]);

  return (
    <kind.Form
      given={{ threadId: question.threadId, questionId: question.id }}
      submitLabel={`Send to ${question.author}`}
      onSubmit={async (data) =>
        outcomeOf(await client.create(data), "A person can answer this.", onAnswered)
      }
    />
  );
};

/** An answer, as the kind's own generated details draw it. */
const given = (
  { question, viewer }: BodyProps,
  answer: Answer | undefined,
): ReactElement | null => {
  const kind = kinds.get(question.asks);

  return kind === undefined || answer === undefined ? null : (
    <Stack spacing={1}>
      <Typography variant="subtitle2" component="p">
        {called(answer.author, viewer)} answered
      </Typography>
      <kind.Details record={answer} />
    </Stack>
  );
};

/** What is under a question, for each thing it can be waiting for. */
const body = (props: BodyProps): ReactElement | null => {
  const { api, question, state, open, onOpen, onAnswered } = props;

  switch (state.kind) {
    case "waiting": {
      const kind = kinds.get(question.asks);

      return open && kind !== undefined ? (
        <QuestionAnswerForm
          key={question.id}
          api={api}
          kind={kind}
          question={question}
          onAnswered={onAnswered}
        />
      ) : (
        <Button variant="outlined" onClick={onOpen} sx={{ alignSelf: "flex-start" }}>
          Answer this one
        </Button>
      );
    }
    case "no-form":
      // The line that says where it stands has said it.
      return null;
    case "sent":
    case "picked-up":
      return given(props, state.answer);
  }
};

export const QuestionCard = ({ now, ...props }: QuestionCardProps) => {
  const { question, state, viewer, onAnswered } = props;
  const stands = useRef<HTMLParagraphElement>(null);
  const facts = question.facts ?? [];

  // The form goes as its answer arrives, and what had the focus goes with it.
  // Put on the line that says what happens next, which is then also read out.
  const answered = (answer: Answer): void => {
    onAnswered(answer);
    stands.current?.focus();
  };

  return (
    <Paper variant="outlined" component="article" sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Stack spacing={2}>
        <Stack spacing={0.5}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {called(question.author, viewer)} asked
          </Typography>
          <Typography variant="h6" component="h2" sx={{ overflowWrap: "anywhere" }}>
            {question.title}
          </Typography>
          <Typography
            ref={stands}
            tabIndex={-1}
            // Read out when an answer is read, and not each time a wait is a
            // minute longer.
            aria-live={state.kind === "waiting" || state.kind === "no-form" ? "off" : "polite"}
            variant="body2"
            sx={{ fontWeight: 600 }}
          >
            {standing(question, state, now)}
          </Typography>
        </Stack>
        {question.details !== undefined ? (
          <Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {question.details}
          </Typography>
        ) : null}
        {facts.length > 0 ? (
          <Box
            component="dl"
            sx={{
              m: 0,
              display: "grid",
              // Two to a line where there is room, so that four facts are read
              // at one look and the form under them stays in view.
              gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "repeat(2, minmax(0, 1fr))" },
              columnGap: 3,
              rowGap: 1,
              "& dt": { typography: "body2", color: "text.secondary" },
              "& dd": { m: 0, overflowWrap: "anywhere" },
            }}
          >
            {facts.map(({ name, value }, at) => (
              // By place: two facts may have one name, and a question is never
              // changed once it is asked.
              <div key={at}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </Box>
        ) : null}
        {body({ ...props, onAnswered: answered })}
      </Stack>
    </Paper>
  );
};
