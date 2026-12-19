# Aunty's Dhaba - Token Queue

**Design (v2.0.0).** The admin page is a light dashboard: a header card with the shop name, a live clock, a **Shop: Open / Paused** pill that opens the shop controls (Resume QR, Rotate QR, Close shop, Open shop) and an **Admin Menu** with Live queue / Menu / Print QR / History / Close day / Sign out. Below it: the now-serving card with Call next and Done & next, filter chips with live counts (All / Waiting / Serving / Served / Cancelled), the live queue list, Print QR and Close day buttons, and two summary cards (In the queue, Today's takings). The customer page uses the same navy-on-white language.

A tiny, zero-dependency web app for a QR token queue.

- **Customer** scans the QR stuck on the counter, taps **Get My Token**, and sees their token number plus a live "Now Serving" number. One token per phone.
- **You (admin)** open `/admin`, unlock with the PIN, and get the whole token list with **Serve**, **Skip** and **Cancel** on every row. The queue moves on by itself after each action.
- **Get My Token is a sticky bar** - it is pinned to the bottom of the customer's screen, so they never scroll to find it.
- **History tab (admin)** - tokens and revenue by day, week, month and year, drawn as charts: bars for tokens, a line for revenue, a status donut, top dishes and a day-by-day table.
- **Menu tab (admin)** - type a dish name and price to add it, edit it, mark it sold out, or delete it. The menu is saved and survives Close Day.
- **Today's subzi** - one line in the Menu tab, saved with one tap, shown to every customer at the top of their menu.
- **Roti limit** - a number in the Menu tab (default 10). Mark your roti dishes with the **Roti** button; a customer can never order more rotis than the limit, per token. Change the number any time and the new limit applies straight away.
- **"It's your turn" alert** - when their token is called, the phone buzzes, plays a short three-note chime and pushes a browser notification, so nobody has to stare at the screen.
- **Paneer / special dishes in green** - any dish marked *Highlight* (paneer dishes are marked automatically) turns that token's row green in the admin queue with a ★ badge, whether it is one thali or five.
- **Pause QR** - the Shop pill has **Pause QR**: customers can no longer order, the live queue and every token stay exactly as they were, and the status dot turns red. **Resume QR** puts it back to green and ordering continues with the same numbering.
- **PIN unlock on the fourth digit** - type or tap 2030 and the admin page opens by itself; no submit button.
- **Digital receipt** - the moment a token is served the customer's phone shows a receipt (shop, token, date, items, total) with a Print / save button.
- **Customers pick dishes** - the customer page shows a Scan / Choose / Collect strip while waiting for the scan, then the menu with +/- quantity buttons and a running total. **A token is issued only after at least one dish is picked**, and the token carries the order and its total. They can add more dishes to the same token later in the day.
- **Close Day** clears the queue back to zero, archives the day, and the next day starts again from token #1. A green **Open Shop** button sits in the big card at the top of the admin page whenever the counter is closed, so you can never be stuck looking for it.

No build step, no database, no npm packages. One Node.js file serves everything.

---

## 1. Run it on your computer (2 minutes)

Install [Node.js 18 or newer](https://nodejs.org), then:

```bash
cd token-queue
npm start
```

Open:

| Page | URL |
| --- | --- |
| Customer | http://localhost:3000/ |
| Admin | http://localhost:3000/admin |

Admin PIN is **2030** by default (change it - see below).

To let your own phone scan the QR while testing, both devices must be on the same Wi-Fi: run `ipconfig` / `ifconfig` to get your computer's LAN IP, open `http://192.168.x.x:3000/admin`, and the QR shown there will use that address.

---

## 2. Put it online (so any phone can scan it)

The app needs a Node host. Free tiers work fine for one counter.

### Render (easiest)

1. Push this folder to a GitHub repo.
2. On [render.com](https://render.com): **New > Web Service**, pick the repo.
3. Settings:
   - **Runtime**: Node
   - **Build command**: leave empty
   - **Start command**: `node server.js`
   - **Instance type**: Free
4. Add environment variables:
   - `ADMIN_PIN` - your own 4-digit PIN (**set it here in the dashboard, never in `render.yaml`** - this repo is public)
   - `PUBLIC_URL` - the live address Render gives you, e.g. `https://auntys-dhaba.onrender.com` (you can add it right after the first deploy, then redeploy once)
5. Deploy. Render gives you a URL like `https://auntys-dhaba.onrender.com`.
   - Customer page: `https://auntys-dhaba.onrender.com/`
   - Admin page: `https://auntys-dhaba.onrender.com/admin`

`render.yaml` in this folder does the same thing if you use **New > Blueprint**.

### Railway / Fly.io / any VPS

Start command `node server.js`, and make sure the `PORT` environment variable the host gives you is passed through (the app already reads it).

### Important: where the queue is stored

The queue lives in `data/state.json` inside the app folder (`DATA_DIR` env var changes the location). On **free** Render/Railway plans the disk is wiped when the service restarts, redeploys, or wakes from sleep - the queue would then be empty and numbering would restart at 1.

For a shop that must never lose the day's queue:

- Attach a **persistent disk** to the service (Render: paid plans; Railway: Volumes) mounted at `/data`, and set `DATA_DIR=/data`.
- Or run it on any small VPS where the folder persists.

If the queue is only for today and a reset is acceptable, the free plan is fine.

---

## 3. Change the PIN

Set the `ADMIN_PIN` environment variable (host dashboard, or `ADMIN_PIN=4321 npm start` locally). If it is not set, the PIN is `2030`.

Anyone with the PIN can control the queue, so keep it to staff. Eight wrong tries from one device blocks that device for 10 minutes.

---

## 4. How the queue behaves

| Action | What happens |
| --- | --- |
| **Get My Token** | Only works from the QR, and only with at least one dish picked. The QR carries today's code; the page refuses to issue a token without it. One token per phone per day - the same phone can never take a second token the same day, even after it has been served, skipped or cancelled. Once the token is taken the button stays on screen but greys out and reads "Token #4 taken for today". |
| **Serve** (on a waiting token) | That token becomes "Now Serving". The token that was being served is marked Served. |
| **Done & Next** (top button) | Marks the current token Served and calls the next waiting one. |
| **Serve / Done** (on the serving token) | Same as above: current one closes, next one is called. |
| **Skip** | Marks the token Skipped (customer did not turn up). If it was being served, the next waiting token is called automatically. |
| **Cancel** | Marks the token Cancelled and removes it from the queue. If it was being served, the next waiting token is called automatically. |
| **Call Next** | Calls the next waiting token without closing the current one (useful if you want to jump ahead). |
| **Close Day** | Clears the queue to zero, saves today's counts in history, and sets the counter to closed. Works even if the day had no customers. Next morning press the green **Open Shop** button at the top of the admin page; the first token is #1 again. |

Tokens, counters and history survive a page reload and a server restart (as long as the disk is persistent).

---

## 5. Does the QR work on customers' mobile data?

Yes - that is exactly how it is meant to run, but the app must be **hosted on a public HTTPS address**. A QR can only carry a URL, so if the app is running on `localhost` or a `192.168.x.x` Wi-Fi address, the QR carries that address too and a customer's phone on 4G/5G cannot open it.

What to do:

1. Deploy to a host (Render/Railway/Fly - steps in section 2). The host gives you a public `https://...` address.
2. Set `PUBLIC_URL` to that address, e.g. `PUBLIC_URL=https://auntys-dhaba.onrender.com`.
3. Open `/admin` on the live site, press **Show QR**, print it.

The QR now points at the live address and works on any phone, on any network, with no app to install.

If you forget `PUBLIC_URL`, the app falls back to the address you opened the admin page on - fine when you are on the live site, wrong when you are on your laptop. The admin page shows an orange warning under the buttons whenever the QR would point at a local address.

Two mobile-data details worth knowing:

- **Free Render sleeps after ~15 minutes idle.** The first customer to scan then waits 30-60 seconds for the page to wake. Fix: keep it awake with a free uptime pinger (e.g. cron-job.org) hitting `https://your-site/healthz` every 10 minutes, or use a paid always-on instance.
- **Data use is tiny.** The customer page is about 25 KB in total (no images, no fonts, no framework) and then about 300 bytes every 3 seconds while it is open. If the phone's network drops, the page backs off to 30-second retries and reconnects by itself.

## 6. The QR code and the scan gate

In the admin page press **Show QR**. It shows the QR for your live customer URL plus the code, with a **Print** button and the link below it (tap to copy). Print it once and stick it on the counter, tables or the door - it keeps working every day.

How the gate works:

- The QR opens a link like `https://your-site/?k=ynrtn2y4`. The 8-character code is stored on the server and stays the same from day to day, so the printed sheet never goes stale.
- Open the site without that code - typed the address, used an old bookmark, or a printed sheet from last week - and the page says *"Scan the QR code to get a token"* and there is no button to press. The server refuses too: a token request without the current code gets a `403 scan_required`.
- A phone that has already scanned today keeps the code, so it can close the page and come back later and still see its token. It still cannot take a second token.

If a printed sheet ever needs to be retired, open **Show QR** and press **Issue a new code** - the code changes and every sheet printed before that moment stops working. You then print a fresh one.

## 7. Menu and orders

**Admin side (Menu tab).** Type the dish name and price, press **Add dish to menu**. Every dish row has:

- **Sold out / Available** - one tap. A sold-out dish disappears from the customer menu at once, but stays in your list so you can switch it back on.
- **Edit** - change the name or price in place.
- **Delete** - removes it from the menu (with a confirm).

Prices can have paise (e.g. `25.50`). There is no limit worth worrying about - up to 120 dishes.

**Customer side.** The menu appears on their phone under the "Now Serving" card, and the action button is pinned to the bottom of the screen as a sticky bar: each dish with its price and a `- 0 +` stepper. The button carries the running total, e.g. **Get My Token · ₹171**, and stays disabled until at least one dish is picked. After the token is issued:

- The token card lists the order (`2 × Masala Dosa  ₹120`), with a **Total** line.
- The menu relabels to **Add more dishes** and the button becomes **Add to my order · ₹X** - anything picked there is added to the same token, so the kitchen sees one order per token.
- Adding is allowed **only while the token is waiting or being served**. The moment you press **Done** (or the token is skipped or cancelled) the order is locked: the menu disappears from the customer's phone, the button goes with it, and the server refuses any further add with `409 locked`. The token card then reads "This order is closed - nothing more can be added".

**Prices are frozen at order time.** If you edit a dish later, tokens already issued keep the name and price they were ordered at, so the bill can't change under a customer.

**Your queue view** shows each token's dishes and amount under the token number, so the counter can see what to serve.

### Pause QR vs Close day

Two different things, on purpose:

| | **Pause QR** | **Close day** |
| --- | --- | --- |
| New orders | stopped | stopped |
| Live queue & tokens | **kept exactly as they are** | cleared to zero |
| Token numbering | continues from where it was | restarts at #1 |
| Status dot | red | red |
| Use it when | a rush, a stock-out, a 5-minute break | the day is over |

There is a dedicated **Pause QR** button at the top right of the admin page, next to the Shop pill - one tap pauses, the same button turns green and reads **Resume QR**, one tap resumes. Nothing else to open, nothing else to press. (The same action is also inside the Shop pill dropdown.) The dot next to "Shop: Paused" turns red on the admin page and the customer's "Live" dot turns red too. While paused the customer's page shows **only** one card - **"Currently Not Accepting Orders"**. The Now Serving number, the menu, the token card and the action button are all hidden until you resume, and then they come back exactly as they were (the customer keeps the token they already had). Their page recovers on its own within a few seconds of you pressing **Resume QR** - no rescan, no refresh. Serving, skipping and cancelling still work while paused, and opening or closing the day clears any pause.

### Alerts, green tokens and the PIN

- **Turn alert.** The customer's page remembers the last status it saw. The moment the token flips to *Serving* it vibrates (220-120-220-120-380 ms), plays a chime and, if the browser allows notifications, pushes "Token #4 - it is your turn". The chime is unlocked by the tap that takes the token, so it is ready when the turn comes. Limits: the page must stay open (a locked phone or closed tab cannot beep), and notification permission is asked once when they take a token.
- **Highlighted dishes.** In the Menu tab each dish has a **Highlight** button. Any dish marked that way (a paneer dish is marked automatically when you add it) makes the token's row in the live queue green with a ★ badge - one thali or many, it is the same. You can switch it off per dish, and orders already taken keep their flag.
- **PIN.** The admin page unlocks as soon as the fourth digit lands, whether you tap the keypad or type `2030` on a keyboard. Backspace and Escape work too.

### Today's subzi and the roti limit

Both live at the top of the **Menu** tab:

- **Today's special / subzi** - type it (e.g. "Aloo Gobi") and press **Save subzi**. It appears on every customer's menu as "Today's subzi: Aloo Gobi". Clear the box and save to remove it.
- **Roti limit** - default **10**, change it to any number 0-99 and press **Save limit**. Then mark the roti dishes: each dish row has a **Roti** button that turns green. The limit counts only the dishes marked that way (roti, naan, paratha...), so dal and coffee are never restricted.

The customer's phone shows a live counter ("Rotis: 3 of 10 (7 left)") which turns red at the limit, the **+** button refuses to go past it, and the server rejects an over-limit order too - so the rule holds even if someone fiddles with the page. Raising the limit in the admin takes effect immediately, and dishes already ordered keep their own prices.

## 8. Token history

The History tab is a working page of its own:

- **Search** any token number, and **Filters** opens the filter panel.
- **Status** chips: Served / Skipped / Cancelled / All - they drive the counts, the table and the exports.
- **Payment** chips (Both / UPI / Cash) are shown but greyed: payment is not recorded yet, so the collections panel says "No collections saved in this range". They switch on as soon as the payment setup is added.
- **Date range**: Today / Yesterday / Last 7 days / This month, or pick any two dates by hand.
- **Counts**: *Selected day* or *Whole range* - the five numbers and the CSV/PDF exports follow whichever you pick.
- **Five numbers**: Tokens, Served, Skipped, Cancelled, Avg wait (issued-to-served, in minutes).
- **Graphs** (collapsible, with the date range in the title): *Tokens by day & status* - stacked bars for served/skipped/cancelled with a dashed total line - and *Collections by day - UPI + Cash*.
- **Days**: a chip per day in the range; tap one to see that day's tokens.
- **Token history table**: token, time, status, the order, the total and the wait, newest first.
- **Delete tokens**: every row has a checkbox (and the header checkbox selects the whole day), then **Delete selected** removes them after a confirm. Each row also has its own **×** button. Deleting works on today's live tokens and on any filed day, and the counts and totals follow immediately.
- **CSV** downloads a real file (`Date, Token, Status, Order, Total, Issued, Served, Wait`), and **PDF** opens the print dialog with only the history page on it.

## 9. Collections - Daily Hisab Book

The money side of the shop, in the same shape as a hisab book.

**Tracked token payments** - two headline numbers (UPI received, cash received) and a scrollable day-by-day table: date, UPI, cash, tokens. Tap a row to load that day into the entry form.

**Three summary cards** - today's total (with the UPI/cash split), this week (Mon-Sun, with the dates), this month (with the dates).

**Daily entry** - pick the date, type UPI and cash, watch the **Total** add up, press **Save collection**. Saving the same date again updates it. The **Daily Hisab Register** on the right lists **every** saved day with its total (scroll it) - tap one to view or edit it. The tracked payments table also lists every day.

**Upload old days from Excel** - the **Upload Excel file** button takes an `.xlsx`, `.xls` or `.csv` and fills the whole hisab book in one go:

| Date | UPI | Cash |
| --- | --- | --- |
| 01/11/2026 | 4800 | 1200 |
| 02/11/2026 | 5250 | 1450 |

- It reads the **Date**, **UPI** and **Cash** columns by their headings (any order, any capitalisation); if there is no heading row it assumes the first three columns.
- Dates can be `01/11/2026`, `2026-11-01`, `1 Nov 2026` or a real Excel date cell. Amounts can be `4,800` or `₹4,800`.
- Dates are read **exactly as they appear in Excel**. Earlier builds converted the cell to a global timestamp, which in India (UTC+5:30) pushed every date one day back - an entry for the 18th landed on the 17th. That is fixed: the day you see in the sheet is the day in the app.
- **Several rows for the same date are added together** - a real day book often has many entries per day (morning/evening, UPI/cash lines); they are summed into that date, never dropped. The preview says so: "33 rows added up into 11 days".
- Before anything is saved you get a preview: how many days were found, the date span, the UPI / cash / total, and how many rows were skipped and why (no readable date, or zero amount).
- If the sheet has no UPI / Cash split and only one amount column (Total / Amount / Collection), that amount is recorded as **cash** and the preview warns you first.
- **Delete this day** (next to Save collection) removes a day you imported by mistake, after a confirm.
- Press **Import** and those days are written into the hisab book - the tracked table, the register, every chart and the benchmark rebuild from them, and the chart range widens to cover the imported dates. Importing a date that already exists replaces it.
- The spreadsheet reader (SheetJS) is only downloaded when you press the button, so the page stays light.

**Detailed Charts & Analytics** (collapsible):

- Range: From / To dates, **Week / Month / Year** presets, **Both / UPI / Cash**, and Reset.
- Five numbers: UPI received, Cash received, Avg / day, Avg / active day, Total. The last three follow the Both/UPI/Cash switch.
- **Daily collection trend** - smooth green area chart of the selected range with the **Highest** value marked, and its own Week / Month / Year switch.
- **Payment mix** - donut of UPI vs cash with percentages.
- **Average by weekday** - one bar per weekday (Mon-Sun), so you can see your strongest day.
- **UPI vs Cash by day** - stacked bars for the last 31 days.
- **Trend with 7-day average** - the daily line plus a dashed 7-day moving average.
- **Month pace** - cumulative this month against last month, with a "+₹x (+y%)" badge.

**Locked with a PIN.** The tab opens locked - nothing is visible until the 4-digit PIN is entered (the same PIN as the admin login, 2030 by default, changeable with `ADMIN_PIN`). It stays unlocked for that browser session; the **Lock** button at the top right hides it again immediately. A wrong PIN just says "Wrong PIN" and never logs you out.

**Colour schemes.** Four swatches at the top right - **green, navy, amber, violet** - recolour the whole hisab book (headings, chips, KPI numbers, charts, bars, save button). The choice is remembered on that device.

**Daily target benchmark** - it has **its own date filter** (From / To plus 7 days / 30 days / 90 days / All) so you can look at any window independently of the charts above, and the target is **calculated automatically**: by default **Auto** uses the average of the days shown, so roughly half the days sit above it and half below. You can still pin a fixed target (₹8,000 / ₹9,000 / ₹10,000 or your own number). A one-line summary of the target, the first 10 days, and a **Show all rows** button for the rest. Pick a target (₹8,000 / ₹9,000 / ₹10,000 or type your own) and a measure (Both / UPI / Cash / Total tokens). Every day is then drawn as a bar from the centre: **red to the left when below target, green to the right when above**, with the amount, an Above/Below label, and how the day compares with the day before (↑/↓).

**CSV** exports every day (Date, UPI, Cash, Total) and **PDF** prints the page on its own.

## 10. Security

What is built in:

- **No dependencies** - plain Node, so there is no npm supply chain to compromise.
- **PIN is compared in constant time**, sessions expire after 8 hours, and 6 wrong attempts per 10 minutes per IP are refused.
- **Every input is validated on the server** - quantities, prices, dates, dish names, token numbers.
- **No SQL, no uploaded files stored, no cookies** - nothing to inject into and nothing to steal from a cookie jar.
- **Security headers on every response**: `X-Frame-Options: DENY` + `frame-ancestors 'none'` (your admin page cannot be framed), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, a strict `Content-Security-Policy` (only this site's own files may run), `Permissions-Policy` (camera, microphone, location, payment off) and `Strict-Transport-Security` when served over HTTPS.
- **No customer personal data** - only a random device id and the order itself.

What you must do yourself:

1. **Keep the PIN out of the repo.** `render.yaml` ships with `ADMIN_PIN` as `sync: false`; type the PIN in Render's Environment tab. A PIN committed to a public repo is a PIN everyone knows.
2. **Use a PIN that is not 2030** for a live shop, and change it if you ever show it on a screen.
3. **Know what the Collections PIN is.** It hides the screen; it is not a second security boundary - anyone who can get into the admin page can also open the hisab book.
4. **Back up.** The free Render disk is wiped on restart or redeploy; use **CSV** on the collections and history pages to keep a copy.

## 11. Files

```
token-queue/
  server.js              all API + state logic (no dependencies)
  package.json           start script
  render.yaml            one-click Render blueprint
  public/
    index.html           customer page
    app.js               customer logic (polls every 3 s)
    admin.html           PIN screen + admin dashboard
    admin.js             admin logic
    style.css            styling for both pages
    vendor/qrcode.js     QR generator (MIT, Kazuhiko Arase), runs in the browser
  data/state.json        created at runtime: today's queue + history
```

API, if you ever want to hook up a display screen:

```
GET  /api/state?device=<id>     public queue state
POST /api/token                 {device, key, items} -> issue/return token (items required)
POST /api/order/add             {device, key, items} -> add dishes to your token
POST /api/admin/login           {pin}               -> session token
GET  /api/admin/state           header x-admin-token
GET  /api/admin/history         per-day summaries: counts, revenue, dishes
POST /api/admin/serve|skip|cancel   {id}
POST /api/admin/menu/add        {name, price}
POST /api/admin/menu/update     {id, name?, price?, available?}
POST /api/admin/menu/delete     {id}
POST /api/admin/new-code
POST /api/admin/subzi          {name}
POST /api/admin/settings       {rotiLimit}
POST /api/admin/pause          {paused}
POST /api/admin/history/delete {day, numbers[]}
POST /api/admin/collection     {day, upi, cash}
POST /api/admin/collection/delete {day}
POST /api/admin/collection/import {rows[{day, upi, cash}]}
POST /api/admin/next | close-day | start-day
```

---

## 12. Known limits

- **One token per phone per day** is enforced by a device id kept in the phone's browser storage, plus a server-side check that a device can only ever hold one token per business day. Clearing browser data (or using private mode) lets someone take another token. For a dhaba queue this is usually enough; if you need it airtight, ask customers for a phone number instead.
- **The scan gate proves the customer opened the QR link, not that they are standing in the shop.** A customer can forward the scanned link to a friend, just as they could photograph the QR. What it does stop is anyone taking a token by simply knowing your website address. The friend's phone is still limited to one token of its own.
- The app keeps one day's live queue plus up to 400 closed days. History stores per-day summaries (counts, revenue, dishes per day), not every individual token line for ever.
- History only files a day when you press **Close Day**. If you never close, that day is not kept as a record.
- No SMS/notification when the token is called - customers watch the live screen. A "Now Serving" TV screen is just the customer page opened on any spare screen.
