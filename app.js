/* Orlando community events: unofficial prototype. No build step, no network calls, nothing sent anywhere. */
(function () {
  "use strict";
  var E = window.ORL_EVENTS || { items: [], sources: {}, updated: null };
  var I = window.ORL_I18N_EV;
  /* the dashboard's 125 neighborhood names, copied into events.js by the build script */
  var NBS = (E.neighborhoods || uniq(E.items.map(function (e) { return e.nb; }).filter(Boolean))).slice();
  var DASH = "../orlando-dashboard/index.html";
  var ELSE = "__else";
  var PAGE = 24;
  var view = document.getElementById("view"), live = document.getElementById("live");

  /* ---------- settings kept on this device only (language) ---------- */
  var KEY = "orlEvents.v1";
  function load(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }
  var store = load(KEY);
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* storage blocked: fine */ } }
  var lang = store.lang || load("orlDash.v1").lang || "en";   /* reuse the language picked on the dashboard */
  if (!I[lang]) lang = "en";

  function t(k, v) {
    var s = (I[lang] && I[lang][k] != null) ? I[lang][k] : I.en[k];
    if (s == null) return k;
    return s.replace(/\{(\w+)\}/g, function (_, n) { return v && v[n] != null ? v[n] : ""; });
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function uniq(a) { var o = [], s = {}; a.forEach(function (x) { if (!s[x]) { s[x] = 1; o.push(x); } }); return o; }
  function fold(s) { return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }
  function announce(msg) { live.textContent = ""; setTimeout(function () { live.textContent = msg; }, 80); }
  function plural(n, one, many) { return t(n === 1 ? one : many, { n: n }); }

  /* ---------- Orlando time (events are listed in local Orlando time) ---------- */
  function orlandoNow() {
    try {
      var p = {};
      new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
        .formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
      return p.year + "-" + p.month + "-" + p.day + "T" + (p.hour === "24" ? "00" : p.hour) + ":" + p.minute;
    } catch (e) { var d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); }
  }
  function addDays(ymd, n) { var p = ymd.split("-"); var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n)); return d.toISOString().slice(0, 10); }
  function weekday(ymd) { var p = ymd.split("-"); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay(); }
  function endOf(d) { return d[1] || (d[0].slice(0, 10) + "T23:59"); }   /* no end time given: treat as lasting until the end of that day */

  var NOW = orlandoNow(), TODAY = NOW.slice(0, 10);
  function windowFor(w) {
    if (w === "today") return [NOW, TODAY + "T23:59"];
    if (w === "weekend") {
      var wd = weekday(TODAY), sat = wd === 0 ? addDays(TODAY, -1) : addDays(TODAY, 6 - wd);
      return [sat + "T00:00" < NOW ? NOW : sat + "T00:00", addDays(sat, 1) + "T23:59"];
    }
    if (w === "month") { var p = TODAY.split("-"); var last = new Date(Date.UTC(+p[0], +p[1], 0)).toISOString().slice(0, 10); return [NOW, last + "T23:59"]; }
    return [NOW, "9999-12-31T23:59"];
  }
  /* upcoming dates of an event inside a time window */
  function datesIn(ev, win) { return ev.dates.filter(function (d) { return endOf(d) >= win[0] && d[0] <= win[1]; }); }
  var UPCOMING = E.items.filter(function (ev) { return datesIn(ev, windowFor("all")).length; });   /* hide events that have ended */

  /* ---------- date words ---------- */
  function dateWords(ymd, withYear) {
    var p = ymd.split("-");
    var s = t("dateFmt", { wd: t("weekdays").split(",")[weekday(ymd)], m: t("monthsLong").split(",")[+p[1] - 1], d: +p[2] });
    return withYear && p[0] !== TODAY.slice(0, 4) ? t("yearFmt", { s: s, y: p[0] }) : s;
  }
  function timeWords(hm) {
    var h = +hm.slice(0, 2), m = hm.slice(3, 5);
    if (t("clock") === "12") return (h % 12 || 12) + ":" + m + " " + (h < 12 ? "AM" : "PM");
    return String(h).padStart(2, "0") + ":" + m;
  }
  function whenWords(d) {
    var s = d[0], e = d[1], sd = s.slice(0, 10);
    var dayName = sd === TODAY ? t("today") + ", " + dateWords(sd) : sd === addDays(TODAY, 1) ? t("tomorrow") + ", " + dateWords(sd) : dateWords(sd, true);
    if (!e) return t("startsAt", { day: dayName, time: timeWords(s.slice(11)) });
    if (s < NOW && e.slice(0, 10) !== sd) return t("ongoing", { b: dateWords(e.slice(0, 10), true) + ", " + timeWords(e.slice(11)) });
    if (e.slice(0, 10) === sd) return t("fromTo", { day: dayName, a: timeWords(s.slice(11)), b: timeWords(e.slice(11)) });
    return t("spanDays", { a: dateWords(sd, true) + ", " + timeWords(s.slice(11)), b: dateWords(e.slice(0, 10), true) + ", " + timeWords(e.slice(11)) });
  }
  function updatedWords(iso) { return iso ? t("checkedOn", { d: dateWords(iso.slice(0, 10), true), time: timeWords(iso.slice(11, 16)) }) : t("notChecked"); }

  /* ---------- icons: always beside words, hidden from screen readers ---------- */
  function svgI(d) { return '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + d + "</svg>"; }
  var ICON = {
    concert: svgI('<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'),
    farmers: svgI('<path d="M5 11h14l-1.5 9a1 1 0 0 1-1 .8h-9a1 1 0 0 1-1-.8z"/><path d="M9 11 12 4l3 7M3 11h18"/>'),
    flea: svgI('<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
    festival: svgI('<path d="M5 21V4M5 4h12l-2.5 4.5L17 13H5"/>'),
    family: svgI('<circle cx="8" cy="6.5" r="2.5"/><circle cx="16.5" cy="9" r="2"/><path d="M3.5 21v-5a4.5 4.5 0 0 1 9 0v5M13 21v-3.5a3.5 3.5 0 0 1 7 0V21"/>'),
    free: svgI('<path d="M3 8a2 2 0 0 0 0 4v4h18v-4a2 2 0 0 0 0-4V4H3z" transform="translate(0 2)"/><path d="M9 9.5h6M9 13.5h6"/>'),
    other: svgI('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
    clock: svgI('<circle cx="12" cy="12" r="9.5"/><path d="M12 7v5l3 2"/>'),
    pin: svgI('<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
    home: svgI('<path d="M3 11 12 3l9 8M5 9.5V21h14V9.5"/>'),
    price: svgI('<circle cx="12" cy="12" r="9.5"/><path d="M14.8 9a2.6 2.6 0 0 0-2.8-1.5c-1.5 0-2.7.8-2.7 2s1.2 1.7 2.7 2 2.8.8 2.8 2-1.3 2-2.8 2A2.7 2.7 0 0 1 9.2 15M12 6v1.5M12 16.5V18"/>'),
    access: svgI('<circle cx="12" cy="4.5" r="2"/><path d="M5 8.5l7 1 7-1M12 9.5v5l-3.5 6.5M12 14.5l3.5 6.5"/>'),
    reg: svgI('<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>'),
    ext: svgI('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
    cal: svgI('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5"/>'),
    closure: svgI('<rect x="3" y="7" width="18" height="6" rx="1"/><path d="m7.5 7-3 6M12.5 7l-3 6M17.5 7l-3 6M6 13v7M18 13v7"/>'),
    info: svgI('<circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.5v.2"/>'),
    dash: svgI('<path d="M4 20h16M7 16v-5M12 16V6M17 16v-8"/>'),
    filter: svgI('<path d="M3 5h18l-7 8v6l-4 2v-8z"/>'),
    repeat: svgI('<path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/>'),
    db: svgI('<ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>')
  };
  var TYPES = ["concert", "farmers", "flea", "festival", "family", "free"];
  function hasType(ev, ty) { return ty === "free" ? !!ev.free : (ev.types || []).indexOf(ty) >= 0; }

  /* ---------- state ---------- */
  var F = { when: "all", type: "all" }, shown = PAGE, keepFocus = null;
  function route() {
    var h = location.hash;
    if (h === "#/elsewhere") return { nb: ELSE };
    var m = h.match(/^#\/n\/(.+)$/);
    if (m) { var n = decodeURIComponent(m[1]); return { nb: NBS.indexOf(n) >= 0 ? n : null, bad: NBS.indexOf(n) < 0 ? n : null }; }
    return { nb: null };
  }
  function nbHref(nb) { return nb === ELSE ? "#/elsewhere" : nb ? "#/n/" + encodeURIComponent(nb) : "#/"; }
  function inNb(ev, nb) { return !nb || (nb === ELSE ? !ev.nb : ev.nb === nb); }
  function matches(nb) {
    var win = windowFor(F.when);
    return UPCOMING.filter(function (ev) { return inNb(ev, nb) && (F.type === "all" || hasType(ev, F.type)) && datesIn(ev, win).length; })
      .map(function (ev) { return { ev: ev, d: datesIn(ev, win) }; })
      .sort(function (a, b) { return a.d[0][0] < b.d[0][0] ? -1 : a.d[0][0] > b.d[0][0] ? 1 : a.ev.title.localeCompare(b.ev.title); });
  }
  function countFor(nb) { return UPCOMING.filter(function (ev) { return inNb(ev, nb); }).length; }

  /* ---------- views ---------- */
  function srcName(k) { return t("src_" + k); }
  function card(m) {
    var ev = m.ev, d = m.d[0], more = m.d.length - 1, id = ev.id;
    var types = TYPES.filter(function (ty) { return hasType(ev, ty); });
    var badges = types.length ? types.map(function (ty) { return '<li class="ty ty-' + ty + '">' + ICON[ty] + "<span>" + t("type_" + ty) + "</span></li>"; }).join("")
      : '<li class="ty ty-other">' + ICON.other + "<span>" + t("type_other") + "</span></li>";
    var place = [ev.place, ev.room && ev.room !== ev.place ? ev.room : "", ev.addr].filter(Boolean);
    var price = ev.free ? "<strong>" + t("free") + "</strong>" : ev.price ? '<span lang="en">' + esc(ev.price) + "</span>" : t("priceUnknown");
    var nbLine = ev.nb ? '<a href="' + nbHref(ev.nb) + '">' + esc(ev.nb) + "</a>" : '<a href="#/elsewhere">' + t("elsewhere") + "</a>";
    var list = more ? '<details class="more-dates"><summary>' + ICON.repeat + " " + plural(more, "moreDates1", "moreDatesN") + "</summary><ul>" +
      m.d.slice(1, 15).map(function (x) { return "<li>" + esc(whenWords(x)) + "</li>"; }).join("") + (more > 14 ? "<li>" + t("seeListing") + "</li>" : "") + "</ul></details>" : "";
    return '<li><article class="ev" id="' + id + '" aria-labelledby="' + id + '-t">' +
      '<ul class="types" aria-label="' + esc(t("typeLabel")) + '">' + badges + "</ul>" +
      '<h3 id="' + id + '-t" lang="en">' + esc(ev.title) + "</h3>" +
      '<p class="when">' + ICON.clock + "<span>" + esc(whenWords(d)) + "</span></p>" + list +
      '<p class="line">' + ICON.pin + '<span><span class="lbl">' + t("where") + '</span> <span lang="en">' + esc(place.join(", ")) + "</span></span></p>" +
      '<p class="line">' + ICON.home + '<span><span class="lbl">' + t("neighborhood") + "</span> " + nbLine + "</span></p>" +
      '<p class="line">' + ICON.price + '<span><span class="lbl">' + t("price") + "</span> " + price + "</span></p>" +
      (ev.reg ? '<p class="line">' + ICON.reg + "<span>" + t("regRequired") + "</span></p>" : "") +
      (ev.access ? '<p class="line">' + ICON.access + '<span><span class="lbl">' + t("access") + '</span> <span lang="en">' + esc(ev.access) + "</span></span></p>" : "") +
      (ev.desc ? '<p class="desc" lang="en">' + esc(ev.desc) + "</p>" : "") +
      (ev.closure && ev.nb ? '<p class="closure">' + ICON.closure + '<a href="' + DASH + "#/n/" + encodeURIComponent(ev.nb) + '/closures">' + t("closureLink", { nb: esc(ev.nb) }) + "</a></p>" : "") +
      '<div class="actions"><a class="btn btn-primary" href="' + esc(ev.url) + '">' + ICON.ext + "<span>" + t("seeDetails", { src: srcName(ev.src) }) + '</span><span class="sr-only"> ' + t("about") + ' <span lang="en">' + esc(ev.title) + "</span></span></a>" +
      '<button type="button" class="btn" data-ics="' + id + '" data-when="' + esc(d[0]) + '">' + ICON.cal + "<span>" + t("addCal") + '</span><span class="sr-only"> ' + t("about") + ' <span lang="en">' + esc(ev.title) + "</span></span></button></div>" +
      "</article></li>";
  }

  function radios(name, opts, cur) {
    return opts.map(function (o) {
      return '<label class="chip"><input type="radio" name="' + name + '" value="' + o[0] + '"' + (cur === o[0] ? " checked" : "") + ">" + (o[2] || "") + "<span>" + o[1] + "</span></label>";
    }).join("");
  }
  function filtersHtml(nb) {
    var withEvents = NBS.filter(function (n) { return countFor(n); });
    return '<form class="filters" id="filters" aria-labelledby="f-h" onsubmit="return false">' +
      '<h2 id="f-h">' + ICON.filter + " " + t("filtersH") + "</h2>" +
      '<fieldset><legend>' + t("whenLegend") + '</legend><div class="chips">' +
      radios("when", [["all", t("when_all")], ["today", t("when_today")], ["weekend", t("when_weekend")], ["month", t("when_month")]], F.when) + "</div></fieldset>" +
      '<fieldset><legend>' + t("typeLegend") + '</legend><div class="chips">' +
      radios("type", [["all", t("type_all"), ICON.other]].concat(TYPES.map(function (ty) { return [ty, t("type_" + ty), ICON[ty]]; })), F.type) + "</div></fieldset>" +
      '<div class="field"><label for="nb-select">' + t("nbLegend") + '</label><span class="hint" id="nb-hint">' + t("nbHint") + "</span>" +
      '<select id="nb-select" class="field-select" aria-describedby="nb-hint"><option value="">' + t("nbAll") + "</option>" +
      withEvents.map(function (n) { return '<option value="' + esc(n) + '"' + (n === nb ? " selected" : "") + ">" + esc(n) + " (" + countFor(n) + ")</option>"; }).join("") +
      '<option value="' + ELSE + '"' + (nb === ELSE ? " selected" : "") + ">" + t("elsewhere") + " (" + countFor(ELSE) + ")</option></select>" +
      '<button type="button" class="btn" id="nb-go">' + t("nbGo") + "</button></div>" +
      '<button type="button" class="btn-link" id="clear">' + t("clear") + "</button></form>";
  }
  /* Same A to Z picker as the dashboard home page, with the number of upcoming events beside each name. */
  function browseAZ() {
    var groups = {}, keys = [];
    NBS.slice().sort(function (a, b) { return a.localeCompare(b); }).forEach(function (n) {
      var c = fold(n).charAt(0).toUpperCase(), k = /[0-9]/.test(c) ? "0–9" : c;
      if (!groups[k]) { groups[k] = []; keys.push(k); }
      groups[k].push(n);
    });
    keys.sort(function (a, b) { return a === "0–9" ? -1 : b === "0–9" ? 1 : a.localeCompare(b); });
    return '<section class="browse-panel" aria-labelledby="az-h"><h2 id="az-h">' + t("azH") + '</h2><details class="browse"><summary>' + t("browseAll", { n: NBS.length }) + "</summary>" +
      '<p class="hint" id="az-hint">' + t("azHint") + '</p><div class="az-groups">' + keys.map(function (k) {
        var list = groups[k];
        return '<details class="az-group"><summary aria-describedby="az-hint"><span class="az-letter">' + k + '</span><span class="az-count">' + plural(list.length, "nbCount1", "nbCountN") + "</span></summary>" +
          '<ul class="az">' + list.map(function (n) { var c = countFor(n); return '<li><a href="' + nbHref(n) + '">' + esc(n) + '<span class="az-n">' + (c ? plural(c, "evCount1", "evCountN") : t("evCount0")) + "</span></a></li>"; }).join("") + "</ul></details>";
      }).join("") + '</div><p><a href="#/elsewhere">' + t("elsewhere") + " (" + plural(countFor(ELSE), "evCount1", "evCountN") + ")</a></p></details></section>";
  }
  function noteHtml() {
    return '<div class="note" role="note">' + ICON.info + "<div><p><strong>" + t("checkFirst") + "</strong></p><p>" + t("sourcesLine") + " " +
      Object.keys(E.sources).map(function (k) { return '<a href="' + esc(E.sources[k].url) + '">' + srcName(k) + "</a> (" + updatedWords(E.sources[k].checked) + ")"; }).join("; ") + ".</p></div></div>";
  }
  function resultsHtml(nb) {
    var list = matches(nb), n = list.length;
    var head = '<h2 id="r-h" tabindex="-1">' + plural(n, "found1", "foundN") + "</h2>";
    if (!n) return head + '<p class="empty">' + ICON.info + "<span>" + t(UPCOMING.length ? "noneMatch" : "noData") + "</span></p>";
    return head + '<ul class="ev-list" id="ev-list">' + list.slice(0, shown).map(card).join("") + "</ul>" +
      (n > shown ? '<p class="more"><button type="button" class="btn" id="show-more">' + t("showMore", { n: Math.min(PAGE, n - shown), left: n - shown }) + "</button></p>" : "");
  }
  function render(focus) {
    var r = route(), nb = r.nb;
    if (r.bad) { renderNotFound(r.bad); return; }
    var title = nb === ELSE ? t("elsewhereH") : nb ? t("nbH", { nb: nb }) : t("homeH1");
    document.title = (nb ? title + " · " : "") + t("siteName");
    var top = nb ? '<p class="crumb"><a href="#/">' + t("backAll") + "</a></p>" : "";
    var lede = nb === ELSE ? t("elsewhereLede") : nb ? t("nbLede", { nb: esc(nb) }) : t("homeLede");
    var dash = nb && nb !== ELSE ? '<p class="dash-link">' + ICON.dash + '<a href="' + DASH + "#/n/" + encodeURIComponent(nb) + '">' + t("toDash", { nb: esc(nb) }) + "</a></p>" : "";
    view.innerHTML = top + '<h1 tabindex="-1">' + (nb && nb !== ELSE ? t("nbH", { nb: esc(nb) }) : esc(title)) + '</h1><p class="lede">' + lede + "</p>" + dash + noteHtml() +
      '<div class="layout"><div class="side">' + filtersHtml(nb) + '</div><section class="results" id="results" aria-labelledby="r-h">' + resultsHtml(nb) + "</section></div>" + browseAZ();
    if (focus) { var h = view.querySelector("h1"); if (h) h.focus(); window.scrollTo(0, 0); }
    if (keepFocus) { var el = document.getElementById(keepFocus); if (el) el.focus(); keepFocus = null; }
  }
  function refreshResults(msg) {
    var nb = route().nb; shown = PAGE;
    document.getElementById("results").innerHTML = resultsHtml(nb);
    var n = matches(nb).length;
    announce(msg || plural(n, "found1", "foundN"));
  }
  function renderNotFound(name) {
    document.title = t("siteName");
    view.innerHTML = '<h1 tabindex="-1">' + t("nfH") + "</h1><p>" + t("nfBody", { nb: '<span lang="en">' + esc(name) + "</span>" }) + '</p><p><a class="btn btn-primary" href="#/">' + t("backAll") + "</a></p>" + browseAZ();
    var h = view.querySelector("h1"); if (h) h.focus();
  }

  /* ---------- Add to calendar: the .ics file is made here in the browser; nothing is sent ---------- */
  var VTZ = ["BEGIN:VTIMEZONE", "TZID:America/New_York", "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "TZNAME:EDT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "TZNAME:EST", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD", "END:VTIMEZONE"];
  function icsText(s) { return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n"); }
  function icsTime(s) { return s.replace(/[-:]/g, "") + "00"; }
  function fold75(line) { var out = [], i = 0; while (line.length - i > 73) { out.push((i ? " " : "") + line.slice(i, i + 73)); i += 73; } out.push((i ? " " : "") + line.slice(i)); return out.join("\r\n"); }
  function downloadIcs(ev, start) {
    var d = ev.dates.filter(function (x) { return x[0] === start; })[0] || ev.dates[0];
    var stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
    var lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Orlando community events prototype//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"].concat(VTZ).concat([
      "BEGIN:VEVENT", "UID:" + ev.id + "-" + icsTime(d[0]) + "@orlando-events-prototype", "DTSTAMP:" + stamp,
      "DTSTART;TZID=America/New_York:" + icsTime(d[0])]);
    if (d[1]) lines.push("DTEND;TZID=America/New_York:" + icsTime(d[1]));
    lines.push("SUMMARY:" + icsText(ev.title), "LOCATION:" + icsText([ev.place, ev.addr].filter(Boolean).join(", ")),
      "DESCRIPTION:" + icsText((ev.desc ? ev.desc + "\n\n" : "") + t("icsNote", { src: srcName(ev.src) }) + "\n" + ev.url), "URL:" + ev.url, "END:VEVENT", "END:VCALENDAR");
    var blob = new Blob([lines.map(fold75).join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (ev.title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "event") + ".ics";
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    announce(t("icsDone"));
  }

  /* ---------- events ---------- */
  view.addEventListener("change", function (e) {
    var el = e.target;
    if (el.name === "when" || el.name === "type") { F[el.name] = el.value; refreshResults(); }
  });
  view.addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    if (b.id === "nb-go") {
      var v = document.getElementById("nb-select").value, h = v === ELSE ? "#/elsewhere" : v ? "#/n/" + encodeURIComponent(v) : "#/";
      if (h === (location.hash || "#/")) { refreshResults(); return; }
      location.hash = h;   /* new view: focus moves to its heading */
      return;
    }
    if (b.id === "clear") {
      F.when = "all"; F.type = "all";
      if (route().nb) { keepFocus = "clear"; location.hash = "#/"; announce(t("cleared")); return; }
      view.querySelectorAll('.filters input[value="all"]').forEach(function (r) { r.checked = true; });
      refreshResults(t("cleared"));
    }
    if (b.id === "show-more") {
      var first = shown; shown += PAGE;
      var nb = route().nb;
      document.getElementById("results").innerHTML = resultsHtml(nb);
      var items = document.querySelectorAll("#ev-list > li h3"), target = items[first];
      if (target) { target.setAttribute("tabindex", "-1"); target.focus(); }
      announce(t("shownNow", { n: Math.min(shown, matches(nb).length) }));
    }
    if (b.hasAttribute("data-ics")) {
      var ev = E.items.filter(function (x) { return x.id === b.getAttribute("data-ics"); })[0];
      if (ev) downloadIcs(ev, b.getAttribute("data-when"));
    }
  });

  function renderFooter() {
    document.getElementById("footer").innerHTML =
      "<h2>" + t("ftAboutH") + "</h2><p>" + t("ftAbout") + "</p>" +
      "<h2>" + t("ftSourcesH") + "</h2><ul>" + Object.keys(E.sources).map(function (k) {
        var s = E.sources[k];
        return '<li><a href="' + esc(s.url) + '">' + srcName(k) + "</a>, " + updatedWords(s.checked) + '. <a href="' + esc(s.terms) + '">' + t("terms") + "</a></li>";
      }).join("") + "</ul><p>" + t("ftLeftOut") + "</p>" +
      "<h2>" + t("ftAiH") + "</h2><p>" + t("ftAi") + "</p>" +
      "<h2>" + t("ftPrivacyH") + "</h2><p>" + t("ftPrivacy") + "</p>" +
      '<p><a href="' + DASH + '">' + t("toDashHome") + "</a></p>";
  }
  function applyLang() {
    document.documentElement.lang = lang;
    document.getElementById("lang-select").value = lang;
    document.querySelectorAll("[data-i18n]").forEach(function (el) { el.textContent = t(el.getAttribute("data-i18n")); });
    var dn = document.getElementById("draft-note");
    if (lang === "en") dn.hidden = true; else { dn.hidden = false; dn.innerHTML = "<p>" + t("draftNote") + "</p>"; }
    renderFooter();
  }
  window.addEventListener("hashchange", function () { shown = PAGE; render(!keepFocus); });
  document.getElementById("lang-select").addEventListener("change", function () {
    lang = this.value; store.lang = lang; save(); applyLang(); keepFocus = "lang-select"; render(false); document.getElementById("lang-select").focus(); announce(t("langChanged"));
  });
  applyLang();
  render(false);
})();
