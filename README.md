# Digest

**Your newsletters, distilled into one calm morning briefing.**
Live at `digest.baniamin.com` (private, password-protected).

Newsletters are sent (or forwarded from Gmail) to **`digest@baniamin.com`**. A Cloudflare Email Worker cleans each one up and stores it. Workers AI writes a short summary, and every morning at 07:00 (Asia/Dhaka) it builds a **daily digest**: top stories, everything grouped by topic, and overlapping stories across newsletters merged. You read it on a private web page.

No app ever gets access to your Gmail inbox.

- **Today**: the morning briefing (intro, top stories, by-topic summaries with TL;DR, takeaways and main links) plus anything that arrived since.
- **Listen**: reads a briefing aloud with a voice installed in your browser (English or Bangla), with pause, next story, stop and speed. It also works on `/demo`. On-device voices are preferred. If only an online voice is available, the page says that the browser sends the text to its voice service.
- **Archive** by date, **Search** across newsletters and digests (SQLite FTS5), and a **Read full** view per newsletter with the cleaned text. The original HTML is optional and shown in a sandboxed iframe.
- **Sources**: every sender with counts, last-received time and allow/mute.
- **Settings**: digest time and time zone, priority topics, summary length, language (English or Bangla), allowlist mode and retention.
- **Gmail forwarding confirmations** are detected and shown prominently with the code and Google's link.

One Cloudflare Worker serves everything: a Vue 3 SPA from static assets, a Hono JSON API, the `email()` handler and the `scheduled()` cron. It runs on the **Workers Free plan**.

---

## Privacy model

| What | Where | How long |
|---|---|---|
| Cleaned newsletter text, subject, sender, links, summary | D1 (`newsletters`) | 90 days (Settings) |
| Original HTML, sanitised (scripts and handlers removed), if under 900 KB | D1 (`newsletter_html`) | Same as the newsletter |
| Raw `.eml` | **Not stored** by default. Optional R2, see below | Same as the newsletter |
| Daily digests (intro, top stories, snapshot of the item summaries) | D1 (`digests`) | 365 days (Settings) |
| Sender list and counts | D1 (`sources`) | Until you delete it |
| Gmail forwarding confirmations | D1 (`notices`) | 30 days |
| Search index | D1 FTS5 (`search_fts`) | Follows the rows above |

