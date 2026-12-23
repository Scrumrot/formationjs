import { Alert, Box, Button, Link, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";

import type { MessageClient, MessageWire } from "../../resources/messages/client";
import { MessageForm, useMessageForm } from "../../resources/messages/MessageForm";
import type { QuestionWire } from "../../resources/questions/client";
import type { Api, Navigation } from "../pages";
import type { Followed } from "./follow";
import { kinds } from "./kinds";
import { outcomeOf } from "./sending";
import { ThreadEntryList } from "./ThreadEntryList";
import { timelineOf } from "./timeline";
import type { Entry } from "./timeline";
import { useNewBelow } from "./useNewBelow";
import { useThread } from "./useThread";
import type { ThreadHandle, ThreadLoaded } from "./useThread";
import { called, GONE } from "./words";

// One thread: who is in it, what was said and asked, and a box to say
// something. It stands where the generated page for a thread would.
//
// Formation gap: a generated record page draws the record's own fields and
// nothing that points at it.

const KNOWN: ReadonlySet<string> = new Set(kinds.keys());

export type ThreadDetailsProps = Readonly<{
  api: Api;
  /** The thread's key, as the address has it. */
  id: string;
  /** Who is looking, as the service names them. */
  viewer?: string | undefined;
  /** Every question of the viewer's, as the page follows them. */
  questions: Followed<QuestionWire>;
  navigation: Navigation;
  /** Whether to offer the way back to what is waiting, where that is not beside this. */
  back: boolean;
  /** Told the key of a question that was answered here. */
  onAnswered: (questionId: string) => void;
}>;

/** Names as a sentence has them: "buyer and developer". */
const named = (names: readonly string[]): string =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`;

/** A line as it is read out to somebody who cannot see it arrive. */
const spoken = (entry: Entry): string => {
  switch (entry.kind) {
    case "message":
      return `${entry.message.author}: ${entry.message.text}`;
    case "question":
      return `${entry.question.author} asked: ${entry.question.title}`;
  }
};

const authorOf = (entry: Entry): string =>
  entry.kind === "message" ? entry.message.author : entry.question.author;

/** Takes no room and is still read out. `display: none` would silence it. */
const UNSEEN = {
  position: "absolute",
  // In pixels, said as such: the theme reads a bare 1 as the whole width.
  width: "1px",
  height: "1px",
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

type ThreadMessageFormProps = Readonly<{
  client: MessageClient;
  threadId: string;
  onSaid: (message: MessageWire) => void;
}>;

/** The generated message form, given the thread it is at the foot of. */
const ThreadMessageForm = ({ client, threadId, onSaid }: ThreadMessageFormProps) => {
  const { reset } = useMessageForm();

  // Its text is in one store for the whole app, so what was begun in another
  // thread would be in the box. Once for each thread, and not whenever `reset`
  // is made again, which is on every render.
  useEffect(() => reset(), [threadId]);

  return (
    <MessageForm
      given={{ threadId }}
      submitLabel="Send message"
      onSubmit={async (data) =>
        outcomeOf(await client.create(data), "You may not write in this thread.", (message) => {
          reset();
          onSaid(message);
        })
      }
    />
  );
};

type LoadedProps = Pick<ThreadDetailsProps, "api" | "viewer"> &
  Pick<ThreadHandle, "messages" | "said" | "answered"> &
  Readonly<{ loaded: ThreadLoaded }>;

const ThreadBody = ({ api, viewer, loaded, messages, said, answered }: LoadedProps) => {
  const { thread, records, currentAt, problem } = loaded;
  const entries = timelineOf(records, KNOWN);
  const { end, below } = useNewBelow(entries.length);
  // What was here when the thread was opened is read in place, and not out.
  const [opened] = useState<ReadonlySet<string>>(() => new Set(entries.map(({ id }) => id)));
  const news = entries.filter((entry) => !opened.has(entry.id) && authorOf(entry) !== viewer);
  // The viewer last, where a sentence puts "you".
  const others = thread.members.filter((member) => member !== viewer);
  const people = [...others, ...(others.length < thread.members.length ? ["you"] : [])];

  return (
    <Stack spacing={3}>
      <div>
        <Typography variant="h5" component="h1" sx={{ overflowWrap: "anywhere" }}>
          {thread.subject}
        </Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          {called(thread.owner, viewer)} started this. In it: {named(people)}.
        </Typography>
      </div>
      {problem !== undefined ? (
        <Alert severity="warning">
          {problem} This is the thread as it was last read. What you typed is kept.
        </Alert>
      ) : null}
      {entries.length === 0 ? (
        <Typography sx={{ color: "text.secondary" }}>Nothing has been said here yet.</Typography>
      ) : (
        <ThreadEntryList
          api={api}
          entries={entries}
          viewer={viewer}
          now={currentAt}
          onAnswered={answered}
        />
      )}
      <div ref={end} />
      <Box aria-live="polite" sx={UNSEEN}>
        {news.map((entry) => (
          <p key={entry.id}>{spoken(entry)}</p>
        ))}
      </Box>
      {below > 0 ? (
        <Button
          variant="contained"
          onClick={() => end.current?.scrollIntoView({ block: "end" })}
          sx={{ position: "fixed", bottom: 24, alignSelf: "center", zIndex: 1 }}
        >
          {below} new below
        </Button>
      ) : null}
      <ThreadMessageForm client={messages} threadId={thread.id} onSaid={said} />
    </Stack>
  );
};

type BodyProps = Pick<ThreadDetailsProps, "api" | "viewer"> & Readonly<{ handle: ThreadHandle }>;

/** What is drawn for each state a thread can be in. */
const body = ({ api, viewer, handle }: BodyProps): ReactElement => {
  const { state, ...rest } = handle;

  switch (state.kind) {
    case "loading":
      return (
        <Typography role="status" sx={{ color: "text.secondary" }}>
          Loading the thread...
        </Typography>
      );
    case "gone":
      return <Alert severity="info">{GONE}</Alert>;
    case "failed":
      return <Alert severity="error">{state.problem}</Alert>;
    case "loaded":
      return <ThreadBody api={api} viewer={viewer} loaded={state} {...rest} />;
  }
};

export const ThreadDetails = ({
  api,
  id,
  viewer,
  questions,
  navigation,
  back,
  onAnswered,
}: ThreadDetailsProps) => {
  const { answered, ...rest } = useThread(api, id, questions);
  const handle: ThreadHandle = {
    ...rest,
    answered: (answer) => {
      answered(answer);
      onAnswered(answer.record.questionId);
    },
  };

  return (
    <Stack spacing={2}>
      {back ? (
        <Link
          {...navigation.linkTo("/")}
          underline="hover"
          variant="body2"
          sx={{ alignSelf: "flex-start" }}
        >
          Back to waiting
        </Link>
      ) : null}
      {body({ api, viewer, handle })}
    </Stack>
  );
};
