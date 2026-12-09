# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

`yanota` is an object-based note-taking app in the spirit of Capacities, written in TypeScript as
a browser app (React 19 + Vite), with a Tauri desktop/mobile wrapper planned. Everything is an
**object** — note, notebook, daily note, task, meeting, project, person, tag — and objects link to
each other. Data lives in the browser's IndexedDB and syncs to the user's Dropbox as one Markdown
file (YAML front matter + body) per object; more storage backends (S3, Google Drive) are planned.

The design, file format and phased roadmap are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) —
read it before structural changes, and tick its roadmap when a feature ships. This file focuses on
the conventions and commands Claude needs most.

## Common commands

npm on Node 26 LTS ([.nvmrc](.nvmrc); CI uses the same). Install dependencies before
starting work:

```bash
npm install
npm run dev                              # http://localhost:5173 (port is fixed; Dropbox OAuth redirects there)
npm run typecheck                        # tsc --noEmit, strict + noUnusedLocals/Parameters
npm test                                 # Vitest: core unit + UI component tests (~5 s)
npx vitest run src/core/__tests__/sync.test.ts
npx vitest run -t "conflicted copy"      # by test name
npm run test:coverage                    # Vitest with v8 coverage
npm run test:e2e                         # Playwright, headless Chromium; starts the dev server and a /yanota/ production preview itself
npx playwright test -g "tags"            # e2e by test name
npm run build                            # typecheck + production bundle in dist/
npm run build:mcp                        # the MCP server as one Node script, dist-mcp/yanota-mcp.mjs
```

There is no ESLint/Prettier and no pre-commit hook: run `npm run typecheck` and the test suites
yourself before committing; CI runs them again on the pull request. Match the existing style — 2-space indent,
single quotes, semicolons, lines up to ~140 columns, `import type` for type-only imports, relative
imports within `src/`.

Shell scripts are not covered by any check. Run `shellcheck --severity=style --enable=all` on
every `.sh` file you create or modify and fix what it reports before considering the change done;
if `shellcheck` is not installed, say so instead of skipping it silently.

`package.json` has version `0.1.0` and there is no release process yet; don't bump it unless asked.

The on-disk format is a contract with data that outlives any app version: users' files sit in
Dropbox, can be edited by other tools, and are read by older and newer builds of yanota. Changes
to [src/core/markdown.ts](src/core/markdown.ts) or to the fields in
[src/core/types.ts](src/core/types.ts) must keep parsing existing files — add new front-matter
keys as optional, never rename or repurpose one. The local IndexedDB schema is versioned with
Dexie in [src/core/db.ts](src/core/db.ts): changing `stores()` means adding `db.version(n + 1)`
with an `upgrade()` if existing rows need derived fields recomputed, never editing version 1. The
local database is a cache of the remote files, so a full re-download (Settings → Re-download) is
the recovery path, but only for changes that were already synced.

## Comments and docstrings

Keep prose in code sparse. Reading long comment blocks costs a human far more than it costs you
to write them, and reviewers push back on them.

- A doc comment (`/** … */`) is the caller's contract: what the function does, parameters, return,
  thrown errors, side effects, constraints on use. One line where that suffices — which for most
  private helpers it is, and the types often say the rest. Implementation detail, design
  rationale, and bug history do not belong there.
- A function's docs and comments must not describe its call sites ("called from the sync loop",
  "we are in this `finally`"). If the caller's context matters, comment the call site.
- Write a comment only for what the code cannot say: an external fact (a Dropbox API quirk,
  TipTap or browser behaviour), a non-obvious invariant, or why the tempting alternative is wrong.
  Before keeping one, subtract everything inferable from the surrounding code; if nothing is
  left, delete it.
- One or two sentences, stating the fact without arguing for it. Neutral register: no rhetorical
  build-up, no drama, no colloquialisms. State each fact once, in the one place it is
  load-bearing.
- Never substitute a figure of speech for the mechanism. "Escape hatch", "safety net", "belt and
  braces", "the algorithm gives up" read as explanation while asserting nothing checkable. Name
  the parameter, the condition, and the consequence instead. This applies to explanations and PR
  descriptions as much as to code.
- Narrative — how a bug worked, which alternatives were rejected, review history — goes in the
  commit message and PR description. Behaviour worth keeping goes in a test.
