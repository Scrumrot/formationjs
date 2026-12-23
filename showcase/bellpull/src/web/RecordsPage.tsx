import { Link, List, ListItem, Stack, Typography } from "@mui/material";

import type { AppPage, Navigation } from "./pages";

// Where the generated list of every other resource is found. One page and not a
// tab for each: each kind of answer is a resource, and a bar with a tab for
// every kind would be longer than the work.

export type RecordsPageProps = Readonly<{
  /** Those this viewer is shown. */
  pages: readonly AppPage[];
  navigation: Navigation;
}>;

export const RecordsPage = ({ pages, navigation }: RecordsPageProps) => (
  <Stack spacing={1}>
    <Typography variant="h5" component="h1">
      Records
    </Typography>
    <Typography sx={{ color: "text.secondary" }}>
      Everything said, asked and answered in your threads, as plain lists.
    </Typography>
    <List disablePadding>
      {pages.map((page) => (
        <ListItem key={page.path} disableGutters>
          <Link {...navigation.linkTo(page.path)}>{page.title}</Link>
        </ListItem>
      ))}
    </List>
  </Stack>
);
