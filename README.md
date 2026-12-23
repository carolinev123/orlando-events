# Orlando Community Events (unofficial prototype)

Not a City of Orlando website. A resident-made companion to the Orlando Community Dashboard (`../orlando-dashboard/`).
It helps residents find concerts, markets, festivals and free family activities in their neighborhood.

## Run it
Serve the folder that holds both projects, so the two can link to each other:

    cd ..            # the folder that contains orlando-dashboard/ and orlando-events/
    python3 -m http.server 8766

then open http://127.0.0.1:8766/orlando-events/ (events) or http://127.0.0.1:8766/orlando-dashboard/ (dashboard).

The page makes no network calls. It reads `events.js`, which the build script writes. No accounts, no tracking, nothing is sent from the visitor's browser. "Add to calendar" makes the .ics file in the browser. Only the language choice is saved (localStorage). If the visitor already picked a language on the dashboard, the events page starts in that language.

## Where events come from
Terms of use and robots.txt were checked on 2026-12-23. Each event card links to its original listing ("See details on …"). The page shows when each source was last checked.

| Source | Terms | robots.txt | What we take | Last downloaded |
|---|---|---|---|---|
| City of Orlando events calendar, https://www.orlando.gov/Events | [Website Legal Notices](https://www.orlando.gov/System-pages/Website-Legal-Notices): commercial use is not allowed without written permission. This prototype is non-commercial. | `/Events` is allowed. A list of specific old event pages is blocked; the script reads robots.txt on every run and skips any blocked page. | From each event page: title, short description, dates and times, place name, address, map coordinates, cost, the city's own tags, link | 2026-12-23 18:29 Orlando time (the page shows the date of the last run) |
| Orange County Library System, https://ocls.org/classes-events/ (public data feed `https://ocls.org/wp-json/wp/v2/classes_events`) | No website terms of use are published. [Privacy policy](https://ocls.org/privacypolicy). OCLS is a public library system. | Everything allowed | Title, short description, start and end time, branch and room, "registration required", the library's own categories and audiences, link. Branch addresses come from the library's branch pages. | 2026-12-23 18:29 Orlando time |

### Sources checked and not used
- **USDA Local Food Directories** (farmers markets), https://www.usdalocalfoodportal.com/fe/datasharing/, [terms](https://www.usdalocalfoodportal.com/fe/termofservice). This source was approved and allows reuse, but the download has no market days or hours. The Orlando listings were last updated in March 2023 and were gathered by web scraping. Showing them would mean guessing when markets happen, so they are left out. Farmers markets still appear when the City lists them as events.
- **Downtown Orlando** (downtownorlando.com): [terms](https://www.downtownorlando.com/Terms) reserve copyright. Not used.
- **Ticketmaster Discovery API**: allowed by its [developer terms](https://developer.ticketmaster.com/support/terms-of-use/) but needs the owner's own API key. Not set up.
- **Orange County calendar** (ocfl.net): mostly government meetings with staff contact details. Not used.
- **Florida Department of Agriculture**: its robots.txt blocks everything except named search engines. Not used.
- **Social networks** (Facebook, Instagram, Nextdoor) and events posted by private individuals are never used.

## What the script keeps and leaves out
`tools/build_events.py` (Python standard library only, run from this folder):

    python3 tools/build_events.py

- **City:** keeps an event only if its page gives a date, a start time and a place. Pages with no start time or no location are left out.
- **Library:** keeps in-person, public events at branches with an Orlando address, for families, kids or all ages, or in these categories: music and performances, general events, authors, history and culture, cooking, community, storytime, arts and crafts, animals. It leaves out online classes, private events, studio bookings, and anything marked canceled or postponed. Adult computer, job and language classes are left out because they're classes, not community events.
- Ended events and dates are hidden. Events more than 60 days away are left out (`DAYS_AHEAD`).
- **Neighborhoods** use the dashboard's 125 boundaries (`../orlando-dashboard/data.js`):
  1. The City's own map coordinates, when the event page gives them, tested against the boundaries.
  2. Otherwise, an exact house-number match in the dashboard's street table (the same table its address search uses).
  3. Otherwise, a neighborhood named in the address.
  4. Otherwise, "Elsewhere in Orlando".
  Library branches with an Orlando mailing address outside the city limits, like Alafaya or South Creek, show under "Elsewhere in Orlando".
- **Types** (concerts, farmers markets, flea and pop-up markets, festivals, family, free) come only from the event's own title and the source's own categories:
  - the City's "Kids & family", "Youth events" and "Markets & popup shops" tags;
  - the library's audiences (babies to families) and storytime;
  - "Concert" from the description only when the City also tags the event "Music & arts".

  Events that fit none of these show as "Community event". "Free" is shown only when the source's cost field or text says so; otherwise the card says the price isn't listed.
- **Accessibility details** are copied word for word when the source mentions wheelchair access, sign language, sensory-friendly times and similar.
- **Duplicates:** events with the same title, first date and neighborhood are merged.
- **Street closures:** if the dashboard's `closures.js` lists a special-event street closure in the same neighborhood with matching words and overlapping dates, the card links to that neighborhood's Street closures tab on the dashboard.
- If one source fails to download, the last good copy of its events is kept and the other sources still refresh.
- Every run writes `tools/last_run.json`: which events were left out and why.

### Run it every day
On GitHub, `.github/workflows/refresh-events.yml` runs the script every morning at 10:30 UTC (5:30 AM Orlando, 6:30 AM in daylight saving time), 30 minutes after the dashboard's closures refresh. It downloads the public `orlando-dashboard` repository next to this one for the neighborhood boundaries and closures, and commits `events.js` and `tools/last_run.json` when they change, which republishes the site. To run it by hand, open the repository's Actions tab, choose "Refresh events" and select "Run workflow".

To run it on your own computer instead, keep `orlando-dashboard/` next to this folder and run `python3 tools/build_events.py` from here. A run takes about 5 to 7 minutes, because the script waits a second between requests to be polite to the source sites.

## How AI was used
An AI system (Claude by Anthropic) researched the sources' terms, wrote the build script and the page, and drafted the Spanish, Haitian Creole and Portuguese text. The daily script, run every morning by GitHub, is rules-based and doesn't use AI: it copies details only from each source's own text, so it can't make up a date, time or place. Event titles and descriptions are shown in English, as the source wrote them, and marked `lang="en"`. The translations are drafts that need review by native speakers; the page says so.

## Files
- `index.html`, `styles.css`, `app.js`: the page
- `i18n.js`: interface text in English, Spanish, Haitian Creole and Portuguese
- `events.js`: generated by the build script
- `tools/build_events.py`: refresh script; `tools/last_run.json`: what the last run left out

## Links with the dashboard
- `#/n/<Neighborhood name>` opens this page filtered to that neighborhood. This is the same format the dashboard uses. `#/elsewhere` shows events that couldn't be placed.
- Each neighborhood view links back to that neighborhood on the dashboard.
- The dashboard's neighborhood pages show "Happening in <neighborhood>", with the number of upcoming events.