- No API documentation is generated (no TypeDoc), so doc comments are read only in the source and
  in editor hovers. Put a `/** */` on an exported symbol, interface field or type when its
  contract isn't evident from the name and type; use a plain `//` comment for anything that is
  not part of the contract.

## Architecture

### Platform-free core
[src/core/](src/core/) holds the object model, file format, local database, repository and sync
engine, with no React, router or DOM dependency, so the Tauri wrapper can reuse it unchanged. The
one exception is the OAuth redirect helpers in
[src/core/storage/dropbox.ts](src/core/storage/dropbox.ts) (`startDropboxAuth`,
`finishDropboxAuth`), which need `window` and `sessionStorage`. UI code lives in
[src/ui/](src/ui/); app-wide singletons (`db`, `repo`, `syncManager`, Dropbox config) are in
[src/app.ts](src/app.ts).

### MCP server
[src/mcp/](src/mcp/) is `yanota-mcp`, a Node program giving AI agents read-only access over MCP
(stdio). It implements the protocol itself (JSON-RPC, tools only; no SDK) and reuses the core's
file format and `DropboxStorage`. `Mirror` keeps a local copy of the files through any
`RemoteStorage` (Dropbox, or `FolderStorage` for `--dir`), downloading only changed files;
`NoteIndex` answers the tools from that copy. Node-only code (`node:fs`, the CLI in `main.ts`)
stays in `src/mcp/`, never in `src/core/`. Dropbox sign-in there is PKCE without a redirect URI:
Dropbox shows a code the user pastes. Tool output is the user's content and reaches the agent
as data; the server's `instructions` say so.

### Object model and files
Types are **schemas as data** in [src/core/types.ts](src/core/types.ts) (`BUILTIN_TYPES`: fields
with a `kind` — text, date, datetime, select, ref, refs, tags, email, url), so user-defined types
can later be loaded from storage instead of code. A new built-in type is a new entry there plus
its folder; field editors in [src/ui/PropertiesPanel.tsx](src/ui/PropertiesPanel.tsx) dispatch on
`kind`. A `select` field lists its stored values in `options` and may give each a label and colour
in `choices` (task states use `TASK_STATUSES`). Stored values never change meaning, since files
outlive app versions: add new values instead of renaming old ones.

- A file's path comes from type + id (`objectPath`: `tasks/<id>.md`; daily notes
  `daily/YYYY-MM-DD.md` with id `daily-YYYY-MM-DD`), never from the title, so renames never move
  files. A row keeps the path it was synced at (`StoredObject.path`).
- `ref`/`refs`/`tags` fields store object **ids**. Links in Markdown bodies are standard links
  with the `yanota:` scheme, `[label](yanota:<id>)`. Ids must match `[A-Za-z0-9_-]+` or links to
  them cannot be parsed; `parseObject` derives such an id from the path for files written by other
  tools.
- Daily notes are created by their first edit: a day's page shows `virtualDaily(date)` until
  then, and `Repo.update` creates the note when a `daily-YYYY-MM-DD` id does not exist yet.
  Empty daily notes (`isEmptyDaily`) are deleted when their page is left and at startup.
- Tags are objects (`tags/<id>.md`, with a color). Every type except `tag` gets the `tags` field,
  appended by the loop at the end of `BUILTIN_TYPES`. Tag names are unique case-insensitively:
  create them through `Repo.ensureTag`, never `repo.create('tag', …)` from user input.

### Local database and writes
[src/core/db.ts](src/core/db.ts) (Dexie) stores `StoredObject`: the object plus derived index
fields — `links` (outgoing links; multi-entry, so backlinks are one indexed query), `calDates`,
`pathKey` — and sync state (`remoteRev`, `dirty`, `deleted` as 0/1, `version`). `toStored`
recomputes the derived fields; never write a row without it.

All local writes go through `Repo` in [src/core/repo.ts](src/core/repo.ts): it bumps `version`,
marks the row `dirty`, and fires `onChange`, which schedules a sync. Deletion of a synced object is
a tombstone (`deleted: 1`) until the remote delete is pushed. An operation that changes several
objects runs in one Dexie `rw` transaction so it happens completely or not at all (see
`Repo.remove` for tags, which also untags every object).

