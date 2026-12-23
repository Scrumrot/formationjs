import { Box, Stack } from "@mui/material";
import type { ReactNode } from "react";

import type { QuestionState } from "./timeline";

// The cord a thread and the list of what is waiting both hang on. A question is
// a pull on it, in the colour of where it stands. The colour is never alone:
// what is beside it says the same in words.

/** The theme's own colours, so that they follow it between light and dark. */
const PULL: Readonly<Record<QuestionState["kind"], string>> = {
  waiting: "warning.dark",
  "no-form": "warning.dark",
  sent: "text.secondary",
  "picked-up": "success.main",
};

/** How far in from the cord everything is, in the theme's spacing. */
const GUTTER = { xs: 3, sm: 4 } as const;

export type CordProps = Readonly<{ label: string; children: ReactNode }>;

export const Cord = ({ label, children }: CordProps) => (
  <Stack
    component="ol"
    aria-label={label}
    spacing={3}
    sx={{
      listStyle: "none",
      m: 0,
      p: 0,
      position: "relative",
      "&::before": {
        content: '""',
        position: "absolute",
        left: 6,
        top: 0,
        bottom: 0,
        width: 2,
        bgcolor: "divider",
      },
    }}
  >
    {children}
  </Stack>
);

export type CordItemProps = Readonly<{
  /** Where the question stands. Left out for what is not one. */
  pull?: QuestionState["kind"];
  /** How far down the pull is, to be level with the first line beside it. */
  top?: number;
  children: ReactNode;
}>;

export const CordItem = ({ pull, top = 20, children }: CordItemProps) => (
  <Box component="li" sx={{ position: "relative", pl: GUTTER }}>
    {pull !== undefined ? (
      <Box
        aria-hidden
        sx={{
          position: "absolute",
          left: 0,
          top,
          width: 14,
          height: 14,
          borderRadius: "50%",
          bgcolor: PULL[pull],
        }}
      />
    ) : null}
    {children}
  </Box>
);
