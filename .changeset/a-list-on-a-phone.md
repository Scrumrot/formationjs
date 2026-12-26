---
"@formationjs/ui-mui": minor
"@formationjs/ui-shadcn": minor
"@formationjs/project": minor
---

A list's table on a phone keeps the buttons of a row in sight. The column they are in is held at the right edge while the others scroll under it. Before, it was the column past the edge: "View" was cut off, and nothing said there was more to the side. On a phone a row's buttons go under one another where the table is short of room, so that the held column leaves room for the rest. Where a table fits, it looks as it did. The held column has the page's own background, so in a table you have set down on another colour, give those cells that colour.

The two ends of a range in the filters over a list, drawn with MUI, are as far apart as any other two boxes when one goes under the other on a narrow screen. They were half as far apart, with the second's label against the box above it.

The browser's run of an app (`--tests playwright`) holds the first: every button of a row has to be all in sight without scrolling sideways.