### Sync and storage adapters
Every backend implements the small `RemoteStorage` interface in
[src/core/storage/types.ts](src/core/storage/types.ts) — `list(cursor)`, `read`, and
`write(path, content, expectedRev)` and `remove(path, expectedRev)`, both throwing
`ConflictError` when the file is no longer at the revision last seen.
[src/core/sync.ts](src/core/sync.ts) does the rest: pull (incremental by cursor, full listing on
reset), then push dirty rows with optimistic concurrency. When both sides changed, the local edit
wins and the remote version is kept as a "(conflicted copy …)" object; nothing is dropped.

- Remote paths are compared lower-cased (`pathKey`): Dropbox reports deletions in lower case.
- `ChangeSet.deleted` holds deleted folders as well as files: Dropbox reports a deleted folder as one
  entry, without its files, so a deletion applies to everything under that path (`isUnder`).
  `MemoryStorage.removeFolder` simulates it.
- yanota's own files in storage (`RESERVED_PATHS`, so far `.yanota/preferences.md`) are never
  objects. The synced appearance preferences reach the engine through a `SettingsChannel`; the
  newer change (`updated`) wins, with no conflicted copy.
- Any merge decision is made inside a transaction that re-reads the local row *after* the remote
  read; a decision based on a row read before a network call can overwrite edits made meanwhile.
- A new backend: implement `RemoteStorage`, test it with mocked `fetch` like
  [src/core/__tests__/dropbox.test.ts](src/core/__tests__/dropbox.test.ts), and add a fake for
  the e2e suite like [e2e/fake-dropbox.ts](e2e/fake-dropbox.ts).

### UI conventions
- Reads are reactive with `useLiveQuery` (dexie-react-hooks). After a route parameter changes it
  returns the *previous* result until the new query resolves, so return the key with the result
  and ignore mismatches (`live?.id === id` in [src/ui/ObjectPage.tsx](src/ui/ObjectPage.tsx)).
- Inputs that save asynchronously must not overwrite what the user is typing: follow outside
  updates only while unfocused, and save after a short debounce *and* immediately on blur and
  unmount (`TitleInput`, `TextInput`, the editor).
- The editor ([src/ui/Editor.tsx](src/ui/Editor.tsx)) is TipTap 3 with `@tiptap/markdown`; the
  body is stored as Markdown with trailing whitespace trimmed. A click on a `yanota:` link
  navigates only if the pointer moved ≤ 4 px since mouse-down, so drag-selecting link text does not
  follow it.
- The app is served under a base path: `/` locally, `/yanota/` on GitHub Pages
  (`BASE_PATH` at build time). Navigate with the router (`<Link>`, `navigate`), which applies the
  base; never write root-relative URLs by hand (`href="/o/…"`). For browser paths and absolute
  URLs use `routeOf` and `appUrl` in [src/app.ts](src/app.ts) (the Dropbox redirect URI uses
  `appUrl`). The `pages` Playwright project tests a production build under `/yanota/`.
- Appearance: [src/ui/preferences.ts](src/ui/preferences.ts) stores preferences per browser and
  applies them to `<html>` (`data-mode`, `data-palette`, `--font-*`, `--font-size`,
  `--editor-width`) before the first render. Colours exist only as variables in
  [src/ui/styles.css](src/ui/styles.css), defined per palette and mode; text on an accent
  background uses `--on-accent`, never a fixed colour.
  [src/ui/__tests__/palettes.test.ts](src/ui/__tests__/palettes.test.ts) checks every palette in
  both modes for WCAG AA contrast, so a new or changed colour must pass it. The one exception to
  "colours only as variables" is the palette swatches in Settings (they show inactive palettes);
  the same test checks they match their palette.
- The logo's 1024 px sources are in [assets/logo/](assets/logo/). The favicons
  (`public/favicon-*.png`) and the sidebar logo (`src/ui/logo.png`) come from the minimalist one,
  cropped to the tile; `public/apple-touch-icon.png` comes from the apple one, made opaque with the
  tile colour because iOS shows transparency as black.
- Logic worth unit-testing is kept out of components as plain functions (e.g. `buildGraph` in
  [src/ui/graphData.ts](src/ui/graphData.ts), `syncLabel` in
  [src/ui/Sidebar.tsx](src/ui/Sidebar.tsx)). Routes are declared in
  [src/ui/App.tsx](src/ui/App.tsx); the graph view is lazy-loaded to keep its library out of the
  main bundle.

