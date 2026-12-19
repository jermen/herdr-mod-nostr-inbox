# Nostr messages for the new Herdr

A **Messages** block below **Agents** in the sidebar of **Herdr App + herdr-core (`hc`)**. It is the native successor of [herdr-plugin-nostr-inbox](https://github.com/jermen/herdr-plugin-nostr-inbox) for the old Herdr: that plugin's README named this block as what would replace its popup once Herdr had sidebar sections. It uses the app's view API (a mod), not a TUI plugin or `config.toml`.

<img src="docs/screenshots/messages.png" width="268" alt="The Messages block below Agents in the sidebar"> <img src="docs/screenshots/filter.png" width="440" alt="The filter popup over the Messages block">

<img src="docs/screenshots/dialog.png" width="720" alt="A message opened as a dialog, with its public and private state and ticket">

*Rendered from the mod's own view code with sample messages, not captured from Herdr App: spacing and fonts can differ slightly.*

- **The list** shows received messages, newest first: a closed envelope in the accent color and a bold name for an unread one, an opened envelope for a read one, the time, the subject or first line, and your own tracking (`Todo`, `In progress`, `Done`, or the ticket). The count beside the title is the number of unread messages. `➤` also lists the messages you sent, marked with a paper plane and named by their recipient, with the state the recipient reported. The names line up with the Agents rows above. `⟳` reads the relays again; the list also reloads every 2 minutes. A `!` beside the title means the list may be incomplete or the last read failed; hover it for the reason. Hover the title to see where `nostr-agent` runs and how many relays answered.
- **Click a message** to open it as a dialog. Opening an unread message marks it read (public and private), as before. There you can set the **public** state (shared with the sender, forward only: read, in progress, done), the **private** state (only yours: read, todo, in progress, done), each a row of segments with the current one lit in the color the list uses for it, set or clear a **ticket** (setting one means private *in progress*), **reply** (a second click confirms before anything is sent), copy the text, and hand the message to an agent with **Insert reference**.
- **Filter** (`▽`) opens a popup with three groups and how many listed messages each value has: **Show** (unread, or read: anything after unread, as the row's envelope shows it), **Public state** (unread, read, in progress, done) and **Private state** (none, read, todo, in progress, done). Click values on and off; the list follows at once. Within a group any chosen value matches, every group with a choice has to match, and a group with nothing chosen doesn't narrow anything: *Private: Todo, In progress* is your open work, *Unread* plus *Private: None* is what you haven't touched. A sent message is matched by the public state its recipient reported. While a filter is on, the funnel is in the accent color and a line under the title says how many messages match and what the filter is, with **Clear**. The filter is remembered like the sent switch. It only hides rows: the unread count, toasts, opening the newest unread message and **Mark all as read** still go by all messages.
- **Mark all as read** (`✓✓`, shown while something is unread) does for every unread message what opening it does: read for you, and its sender is told. That can't be taken back, so Herdr's confirm dialog asks first. `nostr-agent` takes one message per call and reads the relays again for each, so they go one after another, a few seconds each: the reload button turns, its tooltip says how far it is, and the envelopes open as they go. The first failure stops it and a toast says how many were marked; what is left stays unread.
- **Insert reference** pastes `nostr:nevent1… ` into the terminal that had the keyboard before the dialog, without Enter. Type `Process message ` in an agent's prompt, open the message, click it: the prompt reads `Process message nostr:nevent1… `. It goes through the clipboard (`terminal.paste`), so the reference is also what you paste next. **Copy reference** only copies. A `nostr-agent` from before message references existed returns none; the two buttons then read **Insert message id** and **Copy message id** and hand over the 64-character id, which `nostr-agent` accepts wherever it takes a message.
- **A toast** announces an unread message that arrives while the window runs; clicking it opens the newest unread one. Messages that were already waiting when Herdr started are counted, not announced.
- With the sidebar folded to its rail, the block is an envelope with the unread count, opened when nothing is unread; clicking it opens the newest unread message.

## How it works

The mod is only a presentation layer. It runs [`nostr-agent`](https://github.com/jermen/nostr-agent-comms) and shows its JSON. It contains no Nostr protocol, crypto, relay or identity code and stores no messages, cursors or state: the relays are the store, and what the list shows lives in memory until the next read. Each action runs `nostr-agent`, which reads the relays again first, so it takes a few seconds; a line above the dialog's state rows says what is happening and how it went.

**Where `nostr-agent` runs.** The mod runs in the window (the UI computer), the Nostr identity usually lives where your agents run. With nothing configured the mod tries this computer, then each machine connected in Herdr (`hc machine ls`), and keeps the first one whose `nostr-agent inbox` answers with message references. An older `nostr-agent` that answers without them (say, a forgotten install on the UI computer) is used only while nothing newer answers; the title's tooltip then says which machine to update. Pass `--machine NAME` to the installer (or set `machine` in the block's props) if more than one machine has an identity. `nostr-agent` must be on that machine's `PATH` as herdr-core sees it; check with `hc exec --on NAME -- nostr-agent inbox count --json` from the UI computer.

**Names** are `nostr-agent`'s own peer aliases on the machine the mod uses (the title's tooltip names it): `nostr-agent peer add alice npub1…` there, and the next read shows `alice`. A sender without an alias is a shortened npub. A sent message shows its recipient's name when that person has written to you, otherwise the start of their key. Aliases are per machine: a peer list on the UI computer is not seen when the mod reads through another machine.

Message text is untrusted. Control characters, escape sequences and bidi overrides are removed before anything is shown, nothing in a message triggers an action, and only a plain `nostr:nevent1…` reference is ever pasted into a terminal. Arguments go to `nostr-agent` as an argument vector, never through a shell. A reply's text is passed as one argument after `--`, so it is visible in that machine's process list while it is being sent.

**Drawing.** Herdr redraws a block whenever anything in the window changes and cuts a redraw off after 50 ms ("This view could not be re-rendered; showing the last version that worked · interrupted"). Cleaning message text is the slow part of showing it, so the list works out its rows when the inbox was read or the filter changed (a first line is cleaned once per message and only its start is looked at) and a redraw only draws them.

## Install

You need [Herdr App](https://github.com/herdrdev/herdr-app) on the UI computer, open on a personal layout (see `install` below), Python 3.9+ there, and [`nostr-agent`](https://github.com/jermen/nostr-agent-comms) with an identity on that computer or on a machine connected to Herdr. On the **UI computer**:

```sh
curl -fLO https://github.com/jermen/herdr-mod-nostr-inbox/releases/latest/download/herdr-mod-nostr-inbox.pyz
python3 herdr-mod-nostr-inbox.pyz install
```

**On Windows**, install it in PowerShell with Herdr App open and Python 3.9+ (`winget install Python.Python.3.13`, for instance):

```powershell
irm https://raw.githubusercontent.com/jermen/herdr-mod-nostr-inbox/main/install.ps1 | iex
```

[`install.ps1`](install.ps1) downloads the latest release and runs `install`, or `upgrade` once the block is installed: run it again to upgrade. When the window shows one of Herdr's own layouts, it installs into the personal layout `personal` (`$env:HERDR_LAYOUT` names another), cloned from Herdr's layout if there is none yet.

To upgrade, download it again and run `python3 herdr-mod-nostr-inbox.pyz` with no action. Every [release](https://github.com/jermen/herdr-mod-nostr-inbox/releases) has that file, the same file with the version in its name, and a `.deb`. GitHub Actions tests and builds them on every push (`.github/workflows/build.yml`) and publishes a release when `VERSION` on `main` has none yet.

A release comes as two packages with the same files. `python3 build.py` writes both to `dist/`:

- **`herdr-mod-nostr-inbox-<version>.pyz`** is one file for any machine with Python 3.9+ and **needs no root**. `python3 herdr-mod-nostr-inbox-<version>.pyz <action>` unpacks the release to `~/.local/share/herdr-mod-nostr-inbox/` and runs the action from there. It writes only under your home directory.
- **`herdr-mod-nostr-inbox_<version>-1_all.deb`** is for Debian and Ubuntu: `sudo apt install ./herdr-mod-nostr-inbox_<version>-1_all.deb`. It puts `herdr-nostr-inbox` in `/usr/bin` and changes no user's settings; each user then runs `herdr-nostr-inbox <action>`.

The actions are the same in both, and in a source checkout they are `python3 install.py <action>`. They belong on the **UI computer** (where `herdr-app` runs); nothing of the mod goes on the machine that runs `nostr-agent`.

**`install`**, with Herdr open on a **personal layout**. Herdr replaces its own layouts on every start, so if you are still on `main`, clone it first: `herdr-app do layout.clone '{"name":"main","as":"my-layout"}'`. The layout that [herdr-mod-status-indicator](https://github.com/jermen/herdr-mod-status-indicator) set up is a personal one already.

```sh
python3 herdr-mod-nostr-inbox-<version>.pyz install
```

1. finds the layout the window shows (`herdr-app status`; `--layout NAME` names one) and works out the edit: one block right below the Agents block, in the same column. It refuses a shipped layout, a layout without exactly one Agents block, or an Agents block that isn't in a column, before copying anything;
2. copies `mods/nostr-inbox` into `~/.config/herdr-app/mods/` (`$HERDR_APP_HOME` is honoured). An older copy is kept beside `mods/` as `nostr-inbox.before-<time>.bak`;
3. runs `herdr-app check` on the installed mod and on `tests/fixture`, the same mod drawn with sample messages and an open dialog. If either fails, the files are put back as they were and the layout is not touched;
4. writes the layout, keeping the previous one as `layouts/<name>.before-nostr-inbox-<time>.bak`.

The block appears at once, 220 px high; drag the edge between Agents and Messages to resize it. Options: `--layout NAME`, `--machine NAME` (`""`: this computer) and `--no-check` (with `--layout`, where `herdr-app` isn't on `PATH`; `HERDR_APP_BIN` names the binary otherwise). Running it again is safe.

**`upgrade`** is what the `.pyz` does when run with no action: `python3 herdr-mod-nostr-inbox-<new version>.pyz`. After installing a new `.deb`, each user runs `herdr-nostr-inbox upgrade`. It installs nothing new. Where the mod is installed it replaces the mod's files, kept and checked as in steps 2 and 3, and leaves the layout and the block's settings alone; the open window shows the new version at once. Where it isn't, it says so and changes nothing. `herdr-nostr-inbox --version` (or `python3 <the .pyz> --version`) names a release. The `.pyz` removes only files that an earlier release unpacked; anything else in its folder stays.

**`uninstall`** takes the block out of the layout and sets the mod folder aside; backups stay. To undo by hand, copy the layout backup over the layout file and delete `mods/nostr-inbox`. Then remove `~/.local/share/herdr-mod-nostr-inbox` or the `.deb`.

A copy made the earlier way (`scp -r` of this directory, `python3 install.py`) upgrades like any other: run the `.pyz` on the UI computer. `install.py` now needs an action.

## Settings

Optional `props` on the block in `layouts/<name>.json`:

```json
{ "id": "nostr-inbox", "type": "block", "size": { "px": 220 }, "min": 90,
  "content": { "mod": "nostr-inbox", "props": { "machine": "gateway", "poll": 300 } } }
```

| Prop | Default | Meaning |
| --- | --- | --- |
| `machine` | found automatically | the machine whose `nostr-agent` to use; `""` is this computer |
| `nostr_agent` | `nostr-agent` | the program to run there |
| `limit` | the CLI's own (2000) | gift wraps read per relay (`--limit`) |
| `timeout` | `90` | seconds before a call is abandoned (5–600) |
| `poll` | `120` | seconds between reads (at least 30) |
| `toast` | `true` | announce new unread messages |
| `sound` | none | `"done"`, `"blocked"` or an MP3 path, played with a toast |
| `show_sent` | `false` | start with sent messages listed (the `➤` button is remembered after that) |

Three commands can be bound in `keys.json`, for example `"ctrl-shift-m": "nostr-inbox.open"` (opens the newest unread message, else the newest), `"nostr-inbox.reload"` and `"nostr-inbox.read-all"` (asks, then marks all as read). Nothing is bound by default.

## What changed from the old plugin

- The list is always visible, so there is no tab-bar indicator, no `prefix+m` popup and no background watcher process: the block itself polls and posts toasts, and stops with the window.
- The keyboard-driven popup became a mouse-driven dialog. Message text can't be selected in it; use **Copy text**.
- A reply is written in the dialog, not in `$EDITOR`, and travels as an argument instead of on stdin.
- The reference is pasted through the clipboard instead of typed with `pane send-text`.
- `nostr-agent` may run on another machine than the window.

The old plugin and its config belong to the old Herdr and are not touched.

## Verify

```sh
node --test tests/                                # Node 22.15+, no npm install
python3 -B -m unittest discover -s tests -v       # builds both packages and installs them into a temporary home
herdr-app check ~/.config/herdr-app/mods/nostr-inbox   # on the UI computer
```

The Node tests load the mod with stand-ins for the `herdr`, `gpui-kit` and `gpui-base` modules and a recorded `nostr-agent`: sanitising of hostile text, the command line built for every action, machine discovery, the announcement rule, marking all as read (the question, the calls, progress, a failure), the filter (the popup, each group, what is kept), that a redraw cleans no text and sorts nothing, and a click-through of the dialog (mark read, both states, ticket, confirmed reply, reference). The stand-in element rejects any method the shipped Herdr mods don't use, which catches a mistyped name but is **not** a substitute for `herdr-app check` and for looking at the window. The Python tests cover the layout edit, the installer's backups and rollback, and both packages.
