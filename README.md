# yanota

Yet another note-taking app: an object-based notes app in the spirit of Capacities.
Notes, people, tasks, meetings, projects, notebooks and daily notes are all **objects**
that link to each other. Everything is stored as Markdown files in your Dropbox.

**Use it:** https://drosado.github.io/yanota/ (deployed from `master`; data stays in your browser
until you connect Dropbox).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design and roadmap.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
```

## Tests

```bash
npm test               # unit + component tests (Vitest, ~5 s)
npm run test:coverage  # same, with a coverage report
npm run test:e2e       # end-to-end in headless Chromium (Playwright; starts the dev server)
```

| Layer | Where | What |
|---|---|---|
| Core unit | `src/core/__tests__/` | Markdown/YAML format, links, repo, sync engine (conflicts, deletions, races, cursors), Dropbox adapter (OAuth PKCE, token refresh, 401/429, errors) with mocked `fetch` |
| Components | `src/ui/__tests__/` | Real app rendered in jsdom (Testing Library) on a fake IndexedDB: picker, fields, object page, editor commands, lists, calendar, settings, sync manager |
| End-to-end | `e2e/` | Real browser: mouse selection → objects, formatting, graph, calendar, persistence, and **two devices syncing through a fake Dropbox** (`e2e/fake-dropbox.ts`) via the real HTTP adapter |

CI (GitHub Actions) runs the type-check, unit/component tests, build and e2e tests on every pull
request; both jobs must pass before a PR can merge into `master`.

First e2e run: `npx playwright install chromium`. If Chromium fails with a missing `libnss3.so`, run
`sudo npx playwright install-deps chromium`, or without root `./scripts/setup-e2e-libs.sh`.

yanota works fully offline/local-only (data in the browser's IndexedDB) until you connect Dropbox.

## Connect Dropbox

In yanota → **⚙ Settings → Connect Dropbox**, sign in to Dropbox and allow access. yanota can only
read and write its own folder under `Dropbox/Apps/`, where every object is a Markdown file
(`notes/`, `tasks/`, `people/`, `daily/2026-11-27.md`, …). You can edit them with any editor;
Markdown files you add there are imported too. **Disconnect** revokes yanota's access.

Running your own copy at another address? Register your own Dropbox app (Scoped access, App
folder; permissions `files.metadata.read`, `files.content.read`, `files.content.write`; your
`…/auth/dropbox` redirect URI) and build with `VITE_DROPBOX_APP_KEY=<your key>`, or set the key
per browser under Settings → Advanced.

## Connect Google Calendar

yanota ships no Google client ID, so you create your own once in the Google Cloud console. It is
free, has no secret, and one client ID works for all your Google accounts (for example personal and
work).

1. At [console.cloud.google.com](https://console.cloud.google.com), create a project (any name,
   e.g. `yanota`).
2. **APIs & Services → Library**: enable the **Google Calendar API**.
3. **Google Auth Platform → Branding** (the OAuth consent screen): app name `yanota`, your email as
   support and developer contact. **Audience**: user type *External*, leave it in *Testing*, and
   add every Google account you will connect under **Test users**.
4. **Clients → Create client**: type **Web application**. Add the addresses you use yanota at:

   | | Authorized JavaScript origin | Authorized redirect URI |
   |---|---|---|
   | Hosted app | `https://drosado.github.io` | `https://drosado.github.io/yanota/auth/google` |
   | Dev server | `http://localhost:5173` | `http://localhost:5173/auth/google` |

   One client can hold both rows. A copy hosted elsewhere uses its own origin and
   `<origin><base>auth/google`.
5. Copy the **Client ID** (`….apps.googleusercontent.com`; no client secret is needed).
6. In yanota → **⚙ Settings → Google accounts → Google OAuth client ID**, paste it and **Save**.
   This is stored per browser (and per address: the hosted app and `localhost:5173` each need it
   once). A build can set it instead with `VITE_GOOGLE_CLIENT_ID`.
7. **Connect a Google account**, pick the account, and allow calendar access. While the app is in
   *Testing*, Google first warns that it is unverified: choose *Continue*. Repeat for a second
   account.

Google gives a browser app access for about an hour; after that the account shows *Reconnect*
(one click). Then choose where meetings go under **Settings → Meetings in Google Calendar**: a
default calendar and, optionally, rules by tag. A work account managed by Google Workspace may
need its admin to allow the app.

## Using it

- **Today** opens today's daily note (created on demand); ‹ › move between days.
- **Select text** in any note → bubble menu → *Task / Person / Meeting / Project / Note* creates that
  object and turns the selection into a link to it. *Link…* links to an existing object.
- **Ctrl+K**: search any object or create a new one.
- Each object has typed fields (status, due date, attendees, notebook…) and a *Linked from* section.
- **Tags**: every object has a Tags field. Type to find a tag, press Enter to create a new one
  (names are unique, case-insensitive). Click a tag pill to see everything with that tag; rename,
  recolor or delete it there.
- **Tasks**: five states — To do, Next up, In progress, On hold, Done. The Tasks page has a **List**
  and a **Board** (Kanban: drag a card to another column, or use its status menu), both filterable
  by tag (a task must have all selected tags).
- **Calendar**: daily notes, meetings (start), task/project deadlines; click a day to open its daily note.
  Drag a task to another day (or press Shift + arrow keys on it) to change its due date.