### Configuration and secrets
There is no backend and no secret: Dropbox uses OAuth 2 with PKCE and an *App folder* app, so an
app key identifies the application, not a user, and is public. yanota's own key is
`BUILTIN_DROPBOX_APP_KEY` in [src/config.ts](src/config.ts); a build can replace it with
`VITE_DROPBOX_APP_KEY` (for copies deployed at another address, which need their own Dropbox app),
and a browser can override it under Settings → Advanced (`localStorage`). The redirect URI is
`<origin><base>auth/dropbox` (`https://drosado.github.io/yanota/auth/dropbox` when hosted) and must
be registered in the Dropbox app exactly, so open the dev server as `localhost:5173`, not
`127.0.0.1`.

Google accounts (calendars) also need no secret, but yanota ships no Google client ID (the owner's
decision): each browser pastes its own under Settings → Google accounts, or a build sets
`VITE_GOOGLE_CLIENT_ID`; never add one to the source. Redirect URI
`<origin><base>auth/google`. Google gives a browser app only access tokens (about an hour, no
refresh token), so an account needs a new sign-in after that; [src/core/google.ts](src/core/google.ts)
talks to Google over plain HTTP and the sign-in runs in a popup, with no Google script on the page.
Several accounts can be connected at once (`src/ui/googleAccounts.ts`).

Meetings are pushed to Google Calendar one way by `CalendarPusher`
([src/core/calendarPush.ts](src/core/calendarPush.ts)): the calendar comes from the tag rules in
`.yanota/calendar.md` (a `SyncedFile`, [src/core/syncedFile.ts](src/core/syncedFile.ts), synced like
the appearance file). Where a meeting was pushed is stored in its hidden front-matter fields
`gcalAccount`, `gcalCalendar`, `gcalEventId` and `gcalHash`, so every device knows the event; a
per-device list in `meta` (`gcal.pushed`) lets a deleted meeting's event be removed. Meetings for an
account without a valid token wait until it is reconnected.

Security rules for this code:
- Production builds carry a Content-Security-Policy (`CSP` in [vite.config.ts](vite.config.ts)):
  scripts only from the origin, network only to the origin and the Dropbox and Google API hosts. A
  new external service must be added to `connect-src` deliberately; never add `'unsafe-eval'`,
  inline scripts or third-party scripts (such as Google's sign-in library). `index.html` sets `referrer` to `no-referrer`.
- Tokens are in `localStorage`, readable by any script on the origin; the CSP is what keeps foreign
  scripts out. Disconnect revokes the token at Dropbox or Google, and reconnecting Dropbox revokes
  the previous one. The Google sign-in reply is accepted only with the `state` of the sign-in
  that requested it.
- The sync engine records the storage account (`RemoteStorage.accountId`, for Dropbox the app key
  and the account, since each app has its own folder); when a different account or app connects, local objects are uploaded to it as new instead of being matched against its
  listing (which would read as "everything was deleted").
- Files from storage are untrusted input: a `__proto__` front-matter key is ignored (assigning it
  would replace the fields object's prototype; every other key is kept, per the file contract), and the editor neutralizes dangerous link
  schemes and raw HTML ([src/ui/__tests__/security.test.tsx](src/ui/__tests__/security.test.tsx)).

Tests never reach Dropbox or Google: unit tests mock `fetch`, and e2e tests intercept their
endpoints with `FakeDropbox` and `FakeGoogle` ([e2e/fake-google.ts](e2e/fake-google.ts), which also
plays the sign-in page).

## Tests

Three layers; add tests at the lowest layer that can observe the behaviour, and add a regression
test with every bug fix.

- **Core unit** — [src/core/__tests__/](src/core/__tests__/), Node environment, IndexedDB from
  `fake-indexeddb`. Use `freshDb()`, `clock()` and `device(remote)` from
  [src/core/__tests__/helpers.ts](src/core/__tests__/helpers.ts); `MemoryStorage` simulates the
  remote, and its `externalWrite` simulates another device.
- **UI components** — [src/ui/__tests__/](src/ui/__tests__/). Each file starts with
  `// @vitest-environment jsdom`. Render the real app at a route with `renderAt(path)` and clear
  data with `resetDb()` from [src/ui/__tests__/helpers.tsx](src/ui/__tests__/helpers.tsx);
  `screen.getByTestId('location')` shows the current route. jsdom has no layout, so
  [src/test-setup.ts](src/test-setup.ts) stubs the APIs ProseMirror and floating-ui call; drive
  the editor through its commands (`document.querySelector('.tiptap').editor`). Fake timers also
  stall fake-indexeddb: spy on the function instead of advancing time through a database write.
- **End-to-end** — [e2e/](e2e/), Playwright against the dev server (the `pages` project: a
  production preview under `/yanota/`). Real mouse selection, the
  graph canvas and multi-device sync belong here. Navigate in-app (click links) after an edit:
  `page.goto` right after typing can unload the page before IndexedDB writes commit.

Before calling a test suite done, run it at least three times and once under `npm run
test:coverage` (slower, which exposes timing assumptions), and check that each new test fails
when the behaviour it covers is broken.

First e2e run on a machine: `npx playwright install chromium`. If Chromium cannot load
`libnss3.so`, run `sudo npx playwright install-deps chromium`, or without root
[scripts/setup-e2e-libs.sh](scripts/setup-e2e-libs.sh) — [playwright.config.ts](playwright.config.ts)
picks those libraries up automatically.

## Build & CI

`npm run build` type-checks and writes a static single-page app to `dist/`, including a
`404.html` copy of `index.html`: GitHub Pages serves it for unknown paths, so deep links such as
`/yanota/o/<id>` and the Dropbox redirect `/yanota/auth/dropbox` load the app.

The app is published at **https://drosado.github.io/yanota/** by the CI workflow's `deploy`
job: on pushes to `master` only, after both checks pass, built with `BASE_PATH=/yanota/`. Only
that job has `pages: write`, and the `github-pages` environment accepts deployments from
`master` only. Known risk, accepted for now: browser storage is per origin, so any other site
published under `drosado.github.io` could read yanota's `localStorage` (the Dropbox refresh token)
and IndexedDB (the notes). yanota is the only Pages site on the account; before publishing
another one, move yanota to its own domain or subdomain.

CI is GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)), on every pull request
and push to `master`, with two check jobs: **Typecheck, unit tests, build** and **End-to-end tests**
(uploads Playwright traces when it fails; retries a failed e2e test once, and a test that then
passes is listed as flaky in the job log — fix it in a follow-up PR rather than ignoring it). Both are required checks in the `master` ruleset, so
a pull request cannot merge while either fails. Actions are pinned to commit SHAs with the
version in a comment; update both together. The workflow token is read-only except in the `deploy` job. There is no release
process yet. The repository is `drosado/yanota` on GitHub (public), default branch `master`.

