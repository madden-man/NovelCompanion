Novel Companion is the desk you sit at before you write, not the database behind it. It holds what you know about a book (who is alive, how old they are, what the world is doing that year, what happened before the story opened) and shows the part that matters for the chapter in front of you. The system is built so the desk feels like a place: paper, ink, a lamp, a ribbon in the book. It has three imprints, one for each kind of thing you write. An imprint changes the colors, the display face, the ornament and the names on the rail, and nothing else. Layout, type scale, spacing, shape, components, icons and copy are shared, so the app is one app in any imprint.

## Principles

- **The story is the figure.** Names, years, ages, chapter titles, moments and the manuscript sit in `ink` on `surface`. Chrome (the rail, the top bar, the ribbon line) is quieter than content and never louder. If a screen reads as a form, it is wrong.
- **Two hues per screen.** `accent` is what you chose or can act on. `time` is story time: the year, the ribbon of the chapter being written, the age beside a name. Nothing else is colored except family threads, series on a grid, and status, which always comes with a word.
- **One ground, one surface.** `bg` is the room, `surface` is the paper on the desk. Depth comes from `line`, not stacks of shadows. A shadow (`shadow-1`, `shadow-2`) marks only what floats: a popover, the capture slip, a dialog, the lectern.
- **Everything you can read, you can change.** A stored value looks like text until you pick it. Opening it moves nothing, covers nothing, scrolls nothing. Saving shows a tick for a moment and is one undo step. This is the `Editable` primitive and the whole app is made of it.
- **Comforting, bold, whimsical.** Comfort is paper grounds, warm inks, a measure of 62 characters, nothing that blinks. Bold is one display face per imprint set large, one accent used with conviction, the year in `display-xl`. Whimsy is the ribbon bookmark, the year dial, the photo corners, the asterism. One whimsical device per screen at most; the rest is quiet.
- **Labels are never greyed out.** Field titles, legends, tabs, table headers and axis labels are `ink-2` or `ink`. `ink-3` is for timestamps, helper lines and inherited years only.
- **Both themes, every imprint, every time.** Six themes ship (three imprints, light and dark each). A screen is done when it reads in all six.

## Imprints

A bible carries an imprint, chosen when it is made and changed under Settings, Appearance. Opening a bible dresses the whole app in its imprint. The default for a new bible is Family saga, because East Winds is one.

|                     | Family saga                                                                                                             | Fantasy                                                                                                      | Poetry                                                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| The room            | A kitchen table with the photo album open; at night the same kitchen with one lamp                                      | The map room of an old library, vellum and sealing wax; at night, indigo and a lantern                       | A desk by a cold window, rag paper and a wide margin; at night, slate and a reading light                                |
| `bg`, `surface`     | Album paper and cream                                                                                                   | Vellum with a green cast                                                                                     | Cool rag paper and white                                                                                                 |
| `accent`            | Jade, sage at night                                                                                                     | Sealing wax, rose copper at night                                                                            | Iris, lavender at night                                                                                                  |
| `time`              | Persimmon, amber at night                                                                                               | Lantern gold                                                                                                 | Marigold                                                                                                                 |
| Display face        | `display-saga` (Young Serif: round, warm, a 1970s paperback)                                                            | `display-fantasy` (Grenze: a strong serif with a gothic undertone, readable at any size)                     | `display-poetry` (Instrument Serif: upright, narrow, crisp, never italic)                                                |
| Ornament            | Photo corners on tiles (four small triangles in `ornament`), a ruled line under section headings                        | A compass rose watermark in `ornament` in the corner of every grid and the desk; a double hairline with a lozenge under screen titles | A wide left margin on every verse box with hanging line numbers in `ink-3`; an asterism (⁂) in `ornament` between desk sections |
| The dial settles    | Eases out like a page laid flat                                                                                         | A small overshoot, like a needle                                                                             | Linear, like a carriage return                                                                                           |
| The rail says       | Characters, Family tree, Outline, World events, Backstory, Continuity, Questions, Cultural data, Writing tools           | Characters, Houses, Outline, Chronicle, Backstory, Continuity, Questions, Peoples and places, Lexicon        | Voices, Kin, Manuscript, World, Before, Continuity, Questions, Images, Sound                                              |

What an imprint may change: every color token, `--font-display`, the ornament layer, the dial's settle and the rail's vocabulary. What an imprint may never change: spacing, radii, type sizes, component shape, icon set, layout, test ids, the data model, copy inside a screen. A renamed rail item keeps its screen; Settings has "Plain names" to use the Family saga names in any imprint.

## Color

