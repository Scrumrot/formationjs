import { Box, useMediaQuery, useTheme } from "@mui/material";
import { useCallback, useMemo } from "react";

import { createQuestionClient } from "../../resources/questions/client";
import type { QuestionWire } from "../../resources/questions/client";
import type { Api, Navigation } from "../pages";
import { useFollowed } from "./follow";
import type { Follow, FollowedList } from "./follow";
import { QuestionListCards } from "./QuestionListCards";
import { ThreadDetails } from "./ThreadDetails";
import { useWaiting } from "./useWaiting";

// What the app opens on: what is waiting for the viewer, and beside it the
// thread they opened, where there is one and the window has room for both. On a
// phone the two are a page each.

/** A width that is comfortable to read across, whatever the window's. */
const WIDTH = 720;

/**
 * Every question of the viewer's, followed. Once for the page, and not once for
 * the list and once for the thread: each is a connection, of which a browser has
 * six. So a question rings here whichever thread it is asked in, and opening
 * another thread changes one connection and not two.
 */
const useQuestions = (api: Api): FollowedList<QuestionWire> => {
  const client = useMemo(
    () => createQuestionClient({ url: `${api.url}/questions`, fetch: api.fetch }),
    [api],
  );

  return useFollowed(
    useCallback<Follow<QuestionWire>>(
      (place, onEvent, signal) => client.follow(place, onEvent, signal),
      [client],
    ),
  );
};

export type InboxPageProps = Readonly<{
  api: Api;
  /** The key of the thread that is open, as the address has it. */
  thread?: string | undefined;
  /** Who is looking, as the service names them. */
  viewer: string | undefined;
  navigation: Navigation;
}>;

export const InboxPage = ({ api, thread, viewer, navigation }: InboxPageProps) => {
  const roomForBoth = useMediaQuery(useTheme().breakpoints.up("md"));
  const listed = thread === undefined || roomForBoth;
  const questions = useQuestions(api);
  const { state, settle } = useWaiting(api, questions, !listed);

  return (
    <Box sx={{ display: "flex", alignItems: "flex-start", gap: 5 }}>
      {listed ? (
        <Box
          component={thread === undefined ? "div" : "aside"}
          {...(thread === undefined ? {} : { "aria-label": "Waiting" })}
          sx={
            thread === undefined
              ? { flexGrow: 1, minWidth: 0, maxWidth: WIDTH }
              : { width: 320, flexShrink: 0, position: "sticky", top: 24 }
          }
        >
          <QuestionListCards state={state} navigation={navigation} current={thread} />
        </Box>
      ) : null}
      {thread !== undefined ? (
        <Box sx={{ flexGrow: 1, minWidth: 0, maxWidth: WIDTH }}>
          <ThreadDetails
            key={thread}
            api={api}
            id={thread}
            viewer={viewer}
            questions={questions}
            navigation={navigation}
            // Beside the list there is nothing to go back to.
            back={!listed}
            onAnswered={settle}
          />
        </Box>
      ) : null}
    </Box>
  );
};