- **Graph**: all linked objects, or the neighbourhood of one object (🕸️ Graph button on any page).
- **Appearance**: ⚙ Settings → Appearance: theme (System / Light / Dark), palette (Default, Sepia,
  Nord), interface and editor fonts (system fonts, or bundled Inter, Source Serif 4, Atkinson
  Hyperlegible), text size and page width. Stored per browser; with Dropbox connected, *Sync
  appearance across devices* shares theme, palette and fonts with your other devices.
- **Backup**: ⚙ Settings → *Export as .zip* downloads every object as a Markdown file, in the same
  folders as in Dropbox. Until Dropbox is connected, your notes exist only in this browser, so
  export now and then.
- **Google accounts**: ⚙ Settings → *Google accounts* connects one or more Google accounts (for
  example personal and work) for their calendars. Google gives a browser app access for about an
  hour at a time, so an account then needs *Reconnect*. Each browser uses your own Google OAuth
  client ID, pasted once in that section.
- **Meetings in Google Calendar**: meetings with a start time are copied to Google Calendar, to the
  calendar chosen by their tag (e.g. `#work` → your work calendar) or to a default calendar.
  Edits, tag changes and deletions follow; changes made in Google are not copied back. A meeting's
  page says whether it is in Google Calendar, about to be copied, or waiting for a reconnect.

## AI agents (MCP)

`yanota-mcp` is an [MCP](https://modelcontextprotocol.io) server that gives Claude or another AI
agent **read-only** access to your notes: `search`, `list_objects`, `read_object` (fields, body and
backlinks), `list_tasks` and `agenda` (meetings, due tasks and projects, and daily notes between two
dates). It runs on your computer (Node 22 or later) and reads your files straight from Dropbox, so
it sees what the app has synced, whichever address you use the app at.

### Set it up

```bash
git clone https://github.com/drosado/yanota.git && cd yanota
npm install && npm run build:mcp           # writes dist-mcp/yanota-mcp.mjs
node dist-mcp/yanota-mcp.mjs login         # once: open the link, click Allow, paste the code Dropbox shows
```

Then add it to your agent, with absolute paths (`command -v node` prints Node's):

- **Claude Code**:
  `claude mcp add --scope user yanota -- /path/to/node /path/to/yanota/dist-mcp/yanota-mcp.mjs`,
  then check `/mcp` in a new session.
- **Claude Desktop**: Settings → Developer → Edit Config, then restart it:
  ```json
  { "mcpServers": { "yanota": { "command": "/path/to/node", "args": ["/path/to/yanota/dist-mcp/yanota-mcp.mjs"] } } }
  ```
  On Windows with yanota in WSL: `"command": "wsl.exe"` and `"args": ["/path/to/node", "/path/to/yanota-mcp.mjs"]`
  (paths inside WSL; `wsl.exe` does not read your shell profile, so give Node's full path).

Ask, for example, "What's on my yanota agenda this week?".

### Hosted app or dev server

The hosted app and the dev server (`npm run dev`) use the same Dropbox app, so they share one
folder and the MCP server reads the same notes for both. The only difference is where links to
objects point:

| You use yanota at | Run the server with |
|---|---|
| https://drosado.github.io/yanota/ | nothing extra (the default) |
| `npm run dev` | `--app-url http://localhost:5173/` |
| your own copy, with its own Dropbox app | `--app-key <its app key>` and `--app-url <its address>` (log in with the same `--app-key`) |

Add the options after the script path, e.g.
`claude mcp add --scope user yanota-dev -- node /path/to/dist-mcp/yanota-mcp.mjs --app-url http://localhost:5173/`.

When working on the server itself, run `npm run build:mcp` after each change and restart the agent
(or `/mcp` → reconnect). To try it without your real notes, point it at a folder:
`--dir <folder>` reads Markdown files laid out like the Dropbox folder (an unzipped *Export as
.zip* works), with no login.

### Good to know

- The Dropbox token is stored in `~/.config/yanota/dropbox.json` and a copy of your files in
  `~/.cache/yanota/`, both readable only by you. The first request downloads every file; later
  ones only what changed. `yanota-mcp logout` revokes the token and deletes both.
- After `git pull`, run `npm run build:mcp` again.
- `--dir` also works with the Dropbox desktop app's `Dropbox/Apps/yanota` folder.
- An agent reads whatever your notes contain, including text pasted from elsewhere; keep that in
  mind before letting it act on what it reads.

## Planned

Next features, from the *Yanota features* project (the full roadmap is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#roadmap)):

- [x] A simple way for Claude or another AI agent to read your notes: the [MCP server](#ai-agents-mcp)
- [ ] Filter the Tasks page (and other lists) by project
- [ ] Make sure the favicons and sidebar logo have a transparent background
- [ ] Checkbox markup in notes (low priority)
- [ ] Sync with Slack TODOs (low priority)

## License

yanota — an object-based note-taking app. Copyright (C) 2026 Daniel Rosado.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU
General Public License as published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without
even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
General Public License for more details: [LICENSE](LICENSE).

The production build includes `licenses.txt` with the licences of the bundled third-party code
(MIT, ISC, Apache-2.0, BSD-3-Clause), linked from ⚙️ Settings → About.
