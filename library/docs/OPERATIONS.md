# Operations: hosting, storage, backups, monitoring and protection

This guide covers running Lantern & Leaf in production. It describes what the code already
does and what has to be set up at a hosting or security provider. **Nothing here has been
deployed.** Deploying, creating provider accounts and switching on live payments are the
owner's decisions; see "Owner checklist" at the end.

The checklist on **Admin → Settings** ("Before taking real payments") shows which of these items the server can
see as done. Items it can't see, such as backups, the uptime monitor and the firewall, stay marked "manual".

---

## 1. Hosting options

The app is a standard Next.js server that needs Node.js 22, a PostgreSQL 16 database and
somewhere to keep private files.

| Option | Files | Notes |
| --- | --- | --- |
| **Container** (any Docker host: a VPS, Fly.io, Render, Railway, a managed container service) | `STORAGE_DRIVER=s3` (recommended) or a persistent volume with `STORAGE_LOCAL_PERSISTENT=true` | Uses the `Dockerfile` in this folder. |
| **Vercel** | `STORAGE_DRIVER=s3` only (its disk is temporary; production refuses `local` there) | Database from a provider such as Neon or Supabase. |
| **A plain server** (`npm run build && npm start`) | either | Put it behind a reverse proxy with HTTPS. |

Whatever the host, production refuses to start serving requests if a required setting is
missing or unsafe: for example an http URL, a log-only email driver, the test sandbox, or
storage that won't survive a redeploy. The problems are listed in the server log on the
first request (the response is a plain 500 with no details).

### Container image

```bash
# Build (no secret is baked in; behind a TLS-intercepting proxy add --secret id=npm_ca,src=<ca.crt>)
docker build -t lantern-leaf .

# Apply database migrations once per release, before starting the new version
docker build --target migrate -t lantern-leaf-migrate .
docker run --rm -e DATABASE_URL='postgres://…' lantern-leaf-migrate

# Run (settings from a file kept outside the repository, or from your host's secret store)
docker run -p 3000:3000 --env-file /secure/lantern-leaf.env lantern-leaf
```

The image runs as an unprivileged user and has a built-in health check. It uses Next.js's
`standalone` output, which you can also enable outside Docker with `NEXT_OUTPUT=standalone`.

### Release order

1. Take a backup (§4).
2. Run the migrations (`npx drizzle-kit migrate`, or the `migrate` image).
3. Start the new version and watch `/api/health` and the error alerts.

Migrations only add things or tighten checks. A migration that fails leaves the previous
schema in place.

### Settings

Every setting is an environment variable; `.env.example` lists them all with comments.
Secrets (auth secret, database password, storage keys, email and payment keys, Turnstile
secret) belong in the host's secret store, never in Git. `.env*` files are excluded from the
image and from Git.

---

## 2. Storage for books, covers and audio

Book files are **private**. Readers never get a storage URL. Every read and download goes
through the app, which checks the reader's access and records downloads, and responses are
sent with `Cache-Control: private, no-store`.

### S3-compatible bucket (recommended)

Works with AWS S3, Cloudflare R2, Backblaze B2, Wasabi, Supabase Storage (S3 endpoint) and MinIO.

1. Create a bucket and **block all public access**. No public policy, no public URL, no
   CORS needed: the browser never talks to the bucket.
2. Turn on **versioning** (protects against accidental overwrite or deletion). Add a lifecycle
   rule that deletes old versions after, for example, 90 days.
3. Create an access key limited to that bucket with only `GetObject`, `PutObject`,
   `DeleteObject` and `HeadObject` (on AWS, an IAM policy on `arn:aws:s3:::<bucket>/*`). On AWS you can
   leave the key empty and give the server an IAM role instead.
4. Set `STORAGE_DRIVER=s3`, `S3_BUCKET`, `S3_REGION`, and for non-AWS services `S3_ENDPOINT`
   (https). Optional: `S3_PREFIX`, `S3_FORCE_PATH_STYLE`, `S3_SERVER_SIDE_ENCRYPTION`
   (default `AES256`; `none` for services that reject the header).
5. Copy existing files from local storage:

   ```bash
   npm run storage:copy -- --from=local --to=s3 --dry-run   # what would be copied
   npm run storage:copy -- --from=local --to=s3             # copy; checks each book file's SHA-256
   ```

   The copy is safe to repeat: files already present are skipped. Generated previews are not
   copied; they are rebuilt on demand.

### Local disk

`STORAGE_DRIVER=local` keeps files under `STORAGE_LOCAL_DIR`. In production you must set
`STORAGE_LOCAL_PERSISTENT=true` to confirm that the directory is on a disk that survives
redeploys and is included in backups. Vercel always refuses it.

---

## 3. Health check and error monitoring

