import { Stack, Typography } from "@mui/material";
import { useState } from "react";
import type { ReactElement } from "react";

import type { Api } from "../pages";
import { Cord, CordItem } from "./Cord";
import type { Answer } from "./kinds";
import { QuestionCard } from "./QuestionCard";
import { openIn } from "./timeline";
import type { Entry, KindedAnswer } from "./timeline";
import { called } from "./words";

// What was said and asked in a thread, down one cord.

const moment = Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export type ThreadEntryListProps = Readonly<{
  api: Api;
  entries: readonly Entry[];
  viewer: string | undefined;
  /** When the thread was last current. */
  now: number;
  onAnswered: (answer: KindedAnswer) => void;
}>;

export const ThreadEntryList = ({
  api,
  entries,
  viewer,
  now,
  onAnswered,
}: ThreadEntryListProps) => {
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const open = openIn(entries, chosen);

  // A `switch` with no default: an entry of a new kind has to be given
  // something to draw before this compiles.
  const drawn = (entry: Entry): ReactElement => {
    switch (entry.kind) {
      case "message":
        return (
          <>
            <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", flexWrap: "wrap" }}>
              <Typography variant="subtitle2" component="p">
                {called(entry.message.author, viewer)}
              </Typography>
              <Typography
                variant="body2"
                component="time"
                dateTime={entry.createdAt}
                sx={{ color: "text.secondary" }}
              >
                {moment.format(Date.parse(entry.createdAt))}
              </Typography>
            </Stack>
            <Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {entry.message.text}
            </Typography>
          </>
        );
      case "question":
        return (
          <QuestionCard
            api={api}
            question={entry.question}
            state={entry.state}
            viewer={viewer}
            now={now}
            open={open === entry.id}
            onOpen={() => setChosen(entry.id)}
            onAnswered={(record: Answer) => onAnswered({ path: entry.question.asks, record })}
          />
        );
    }
  };

  return (
    <Cord label="What was said and asked">
      {entries.map((entry) => (
        <CordItem key={entry.id} {...(entry.kind === "question" ? { pull: entry.state.kind } : {})}>
          {drawn(entry)}
        </CordItem>
      ))}
    </Cord>
  );
};
