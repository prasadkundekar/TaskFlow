# TaskFlow

TaskFlow is a task manager that runs entirely in your browser. A small PHP file serves the page; everything else is plain HTML, CSS and JavaScript (no framework, no build step). Your tasks are stored in the browser's LocalStorage on your own computer. There is no server-side code that handles data, no database and no account.

It started as a simple to-do list and was upgraded in stages into a multi-view app with a dashboard, undo, theming, accessibility work and cross-tab synchronisation.

![TaskFlow dashboard in light mode](docs/screenshots/dashboard-desktop-light.png)

## Main features

- **Tasks:** add, edit, delete, complete and reopen tasks, each with a title, optional description, priority (Low, Medium, High) and optional due date. Duplicate titles are refused.
- **Five views:** Dashboard, My Day, Upcoming, All Tasks and Completed, reachable by URL hash (`#/dashboard`, `#/my-day`, `#/upcoming`, `#/all`, `#/completed`).
- **Dashboard:** summary cards, a seven-day completion chart (with a text alternative and data table), breakdowns by priority and status, and recent activity.
- **Search and sort:** live search; sort by manual order, priority or due date.
- **Undo:** undo for completing, reopening and deleting a task, from the notification or with Ctrl/Cmd+Z. Undo refuses to run if the task was changed in another tab, so it never overwrites newer data.
- **Themes:** light, dark and system (follows your operating system).
- **Import / export:** save your tasks as a JSON file and load them back later. Clear all removes every task (there is a confirmation, but no undo).
- **Several tabs:** changes made in one tab appear in the others, and simultaneous writes from two tabs do not lose each other's changes.
- **Responsive and accessible:** bottom navigation on phones, an icon rail on tablets and a full sidebar on desktops; keyboard operable, with screen-reader announcements; checked with axe-core in both themes.
- **Migration:** data from the original version of the app (the `tasks` LocalStorage key) is migrated automatically. The old data is left untouched and a backup copy is kept.

| Mobile | Dark dashboard |
| --- | --- |
| ![All Tasks on a phone](docs/screenshots/all-mobile-light.png) | ![Dashboard in dark mode](docs/screenshots/dashboard-desktop-dark.png) |

More screenshots are in [`docs/screenshots`](docs/screenshots).

## Technology stack

- **PHP** serves `index.php` (the page shell and the navigation markup) and sends security headers. It is used only for that.
- **HTML, CSS and JavaScript (ES modules)** for the whole application. No framework, bundler or runtime dependencies.
- **Browser LocalStorage** for data; the **Web Locks API** (when available) to serialise writes between tabs.
- **Node.js** with its built-in test runner for unit tests, and **Playwright** plus **axe-core** for end-to-end and accessibility tests (development dependencies only).

## Architecture overview

```
 index.php  ──►  assets/js/app.js  (wires everything together)
                      │
          ┌───────────┼─────────────────────┐
          ▼           ▼                     ▼
     ui/*.js      core/store.js        core/selectors.js, view-models.js,
  (DOM, router,   (operations, locks,   dashboard-model.js, ranges.js
   toasts, theme)  sync, undo)          (pure functions: no DOM, no storage)
                      │
                      ▼
        core/storage.js, schema.js, legacy.js, tasks.js, dates.js, exchange.js
        (data rules, validation, migration, import/export)
```

- **`assets/js/core`** holds the data layer. Most of it is pure and unit tested. `store.js` applies *operations* (add, edit, complete, delete, import and so on) to the latest data read from LocalStorage and writes the result back; it never keeps its own copy as the source of truth.
- **`assets/js/ui`** renders with `createElement` and `textContent` only. Task text is never inserted as HTML.
- **`assets/js/app.js`** handles events (one delegated listener on the main area), routing, focus management, undo and notifications. Only the visible view is painted; the others are painted when opened.
- **Design tokens** (colours, spacing, type) live in `assets/css/tokens.css`; a test checks that the other stylesheets use tokens rather than hard-coded colours.

## Project structure

```
index.php               page shell (PHP) and security headers
styleguide.php          developer-only design preview (answers on localhost only)
assets/
  css/                  tokens, base, layout, components, shell, dashboard
  icons/                SVG sprite, favicon and icon licence notes
  js/
    app.js              application entry point
    theme-init.js       sets the theme before first paint
    core/               data layer: store, storage, schema, selectors, dashboard model, ...
    ui/                 router, shell, views, dashboard, dialogs, toasts, theme
tests/
  js/                   unit tests (node:test)
  e2e/                  browser tests (Playwright, axe-core) and the page-object driver
  support/              test helpers
  verify-frozen.mjs     checksum guard for the data layer (see "Running the tests")
docs/screenshots/       screenshots used in this README
legacy/                 earlier versions of the page and script, kept for reference
style.css, scroll.js    legacy files from the original version (not loaded by the app)
package.json            test scripts and dev dependencies
LICENSE                 MIT
```

## Prerequisites

To **use** the app you need:

- **PHP** (command line). It was developed and tested with PHP 8.3.
- A modern browser (tested in Chromium; the app relies on ES modules, LocalStorage and CSS custom properties).

To **run the tests** you also need:

- **Node.js** (developed and tested with Node 22) and npm.
- The Chromium browser that Playwright downloads (see below).

## Installation

### Windows

1. Install PHP: download a "Thread Safe" or "Non Thread Safe" zip for Windows from <https://windows.php.net/download/>, unzip it (for example to `C:\php`) and add that folder to your `PATH`. Check it with `php -v` in a new Command Prompt or PowerShell window.
2. Install Git from <https://git-scm.com/download/win> (or download the repository as a ZIP from GitHub and unzip it).
3. Open PowerShell and run:

