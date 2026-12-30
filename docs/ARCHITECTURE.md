# yanota — architecture & roadmap

yanota ("yet another note taking app") is an object-based notes app in the spirit of
Capacities: everything is an **object** (note, person, task, meeting, project, notebook,
daily note), and objects link to each other.

## Guiding decisions

| Decision | Choice | Why |
|---|---|---|
| Platform | Browser web app first, Tauri wrapper later | Fastest to build; the core is platform-free TypeScript so Tauri (desktop + mobile) is a thin shell later. |
| Source of truth | One Markdown file per object, YAML front matter for fields | Human-readable, editable outside yanota, diff-friendly, Obsidian-friendly. No database file ever lives in cloud storage (they corrupt under multi-device sync). |
| Remote storage | Dropbox via its HTTP API (OAuth PKCE, app-folder access) | No Dropbox client needed; same code path as future S3 / Google Drive adapters. |
| Local working copy | IndexedDB (Dexie) | Offline editing, instant UI, queryable index (backlinks, calendar, graph). Rebuildable from the remote files at any time. |
| Editor | TipTap 3 (ProseMirror) block editor, stored as Markdown | Rich editing + selection → object, while files stay plain Markdown. |
| Links in content | Standard Markdown links with a custom scheme: `[Anna](yanota:01JD…)` | Valid Markdown everywhere; parsed as an ordinary link mark by the editor. |

## Layers

```
 ┌───────────────────────────── UI (React) ─────────────────────────────┐
 │ Sidebar · Object page (fields + editor + backlinks) · Lists ·         │
 │ Calendar · Graph · Quick switcher (Ctrl+K) · Settings                 │
 └───────────────▲──────────────────────────────────────────────────────┘
                 │ useLiveQuery (reactive reads) / repo.* (writes)
 ┌───────────────┴───────────── core/ (no React) ───────────────────────┐
 │ types.ts      object model + type schemas (fields per type)          │
 │ markdown.ts   object ⇄ "front matter + body" file                     │
 │ links.ts      outgoing-link extraction (ref fields + yanota: links)  │
 │ db.ts         Dexie: objects (indexed by type, links, dates), meta   │
 │ repo.ts       create/update/delete objects, daily notes, marks dirty │
 │ sync.ts       SyncEngine: pull (cursor) → merge → push (rev-checked) │
 │ storage/      RemoteStorage interface                                │
 │   dropbox.ts    Dropbox HTTP API adapter + OAuth PKCE                │
 │   memory.ts     in-memory adapter (tests, offline dev)               │
 │   (later) s3.ts, gdrive.ts, local-fs.ts (Tauri)                      │
 └──────────────────────────────────────────────────────────────────────┘
```

## Object model

Every object has `id`, `type`, `title`, `created`, `updated`, typed `props`, and a Markdown
`body`. Types are described by **schemas** (`core/types.ts`): a list of fields, each with a
kind (`text`, `date`, `datetime`, `select`, `ref`, `refs`, `tags`, `email`, `url`). Built-in
types today; user-defined types later just mean storing schemas as data (e.g.
`_types/<name>.yaml` in the remote) instead of code.

| Type | Fields |
|---|---|
| note | notebook (ref → notebook) |
| notebook | description |
| daily | date (one per day; id `daily-YYYY-MM-DD`) |
| task | status, priority, due, project (ref), assignee (ref → person) |
| meeting | start, end, location, attendees (refs → person), project (ref), gcalEventId |
| project | status, start, due |
| person | email, phone, organization, role |
| tag | color, description |

Every type except `tag` also has a **tags** field: ids of tag objects. Tags are objects
(`tags/<id>.md`) so renaming one updates it everywhere, each tag has a page listing what
carries it, and tags appear in backlinks and the graph. Tag names are unique
case-insensitively (`Repo.ensureTag`); deleting a tag removes it from all objects.
Known limitation: the same new tag created on two devices while offline becomes two tags
(a future merge action can fold them together).

### Remote file layout (Dropbox: `/Apps/<app name>/`)

```
notes/01JD8X….md        people/01JD8Y….md      tasks/…      meetings/…
projects/…              notebooks/…            daily/2026-11-27.md
```

The object id lives in the front matter; the path is derived from type + id, so renaming
a title never moves a file.

```markdown
---
id: 01JD8XQ3V8T2K9M4N6P0R5S7W1
type: task
title: Send budget draft to Anna
created: 2026-11-27T18:02:11.000Z
updated: 2026-11-27T18:05:40.000Z
status: todo
due: 2026-12-01
assignee: 01JD8Y2B4C6D8E0F2G4H6J8K0M
---
Context from [Weekly sync](yanota:01JD8Z…).
```

## Links & graph

`links.ts` derives each object's outgoing links from (a) `ref`/`refs` fields and (b)
`yanota:` links in the body. They are stored on the object as a multi-entry index, so
backlinks are a single indexed query and the graph is built straight from the index.

## Sync (core/sync.ts)

`RemoteStorage` is deliberately small so every backend can implement it:

```ts
list(cursor?) → { changed: {path, rev}[], deleted: path[], cursor, reset }
read(path)    → { content, rev }
write(path, content, expectedRev | null) → { rev }   // throws ConflictError on rev mismatch
remove(path, expectedRev?)  // deletes only that revision; ConflictError if it changed
```

