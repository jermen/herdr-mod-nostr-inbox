# Changelog

## 1.3.0 (2026-12-07)

- **Lined up with the Agents block.** A row's icon now has the Agents rows' 16 px column and gap, so senders' names start where agent names do; the title's buttons end where the Agents sort button does, and **Mark all as read** comes and goes on the left of them, so the others no longer move.
- A sent message has a paper plane in place of a blank and is named by its recipient without the `→`. An unread message's first line and time are brighter than a read one's.
- **The message dialog** shows the public and private state as two rows of segments, the current one lit in the color the list uses for it (Herdr's blocked, working and done colors for Todo, In progress and Done), and a state that can't be chosen dim. The header has the time and the ticket as a chip, no longer the states as text. The line that says what is going on is only there when it says something, with a turning arrow, a tick or a `!`. Buttons, segments and the ticket field are one height, and the buttons sit in a band of their own.
- The filter popup draws no envelopes, which pushed the *Show* values out of line with the others; the counts are right-aligned.

## 1.2.1 (2026-12-01)

- **Fixed: the filter popup showed only its title.** Herdr makes a popup as tall as its content, and the popup filled "the space it was given" with a scrolling list, which is none there. It now sets its own height, as Herdr's new-tab menu does.

## 1.2.0 (2026-12-01)

- **Fixed: "This view could not be re-rendered; showing the last version that worked · interrupted"** over the list. Herdr cuts a redraw off after 50 ms, and the list cleaned the text of every message, worked out every sender's name and sorted the inbox in each redraw: about 100 ms for 245 messages in QuickJS, and growing with the inbox. Rows are now prepared when the inbox was read or the filter changed, a message's first line is cleaned once and only from its start, and a redraw only draws: about 1 ms for the same inbox, 2 ms at the cap of 200 rows.
- **Filter** (the funnel beside the title): by unread or read, by public state and by private state, several values at once, with a count for each. A line under the title says what a narrowed list shows and clears the filter. The filter is remembered.
- A sent message's dialog no longer goes through every message for its recipient's name at each redraw.

## 1.1.0 (2026-12-01)

- **Mark all as read**: a double tick beside the title while something is unread. It asks first (Herdr's own confirm dialog), then does for every unread message what opening it does: read for you, and the sender is told. `nostr-agent` takes one message per call, so they go one after another; the reload button turns and its tooltip says how far it is, the rows change as they go, and the first failure stops it with a toast. `nostr-inbox.read-all` can be bound in `keys.json`; it asks the same question.
- A closed envelope marks an unread message and an opened one a read message, in place of the filled and empty dots. The rail's envelope is opened when nothing is unread.
- First packaged release: a self-installing `.pyz` that needs no root and a `.deb`, built by `build.py`. The installer has the actions `install`, `upgrade` and `uninstall` (before: no action, `--uninstall`) and `--version`. Run with no action, the `.pyz` upgrades the mod that is already installed and leaves the layout alone.

Earlier copies had no version number.
