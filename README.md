# 🌙 Moon Kanban

A calm, lightweight **personal kanban board** you host yourself, made to run on a Raspberry Pi with **umbrelOS + Portainer**.
No project management, no teams: just your own todos, with a few ideas that keep your day under control.

![Board](docs/screenshots/board.png)

## Features

| | |
|---|---|
| 🪣 **Your own buckets** | Add, rename, recolor, reorder (drag the header) and give each bucket an emoji. |
| 🚦 **Task limits** | Set a max number of tasks per bucket. When a bucket is full, Moon Kanban won't let you add or drop more tasks into it. |
| ⏱️ **Story points → time** | Choose 1, 2, 3, 5, 8, 13, 21, 34 or 55 story points and the card shows how long the task takes. You set the minutes per point in Settings (default: 1 SP = 15 min … 13 SP = 8 h, 21 SP = 2 days, 34 SP = 3 days, 55 SP = a 5-day week). Anything longer than your working day shows in days. |
| 🏷️ **Tags** | Give tasks tags like `paper` (in the task editor, or type `Write intro #paper` when adding). Click a tag above the board to see only those tasks, with a progress bar: how many are done (archive included), how many are blocked, and roughly how much time is left. |
| 🌕 **Auto-archive** | Tasks in your **Completed** bucket move to the archive **24 h** later (adjustable). Search, restore or delete them in the Archive. |
| ⛔ **Blocked = red** | Any card in a **Blocked** bucket turns red. |
| ☀️ **Today page** | Tasks in your **Today** bucket appear on their own page as a timeline of your day: start/end times, planned hours vs. your day's capacity, when you'll be done, and what you finished today. |
| 🔐 **Login** | One private account. Passwords are hashed with scrypt, sessions use HttpOnly cookies, and repeated wrong passwords lock the login. |
| 📱 **Works on your phone** | Touch drag & drop (press and hold a card), bottom navigation, add to home screen. |
| 🎨 **Night & Daybreak themes** | Starry night by default, with a light theme in Settings. |

Bucket **types** make the special behaviours work. A bucket named *Today*, *Blocked* or *Completed*/*Done* gets the matching type automatically, and you can change it anytime in the bucket's settings.

<p>
  <img src="docs/screenshots/today.png" width="64%" alt="Today page">
  <img src="docs/screenshots/mobile.png" width="30%" alt="Mobile">
</p>

It's tiny: no npm dependencies, a single Node.js process with a built-in SQLite database, ~16 MB of RAM.

---

## Install on umbrelOS with Portainer

You need the **Portainer** app from the Umbrel App Store. Pick **one** of the two options.

### Option A: ready-made image (simplest)

GitHub builds the Docker image (including the Raspberry Pi/arm64 version) automatically when code lands on `main`.
You can also start a build by hand under **Actions → Docker image → Run workflow**.

> The first time, open the package page on GitHub (your profile → **Packages → moon-kanban → Package settings**)
> and set the visibility to **Public**, so your Pi can download it without a login.
> (Or keep it private and add `ghcr.io` with a GitHub token under **Portainer → Registries**.)

1. Portainer → **Stacks → Add stack**
2. Name: `moon-kanban`
3. Build method: **Web editor**, then paste the contents of [`docker-compose.yml`](docker-compose.yml)
4. **Deploy the stack**

### Option B: build on your Pi from this Git repo

1. Portainer → **Stacks → Add stack**
2. Name: `moon-kanban`
3. Build method: **Repository**
   - Repository URL: `https://github.com/lunatington/moon-kanban`
   - Repository reference: `refs/heads/main` (or the branch you want)
   - Compose path: `docker-compose.build.yml`
4. **Deploy the stack**. The build takes about a minute, because there's nothing to `npm install`.

### First start

Open **`http://umbrel.local:7777`** (or `http://<your-pi-ip>:7777`) and create your account.
That's the only account. After that, the app shows a login screen.

> Port `7777` already used by another app? Change the left side of `"7777:3000"` in the compose file.

### Updating

- **Option A:** Portainer → Stacks → moon-kanban → **Editor → Update the stack** with *Re-pull image* turned on.
- **Option B:** Portainer → Stacks → moon-kanban → **Pull and redeploy**.

Your data stays in the `moon-kanban-data` volume across updates.

### Backups ⚠️

On umbrelOS, Portainer runs its own Docker inside the Portainer app. **Uninstalling the Portainer app deletes
all its containers and volumes**, including your tasks. Use **Settings → Backup → Export backup** now and then.
You can bring a backup back with **Import backup**.

### Forgot your password?

Portainer → **Containers → moon-kanban → Console** (connect as `node`), then run:

```bash
node server/reset-password.js "your new password"
```

Or from a shell on the Pi:

```bash
docker exec -it moon-kanban node server/reset-password.js
```

### Access from outside your home

Don't open the port to the internet. Install **Tailscale** from the Umbrel App Store and open
`http://<pi-tailscale-ip>:7777` from your phone instead.

---

## Configuration

Everything about planning (story-point minutes, day start, hours per day, archive delay) lives in **Settings** inside the app.
A few environment variables exist for the container:

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | Port inside the container |
| `DATA_DIR` | `/data` | Where the SQLite database is stored |
| `SESSION_DAYS` | `30` | How long you stay logged in (renews while you use it) |
| `COOKIE_SECURE` | `auto` | `true` forces Secure cookies (HTTPS only), `auto` detects HTTPS |
| `TRUST_PROXY` | `false` | Set `true` behind a reverse proxy so login rate-limiting sees real IPs |

## Development

Needs Node.js 22.5+ (for the built-in `node:sqlite`).

```bash
npm run dev     # http://localhost:3000, restarts on changes, data in ./data
```

```bash
npm test        # store + API tests
```

Project layout:

```
server/        Node HTTP server (no dependencies)
  app.js       routes + auth checks
  store.js     buckets, tasks, limits, archive rules (SQLite)
  auth.js      scrypt hashing, sessions, login rate limit
public/        frontend (plain ES modules, no build step)
  js/views/    board, today, archive, settings pages
  js/dnd.js    mouse + touch drag & drop
test/          node:test suites
```
