# Brand

How formation looks and sounds: the idea, the colours, the type, the mark and the voice. The
docs site (`site/`) and the README follow this page; anything new that formation puts out
should too. When a value here changes, change `site/src/styles/theme.css` with it.

## The idea

formation is named for what it does: one schema, and what follows from it laid down in
order. A rock formation is the same thing drawn. Under the surface are beds, each standing on
the one below: the form on the routes, the routes on the table, the table in a container, the
container in a cluster. Every visual choice comes back to that picture: layers, in order,
from one schema.

The palette is warm on purpose. Sandstone, ochre and lichen read as ground a person stands
on. formation is a tool people will live with long after the first run, so it should feel
grounded and patient rather than clinical.

## Voice

Plain, exact and warm. Short sentences, no hype, no em dashes. Say what a thing does and
what it does not do. Prefer the concrete noun ("the routes", "the table") to the category
("the backend layer").

Write technical English. Name a thing by the term an engineer would search for (optimistic
concurrency, `ETag`, foreign key, unique constraint, server-sent events, row-level
security, filter, pagination), then say in plain words what it does here. A heading uses the
standard term. Do not describe a thing in place of naming it: "a save that does not undo
somebody else's" is optimistic concurrency, and the sentence says so before it says the
rest. Plain words explain a term. They do not replace it.

## Colours

Name colours by mineral, and do not add hues outside this table.

### Light

| Mineral   | Hex       | Use                                                    |
| --------- | --------- | ------------------------------------------------------ |
| limestone | `#f3eee6` | the page                                               |
| basalt    | `#221e1a` | text, and the upper bands of the mark                  |
| ochre     | `#b4441a` | the accent: links, primary buttons, focus, mark's base |
| lichen    | `#4f6b4a` | success, and a bed in the cross-section                |
| sandstone | `#dccdb6` | lines and borders                                      |
| sand      | `#e6dccb` | the palest bed                                         |
| deep sand | `#cdba9d` | the second bed                                         |
| shale     | `#332c25` | the deepest bed                                        |

### Dark

| Mineral     | Hex       | Use                                          |
| ----------- | --------- | -------------------------------------------- |
| basalt      | `#1a1714` | the page                                     |
| bone        | `#efe7da` | text, and the upper bands of the mark        |
| ember       | `#f0763a` | the accent: ochre lit, so it holds on basalt |
| lichen, lit | `#9db58f` | success                                      |
| shale       | `#332c25` | raised surfaces and the deepest bed          |

### Contrast

Every pair the site uses for text meets WCAG AA (4.5:1) or better:

| Text on background             | Ratio  |
| ------------------------------ | ------ |
| ochre on limestone             | 4.81:1 |
| ochre on the header (light)    | 4.60:1 |
| deep ochre on a raised surface | 7.32:1 |
| white on ochre                 | 5.55:1 |
| bone on ochre                  | 4.52:1 |
| bone on lichen                 | 4.84:1 |
| lichen on limestone            | 5.14:1 |
| basalt on deep sand            | 8.75:1 |
| ember on basalt                | 6.25:1 |
| ember on the header (dark)     | 5.65:1 |
| basalt on ember                | 6.25:1 |
| bone on shale                  | 11.2:1 |

Nothing paler than ochre carries text on limestone. And ochre itself does not carry text on
a raised surface, where it is 4.28:1: a link that is code is written there in deep ochre
(`#7a2d10`), with its underline left ochre.

## Type

- **Headings and the site name:** Bricolage Grotesque (variable), `font-stretch: 88%`,
  `letter-spacing: -0.015em`, weight 750 for h1 and 650 below.
- **Code and labels:** IBM Plex Mono 400 and 600.
- **Body text:** the reader's own system face. It is what they read fastest, and it costs
  them nothing to load.

The site serves both named faces itself from npm (`@fontsource-variable/bricolage-grotesque`
and `@fontsource/ibm-plex-mono`). The design boards also tried Inter for body text and DM
Mono for code; neither is adopted, because each would be a new dependency.

## The mark

Four bands, narrow at the top and widest at the bottom, like beds seen in a cut. The three
upper bands are basalt and the deepest is ochre: the bed everything else stands on. On a
dark background the upper bands are bone and the deepest is ember.

| File                            | For                                       |
| ------------------------------- | ----------------------------------------- |
| `site/src/assets/mark.svg`      | light backgrounds                         |
| `site/src/assets/mark-dark.svg` | dark backgrounds                          |
| `site/public/favicon.svg`       | the favicon: three bands on a basalt tile |

At favicon sizes the mark drops to three thicker bands, because four thin ones blur
together at 16 pixels.

Give the mark clear space of at least a quarter of its width on every side. Do not recolour
it beyond the two versions above, outline it, rotate it or put it on a busy picture.

### The wordmark

The word `formationjs`, lower case, in Bricolage Grotesque: `formation` at weight 700 in
basalt (bone on dark) and `js` at weight 400 in ochre (ember on dark), set beside the mark.
Use live text, not an outlined drawing. The site's header draws it
(`site/src/components/SiteTitle.astro`).

## The cross-section

The home page opens on a cross-section (`site/src/components/Hero.astro`): the schema a
person writes, and under it the five beds formation lays down, from sand at the top through
deep sand, lichen and ochre to shale at the bottom. Pale beds are written on in basalt and
the rest in bone.

The same five beds, in the same order, run as a line three pixels high under every page's
header. A bed that is nearly the colour of what it lies on cannot be seen at that height,
so the line has shades of its own for those, and only for those:

| Bed       | As a bed  | As the line, light | As the line, dark |
| --------- | --------- | ------------------ | ----------------- |
| sand      | `#e6dccb` | `#c4b497`          | `#e6dccb`         |
| deep sand | `#cdba9d` | `#a8926d`          | `#cdba9d`         |
| shale     | `#332c25` | `#332c25`          | `#5a4f44`         |

Lichen and ochre are the same in the line as in the bed. Sand stays the palest of the five
and shale the deepest, in both.

## Motion

One movement only: on the home page the beds are laid down once, deepest first, and not at
all for anyone whose machine asks for less motion.
