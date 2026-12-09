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
backlinks), `list_tasks` and `agenda` (meetings, due tasks and projects, and daily notes between two dates). It
runs on your computer and reads your files straight from Dropbox.

```bash
npm install && npm run build:mcp           # writes dist-mcp/yanota-mcp.mjs
node dist-mcp/yanota-mcp.mjs login         # once: open the link, allow access, paste the code
claude mcp add yanota -- node "$PWD/dist-mcp/yanota-mcp.mjs"   # Claude Code
```

For Claude Desktop, add the same command under `mcpServers` in its config file (on Windows with
yanota in WSL: `"command": "wsl.exe", "args": ["node", "/path/to/yanota-mcp.mjs"]`).

- The Dropbox token is stored in `~/.config/yanota/dropbox.json` and a copy of your files in
  `~/.cache/yanota/`, both readable only by you. `yanota-mcp logout` revokes the token and deletes both.
- `--dir <folder>` reads a folder instead of Dropbox: the Dropbox desktop app's `Dropbox/Apps/yanota`,
  or an unzipped export.
- `--app-url <url>` sets the address used in links to objects (default: the hosted app).
- An agent reads whatever your notes contain, including text pasted from elsewhere; keep that in
  mind before letting it act on what it reads.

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