* **`GET /api/health`** answers `200 {"status":"ok"}` when the app can reach the database
  within 3 seconds, otherwise `503 {"status":"unavailable"}`. It reveals nothing else and is
  never cached. Point an external uptime monitor at it (for example UptimeRobot, Better Stack,
  or your host's checks); the Docker image also uses it.
* **Server errors** are written to the log as one JSON line each, with secrets, emails, card-like
  numbers and query strings removed.
* **Alerts**: set `ERROR_ALERT_WEBHOOK_URL` to an https webhook (Slack, Discord, Teams, or a
  pager service's generic webhook). The server posts a short, redacted message (`text` and
  `content` fields) for unhandled errors, at most once a minute per kind of error. Nothing
  is sent when it's unset.
* **Payment emails** (receipts, refunds, membership notices) are sent after the payment
  provider has been answered. If the email service is down, the failure is logged but the
  email is **not retried**. The reader still sees the purchase in their library. A durable
  email queue is a possible later improvement.

For deeper monitoring (traces, error grouping), a service such as Sentry can be added
later. That needs an account and a data-processing decision, so it isn't included.

---

## 4. Backups and restore

### Database and local files

```bash
DATABASE_URL='postgres://…' BACKUP_DIR=/secure/backups scripts/backup.sh
```

This writes `BACKUP_DIR/<UTC time>/` containing:

* `database.dump`: a `pg_dump` custom-format dump.
* `storage.tar.gz`: only with local storage. Previews are left out because they can be rebuilt.
* `SHA256SUMS`: checksums of the files above.

With `BACKUP_GPG_RECIPIENT` set, every file is encrypted with `gpg` and the plain copies are
removed. Folders older than `BACKUP_RETENTION_DAYS` (default 30) are deleted. Run it daily
from cron or your host's scheduler, and **copy the folder off the server**, for example to a
second bucket in another region or account. A backup on the same machine is not a backup.

Most managed PostgreSQL services (Neon, Supabase, RDS, …) also offer automatic backups and
point-in-time recovery. Turn that on as well.

With S3 storage, files are protected by bucket versioning (§2). For disaster recovery, add
replication to a second bucket in the provider's console.

### Restore

```bash
scripts/restore.sh /secure/backups/<time> --target='postgres://…/new_empty_db' [--storage-dir=./storage] --yes
```

The script checks the checksums first and refuses to run without `--yes`. It replaces
everything in the target database in one transaction. Restore into a **new** database,
check it, then point `DATABASE_URL` at it.

### Restore drill

```bash
DATABASE_URL='postgres://…' scripts/restore-drill.sh
```

The drill backs up, restores into a throwaway database on the same server, compares the row
count of every table and checks that the payment guard triggers came back, then deletes the
throwaway database. Run it after setting up backups and then regularly (for example monthly).
In development it reported 32 tables with identical counts and 4 guard triggers restored.

---

## 5. Protection from attacks and automated abuse

### Built into the app

| Protection | Where |
| --- | --- |
| Rate limits (stored in the database, so they hold across instances) | sign-in, sign-up, password reset, two-step codes (Better Auth), checkout (also bounds discount-code guessing), reading and downloads |
| Cloudflare **Turnstile** human check | sign-up, sign-in and password reset, when `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set; the token is checked on the server, including the hostname |
| Breached-password refusal | `PASSWORD_BREACH_CHECK=true` (Have I Been Pwned range API; only 5 characters of the password's SHA-1 hash leave the server) |
| Strict security headers and a nonce-based Content Security Policy | every page (see SECURITY.md) |
| Signed and replay-protected payment webhooks; database triggers that refuse unpaid "paid" state and later changes to an order's amounts | payments |
| Admin area: administrators only, two-step verification required, every action logged | `/admin` |

### Real visitor addresses: `CLIENT_IP_HEADER` and `TRUSTED_PROXIES`

Rate limits and the activity log need the visitor's real IP address. By default the app reads
`x-forwarded-for`, but **only when it holds a single address**: a client can't fake a chain.
Choose one of these:

* **Behind Cloudflare:** `CLIENT_IP_HEADER=cf-connecting-ip`, and make sure the origin
  accepts traffic only from Cloudflare (firewall allow-list or Cloudflare Tunnel). Otherwise
  anyone could send that header directly.
* **Behind another proxy or load balancer** that appends to `x-forwarded-for`: keep the
  default header and list the proxy addresses in `TRUSTED_PROXIES` (comma-separated CIDRs).
  The app then walks the chain from the right, skipping trusted proxies.
* **Vercel:** Vercel replaces `x-forwarded-for` with the visitor's address, so the default
  works. Confirm this against Vercel's current documentation before launch.

If this is wrong, rate limits may count every visitor as one address, or let one visitor
pretend to be many.

### WAF and DDoS protection (at a provider)

These can't be built into the app: they have to stop traffic before it reaches the server.
Put the domain behind a CDN/WAF, for example Cloudflare (free plan includes unmetered DDoS
mitigation), Vercel's firewall, or AWS CloudFront with AWS WAF. Recommended settings:

1. Proxy the domain through the provider; turn on its managed WAF rules and "always use HTTPS".
2. Rate-limiting rules (example values, adjust to real traffic):
   * `/api/auth/*`: 20 requests per minute per IP.
   * `/api/payments/webhook/*`: allow only the payment provider's published IP ranges if it
     publishes them. Signatures are checked either way.
   * `/api/read/*`: 300 requests per minute per IP.
3. Bot protection: turn on the provider's bot fight / challenge mode for obviously automated traffic.
   Keep `/api/payments/webhook/*` and `/api/health` exempt from challenges.
4. Lock the origin so only the CDN can reach it (see `CLIENT_IP_HEADER` above).
5. Don't cache `/api/*`, `/admin/*`, `/account/*`, `/library/*` or `/checkout/*`. The app already
   sends `no-store` on these, but check that no "cache everything" rule overrides it.

---

## 6. Owner checklist (needs an account, money, or a legal decision)

These can only be done by the owner or someone legally authorised to act for them:

* Hosting account and plan; domain and DNS.
* Managed PostgreSQL with automatic backups and point-in-time recovery.
* A private storage bucket and a key limited to it (§2), plus a second bucket for backups.
* Email sending: a Resend account (or another provider) and a verified sending domain (SPF, DKIM, DMARC).
* Cloudflare (or another WAF/CDN) for the domain; a Turnstile widget and its keys.
* An alert webhook and an external uptime monitor.
* Payment merchant accounts and their verification, tax settings and live approval (see PAYMENTS-SETUP.md).
* Terms, privacy policy and refund policy reviewed by a lawyer; tax and foreign-exchange
  questions answered by an accountant.
* Final prices and any discount codes.