Never commit or push directly to `master`: every change goes through a pull request from a
feature branch (the `open-pr` skill in [.claude/skills/open-pr/](.claude/skills/open-pr/) runs that
workflow). Never merge a pull request yourself.

## Licensing

yanota is **GPL-3.0-or-later** ([LICENSE](LICENSE), `license` in package.json), copyright Daniel
Rosado. A new dependency must have a GPLv3-compatible licence (MIT, ISC, BSD, Apache-2.0, OFL for
fonts, LGPL/GPL v3; not GPLv2-only, not proprietary or "non-commercial"); check before adding it.
The production build writes `licenses.txt` (the `yanota-licenses` plugin in
[vite.config.ts](vite.config.ts)) with the licence of every third-party package in the bundle; a
package without a licence file needs its text in [licenses/](licenses/), or the build fails. The
plugin reads the modules of the JS chunks, which includes CSS imported from JS (the bundled fonts in
[src/ui/fonts.ts](src/ui/fonts.ts) are covered that way); a third-party asset referenced in some
other way needs its licence added. The "Source code" link points at
the exact commit of CI builds (`GITHUB_SHA`, via `sourceUrl()`).
Settings → About links the source code, which is how the hosted app offers its source.

## Pinned-dependency gotchas

`package.json` uses caret ranges and `package-lock.json` holds the exact versions. These packages
must move together — leave them alone unless you're explicitly doing the upgrade:

- `vitest` and `@vitest/coverage-v8` must be the same version (currently `5.1.2`).
- `@playwright/test` must match the installed browser build (currently `1.65.1`); after upgrading
  it, run `npx playwright install chromium`.
- All `@tiptap/*` packages must be the same version (currently `3.35.0`). Mixed versions can pull
  in two copies of the ProseMirror packages, which type-checks but fails in the browser; run the
  e2e suite after any TipTap upgrade.
- `typescript` is 7.x (the native compiler). [vite.config.ts](vite.config.ts) imports
  `defineConfig` from `vitest/config` so its `test` block type-checks.