- Paint the window `bg`. Paint every panel, tile, entry page, row and dialog `surface`. Paint inset things `surface-2`: the rail, an open field, an inactive chip, a table header row, the year axis header.
- Edge a panel or a row with `line` at 1px. Edge a control (a button, an open field, a chapter bar) with `line-strong`. Never both on one thing.
- Set primary text in `ink`, labels and secondary text in `ink-2`, helper lines and timestamps in `ink-3`. A Chinese name sits beside the Latin one in `ink` at the same size, in `cjk`.
- Use `accent` for the active rail item (with `accent-soft` behind it), links, the primary button fill (text `on-accent`), the selected row's 2px left edge, the canon marker, and the focus ring (`focus`, 2px solid, 2px outside). Use `accent-soft` for a selected row, an active chip and the underline that appears under an `Editable` on hover.
- Use `time` for story time and nothing else: the year on the dial, the story-year line on every grid, the ribbon of the chapter being written, the age beside a name on the desk, the "writing now" chip. `time-soft` tints the band of the chapter being written and the story-year column on the desk strip. The ribbon's text is `on-time`.
- A family is a thread. Every person carries their family's color as a 3px thread on the left of their tile, row and tree card, and as the lifespan bar on Backstory. Family colors are hex values stored on the family; the four seeded ones are `series-1` to `series-4`. Text is never set in a family color.
- `good`, `warning`, `serious` and `critical` always carry a word. "Saved" is a `good` dot plus the word. "Age unknown" is a `warning` dot plus the words. A continuity finding's severity is a `serious` or `critical` dot plus the word in `ink`. Never recolor a name, a year or a chapter with a status color.
- Grids use `series-1` to `series-4` in that fixed order with a legend on the screen; moment kinds use their list color (seeded `kind-move`, `kind-life`, `kind-work`), checked at 3:1 on `grid-surface` in both themes on the Lists screen. Text on a grid (axis years, row names, legends) is `ink-2` or `ink`, never a series color. Decade lines are `grid-line`, the axis rule is `grid-axis`.
- `ornament` is for the imprint's ornament only. It is below contrast on purpose and never carries meaning.
- Hard-coded colors are a bug. Every scrim is `scrim`.

## Typography

Five families, all Open Font License, bundled as woff2 under `src/renderer/src/fonts/` because the renderer loads nothing remote (ARCH-1). Today the stacks fall back to Georgia and the system sans because nothing is bundled; bundling is the first change in the experience section.

- Set the year on the dial, the chapter title on the lectern and the bible name on the shelf in `display-xl`. Set a screen title and a person's name on their page in `display-lg`. Set a chapter title on the desk, a section heading and a dialog title in `title`. These three use `--font-display`, which the imprint sets.
- Set everything else in `--font-body`: `heading` for a panel heading, `body` for text and rows, `body-strong` for a name in a row or a chip, `label` for fields, tabs, table headers and legends, `eyebrow` for part dividers and group titles, `caption` for helper lines.
- Set manuscript text, poem lines, the scene outline and every rich text box in `verse`: 17px on 28px, a 62 character measure, `ink` on `surface`. The writer reads these for minutes at a time; nothing else in the app is read that long.
- Numbers that line up (ages, years, counts) use `numeral` or `numeral-xl` with `font-variant-numeric: tabular-nums`. An age beside a name is `numeral` in `time`. A year in the gutter that is inherited is `caption` in `ink-3`.
- Keyboard shortcuts, file names and the connection string use `mono`. A shortcut is drawn as a key cap: `mono` on `surface-2` with a `line` edge and `radius-xs`.
- Give headings `text-wrap: balance`. Give `eyebrow` its letter spacing. Do not add further sizes; the scale has thirteen and that is enough.
- In Poetry, display is always upright too; no italics in any display face. In Fantasy, the first letter of a screen title may be set one size up as a drop initial, never more than that. In Family saga, display is always upright.

## Spacing and layout

- The scale is `space-1` (4) to `space-8` (64). Use `gap` on flex and grid, not margins between siblings.
- The window is the room: no inner frame, no border around the app, no shadow under it. The rail is 200px of `surface-2` down the left with a `line` on its right. The top bar is `space-7` tall on `surface` with a `line` below. The ribbon line at the foot is one row of `caption` and `label` on `surface-2`.
- A screen has a title row (`display-lg`, then its actions) and a body. The body is one column at a 62 character measure for pages that are read, or the full width for grids and the desk. An entry list beside its page is 240px.
- Panel padding is `space-4`. Tile padding is `space-3`. Row vertical padding is `space-3`. Chip padding is `space-1` by `space-2`. Sections on the desk sit `space-5` apart.
- A grid row is `space-7` tall on Backstory and World events, with 14px markers and a hit area 6px past the dot. A person's own timeline uses 28px lanes.
- Nothing scrolls sideways except a year grid and a wide table, each inside its own scroller with the row names and the axis pinned.
- Controls are 32px tall. The dial is 56px tall. Touch is not a target; this is a Mac app.

## Shape

- `radius-sm` on buttons, open fields, menu rows and chapter bars. `radius-md` on panels, tiles, popovers and the capture slip. `radius-lg` on dialogs, the lectern page and shelf cards. `radius-xs` on key caps, the saved tick and square markers. `radius-pill` on chips that name a person, place or kind, the year chip, and the imprint segmented control.
- Markers on a grid are circles, 14px. A moment that spans years is a pill. A world event that spans years is a bar with `radius-xs` ends. A lifespan is a 6px bar with round ends, dotted past the story year.
- The ribbon bookmark is a 12px wide strip of `time` hanging from the top edge with a notched foot (two 45 degree cuts), text `on-time` in `eyebrow` rotated upright. It is the only shape with a cut corner.
- No other radii. 8, 9 and 14 are gone.