```powershell
git clone https://github.com/prasadkundekar/To-Do-List.git
cd To-Do-List
```

### Linux / macOS

1. Install PHP with your package manager, for example `sudo apt install php-cli` (Debian/Ubuntu) or `brew install php` (macOS with Homebrew). Check it with `php -v`.
2. Then:

```bash
git clone https://github.com/prasadkundekar/To-Do-List.git
cd To-Do-List
```

## Run locally

From the project folder, on any system:

```bash
php -S localhost:8000
```

Open <http://localhost:8000/> in your browser. Stop the server with `Ctrl+C`.

The app must be opened through that address. Opening `index.php` by double-clicking it will not work, because the browser blocks JavaScript modules on `file://` pages and PHP has to run.

## Running the tests

Install the development dependencies once, then download Playwright's browser:

```bash
npm install
npx playwright install chromium
```

(On some Linux systems you may also need `npx playwright install-deps chromium`.) Then:

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests (Node's built-in runner). |
| `npm run test:e2e` | Browser tests: starts `php -S` on a free port and drives Chromium. `php` must be on your `PATH`. |
| `npm run verify:frozen` | Confirms the data-layer files and their original tests are byte-for-byte unchanged since they were baselined. |
| `npm run test:all` | `npm test` followed by `npm run test:e2e`. |

## How data is stored and kept in sync

All data lives in your browser's LocalStorage, under these keys:

| Key | Content |
| --- | --- |
| `taskflow:v2` | The current data: `{ version: 2, tasks: [...], prefs: { sort } }`. |
| `taskflow:theme` | `light`, `dark` or `system`. |
| `taskflow:ui` | Sidebar state. |
| `tasks` | Data from the original app version. Read for migration, never modified. |
| `taskflow:legacy-backup` | A verbatim copy of the old data, taken when it is migrated. |
| `taskflow:corrupt:<time>` | A verbatim copy of a stored document that could not be read, kept before the app starts fresh. |

Each task has `id`, `title`, `description`, `priority`, `status`, `dueDate` (a local `YYYY-MM-DD`), `createdAt`, `updatedAt` and `completedAt`. Titles are limited to 200 characters and descriptions to 2,000.

**Writes.** Every change is an operation applied to the *latest* stored data (read again just before writing), not to what the page remembers. Where the browser supports the Web Locks API, writes run inside a lock named `taskflow:v2:write`, so two tabs writing at the same moment take turns instead of overwriting each other.

**Sync.** Other tabs refresh when the browser's `storage` event fires and also when a tab regains focus or becomes visible again. Theme and sidebar settings are deliberately not synced. If another tab changes or deletes a task you are editing, you are told.

**Storage problems.** If LocalStorage is blocked or full, the app tells you and does not pretend a change was saved.

## Import and export

- **Export:** on **All Tasks**, choose **Export**. A file named like `taskflow-export-YYYY-MM-DD.json` is downloaded containing all of your tasks.
- **Import:** choose **Import** and pick a TaskFlow export (or an array exported from the original version of the app). Tasks are *added* to the ones you have; a task whose id or title already exists is skipped, and nothing is overwritten.
- **Limits:** files up to 5 MB and 5,000 tasks. Anything else is rejected with a message and your tasks are left as they were.
- **Backups:** the file is plain JSON. Keep it somewhere safe; clearing your browser's site data deletes the tasks stored in that browser.

## Security notes

- Task text is always shown with `textContent`, never as HTML, and imported files are validated field by field.
- `index.php` sends a Content-Security-Policy (`script-src 'self'`, `style-src 'self'`, no inline scripts or styles, no third-party origins), `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and `Permissions-Policy` headers. The app makes no network requests apart from loading its own files.
- This is a single-user, browser-local app with no login. Anyone who can use your browser profile can read your tasks, and browser extensions or other scripts on the same origin could read LocalStorage. Do not store secrets in tasks.
- If you deploy it, serve it over HTTPS (this also enables Web Locks outside `localhost`).

## Known limitations

- **No accounts or cloud sync.** Data stays in one browser on one device. Use export/import to move it.
- **Browser storage limits.** LocalStorage holds roughly 5 MB per site in most browsers; a very large task list can fill it.
- **Large lists.** The task list is not virtualised. About 300 tasks feel instant; at 1,000 to 2,000 tasks, typing in search or ticking a task takes a noticeable fraction of a second.
- **Undo** covers only the most recent complete, reopen or delete, while its notification is visible. Clear all and import cannot be undone.
- **Web Locks** is not available in every browser or on insecure origins; the app then falls back to its plain read-modify-write, which is correct except when two tabs write within a few milliseconds of each other.
- **Tested in Chromium** (Playwright). Other browsers have not been tested automatically.
- **Accessibility** was checked with axe-core and keyboard tests; it has not been tested with a real screen reader.
- **Legacy files** (`style.css`, `scroll.js`, `legacy/`) from the original version are kept but unused.

## Future improvements

- Optional virtualised or incremental list rendering for very large lists.
- Recurring tasks and reminders.
- Tags or projects.
- Optional sync across devices (this would need a backend, which is out of scope today).
- Manual screen-reader testing and testing in Firefox and Safari.

## License

Released under the [MIT License](LICENSE), copyright (c) 2025 Prasad Kundekar. The icon sprite includes shapes that follow the Feather icon set (MIT); see [`assets/icons/LICENSE-ICONS.txt`](assets/icons/LICENSE-ICONS.txt).