- **No inbox access.** The app only sees mail that is sent to `digest@`. Gmail forwards it there through a filter you control.
- **AI stays on Cloudflare.** Summaries use Workers AI in your own account. Text is sent to the model per request and is not stored by Cloudflare for training (see Cloudflare's Workers AI privacy terms).
- **Links are never invented.** The model sees the links as a numbered list and can only pick numbers, so every URL in a summary was in the email. Tracking parameters (`utm_*`, `mc_*`, …) are stripped.
- **Untrusted HTML never runs on the app's origin.** The reading view renders our own cleaned text through Vue VNodes (no `v-html`, only `http(s)` links). The "Original" view uses `<iframe srcdoc sandbox>` with no `allow-scripts` and no `allow-same-origin`. The page CSP also applies there, so **remote images and tracking pixels are blocked**.
- **Everything is behind login** except the login page. The SPA shell contains no data: every `/api/*` route except `/api/auth/*` needs the session cookie. Responses are `no-store`, and the whole site sends `noindex`.
- **Retention** cleanup runs from the cron once a day.

Why no raw `.eml` by default: R2's free tier is generous (10 GB), but enabling R2 requires a payment method on the account even when you stay free. The cleaned text and the original HTML already cover reading and re-summarising. If you want raw archives, create a bucket (`npx wrangler r2 bucket create digest-raw`) and uncomment `r2_buckets` in `wrangler.jsonc`. Raw files are written to `YYYY-MM-DD/<id>.eml` and cleaned up with the newsletters.

---

## Architecture

```
Gmail filter ──forward──┐
Newsletter ─────────────┤  Cloudflare Email Routing (digest@baniamin.com → Worker "digest")
                        ▼
              ┌──────────────────── Worker: digest ────────────────────┐
              │ email()     postal-mime → HTML→clean text → unwrap Fwd │
              │             → sender/allowlist → D1 (+FTS) → summarise │
              │ scheduled() every 15 min: retry pending summaries,     │
              │             build digest after 07:00, daily cleanup    │
              │ fetch()     Hono /api/* (session) + Vue SPA (assets)   │
              └────────┬──────────────┬───────────────────┬────────────┘
                       ▼              ▼                   ▼
                      D1         Workers AI          Rate limiter
```

| Path | What |
|---|---|
| `worker/index.ts` | Hono API, auth, and the `email` and `scheduled` entry points |
| `worker/pipeline.ts` | ingest → summarise → build digest → cleanup |
| `worker/lib/message.ts` | Raw MIME → stored newsletter (pure, unit-tested) |
| `worker/lib/clean.ts` | HTML/text → clean Markdown-ish text, boilerplate stripping, links |
| `worker/lib/forward.ts`, `sender.ts`, `gmail.ts` | Fwd unwrapping, sender/newsletter-name detection, Gmail confirmations |
| `worker/lib/digest.ts` | Topic grouping, cross-newsletter dedupe, citation checks |
| `worker/ai/prompts.ts` | **Every prompt, in one file** |
| `worker/ai/summariser.ts` | Workers AI summariser (chunking, JSON, retries) and the deterministic **mock** |
| `worker/delivery/` | Daily notification delivery with per-edition and per-destination tracking |
| `migrations/` | D1 schema |
| `src/` | Vue 3 + Tailwind v4 SPA ("Midnight Signal" design) |

### How a newsletter becomes a digest

1. **Receive.** `email()` parses the message with `postal-mime`. HTML is converted to clean text: hidden preheaders, images and tracking pixels, "view in browser", social/nav link bars, sponsor blocks and the footer (everything after "unsubscribe / you're receiving this…" in the last 40%) are removed, and main links are kept. Plain-text parts are handled as well.
2. **Forwarded mail.** A Gmail **auto-forward** arrives with the original From, Subject and List-Id intact, plus `X-Forwarded-For`, so it is marked as forwarded by you. A **manual "Fwd:"** is unwrapped: the original sender, subject and date are read from the "Forwarded message" block (Gmail, Apple Mail and Outlook formats).
3. **Sender rules.** Each original sender address is a *source*. Default (open) mode accepts everyone and flags unknown senders with "New sender". Strict mode only accepts **allowed** senders. Muted senders are always dropped. Dropped mail is counted on the Sources page, never bounced: bounces could make Gmail disable forwarding.
4. **Summarise.** Right after storing (via `waitUntil`), the model returns JSON with `tldr`, 3–6 `bullets` (per Settings), `tags` and `links` (numbers into the email's link list). Long newsletters are **chunked** (≈4k tokens per chunk, at most 4 chunks): notes per chunk, then one merge call. Transient errors are retried with backoff. A failed item stays `pending` and the cron retries it (up to 3 attempts, 10 minutes apart) without ever blocking the digest.
5. **Digest.** The cron runs every 15 minutes. Once the configured time has passed, it builds today's edition from everything received since the previous edition's time. Grouping and dedupe are deterministic: one primary topic per item, priority topics first, and repeated bullets across newsletters are detected by word overlap and shown as "Also covered". The model then writes the 2–3 sentence intro and the top stories. Each top story's cited items are re-checked against the item summaries, so a wrongly cited newsletter is dropped. If the model is down, a deterministic intro and top stories are used instead. Items that arrive after the digest time appear under **Since the briefing** and go into tomorrow's edition. **Regenerate** rebuilds the edition. Before the digest time, it builds a partial edition up to now, and the cron completes it later.

### Why this model

Default: **`@cf/meta/llama-4-scout-17b-16e-instruct`** (change `AI_MODEL` in `wrangler.jsonc`).

- Strong instruction following, supports `response_format` / JSON schema, a 131k context window, and it is not a reasoning model, so no hidden "thinking" tokens inflate the cost.
- Cost (Workers AI pricing, Nov 2026): 24,545 neurons per million input tokens and 77,273 per million output tokens. The free allowance is **10,000 neurons/day**.
  - One newsletter is about 4k tokens in and 400 out, roughly **130 neurons**. 30 a day plus the digest call comes to about **4,000 neurons/day, around 40% of the free allowance**. It covers about 70 average newsletters a day before you'd pay ($0.011 per 1,000 neurons after that).
- Alternatives:
  - `@cf/google/gemma-4-26b-a4b-it` costs about a third as much (256k context), but it's a reasoning model, so output size varies.
  - `@cf/meta/llama-3.3-70b-instruct-fp8-fast` is good, but its context is only 24k and its output is 2.6× pricier.
  - `@cf/qwen/qwen3-30b-a3b-fp8` was deprecated on 2026-11-20.
- Verified locally with the real model through the remote binding: English and Bangla summaries, digest intro and top stories, and that the model only cites real link numbers.

Bangla: with **Language → বাংলা**, the TL;DR, bullets, intro and top stories are written in Bangla (product names stay as they are). The UI loads Noto Sans Bengali only when Bangla text is on screen.

---

## Set up email (Cloudflare Email Routing)

The `baniamin.com` zone has **no MX records at the apex** today. It does have Resend/SES records on the `send.mail.baniamin.com` subdomain (MX + SPF) and a DKIM TXT at `resend._domainkey.mail…`.

1. Deploy the Worker first (below), so it can be chosen as a destination.
2. Cloudflare dashboard → **baniamin.com** → **Email → Email Routing** → **Enable / Get started**. Cloudflare offers to add records at the **apex** (`baniamin.com`):
   - 3 × **MX** (`route1/2/3.mx.cloudflare.net`)
   - 1 × **TXT SPF** `v=spf1 include:_spf.mx.cloudflare.net ~all`
   - plus a DKIM TXT (`cf2024-1._domainkey`)

   Accept them.
   - These only affect mail **to `@baniamin.com`**. The `send.mail.baniamin.com` MX/SPF records and the `resend._domainkey.mail…` DKIM key live on other names and are **not touched**, so sending through Resend keeps working.
   - Check that the existing apex **TXT (Google site verification)** is still there afterwards. Email Routing adds a record next to it; it doesn't replace it.
   - There must be **only one SPF record at the apex**. If an apex `v=spf1 …` TXT already exists, merge the `include:_spf.mx.cloudflare.net` into it instead of creating a second one.
3. **Routing rules → Custom addresses → Create address**: `digest` → action **Send to a Worker** → **digest** → Save.
4. Optional: **Catch-all address** → action **Drop**, so mail to random addresses isn't delivered anywhere.

### Gmail forwarding (optional, for newsletters you already get in Gmail)

1. Gmail → **Settings → See all settings → Forwarding and POP/IMAP → Add a forwarding address** → `digest@baniamin.com` → Next → Proceed.
2. Gmail sends a confirmation email to that address. Open **digest.baniamin.com**: a **"Confirm forwarding"** card shows the code and Google's link, with a DKIM check that it really came from google.com. Enter the code in Gmail (or open the link).
3. Keep **"Disable forwarding"** selected at the top of that settings page (you don't want *all* mail forwarded). Create a **filter** instead: search e.g. `list:(substack.com) OR from:(newsletter@…)`, or simply `unsubscribe` and refine → **Create filter** → **Forward it to** `digest@baniamin.com` (optionally also *Skip the Inbox* / *Apply label*).
4. Or skip Gmail entirely: subscribe newsletters directly with `digest@baniamin.com`.

Allowed or muted senders are managed under **Sources**. Turn on **Settings → Only accept allowed senders** once the list looks right.

---

## Secrets

| Secret | What |
|---|---|
| `APP_PASSWORD` | The single-user login password. Changing it signs every session out |
| `SESSION_SECRET` | Random string used to sign the session cookie (HMAC-SHA256, 30-day, `HttpOnly; Secure; SameSite=Strict`). Changing it signs everyone out |

```powershell
npx wrangler secret put APP_PASSWORD
npx wrangler secret put SESSION_SECRET
```

Generate a secret with e.g. `node -e "console.log(crypto.randomBytes(32).toString('base64url'))"`.

Sessions are revocable: the cookie holds a signed id of a row in the `sessions` table, so **Sign out** deletes that row and a copied cookie stops working too. Each row also stores a fingerprint of `APP_PASSWORD` (an HMAC under `SESSION_SECRET`, never the password), so after `wrangler secret put APP_PASSWORD` every existing session is rejected. Expired rows are pruned by the daily cleanup in the cron.

Login attempts are limited to 5 per minute per IP (Workers rate-limiting binding). Passwords are compared via HMAC (constant time). Writes require `application/json`, which together with `SameSite=Strict` blocks cross-site form posts.

---

## Daily email notifications

Configure `RESEND_API_KEY`, `DIGEST_NOTIFICATION_FROM`, `DIGEST_NOTIFICATION_TO`, and `DIGEST_PUBLIC_URL` on the Worker. Use a verified Resend sender, the opted-in reader’s address, and the app’s HTTPS origin. Enable **Email me when the daily digest is ready** in Settings. The email contains a private edition link and a settings link. Opening the edition still requires sign-in.

Apply the D1 migrations before enabling notifications. The cron tracks sends by edition and destination and retries unsuccessful attempts for up to 23 hours with the same [Resend idempotency key](https://resend.com/changelog/idempotency-keys). Rebuilding an edition preserves its delivery history.

## Local development

Needs Node 22+ and npm.

```powershell
npm install
copy .dev.vars.example .dev.vars        # APP_PASSWORD=digest, SUMMARISER=mock
npm run db:migrate:local
npm run dev                              # http://localhost:5173 (Vite picks the next free port if busy)
```

In a second terminal:

```powershell
npm run send:sample                      # posts test/fixtures/*.eml to the local email() handler
npm run cron                             # runs the scheduled() handler once
```

If Vite started on another port, prefix the commands with `$env:BASE_URL="http://localhost:5174";`.

- The fixtures include a direct HTML newsletter, a quoted-printable multipart one, a **manual Gmail "Fwd:"**, a **Gmail auto-forward**, a plain-text one and a **Gmail forwarding confirmation**.
- Local triggers: `POST /cdn-cgi/handler/email?from=…&to=…` with the raw message as the body, and `GET /cdn-cgi/handler/scheduled` (`/__scheduled` on older wrangler). The script tries each.
- **Summariser.** `SUMMARISER=mock` gives deterministic offline summaries (used by tests and for UI work); text containing `FORCE_AI_ERROR` makes the mock fail, so you can see retries. Set `SUMMARISER=ai` in `.dev.vars` to use **real Workers AI**: the `AI` binding is `remote: true`, so it needs `npx wrangler login` and uses your account's neurons.
- The cron only builds today's digest after the digest time. To see one right away, press **Build digest now / Regenerate**, or set a later digest time in Settings and regenerate (it builds a partial edition up to now).

Checks:

```powershell
npm test          # vitest: MIME → clean text, forwards, sender detection, grouping/dedupe, AI helpers, time, auth
npm run build     # vue-tsc typecheck (app, worker, tests) + Vite build of client and Worker
```

---

## Deploy (Cloudflare Workers, Git-connected)

One-time setup:

```powershell
npx wrangler login
npx wrangler d1 create digest-db
```

1. Paste the printed `database_id` into `wrangler.jsonc` (replace `00000000-0000-0000-0000-000000000000`) and commit.
2. Apply the schema to the remote database:

   ```powershell
   npx wrangler d1 migrations apply digest-db --remote
   ```

3. Set the secrets (above).

Then in the dashboard: **Workers & Pages → Create → Import a repository** (a **Worker**, not Pages) → pick the repo, and set:

- **Build command:** `npm run build`
- **Deploy command:** `npx wrangler d1 migrations apply digest-db --remote && npx wrangler deploy`

  Applying migrations in the deploy step avoids shipping code whose tables don't exist yet. A sibling app returned 500s for exactly that reason.
- **Variables:** `NODE_VERSION=22`

`wrangler.jsonc` already contains:

- `"build": { "command": "npm run build:only" }`, so a bare `npx wrangler deploy` works from a clean checkout. Verified with `--dry-run`.
- `"routes": [{ "pattern": "digest.baniamin.com", "custom_domain": true }]`, so the custom domain and its DNS record are created on first deploy.
- the `*/15 * * * *` cron.

From your machine instead: `npm run deploy` (migrations + deploy).

After the first deploy, set up Email Routing (above). Then send a test email to `digest@baniamin.com` and watch **Workers → digest → Logs**.

### Free-plan notes

- **CPU.** Parsing and cleaning costs about 0.5 ms for a small newsletter and about 5 ms for an 88 KB HTML one (measured locally). Typical newsletters stay inside the Free plan's 10 ms CPU per invocation. Waiting on Workers AI is I/O and doesn't count. An unusually huge email (hundreds of KB of HTML) could exceed the limit. If you see `Exceeded CPU` in the logs, that email is lost, and Workers Paid removes the issue.
- **D1.** About 30 newsletters × 90 days is roughly 2,700 rows and well under 1 GB. The 15-minute cron reads a handful of rows when idle.
- **Workers AI.** See [Why this model](#why-this-model): about 40% of the daily free neurons at 30 newsletters/day.

---

Made by Baniamin Shams.

## Licence

The code is open source under the [MIT licence](LICENSE).