## Surfaces, depth and ornament

- A panel is `surface` with a 1px `line` edge and no shadow. A popover is `surface` with `shadow-1`. A dialog, the capture slip and the lectern are `surface` with `shadow-2` over `scrim`.
- The ornament layer is one `::before` per screen at `pointer-events: none`, imprint-specific as the Imprints table says, in `ornament`, and off under `prefers-contrast: more`. It never overlaps text; the compass rose sits in the empty corner of a grid, the asterism sits in the gap between sections, the photo corners sit on the tile's own corners.
- A tile on the desk is `surface` with a `line` edge, its family thread on the left, and in Family saga four photo corners. Expanded, it keeps the same edges and grows downward; nothing beside it moves.
- The manuscript text on a chapter page sits on `surface` in `verse` with a `line` rule above and "Re-import" beside its heading. It is the one block that is read-only, and it says so in `caption` under the heading.

## Motion

- Durations: fast 120ms (hover, press, a field opening), base 200ms (a tile expanding, a chip selecting, the saved tick), slow 320ms (a dialog, the lectern, the slip). Ease `cubic-bezier(.2,.7,.2,1)`.
- The dial settles over 320ms with the imprint's ease when the year is set by a drag, a typed year, an age or a strand. Ages on the screen count to their new value over the same 320ms. A grid's story-year line slides; it never jumps.
- The ribbon drops in over 200ms when the chapter being written changes. The saved tick fades in and out over 200ms each way.
- Under `prefers-reduced-motion`, the dial, ages and the line switch, the ribbon appears, dialogs fade, and the ornament stays.

## Iconography

- Line icons, 18px, 1.5px stroke, round caps, drawn from the Lucide set (ISC license) and bundled as SVG. Icons take `currentColor`; in the rail they are `ink-2` at rest and `accent` when active. The rail shows a label beside every icon; there is no icon-only rail.
- The app mark is the ribbon: a `time` strip with a notched foot over a `surface` page with a `line` edge. 20px in the title bar, 512px as the app icon. No wordmark; the name is set in `display-lg`.
- Years, ages and Chinese characters are text, never icons. A kind on Backstory is a colored dot plus its label, never a glyph.

## States

- Hover: `surface-2` fill on a row, `accent` text on a quiet button, an `accent-soft` underline under an `Editable`. Press: the fill darkens 6% (light) or lightens 6% (dark) via `color-mix` with `ink`.
- Selected: `accent-soft` fill with `ink` text and a 2px `accent` left edge, so selection is not color alone.
- Writing now (the chapter being written, the story-year column): `time` 2px outline or the ribbon, `time-soft` fill.
- Open field: `surface-2` fill, `line-strong` edge, the text's own size and place. Saved: a `good` dot and "Saved" in `caption` for a moment at the field. Invalid: the explanation in `critical-ink` under the field, the old value kept.
- Disabled: 45% opacity, no color change, cursor default. Read-only: plain text with the reason in `caption` where a hover would otherwise show an underline.
- Focus: `focus` ring 2px, 2px outside, on every interactive thing, visible in every theme.
- Empty: one sentence in `ink-2` that names the next action and one primary button ("No moments for Dawn yet. Add the first one at 2047." with "Add a moment").

## Copy

- Sentence case everywhere, including buttons, tabs and rail items. Controls say what they do: "Add a moment", "Mark as written", "File it", "Open the year".
- Short sentences, active voice. No em dashes, no colon-then-reveal, no "not X, but Y".
- Say "you" and "your bible". Never "the user". Never print an ID.
- The app speaks in the story's own terms: a year is "2047", an age is "Mark is 22", a chapter is "Chapter 14, Claws Come Out", a strand is "the backstory strand". Status lines are one line: "Saved", "Filed to Dawn Sullivan", "Claude is reading chapter 14".
- No help text on any screen (`IP-19`, A57; the help line that left after two visits was dropped by A60, D2). Long instructional paragraphs above a grid are gone.
- The bookmark sentence on the desk is always the same shape: "You were writing Claws Come Out. It is 2047; Mark is 22 and Dawn is 19."

## Accessibility

- Every `ink` and `ink-2` pair meets 4.5:1 on `bg`, `surface` and `surface-2` in all six themes; `ink-3` meets 4.5:1 on `bg` and `surface`. `accent` meets 4.5:1 as text on `surface` and `bg`. `line-strong`, `time`, `focus`, every series color and every seeded kind meet 3:1 on `surface`. These pairs are checked by script before a theme ships.
- State is never color alone: selection has an edge, status has a word, the chapter being written has a ribbon, chart series have a legend and direct labels, a kind has its label on hover and in the legend.
- Every control is reachable by keyboard; the shortcuts (Cmd+K add, Cmd+J ask, Cmd+T the year, Cmd+Z undo, Cmd+Shift+L the lectern) are listed under Settings and shown as key caps on their buttons.
- `color-scheme` follows the theme so native controls and scrollbars match.
