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

## Connect Dropbox (one-time)

1. Create an app at <https://www.dropbox.com/developers/apps>: **Scoped access**, **App folder**.
2. Permissions tab: enable `files.metadata.read`, `files.content.read`, `files.content.write` → Submit.
3. Settings tab → OAuth 2 → Redirect URIs: add `http://localhost:5173/auth/dropbox`
   (open the app via `localhost`, not `127.0.0.1`, so the redirect matches).
4. In yanota → ⚙ Settings, paste the **App key** and click **Connect Dropbox**.
   (Or put `VITE_DROPBOX_APP_KEY=…` in `.env.local`.)

Files appear in `Dropbox/Apps/<app name>/` (`notes/`, `tasks/`, `people/`, `daily/2026-11-27.md`, …).
You can edit them with any editor; Markdown files you add there are imported too.

## Using it

- **Today** opens today's daily note (created on demand); ‹ › move between days.
- **Select text** in any note → bubble menu → *Task / Person / Meeting / Project / Note* creates that
  object and turns the selection into a link to it. *Link…* links to an existing object.
- **Ctrl+K**: search any object or create a new one.
- Each object has typed fields (status, due date, attendees, notebook…) and a *Linked from* section.
- **Tags**: every object has a Tags field. Type to find a tag, press Enter to create a new one
  (names are unique, case-insensitive). Click a tag pill to see everything with that tag; rename,
  recolor or delete it there.
- **Calendar**: daily notes, meetings (start), task/project deadlines; click a day to open its daily note.
- **Graph**: all linked objects, or the neighbourhood of one object (🕸️ Graph button on any page).
- **Backup**: ⚙ Settings → *Export as .zip* downloads every object as a Markdown file, in the same
  folders as in Dropbox. Until Dropbox is connected, your notes exist only in this browser, so
  export now and then.