Each local object keeps `remoteRev` (last rev seen) and a `dirty` flag.

1. **Pull**: incremental changes since the stored cursor (Dropbox `list_folder/continue`;
   S3 would diff a listing by ETag). Clean local copy → overwrite. Dirty local copy →
   **conflict**: the local edit stays, the remote version is kept as a
   "(conflicted copy)" object so nothing is lost.
2. **Push**: every dirty object is written with `expectedRev = remoteRev` (optimistic
   concurrency), and deletions are sent the same way, so a device never deletes an edit it
   has not seen. A rev mismatch triggers a pull and retry; for a deletion the remote edit
   wins and the object comes back. An object edited again while its deletion is being
   pushed is kept and uploaded as a new file.
3. Triggers: on edits (debounced), every 30 s, on window focus, and manually.

## Roadmap

**Phase 1 — MVP (this skeleton)**
- [x] Object model, built-in types, Markdown + YAML serialization
- [x] IndexedDB working copy, offline-first
- [x] Dropbox adapter (OAuth PKCE) + sync engine with conflict copies
- [x] Notebooks, notes, daily notes (today / any calendar day)
- [x] Block editor; select text → create task / person / meeting / project / note, replacing the selection with a link
- [x] Link to an existing object from a selection; quick switcher (Ctrl+K)
- [x] Typed fields panel per object; backlinks
- [x] Graph view (global + focused neighbourhood)
- [x] Calendar month view (daily notes, meetings, task deadlines)
- [x] Tags on every object (tags are objects with a color; tag page; inline create)
- [x] Daily notes exist only once written in: a day's page is unsaved until its first edit,
      empty daily notes are deleted (on leaving the day and at startup), and the calendar
      marks only days whose note has content

- [x] Export: Settings → Backup downloads every object as Markdown in a .zip, at the same paths
      as in remote storage (`core/export.ts`)

- [x] Task states (to do, next up, in progress, on hold, done; stored values of earlier versions
      kept) with colours; Tasks page with List and Kanban Board tabs, filterable by tag

**Next, in this order (agreed 2026-12-01)**
1. ✅ CI: GitHub Actions running typecheck, unit/component and e2e tests on pull requests,
   required to pass before merging into `master`
2. ✅ Hosting on GitHub Pages (https://drosado.github.io/yanota/, deployed by CI from `master`);
   ✅ Dropbox security review and one-click connect: a
   built-in yanota app key (a PKCE public client, so the key is not a secret) so users never
   create a Dropbox app themselves, token revocation on disconnect, a Content-Security-Policy;
   decide on an own domain, since the Pages origin `drosado.github.io` is shared with any other
   site published there (accepted for now). Also fixed in the review: switching Dropbox accounts
   no longer deletes local notes; untrusted front-matter keys are ignored
3. ✅ Preferences: themes, colour palettes, fonts, size, width; per device, with optional sync of
   theme, palette and fonts through `.yanota/preferences.md` in storage
4. Google Calendar, browser-only (no token server: Google gives a browser app ~1 h access
   tokens, renewed with one click):
   - ✅ Google accounts: connect several (e.g. personal and work) in Settings; sign-in in a
     popup, no Google script loaded
   - ✅ meetings pushed to Google Calendar (yanota → Google), the calendar chosen by the
     meeting's tag (e.g. `#work` → the work account's calendar) or a default; the rules are
     shared through `.yanota/calendar.md`
   - Google Drive storage waits for the desktop app, which can keep a permanent sign-in
5. Add a logo to the application, visible on the browser, github, desktop, mobile deployment.
6. Desktop app release: Tauri wrapper with installers for Windows, macOS and Linux, built
   and published by a CI release workflow (code signing, auto-update)
7. Mobile app release: Tauri mobile builds for Android and iOS, distributed through the app
   stores

**Phase 2**
- Google Calendar: two-way sync, or importing events (after pushing, above)
- Full-text search (MiniSearch over the local index)
- `[[` / `@` inline mention autocomplete in the editor
- More task views (by due date / project), embedded object queries in pages
- Calendar: ✅ drag a task to another day (or Shift + arrow keys) to change its due date; maybe meetings' start later
- Logo: ✅ browser favicon and sidebar logo (minimalist) and home-screen icon (apple); the desktop
  and mobile app icons come from `assets/logo/yanota-logo-apple-blue.png` with those releases;
  make sure the favicons and sidebar logo have a transparent background (the home-screen icon
  stays opaque: iOS shows transparency as black)
- AI agent access: ✅ a read-only MCP server (`src/mcp/`, stdio, Dropbox or a local folder);
  later creating notes and tasks
- Filter the other object lists by tag (tasks have it); merge duplicate tags
- Filter the Tasks page (and other lists) by project
- Checkbox markup (task lists) in the editor
- Sync with Slack TODOs
- Distinct generated colour per tag (today a new tag hashes its name onto 8 colours, so tags often share one)

**Phase 3**
- User-defined object types (schemas stored as data, schema editor UI)
- Additional storage adapters: S3, local folder (Tauri); import of an export zip
- Attachments / images (stored next to objects in the remote)
- Import from Joplin (markdown format)
