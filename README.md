# CRES Artist Client Portal

Client-facing artist portal for Creative Rays (CRES). Clients browse artists by category, watch performance videos inside the portal, shortlist and send an enquiry. Phone numbers, manager details and raw costs never leave the server.

## Files

| File | What it is |
|---|---|
| `apps-script/Code.gs` | Backend: reads the base artist sheet, returns only client-safe fields, serves photos, saves enquiries |
| `apps-script/Index.html` | The portal page: layout and styles (subtle dark theme) |
| `apps-script/App.html` | The portal page logic (plain JavaScript). Sent to the browser encoded so Google's HTML cleaner cannot alter it |
| `index.html` | GitHub Pages wrapper that opens the web app full-screen and passes `?c=CODE` to the web app as `?client=CODE` (`c` is reserved by Apps Script) |

## Base sheet columns the portal reads

Per category tab (`Emcee`, `Singer & Band`, `Standup`, `Dance Acts`, `Motivational Speakers`, `Other Acts`), by header name:

- `Name`, `Company/Band name`, `City /Location`, `Language`, `Bio`
- `Cost Range`: first amount (e.g. `6L`, `40k`) + 20% becomes the client range, e.g. `6L` shows as ₹7.2L – ₹8L
- `Video links`: one YouTube or Drive link per line; plays inside the portal
- `Photo ID`: Drive file ID of the artist photo (photos stay private; the script serves them)
- `Show to client`: checkbox; only ticked rows appear

Never sent to the browser: `Contant no`, `Manager contact no & name`, `Email`, `Remark`, raw `Cost Range`.

## Two sheets

- **Base artist sheet** (`ARTIST_SHEET_ID`): artists are read from here only. The portal never writes to it.
- **CRES Client Portal sheet** (`PORTAL_SHEET_ID`, the sheet the script is attached to): `Clients`, `Portal Enquiries`, `Portal Log`, `Settings`.

## Setup (Apps Script web app)

1. In the CRES Client Portal sheet: **Extensions > Apps Script**.
2. Paste `apps-script/Code.gs`. Check `ARTIST_SHEET_ID`, `PORTAL_SHEET_ID`, `PORTAL_URL`; optionally set `ENQUIRY_EMAIL`.
3. **+ (Add file) > HTML**, name it `Index` (exactly), paste `apps-script/Index.html`. Add another HTML file named `App`, paste `apps-script/App.html`.
4. Run `setupPortalSheet` once and allow the permissions. It creates the tabs above.
5. **Deploy > New deployment > Web app**: Execute as **Me**, Who has access **Anyone**.
6. Add a client in the `Clients` tab; the `Portal link` column gives the link to share.

## GitHub Pages

Settings > Pages > Deploy from branch `main`, folder `/ (root)`. The page at `https://creativerays-in.github.io/artists/?c=CODE` opens the web app full-screen.

Run `installTrigger` once: it refreshes the artist list and pre-loads all photos every 30 minutes, so the portal opens fast. After editing the sheet, changes show within 30 minutes (or run `refreshNow`). After editing the code, use **Deploy > Manage deployments > Edit > New version** so the same URL updates.

## Portal sheet tabs

- `Portal Enquiries`: every enquiry (name, company, dates, artists, notes, status)
- `Portal Log`: who opened the portal and which profiles they viewed
- `Clients`: `Client name | Code | Contact person | Shared by | Active | Portal link`. Set `REQUIRE_CLIENT_CODE = true` to allow only listed, active codes.
- `Settings`: the portal URL used to build client links
