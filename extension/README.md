# The job tracker extension (proof of concept)

A Chrome extension that reads a LinkedIn job page and sends the posting to your tracker. The
tracker adds it (or finds the one it already is), records how it arrived, and stores the full
text in Open Notebook when that is set up. The posting then waits on the board, unscored.

It never submits a form, ticks a consent box, or fills anything in. It writes no stage, no
score, no question answer and no priority rank.

## What it does

- **The toolbar icon** is a briefcase. It is greyed out on every site except the supported
  ones: LinkedIn job pages (`https://www.linkedin.com/jobs/view/…`) and the application-form
  hosts Greenhouse, Teamtailor job paths, Ashby and Lever. The list is in
  [src/sources.ts](src/sources.ts).
- **Clicking the icon** puts a small floating button on the page; clicking it again removes it.
  The button opens a menu that depends on the site:
  - On a LinkedIn job page: **Extract job posting**, and **Save search** (coming soon).
  - On a form host: **Fill in form** (coming soon; nothing is filled in this version).
- **Extract job posting** reads the title, the company, the apply state (closed, external,
  Easy Apply or unknown), the external destination without its query string, and the full
  description. You can correct the title and company before you press **Save to tracker**.
  The widget then says whether the posting was added, updated or already known, with its id.
  When the tracker already has a posting with the same company and title under another key,
  the capture is recorded on it but its text is not stored there, and the widget asks you to
  check it is the same job.

No content script runs on any page until you click the icon there.

## Try it

All commands run on your Mac, in the repository folder.

1. Build the extension into `extension/dist`:

   ```bash
   bun run build:extension
   ```

2. Start the tracker with the socket on. Postgres must be running (`bun run db:up`):

   ```bash
   EXTENSION_WS_PORT=3002 bun run serve
   ```

3. Load it in Chrome: open `chrome://extensions`, switch on **Developer mode** (top right),
   click **Load unpacked**, and pick the `extension/dist` folder.
4. Open the extension's options: on `chrome://extensions`, click **Details** on "Job tracker",
   then **Extension options**. Set:
   - **Tracker socket address**: `ws://localhost:3002/extension`
   - **API token**: one minted on the tracker's Tokens page, or the `API_KEY`.
5. Open a LinkedIn job page (`https://www.linkedin.com/jobs/view/<id>/`) and wait until it has
   loaded. Click the briefcase in the toolbar, then the round button on the page, then
   **Extract job posting**. Check the title and company, then press **Save to tracker**.

After a rebuild, click the reload arrow on the extension's card in `chrome://extensions`.

### Lock the socket to your extension

Chrome gives the unpacked extension an id, shown on its card. Once you have it, allow only that
origin, so no other extension can try a token against the socket:

```bash
EXTENSION_WS_PORT=3002 EXTENSION_ORIGINS=chrome-extension://<the id> bun run serve
```

### Optional settings on the tracker

| Setting | What it does |
|---|---|
| `EXTENSION_WS_HOST` | The address the socket binds. Unset: `127.0.0.1`, this machine only. The token is the first message on the socket, so put TLS (`wss://`) in front before using `0.0.0.0`. |
| `EXTENSION_LINKEDIN_ROUTE_ID` | The route registry id a LinkedIn capture is recorded under. Unset: the origin names no route, and its note says LinkedIn. |
| `EXTENSION_NOTEBOOK_ID` | The Open Notebook notebook the full text goes to (with `OPEN_NOTEBOOK_URL` set). Unset: no text is stored. |

## How it fits together

- `src/background.ts`, the service worker, greys the icon off the list, injects the widget when
  you click the icon, and holds the one socket to the tracker. The token stays here; the page
  never sees it.
- `src/content.ts` and `src/widget/` draw the widget in a closed shadow root, so the page's CSS
  cannot reach it.
- `src/linkedin/` reads the page. Every matcher is an accessible label, a test id or visible
  text, never a CSS class, which LinkedIn regenerates on each deploy.
- `src/socket-client.ts` speaks the protocol in `src/extension/protocol.ts` at the repository
  root, which the server parses with the same zod schemas.

## What is not known yet

These need a real page to settle:

- The title and company matchers (`h1` and the first link to `/company/`) are guesses at
  LinkedIn's top card; the document title (`Role | Company | LinkedIn`) is the fallback. That is
  why the widget lets you correct both before saving.
- The external apply link's query parameter that carries the destination. The reader tries
  every parameter and takes the first one that is a URL off LinkedIn.
- Easy Apply is assumed to be a `<button>` reading `Easy Apply`.
- The description heading is matched in English only. Another interface language needs its
  wording added to the pattern in `src/linkedin/matchers.ts`.
