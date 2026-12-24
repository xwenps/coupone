# Couponé

A mobile-first, zero-backend static web app (`index.html`) for tracking credit card statement credits, anniversary perks, one-time retention offers, and rolling multi-year credits (like Global Entry / TSA PreCheck), backed directly by a Google Sheet via **Google Identity Services (GIS) OAuth 2.0** and the **Google Sheets API v4**.

---

## Quick Start

### 1. Create Your Google Sheet
Create a new Google Sheet with **three tabs** named exactly (case-sensitive):
1. `Cards`
2. `BenefitRules`
3. `UsageLog`

### 2. Add Google OAuth & Sheet IDs
1. In [Google Cloud Console](https://console.cloud.google.com/), enable the **Google Sheets API**.
2. Create an **OAuth 2.0 Client ID** of type **Web application**.
3. Under **Authorized JavaScript origins**, add the exact origin where you host the app (no trailing slash or path), e.g.:
   * `http://localhost:8000` (for local testing)
   * `https://<username>.github.io` (for GitHub Pages)
4. Paste your **OAuth Client ID** (`...apps.googleusercontent.com`) and **Spreadsheet ID** (the string between `/d/` and `/edit` in your Sheet URL) into `DEFAULT_CONFIG` in `js/config.js`—or enter them inside the app's **Settings** tab.

### 3. Run Locally or Host
Google OAuth rejects `file://` URLs, so serve the folder over HTTP:

```bash
python3 -m http.server 8000 -d .
```

Then open `http://localhost:8000/index.html`, tap **Connect**, and pull your Sheet. For iOS, host on GitHub Pages (HTTPS), open in Safari, and tap **Share → Add to Home Screen**.

---

## Google Sheet Schema

### Tab 1: `Cards`
Defines the cards you hold. Each card must have a unique `card_id` so duplicate cards (e.g., two Chase Sapphire Preferreds) do not collide.

| Column | Required | Example | Notes |
| :--- | :---: | :--- | :--- |
| `card_id` | Yes | `csp_1` | Unique lowercase slug (no spaces) |
| `card_name` | Yes | `Chase Sapphire Preferred #1` | Display name in the UI |
| `issuer` | Yes | `Chase` | Grouping/metadata label |
| `annual_fee` | Yes | `95` | Used for effective-fee math in **History** |
| `anniversary_date` | Yes | `2023-05-10` | `YYYY-MM-DD`; drives all `benefit_year` windows |
| `status` | Yes | `active` | `active` or `closed` (keeps historical logs intact) |
| `notes` | No | `Card 1` | Optional label |

---

### Tab 2: `BenefitRules` (How to Add & Modify Benefits)

`BenefitRules` is the template engine for Couponé. You do **not** need to duplicate rows every January—Couponé dynamically generates each cycle's start date, expiration date, and `period_key` from the rules here.

| Column | Required | Allowed Values / Format | Purpose |
| :--- | :---: | :--- | :--- |
| `benefit_id` | Yes | Unique slug (e.g., `amex_plat_resy`) | Primary key. **Do not rename** once logged in `UsageLog`, or past check-ins will unlink. |
| `card_id` | Yes | Must match `Cards.card_id` | Links this benefit to a card. |
| `benefit_name` | Yes | Any text | Display title shown in the app. |
| `value_usd` | Yes | Number (e.g., `100`, `12.95`) | Dollar value **per period** (e.g., enter `75` for a `$75/quarter` credit, not `300`). |
| `frequency` | Yes | `monthly`, `quarterly`, `semi_annual`, `annual`, `one_time`, `rolling` | How many windows are generated per cycle. |
| `reset_type` | Yes | `calendar_year`, `benefit_year`, `one_time`, `rolling_Xy` | Anchors the window to Jan 1 (`calendar_year`), card `anniversary_date` (`benefit_year`), exact dates (`one_time`), or `X` years from last `used_date` (`rolling_4y`, `rolling_5y`, etc.). |
| `effective_start` | Recommended | `YYYY-MM-DD` (or blank) | First date this rule applies. **Required for `one_time` offers.** |
| `effective_end` | Optional | `YYYY-MM-DD` (or blank) | Last date this rule applies (leave blank for ongoing perks). **Required for `one_time` offers.** |
| `action_note` | No | Short text | Displayed under the benefit and inside the edit sheet. |

#### Valid `frequency` + `reset_type` Combinations

| `reset_type` | `frequency` | Generated Windows | Example `period_key` |
| :--- | :--- | :--- | :--- |
| `calendar_year` | `monthly` | Jan–Dec (12 windows) | `2026-12` |
| `calendar_year` | `quarterly` | Q1–Q4 (4 windows) | `2026-Q4` |
| `calendar_year` | `semi_annual` | H1 Jan–Jun, H2 Jul–Dec | `2026-H2` |
| `calendar_year` | `annual` | Jan 1–Dec 31 | `2026` |
| `benefit_year` | `annual` | Card `anniversary_date` + 1 yr − 1 day | `BY2026-2027` |
| `one_time` | `one_time` | `effective_start` → `effective_end` | `ONE_TIME` |
| `rolling_Xy` | `rolling` | Open until used; cooldown for `X` years from `used_date` | `ROLLING_ACTIVE` / `ROLLING_2031-03-20` |

#### Common Recipes for Adding or Modifying Rules

* **Add a quarterly credit** (e.g., `$75/quarter` lululemon):
  ```csv
  amex_plat_lulu,amex_plat,lululemon Credit,75,quarterly,calendar_year,2026-01-01,,$75/quarter
  ```
* **Add a benefit-year perk** (e.g., `$300` Venture X Travel Credit):
  ```csv
  cap1_vx_travel,cap1_venture_x,Annual Travel Credit,300,annual,benefit_year,2026-01-01,,Capital One Travel
  ```
* **Add a rolling multi-year credit** (e.g., Global Entry / TSA PreCheck every 4 years, or any `X` years via `rolling_Xy`):
  ```csv
  cap1_vx_ge,cap1_venture_x,Global Entry / TSA PreCheck,120,rolling,rolling_4y,2024-01-01,,Starts 4-yr cooldown when credit posts
  ```
  * Until used, it shows a **Ready** badge in **Now**.
  * Once checked off with a `used_date`, it automatically switches to a muted **Eligible [date]** cooldown badge (`used_date + X years`) and moves out of the **To Use** queue until that date arrives.
* **Add a one-time retention offer or welcome bonus** (e.g., Spend `$5k` for `35k` pts):
  ```csv
  amex_plat_ret_2026,amex_plat,Retention Offer (35k pts),350,one_time,one_time,2026-12-01,2027-03-01,Spend $5k by deadline; 12m clawback check
  ```
* **Change a benefit's value for future years without breaking history:**
  1. Set `effective_end` on the old row to `2025-12-31`.
  2. Add a **new row** with a new `benefit_id`, the new `value_usd`, and `effective_start` set to `2026-01-01`.
* **Custom monthly overrides (in `js/periods.js`):**
  * `amex_plat_uber` → `$35` in December (instead of `$15`)
  * `united_biz_rideshare` → `$12` in December (instead of `$8`)

---

### Tab 3: `UsageLog`
Managed automatically by the app when you check off or edit a benefit. Do not edit `log_id` manually.

| Column | Purpose |
| :--- | :--- |
| `log_id` | Composite key: `benefit_id\|period_key` (guarantees idempotent updates) |
| `benefit_id` | Links to `BenefitRules.benefit_id` |
| `card_id` | Links to `Cards.card_id` |
| `period_key` | Window identifier (e.g., `2026-12`, `2026-Q4`, `BY2026-2027`, `ONE_TIME`, `ROLLING_ACTIVE`) |
| `period_start` / `period_end` | Exact start/expiration dates for that cycle |
| `amount_used` | Dollar amount captured (supports partial redemptions) |
| `status` | `used`, `partial`, or `skipped` |
| `used_date` | `YYYY-MM-DD` when redeemed (drives `rolling_Xy` cooldown math) |
| `note` | Optional user note |

---

## Sync & Data Safety Notes
* **Offline-first cache:** Changes apply instantaneously in `localStorage` (`coupone_tracker_v1`) and automatically push to `UsageLog` if connected.
* **Token expiration:** Google Identity Services access tokens live in memory for ~1 hour. When the top-right pill shows **Disconnected**, tap **Connect** to re-authenticate.
* **Pull vs. Push:** Connecting automatically calls `pullFromSheet()`. If you logged items while disconnected, tap **Push** in **Settings** before pulling so your local checks aren't overwritten.
* **After editing `BenefitRules` in Google Sheets:** Open **Settings → Pull** in the app to refresh your local cache with the new rules.

---

## Project Structure

```text
coupone/
├── index.html              # App shell & entry point
├── assets/
│   ├── favicon.svg
│   └── apple-touch-icon.png
├── css/
│   └── styles.css
└── js/
    ├── config.js           # OAuth Client ID, Spreadsheet ID, storage key
    ├── state.js            # localStorage persistence
    ├── periods.js          # Cycle/date math & custom monthly overrides
    ├── sheets.js           # Google OAuth & Sheets API sync
    ├── ui.js               # Tab rendering, modal, toast
    └── app.js              # Event wiring & startup
```