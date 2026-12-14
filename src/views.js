/* Tabs beyond training: activity history, power analysis and fitness (PMC). */
(function () {
  "use strict";

  const H = window.RodilloHistory;
  const A = window.RodilloAnalysis;
  const C = window.RodilloChart;
  const P = window.RodilloFitParse;
  const F = window.RodilloFit;
  const W = window.RodilloWorkouts;
  const D = window.RodilloDropbox;
  let app = null; // helpers exported by app.js

  const ZONE_VARS = ["--z1", "--z2", "--z3", "--z4", "--z5", "--z6"];
  const SERIES = ["#3f8cff", "#27b37f", "#f2c94c", "#e63971"]; // fixed categorical order for multi-line charts
  const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
  const SPORTS = { 0: "Actividad", 1: "Carrera", 2: "Ciclismo", 5: "Natación", 7: "Fútbol", 8: "Tenis", 64: "Raqueta" };
  const SUB_SPORTS = { 95: "Bádminton", 6: "Rodillo" };

  const $ = (s) => document.querySelector(s);
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  /** "#rrggbb" + alpha -> rgba(), because canvas does not understand color-mix(). */
  const alpha = (hex, a) => {
    const h = hex.replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
    return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")";
  };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const fmtDur = (s) => {
    s = Math.round(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    return h ? h + " h " + String(m).padStart(2, "0") : m + " min";
  };
  const fmtDate = (ts) => { const d = new Date(ts * 1000); return WEEKDAYS[d.getDay()] + " " + d.getDate() + " " + MONTHS[d.getMonth()]; };
  const fmtTimeOfDay = (ts) => { const d = new Date(ts * 1000); return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0"); };
  const fmtWeek = (ws) => { const d = new Date(ws * 1000); return d.getDate() + " " + MONTHS[d.getMonth()]; };
  const fmtSecs = (s) => s < 60 ? s + " s" : s < 3600 ? (s / 60) + " min" : (s / 3600) + " h";

  // ---------- Data ----------
  let summaries = [];
  let external = [];

  async function loadData() {
    try { summaries = await H.listSummaries(); } catch (e) { summaries = []; }
    try { external = await H.listExternal(); } catch (e) { external = []; }
    return { summaries, external };
  }

  /** External activities that are not already in the local history (same time window). */
  function externalOnly() {
    const overlaps = (a, b) => a.start < b.end + 600 && a.end > b.start - 600;
    const rank = (x) => (x.hasPower ? 2 : 0) + (x.load > 0 ? 1 : 0);
    return external.filter((x) => !summaries.some((s) => overlaps(x, s))
      // when two external activities cover the same session (watch + trainer), keep the one with power
      // (real time overlap only: back-to-back watch activities, e.g. two walks, are distinct sessions)
      && !external.some((y) => y !== x && x.start < y.end && x.end > y.start && (rank(y) > rank(x) || (rank(y) === rank(x) && y.id < x.id))));
  }

  /** Combined training load per local day: TSS for rides with power, TRIMP × 0.56 otherwise. */
  function dailyLoads() {
    const bike = new Map(), other = new Map();
    const add = (map, ts, v) => { const k = A.dayKey(ts); map.set(k, (map.get(k) || 0) + v); };
    for (const s of summaries) add(s.curve ? bike : other, s.start, s.load || 0);
    for (const x of externalOnly()) add(x.hasPower ? bike : other, x.start, x.load || 0);
    const total = new Map();
    for (const m of [bike, other]) for (const [k, v] of m) total.set(k, (total.get(k) || 0) + v);
    return { bike, other, total };
  }

  // ---------- Tabs ----------
  const TABS = ["library", "activities", "form", "power", "measures", "food"];
  function showTab(name) {
    app.showView(name);
    for (const b of document.querySelectorAll(".tabs button")) b.setAttribute("aria-selected", b.dataset.tab === name ? "true" : "false");
    try { localStorage.setItem("rodillo.tab", name); } catch (e) { /* ignore */ }
    render(name);
  }

  function render(name) {
    if (name === "activities") renderActivities();
    else if (name === "power") renderPower();
    else if (name === "form") renderForm();
    else if (name === "measures") window.RodilloMeasures.render();
    else if (name === "food") window.RodilloFood.render();
    else if (name === "library") app.renderLibrary();
  }

  // ---------- Activities ----------
  async function renderActivities() {
    await loadData();
    const list = $("#activity-list");
    const items = summaries.map((s) => ({ kind: "local", start: s.start, s }))
      .concat(externalOnly().map((x) => ({ kind: "ext", start: x.start, x })))
      .sort((a, b) => b.start - a.start);
    if (!items.length) {
      list.replaceChildren(app.el("p", { class: "empty" }, "Todavía no hay actividades. Termina una sesión en Entrenar, importa archivos FIT o sincroniza intervals.icu en Forma."));
      return;
    }
    const groups = new Map();
    for (const it of items) {
      const wk = A.weekStart(it.start);
      if (!groups.has(wk)) groups.set(wk, []);
      groups.get(wk).push(it);
    }
    const nodes = [];
    for (const [wk, its] of groups) {
      let secs = 0, load = 0;
      for (const it of its) { secs += it.kind === "local" ? it.s.timerSeconds : it.x.seconds; load += (it.kind === "local" ? it.s.load : it.x.load) || 0; }
      nodes.push(app.el("div", { class: "week-head" },
        app.el("span", {}, "Semana del " + fmtWeek(wk)),
        app.el("span", { class: "num" }, fmtDur(secs) + " · carga " + Math.round(load))));
      for (const it of its) nodes.push(activityRow(it));
    }
    list.replaceChildren(...nodes);
  }

  // ---------- Sport correction for watch activities recorded as a generic "Training" ----------
  const FIX_KEY = "rodillo.sportfix";
  const SPORT_CHOICES = [
    ["Badminton", "Bádminton"], ["Soccer", "Fútbol"], ["Tennis", "Tenis"], ["Swim", "Natación"],
    ["WeightTraining", "Gimnasio"], ["Run", "Carrera"], ["Other", "Otro"],
  ];
  const SPORT_LABEL = Object.fromEntries(SPORT_CHOICES.concat([["Ride", "Bici"], ["VirtualRide", "Rodillo"], ["Walk", "Caminata"], ["Hike", "Excursión"]]));
  const GENERIC_TYPE = /^(workout|training|other|activity|generic)?$/i;
  const sportFixes = () => { try { return JSON.parse(localStorage.getItem(FIX_KEY) || "{}"); } catch (e) { return {}; } };

  /** Effective sport of an intervals.icu activity: the user's correction wins. */
  function sportOf(x) { return sportFixes()[x.id] || x.type || ""; }
  function sportLabel(type) { return SPORT_LABEL[type] || type || "Actividad"; }

  async function setSport(x, type) {
    const fixes = sportFixes();
    fixes[x.id] = type;
    try { localStorage.setItem(FIX_KEY, JSON.stringify(fixes)); } catch (e) { /* ignore */ }
    renderActivities();
    // Also correct it in intervals.icu (best effort; the local correction is kept either way)
    const cfg = intervalsCfg();
    if (cfg.apiKey && x.icuId) {
      try {
        const res = await fetch("https://intervals.icu/api/v1/activity/" + encodeURIComponent(x.icuId), {
          method: "PUT",
          headers: { Authorization: "Basic " + btoa("API_KEY:" + cfg.apiKey), "Content-Type": "application/json" },
          body: JSON.stringify({ type }),
        });
        if (!res.ok) throw new Error("HTTP " + res.status);
      } catch (e) { app.toast("Guardado en la app; intervals.icu no se pudo actualizar (" + (e.message || e) + ").", "warn"); }
      // And send it to GoldenCheetah through Dropbox with the right sport
      if (!x.hasPower && D.isConnected()) {
        try {
          const path = await window.RodilloGcExport.exportActivity(x, type, cfg.apiKey, true);
          if (path) app.toast("Enviada a GoldenCheetah: " + path);
        } catch (e) { app.toast("No se pudo enviar a GoldenCheetah: " + (e.message || e), "warn"); }
      }
    }
  }

  function openSportPicker(x) {
    const dlg = $("#sport-dialog");
    $("#sport-title").textContent = (x.name || "Actividad") + " · " + fmtDate(x.start) + " " + fmtTimeOfDay(x.start);
    $("#sport-choices").replaceChildren(...SPORT_CHOICES.map(([type, label]) =>
      app.el("button", { class: "btn" + (sportOf(x) === type ? " primary" : ""), type: "button", onclick: () => { dlg.hidden = true; setSport(x, type); } }, label)));
    dlg.hidden = false;
  }

  function activityRow(it) {
    if (it.kind === "local") {
      const s = it.s, st = s.stats || {};
      const metrics = s.curve
        ? [st.np ? st.np + " W NP" : (st.avgPower || 0) + " W", "TSS " + Math.round(s.load || 0)]
        : ["carga " + Math.round(s.load || 0)];
      if (st.avgHr) metrics.push(st.avgHr + " ppm" + (st.maxHr ? " (máx " + st.maxHr + ")" : ""));
      return app.el("button", { class: "act-row", type: "button", onclick: () => openActivity(s.id) },
        app.el("span", { class: "act-date" }, fmtDate(s.start), app.el("small", {}, fmtTimeOfDay(s.start))),
        app.el("span", { class: "act-name" }, s.name, app.el("small", {}, s.source === "app" ? "Rodillo" : s.source === "icu" ? (s.sport || "Bici") + " · intervals.icu" : s.source === "bryton" ? "Bryton" : "FIT importado")),
        app.el("span", { class: "act-dur num" }, fmtDur(s.timerSeconds)),
        app.el("span", { class: "act-metrics num" }, metrics.join(" · ")));
    }
    const x = it.x;
    const metrics = ["carga " + Math.round(x.load || 0)];
    if (x.avgHr) metrics.push(x.avgHr + " ppm" + (x.maxHr ? " (máx " + x.maxHr + ")" : ""));
    const sport = sportOf(x);
    const unclassified = GENERIC_TYPE.test(sport) && !sportFixes()[x.id];
    const title = sportFixes()[x.id] ? sportLabel(sport) : x.name || sportLabel(sport);
    const row = app.el("button", { class: "act-row ext", type: "button", onclick: () => openExternal(x) },
      app.el("span", { class: "act-date" }, fmtDate(x.start), app.el("small", {}, fmtTimeOfDay(x.start))),
      app.el("span", { class: "act-name" }, title, app.el("small", {}, sportLabel(sport) + " · Garmin")),
      app.el("span", { class: "act-dur num" }, fmtDur(x.seconds)),
      app.el("span", { class: "act-metrics num" }, metrics.join(" · ")));
    if (!unclassified) return row;
    // One tap to say what it was
    const chips = app.el("div", { class: "sport-chips" }, app.el("span", { class: "muted small" }, "¿Qué fue?"),
      ...SPORT_CHOICES.map(([type, label]) => app.el("button", { class: "chip-btn", type: "button", onclick: () => setSport(x, type) }, label)));
    return app.el("div", { class: "act-pending" }, row, chips);
  }

  /** Upload a FIT file to intervals.icu (so Forma counts it); duplicates are rejected there by start time. */
  async function uploadFitToIntervals(bytes, fileName, name) {
    const cfg = intervalsCfg();
    if (!cfg.apiKey) return false;
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: "application/octet-stream" }), fileName);
    const res = await fetch("https://intervals.icu/api/v1/athlete/" + encodeURIComponent(cfg.athleteId || "0") + "/activities?name=" + encodeURIComponent(name), {
      method: "POST", headers: { Authorization: "Basic " + btoa("API_KEY:" + cfg.apiKey) }, body: form,
    });
    if (!res.ok) throw new Error("intervals.icu HTTP " + res.status);
    return true;
  }

  function datedFileName(ts, label) {
    const d = new Date(ts * 1000), pad = (n) => String(n).padStart(2, "0");
    const clean = String(label || "Actividad").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "_").slice(0, 40);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "_" + pad(d.getHours()) + pad(d.getMinutes()) + "_" + clean + ".fit";
  }

  /**
   * Import one FIT file into the history and optionally forward the original file to Dropbox (GoldenCheetah) and
   * intervals.icu. opts: {name, forward, id, source, skipOverlap}. Returns "ok", or "overlap" when skipped.
   */
  async function importFitBytes(bytes, opts) {
    const fit = P.parse(bytes);
    const samples = P.toSamples(fit);
    if (samples.length < 30) throw new Error("tiene menos de 30 s de datos");
    const start = samples[0].ts, end = samples[samples.length - 1].ts;
    if (opts.skipOverlap) {
      await loadData();
      if (summaries.some((s) => start < s.end + 600 && end > s.start - 600)) return "overlap";
    }
    const ftp = app.settings.ftp;
    const stats = W.rideStats(samples, ftp);
    const hasPower = samples.some((s) => s.power > 0);
    let load = stats.tss;
    if (!hasPower) {
      stats.np = 0; stats.tss = 0; stats.if = 0;
      load = Math.round(A.trimp(samples.map((s) => s.hr), app.settings.hrRest, app.settings.hrMax) * 0.56 * 10) / 10;
    }
    const sportName = SUB_SPORTS[fit.subSport] && fit.sport !== 2 ? SUB_SPORTS[fit.subSport] : SPORTS[fit.sport] || "Actividad";
    const name = opts.name || sportName;
    // Send the original file on: Dropbox for GoldenCheetah, intervals.icu for the load in Forma
    const outName = datedFileName(start, fit.sport === 2 ? "Bici" : sportName);
    let dropboxPath = null;
    if (opts.forward && D.isConnected()) {
      try { dropboxPath = await D.uploadOrQueue(outName, bytes); } catch (e) { app.toast("Dropbox: " + (e.message || e) + " (queda en cola).", "warn"); }
    }
    if (opts.forward) {
      try { await uploadFitToIntervals(bytes, outName, name); } catch (e) { app.toast("intervals.icu: " + (e.message || e), "warn"); }
    }
    if (fit.session && fit.session.calories) stats.deviceKcal = fit.session.calories;
    await H.saveRide({
      id: opts.id || "fit-" + start, source: opts.source || "fit", name, sport: sportName,
      ftp, stats, load, fileName: outName, dropboxPath, samples,
    });
    return "ok";
  }

  async function importFitFiles(files) {
    let ok = 0;
    const forward = $("#fit-forward").checked;
    try { localStorage.setItem("rodillo.fitForward", forward ? "1" : "0"); } catch (e) { /* ignore */ }
    for (const file of files) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await importFitBytes(bytes, { name: file.name.replace(/\.fit$/i, "").replace(/_/g, " "), forward });
        ok++;
      } catch (e) {
        app.toast(file.name + ": " + (e.message || e), "error");
      }
    }
    if (ok) app.toast((ok === 1 ? "Actividad importada" : ok + " actividades importadas") + (forward ? " y enviada a GoldenCheetah e intervals.icu." : "."));
    renderActivities();
  }

  /** Re-render the open data tab after new activities arrived from outside. */
  function refreshDataView() {
    const view = document.body.dataset.view;
    if (["activities", "form", "power", "food"].includes(view)) render(view);
  }

  // ---------- Activity detail ----------
  let current = null;

  async function openActivity(id) {
    const ride = await H.getRide(id);
    if (!ride) { app.toast("No encuentro esa actividad.", "error"); return; }
    current = ride;
    currentExt = null;
    app.showView("activity");
    $("#act-actions").hidden = false;
    $("#act-ext-actions").hidden = true;
    $("#act-note").hidden = true;
    $("#act-hrz-box").hidden = true;
    $("#act-pace-box").hidden = true;
    const s = ride.stats || {};
    $("#act-title").textContent = ride.name;
    $("#act-date").textContent = fmtDate(ride.columns.ts[0]) + " · " + fmtTimeOfDay(ride.columns.ts[0]) + " · " + (ride.source === "app" ? "Rodillo" : ride.source === "icu" ? "intervals.icu" : "FIT importado");
    const hasPower = ride.columns.power.some((p) => p > 0);
    const items = [["Tiempo", fmtDur(ride.columns.ts.length)]];
    if (hasPower) items.push(["Potencia media", s.avgPower + " W"], ["NP", s.np + " W"], ["IF", (s.if || 0).toFixed(2)], ["TSS", Math.round(s.tss || 0)], ["Trabajo", s.kj + " kJ"], ["Potencia máx.", s.maxPower + " W"]);
    else items.push(["Carga", Math.round(ride.load || 0)]);
    items.push(["Pulso medio", s.avgHr ? s.avgHr + " ppm" : "—"], ["Pulso máx.", s.maxHr ? s.maxHr + " ppm" : "—"]);
    if (s.avgCadence) items.push(["Cadencia media", s.avgCadence + " rpm"]);
    $("#act-grid").replaceChildren(...items.map(([k, v]) => app.el("div", { class: "stat" }, app.el("span", { class: "stat-k" }, k), app.el("span", { class: "stat-v" }, String(v)))));
    $("#act-power-box").hidden = !hasPower;
    $("#act-dropbox").hidden = !!ride.dropboxPath || !D.isConnected();
    renderLaps(ride);
    requestAnimationFrame(() => drawActivityCharts(ride));
  }

  // ---------- Detail of a watch activity (summary from intervals.icu, streams fetched on demand) ----------
  let currentExt = null;
  const STREAM_CACHE = "icu-streams-v1";

  async function fetchExternalStreams(x) {
    const url = "https://intervals.icu/api/v1/activity/" + encodeURIComponent(x.icuId) + "/streams?types=time,heartrate,velocity_smooth,distance,altitude";
    let cache = null;
    try { cache = await caches.open(STREAM_CACHE); const hit = await cache.match(url); if (hit) return await hit.json(); } catch (e) { cache = null; }
    const cfg = intervalsCfg();
    if (!cfg.apiKey) throw new Error("falta la API key de intervals.icu");
    const res = await fetch(url, { headers: { Authorization: "Basic " + btoa("API_KEY:" + cfg.apiKey) } });
    if (!res.ok) throw new Error("intervals.icu HTTP " + res.status);
    const list = await res.json();
    const streams = {};
    for (const st of list) streams[st.type] = st.data;
    try { if (cache) await cache.put(url, new Response(JSON.stringify(streams), { headers: { "Content-Type": "application/json" } })); } catch (e) { /* ignore */ }
    return streams;
  }

  /** Streams -> 1 Hz columns {ts, hr, speed, distance, altitude}; gaps longer than 5 s stay empty. */
  function streamsToColumns(st) {
    const time = st.time || [];
    const n = time.length ? time[time.length - 1] + 1 : 0;
    const cols = { hr: new Array(n).fill(null), speed: new Array(n).fill(null), distance: new Array(n).fill(null), altitude: new Array(n).fill(null) };
    for (let i = 0; i < time.length; i++) {
      const t = time[i], next = i + 1 < time.length ? time[i + 1] : t + 1;
      const span = next - t > 0 && next - t <= 5 ? next - t : 1;
      for (let k = 0; k < span && t + k < n; k++) {
        cols.hr[t + k] = st.heartrate ? st.heartrate[i] || null : null;
        cols.speed[t + k] = st.velocity_smooth ? st.velocity_smooth[i] : null;
        cols.distance[t + k] = st.distance ? st.distance[i] : null;
        cols.altitude[t + k] = st.altitude ? st.altitude[i] : null;
      }
    }
    return { n, cols };
  }

  async function openExternal(x) {
    current = null;
    currentExt = x;
    app.showView("activity");
    const sport = sportOf(x);
    $("#act-title").textContent = sportFixes()[x.id] ? sportLabel(sport) : x.name || sportLabel(sport);
    $("#act-date").textContent = fmtDate(x.start) + " · " + fmtTimeOfDay(x.start) + " · " + sportLabel(sport) + " · Garmin";
    $("#act-actions").hidden = true;
    $("#act-ext-actions").hidden = false;
    $("#act-power-box").hidden = true;
    $("#act-laps-box").hidden = true;
    $("#act-hr-box").hidden = true;
    $("#act-hrz-box").hidden = true;
    $("#act-pace-box").hidden = true;
    const kcal = dayActivityKcal(x);
    const grid = (extra) => {
      const items = [["Tiempo", fmtDur(x.seconds || 0)], ["Carga", Math.round(x.load || 0)]];
      if (kcal != null) items.push(["kcal netas", kcal]);
      items.push(...(extra || []));
      $("#act-grid").replaceChildren(...items.map(([k, v]) => app.el("div", { class: "stat" }, app.el("span", { class: "stat-k" }, k), app.el("span", { class: "stat-v" }, String(v)))));
    };
    grid([["Pulso medio", x.avgHr ? x.avgHr + " ppm" : "—"]]);
    const note = $("#act-note");
    note.hidden = false;
    note.textContent = "Cargando datos de intervals.icu…";
    if (!x.icuId) { note.textContent = "Esta actividad no tiene datos detallados."; return; }
    let data;
    try { data = streamsToColumns(await fetchExternalStreams(x)); } catch (e) {
      if (currentExt === x) note.textContent = "No se pudieron cargar los datos detallados (" + (e.message || e) + "). Se muestra solo el resumen.";
      return;
    }
    if (currentExt !== x) return;
    note.hidden = true;
    const hrs = data.cols.hr.filter((h) => h > 0);
    const dist = data.cols.distance.filter((d) => d != null);
    const km = dist.length ? dist[dist.length - 1] / 1000 : 0;
    const extra = [["Pulso medio", hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) + " ppm" : x.avgHr ? x.avgHr + " ppm" : "—"],
      ["Pulso máx.", hrs.length ? Math.max(...hrs) + " ppm" : "—"]];
    if (km >= 0.1) {
      extra.push(["Distancia", km.toFixed(2) + " km"]);
      if (sport === "Run" || sport === "Walk" || sport === "Hike") extra.push(["Ritmo medio", fmtPace((x.seconds || data.n) / km)]);
    }
    grid(extra);
    requestAnimationFrame(() => drawExternalCharts(data, sport));
  }

  const fmtPace = (secPerKm) => { const s = Math.round(secPerKm); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0") + " /km"; };

  function dayActivityKcal(x) {
    if (!x.calories) return null;
    const base = window.RodilloFood && window.RodilloFood.baseKcal ? window.RodilloFood.baseKcal(A.dayKey(x.start)) : null;
    return Math.round(base ? Math.max(0, x.calories - base / 1440 * (x.seconds || 0) / 60) : x.calories);
  }

  function drawExternalCharts(data, sport) {
    const { n, cols } = data;
    if (cols.hr.some((h) => h)) {
      const pts = bucket(cols.hr, 400);
      const vals = pts.map((p) => p[1]).filter((v) => v);
      const rest = app.settings.hrRest || 50, max = app.settings.hrMax || 182;
      const at = (f) => rest + f * (max - rest);
      const lo = Math.floor((Math.min(...vals) - 10) / 10) * 10, hi = Math.ceil((Math.max(...vals) + 5) / 10) * 10;
      const edges = [0, ...app.hrZoneStarts(), 250];
      $("#act-hr-box").hidden = false;
      C.mount($("#act-hr"), {
        x: { type: "linear", min: 0, max: n, ticks: timeTicks(n) },
        y: { min: lo, max: hi },
        bands: edges.slice(0, 5).map((y0, i) => ({ y0, y1: edges[i + 1], color: alpha(css(ZONE_VARS[i]), 0.16) })),
        lines: [{ name: "Pulso", color: css("--hr"), points: pts }],
        tooltip: (t) => { const v = pts.find((p) => p[0] === t); return "<b>" + app.fmtTime(t) + "</b><br>" + Math.round(v[1] || 0) + " ppm"; },
      });
      $("#act-hr-box").hidden = false;
      // Time in heart-rate zones
      const secs = [0, 0, 0, 0, 0];
      for (const h of cols.hr) if (h) secs[zoneOfHr(h) - 1]++;
      const total = secs.reduce((a, b) => a + b, 0) || 1;
      $("#act-hrz").replaceChildren(...secs.map((s, i) => app.el("div", { class: "hrz-row" },
        app.el("span", { class: "num" }, "Z" + (i + 1)),
        app.el("div", { class: "hrz-track" }, app.el("div", { class: "hrz-fill", style: "width:" + (s / total * 100).toFixed(1) + "%;background:var(" + ZONE_VARS[i] + ")" })),
        app.el("span", { class: "num muted" }, fmtDur(s) + " · " + Math.round(s / total * 100) + " %"))));
      $("#act-hrz-box").hidden = false;
    }
    if (cols.speed.some((v) => v > 0.3)) {
      const isFoot = sport === "Run" || sport === "Walk" || sport === "Hike";
      // Pace in min/km for runs (capped so stops do not flatten the chart), km/h otherwise
      const vals = cols.speed.map((v) => (v == null ? null : isFoot ? (v > 0.3 ? Math.min(1000 / v, 900) : null) : v * 3.6));
      const pts = bucket(vals, 400);
      const ys = pts.map((p) => p[1]).filter((v) => v != null);
      $("#act-pace-box").hidden = false;
      $("#act-pace-title").textContent = isFoot ? "Ritmo (min/km)" : "Velocidad (km/h)";
      C.mount($("#act-pace"), {
        x: { type: "linear", min: 0, max: n, ticks: timeTicks(n) },
        y: { min: Math.max(0, Math.floor(Math.min(...ys) * 0.9)), max: Math.ceil(Math.max(...ys) * 1.05), format: isFoot ? (v) => fmtPace(v).replace(" /km", "") : (v) => Math.round(v) + "" },
        lines: [{ name: isFoot ? "Ritmo" : "Velocidad", color: css("--fg"), width: 1.5, points: pts }],
        tooltip: (t) => { const v = pts.find((p) => p[0] === t); return "<b>" + app.fmtTime(t) + "</b><br>" + (v[1] == null ? "—" : isFoot ? fmtPace(v[1]) : v[1].toFixed(1) + " km/h"); },
      });
      $("#act-pace-box").hidden = false;
    }
  }

  const zoneOfHr = (hr) => app.hrZone(hr);


  /** Average consecutive samples into at most maxPoints buckets. */
  function bucket(values, maxPoints) {
    const n = values.length, size = Math.max(1, Math.ceil(n / maxPoints));
    const out = [];
    for (let i = 0; i < n; i += size) {
      let sum = 0, cnt = 0;
      for (let k = i; k < Math.min(n, i + size); k++) if (values[k] != null) { sum += values[k]; cnt++; }
      out.push([i, cnt ? sum / cnt : null]);
    }
    return out;
  }

  function timeTicks(n) {
    const step = n > 5400 ? 1800 : n > 2400 ? 600 : n > 900 ? 300 : 60;
    const ticks = [];
    for (let t = step; t < n; t += step) ticks.push({ v: t, label: Math.round(t / 60) + "′" });
    return ticks;
  }

  function drawActivityCharts(ride) {
    const c = ride.columns, n = c.ts.length;
    const maxPts = 400;
    const ftp = ride.ftp || app.settings.ftp;
    if (c.power.some((p) => p > 0)) {
      const pts = bucket(c.power, maxPts);
      const maxW = Math.max(ftp * 1.3, ...pts.map((p) => p[1] || 0)) * 1.05;
      const laps = lapRanges(c);
      C.mount($("#act-power"), {
        x: { type: "linear", min: 0, max: n, ticks: timeTicks(n) },
        y: { min: 0, max: maxW, format: (v) => Math.round(v) + "" },
        refs: [{ y: ftp, label: "FTP " + ftp + " W" }],
        lines: [{ name: "Potencia", color: css("--fg"), width: 1.5, points: pts }],
        tooltip: (x) => {
          const lap = laps.findIndex((l) => x >= l.from && x < l.to);
          const val = pts.find((p) => p[0] === x);
          return "<b>" + app.fmtTime(x) + "</b><br>" + Math.round(val[1] || 0) + " W" + (lap >= 0 ? "<br><span class=muted>Lap " + (lap + 1) + "</span>" : "");
        },
      });
    }
    if (c.hr.some((h) => h)) {
      const pts = bucket(c.hr, maxPts);
      const vals = pts.map((p) => p[1]).filter((v) => v);
      C.mount($("#act-hr"), {
        x: { type: "linear", min: 0, max: n, ticks: timeTicks(n) },
        y: { min: Math.floor((Math.min(...vals) - 10) / 10) * 10, max: Math.ceil((Math.max(...vals) + 5) / 10) * 10 },
        lines: [{ name: "Pulso", color: css("--hr"), points: pts }],
        tooltip: (x) => { const v = pts.find((p) => p[0] === x); return "<b>" + app.fmtTime(x) + "</b><br>" + Math.round(v[1] || 0) + " ppm"; },
      });
      $("#act-hr-box").hidden = false;
    } else $("#act-hr-box").hidden = true;
  }

  function lapRanges(c) {
    const laps = [];
    let from = 0;
    for (let i = 1; i <= c.ts.length; i++) {
      if (i === c.ts.length || c.lap[i] !== c.lap[i - 1]) { laps.push({ from, to: i }); from = i; }
    }
    return laps;
  }

  function renderLaps(ride) {
    const c = ride.columns;
    const laps = lapRanges(c);
    const box = $("#act-laps-box");
    if (laps.length < 2) { box.hidden = true; return; }
    box.hidden = false;
    const avg = (arr) => { const v = arr.filter((x) => x != null && x > 0); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; };
    const ftp = ride.ftp || app.settings.ftp;
    const rows = laps.map((l, i) => {
      const p = c.power.slice(l.from, l.to), h = c.hr.slice(l.from, l.to), cad = c.cadence.slice(l.from, l.to);
      const ap = avg(p.map((x) => x || 0).concat([])) || 0;
      const zone = A.zoneIndex(ap, ftp);
      return app.el("tr", {},
        app.el("td", {}, app.el("i", { class: "zone-dot", style: "background:var(" + ZONE_VARS[zone] + ")" }), String(i + 1)),
        app.el("td", { class: "num" }, app.fmtTime(l.to - l.from)),
        app.el("td", { class: "num" }, ap ? ap + " W" : "—"),
        app.el("td", { class: "num" }, p.some((x) => x) ? Math.max(...p.map((x) => x || 0)) + " W" : "—"),
        app.el("td", { class: "num" }, avg(h) ? avg(h) + " ppm" : "—"),
        app.el("td", { class: "num" }, avg(cad) ? avg(cad) + " rpm" : "—"));
    });
    $("#act-laps").replaceChildren(...rows);
  }

  function currentFitBytes() {
    const r = current;
    const samples = H.toSamples(r.columns);
    return F.buildActivityFit(samples, [], Object.assign({ ftp: r.ftp }, r.stats));
  }

  async function shareCurrentFit() {
    if (!current) return;
    const name = current.fileName || ("rodillo_" + current.columns.ts[0] + ".fit");
    const file = new File([currentFitBytes()], name.endsWith(".fit") ? name : name + ".fit", { type: "application/octet-stream" });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: file.name }); return; }
    } catch (e) { if (e && e.name === "AbortError") return; }
    const a = app.el("a", { href: URL.createObjectURL(file), download: file.name });
    document.body.append(a); a.click(); a.remove();
  }

  async function uploadCurrent() {
    if (!current) return;
    try {
      const path = await D.uploadOrQueue(current.fileName || ("rodillo_" + current.columns.ts[0] + ".fit"), currentFitBytes());
      await H.updateSummary(current.id, { dropboxPath: path });
      current.dropboxPath = path;
      $("#act-dropbox").hidden = true;
      app.toast("Guardado en Dropbox: " + path);
    } catch (e) { app.toast("No se pudo subir: " + (e.message || e), "error"); }
  }

  async function deleteCurrent() {
    if (!current) return;
    await H.deleteRide(current.id);
    app.toast("Actividad borrada del iPad" + (current.dropboxPath ? " (sigue en Dropbox)." : "."));
    current = null;
    $("#confirm-delete-act").hidden = true;
    showTab("activities");
  }

  // ---------- Power ----------
  let powerRange = 8;

  function weeksBack(count) {
    const now = Math.floor(Date.now() / 1000);
    const last = A.weekStart(now);
    const weeks = [];
    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(last * 1000); d.setDate(d.getDate() - 7 * i);
      weeks.push(d.getTime() / 1000);
    }
    return weeks;
  }

  async function renderPower() {
    await loadData();
    const rides = summaries.filter((s) => s.curve);
    $("#power-empty").hidden = rides.length > 0;
    $("#power-grid").hidden = rides.length === 0;
    if (!rides.length) return;
    let count = powerRange;
    if (count === 0) {
      const first = A.weekStart(Math.min(...rides.map((r) => r.start)));
      count = Math.max(4, Math.round((A.weekStart(Date.now() / 1000) - first) / 604800) + 1);
    }
    const weeks = weeksBack(count);
    const rangeStart = weeks[0];
    const inRange = rides.filter((r) => r.start >= rangeStart);
    const labels = weeks.map(fmtWeek);
    const idxOf = (ts) => weeks.indexOf(A.weekStart(ts));

    // Weekly zone seconds
    const zoneW = weeks.map(() => [0, 0, 0, 0, 0, 0]);
    const above = weeks.map(() => 0), totalSec = weeks.map(() => 0);
    for (const r of inRange) {
      const i = idxOf(r.start); if (i < 0) continue;
      r.zones.forEach((v, z) => { zoneW[i][z] += v; });
      above[i] += r.aboveFtp; totalSec[i] += r.zones.reduce((a, b) => a + b, 0);
    }

    // Aerobic vs anaerobic (% of riding time)
    const pctAbove = above.map((v, i) => totalSec[i] ? v / totalSec[i] * 100 : 0);
    const pctBelow = totalSec.map((t, i) => t ? 100 - pctAbove[i] : 0);
    C.legend($("#legend-aer"), [{ name: "Aeróbico (< FTP)", color: css("--z2") }, { name: "Anaeróbico (≥ FTP)", color: css("--z6") }]);
    C.mount($("#chart-aer"), {
      x: { type: "band", labels }, y: { min: 0, max: 100, step: 25, format: (v) => v + " %" },
      stacks: [{ name: "Aeróbico", color: css("--z2"), values: pctBelow }, { name: "Anaeróbico", color: css("--z6"), values: pctAbove }],
      tooltip: (i) => totalSec[i] ? "<b>Semana del " + labels[i] + "</b><br>Anaeróbico " + pctAbove[i].toFixed(1) + " % (" + Math.round(above[i] / 60) + " min)<br>Aeróbico " + pctBelow[i].toFixed(1) + " %<br><span class=muted>" + fmtDur(totalSec[i]) + " de bici</span>" : null,
    });

    // Time in zones (minutes)
    const zoneMin = A.ZONE_NAMES.map((name, z) => ({ name, color: css(ZONE_VARS[z]), values: zoneW.map((w) => w[z] / 60) }));
    const maxMin = Math.max(10, ...zoneW.map((w) => w.reduce((a, b) => a + b, 0) / 60));
    C.legend($("#legend-zones"), zoneMin.map((s) => ({ name: s.name.split(" ")[0], color: s.color })));
    C.mount($("#chart-zones"), {
      x: { type: "band", labels }, y: { min: 0, max: maxMin * 1.08, format: (v) => Math.round(v) + "′" },
      stacks: zoneMin,
      tooltip: (i) => totalSec[i] ? "<b>Semana del " + labels[i] + "</b><br>" + zoneMin.slice().reverse().map((s) => s.name + ": " + Math.round(s.values[i]) + " min").join("<br>") : null,
    });

    // Power curve: whole range vs last 4 weeks
    const recentStart = weeks[Math.max(0, weeks.length - 4)];
    const best = (list) => A.MMP_DURATIONS.map((d) => { const v = Math.max(0, ...list.map((r) => r.curve[d] || 0)); return [d, v || null]; });
    const curveAll = best(inRange), curveRecent = best(inRange.filter((r) => r.start >= recentStart));
    const maxP = Math.max(app.settings.ftp * 1.5, ...curveAll.map((p) => p[1] || 0)) * 1.08;
    const durTicks = [1, 5, 15, 30, 60, 300, 1200, 3600].map((v) => ({ v, label: v < 60 ? v + "s" : v / 60 + "m" }));
    C.legend($("#legend-curve"), [{ name: "Período", color: SERIES[0] }, { name: "Últimas 4 semanas", color: SERIES[3] }]);
    C.mount($("#chart-curve"), {
      x: { type: "log", min: 1, max: 3600, ticks: durTicks }, y: { min: 0, max: maxP },
      refs: [{ y: app.settings.ftp, label: "FTP" }],
      // Whole-range curve drawn wider underneath so it stays visible where both curves coincide
      lines: [{ name: "Período", color: SERIES[0], points: curveAll, width: 6 }, { name: "Últimas 4 semanas", color: SERIES[3], points: curveRecent, markers: true }],
      tooltip: (d) => {
        const a = curveAll.find((p) => p[0] === d), r = curveRecent.find((p) => p[0] === d);
        return "<b>" + fmtSecs(d) + "</b><br>Período: " + (a[1] ? a[1] + " W" : "—") + "<br>Últimas 4 sem.: " + (r[1] ? r[1] + " W" : "—");
      },
    });

    // Weekly bests over time
    const trendDurs = [5, 30, 60, 300];
    const trend = trendDurs.map((d, k) => ({
      name: d < 60 ? d + " s" : d / 60 + " min", color: SERIES[k],
      values: weeks.map((w, i) => { const v = Math.max(0, ...inRange.filter((r) => idxOf(r.start) === i).map((r) => r.curve[d] || 0)); return v || null; }),
    }));
    const maxT = Math.max(app.settings.ftp * 1.5, ...trend.flatMap((t) => t.values.filter((v) => v))) * 1.08;
    C.legend($("#legend-trend"), trend.map((t) => ({ name: t.name, color: t.color })));
    C.mount($("#chart-trend"), {
      x: { type: "band", labels }, y: { min: 0, max: maxT },
      lines: trend.map((t) => ({ name: t.name, color: t.color, values: t.values, markers: true })),
      tooltip: (i) => trend.some((t) => t.values[i]) ? "<b>Semana del " + labels[i] + "</b><br>" + trend.map((t) => "Mejor " + t.name + ": " + (t.values[i] ? t.values[i] + " W" : "—")).join("<br>") : null,
    });
  }

  // ---------- Form (PMC) ----------
  let formRange = 90;
  const intervalsCfg = () => { try { return JSON.parse(localStorage.getItem("rodillo.intervals") || "{}"); } catch (e) { return {}; } };
  const saveIntervalsCfg = (c) => { try { localStorage.setItem("rodillo.intervals", JSON.stringify(c)); } catch (e) { /* ignore */ } };

  const BIKE_TYPES = /Ride|Cycling|VirtualRide|MountainBike|GravelRide/i;

  /** Map an intervals.icu activity to {id, start, end, seconds, name, type, load, hasPower, avgHr}. */
  function mapIntervals(a) {
    // start_date is UTC ("...Z"); start_date_local has no zone and is parsed as local time
    const start = Math.floor(new Date(a.start_date || a.start_date_local).getTime() / 1000);
    // Bike rides: moving time (stops at lights or a café do not count); other sports: total time, as Garmin shows it
    const bike = BIKE_TYPES.test(a.type || "");
    const seconds = (bike ? a.moving_time || a.elapsed_time : a.elapsed_time || a.moving_time) || 0;
    const hasPower = (a.icu_weighted_avg_watts || a.icu_average_watts || a.average_watts || 0) > 0;
    let load;
    if (hasPower && a.power_load != null) load = a.power_load;
    else if (hasPower) load = a.icu_training_load || 0;
    else if (a.trimp != null) load = a.trimp * 0.56;
    else load = a.hr_load != null ? a.hr_load : a.icu_training_load || 0;
    return {
      id: "icu-" + a.id, start, end: start + (a.elapsed_time || seconds), seconds, name: a.name, type: a.type || "Actividad",
      load: Math.round((load || 0) * 10) / 10, hasPower, avgHr: a.average_heartrate ? Math.round(a.average_heartrate) : null,
      icuId: a.id, ftp: a.icu_ftp || null, bike, maxHr: a.max_heartrate ? Math.round(a.max_heartrate) : null,
      calories: a.calories != null ? Math.round(a.calories) : null,
    };
  }

  // ---------- Own TRIMP load for watch activities ----------
  const HR_LOAD_KEY = "rodillo.hrload";
  const hrParams = () => (app.settings.hrRest || 50) + "/" + (app.settings.hrMax || 182);
  const loadHrLoads = () => { try { return JSON.parse(localStorage.getItem(HR_LOAD_KEY) || "{}"); } catch (e) { return {}; } };

  /** Replace intervals.icu's load with the app's own TRIMP x 0.56 where it has been computed for the current HR settings. */
  function applyHrLoads(list) {
    const cache = loadHrLoads(), params = hrParams();
    for (const x of list) {
      const c = cache[x.icuId];
      if (!x.hasPower && c && c.p === params) x.load = c.load;
    }
  }

  /** Fetch the HR stream of each watch activity without a computed load and store its TRIMP load. Returns how many changed. */
  async function computeHrLoads(list, cfg, status) {
    const cache = loadHrLoads(), params = hrParams();
    const todo = list.filter((x) => !x.hasPower && x.icuId && x.avgHr && !(cache[x.icuId] && cache[x.icuId].p === params));
    let n = 0;
    for (let i = 0; i < todo.length; i++) {
      const x = todo[i];
      if (todo.length > 3) status.textContent = "Calculando carga por pulso " + (i + 1) + "/" + todo.length + "…";
      try {
        const res = await fetch("https://intervals.icu/api/v1/activity/" + encodeURIComponent(x.icuId) + "/streams?types=time,heartrate", {
          headers: { Authorization: "Basic " + btoa("API_KEY:" + cfg.apiKey) },
        });
        if (!res.ok) continue;
        const st = {};
        for (const s of await res.json()) st[s.type] = s.data;
        if (!st.heartrate || !st.time) { cache[x.icuId] = { p: params, load: x.load }; continue; }
        const hr = streamsToColumns(st).cols.hr;
        const load = Math.round(A.trimp(hr, app.settings.hrRest || 50, app.settings.hrMax || 182) * 0.56 * 10) / 10;
        cache[x.icuId] = { p: params, load };
        n++;
        if (n % 10 === 0) try { localStorage.setItem(HR_LOAD_KEY, JSON.stringify(cache)); } catch (e) { /* ignore */ }
      } catch (e) { /* retried on the next sync */ }
    }
    try { localStorage.setItem(HR_LOAD_KEY, JSON.stringify(cache)); } catch (e) { /* ignore */ }
    return n;
  }

  let icuRunning = false;
  async function syncIntervals(opts) {
    const auto = opts && opts.auto;
    const cfg = intervalsCfg();
    if (!cfg.apiKey) { if (!auto) app.toast("Pega primero tu API key de intervals.icu.", "warn"); return; }
    if (icuRunning) return;
    icuRunning = true;
    const before = new Set(external.map((x) => x.id));
    const status = { set textContent(t) { for (const n of document.querySelectorAll(".icu-status")) n.textContent = t; } };
    status.textContent = "Sincronizando…";
    const newest = A.dayKey(Date.now() / 1000);
    const oldestD = new Date(); oldestD.setDate(oldestD.getDate() - 400);
    const oldest = A.dayKey(oldestD.getTime() / 1000);
    const url = "https://intervals.icu/api/v1/athlete/" + encodeURIComponent(cfg.athleteId || "0") + "/activities?oldest=" + oldest + "&newest=" + newest;
    try {
      const res = await fetch(url, { headers: { Authorization: "Basic " + btoa("API_KEY:" + cfg.apiKey) } });
      if (res.status === 401 || res.status === 403) throw new Error("la API key no es válida (HTTP " + res.status + ")");
      if (!res.ok) throw new Error("HTTP " + res.status);
      const list = (await res.json()).filter((a) => a && a.start_date_local).map(mapIntervals);
      applyHrLoads(list);
      await H.saveExternal(list);
      cfg.lastSync = Date.now(); saveIntervalsCfg(cfg);
      const fresh = list.filter((x) => !before.has(x.id)).length;
      if (!auto) app.toast(list.length + " actividades de intervals.icu.");
      else if (fresh && before.size) app.toast(fresh === 1 ? "1 actividad nueva de Garmin." : fresh + " actividades nuevas de Garmin.");
      const got = await downloadPowerRides(list, cfg, status);
      // Heart-rate load computed here (same TRIMP as local rides) for watch activities without power
      if (await computeHrLoads(list, cfg, status)) { applyHrLoads(list); await H.saveExternal(list); }
      // Watch activities with a known sport go to GoldenCheetah (Dropbox), skipping recordings of trainer sessions
      await loadData();
      let sent = await window.RodilloGcExport.exportPending(externalOnly(), sportOf, cfg.apiKey);
      // Rides with power downloaded from intervals.icu (Wahoo) also go to GoldenCheetah, as their original FIT
      sent += await window.RodilloGcExport.exportRides(
        summaries.filter((s) => s.source === "icu").map((s) => ({ id: s.id, icuId: s.id.replace(/^icu-/, ""), start: s.start, name: s.name })),
        cfg.apiKey);
      if (sent) app.toast(sent === 1 ? "1 actividad enviada a GoldenCheetah." : sent + " actividades enviadas a GoldenCheetah.");
      if (got && !auto) app.toast(got === 1 ? "1 salida con potencia descargada." : got + " salidas con potencia descargadas.");
      renderIcuStatus(cfg);
      // Refresh whichever data tab is open
      const view = document.body.dataset.view;
      if ((fresh || got) && ["activities", "form", "power", "food"].includes(view)) render(view);
    } catch (e) {
      const cors = e instanceof TypeError;
      status.textContent = cors
        ? "No se pudo conectar: intervals.icu no acepta llamadas directas desde esta página (o no hay red)."
        : "No se pudo sincronizar: " + (e.message || e);
    } finally {
      icuRunning = false;
    }
  }

  /** Pull new Garmin activities from intervals.icu on start, on return to the app and every 30 min. */
  function autoSyncIntervals() {
    const cfg = intervalsCfg();
    if (!cfg.apiKey || document.visibilityState !== "visible") return;
    if (document.body.dataset.view === "ride") return; // not during a session
    if (cfg.lastSync && Date.now() - cfg.lastSync < 5 * 60 * 1000) return;
    syncIntervals({ auto: true });
  }

  /** Pull second-by-second streams for rides with power that are not yet in the local history. */
  async function downloadPowerRides(list, cfg, status) {
    await loadData();
    const have = new Set(summaries.map((s) => s.id));
    // Skip rides already in the history under another source (e.g. a FIT imported and sent to intervals.icu)
    const overlapsLocal = (x) => summaries.some((s) => s.id !== x.id && x.start < s.end + 600 && x.end > s.start - 600);
    const todo = list.filter((x) => x.hasPower && !have.has(x.id) && !overlapsLocal(x));
    let got = 0;
    for (let i = 0; i < todo.length; i++) {
      const x = todo[i];
      status.textContent = "Bajando datos de potencia " + (i + 1) + "/" + todo.length + "…";
      try {
        const url = "https://intervals.icu/api/v1/activity/" + encodeURIComponent(x.icuId) + "/streams?types=time,watts,heartrate,cadence,velocity_smooth,distance";
        const res = await fetch(url, { headers: { Authorization: "Basic " + btoa("API_KEY:" + cfg.apiKey) } });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const streams = {};
        for (const s of await res.json()) streams[s.type] = s.data;
        if (!streams.time || !streams.watts) continue;
        const samples = streamsToSamples(x.start, streams);
        if (samples.length < 60) continue;
        const ftp = x.ftp || app.settings.ftp;
        const stats = W.rideStats(samples, ftp);
        await H.saveRide({ id: x.id, source: "icu", name: x.name || x.type, sport: x.type, ftp, stats, load: x.load || stats.tss, samples });
        got++;
      } catch (e) {
        status.textContent = "No se pudo bajar " + (x.name || x.id) + ": " + (e.message || e);
      }
    }
    return got;
  }

  /** intervals.icu streams -> 1 Hz samples; gaps up to 5 s are filled, longer gaps are pauses. */
  function streamsToSamples(start, st) {
    const out = [];
    const n = st.time.length;
    for (let i = 0; i < n; i++) {
      const t = st.time[i];
      const next = i + 1 < n ? st.time[i + 1] : t + 1;
      const span = next - t > 0 && next - t <= 5 ? next - t : 1;
      for (let k = 0; k < span; k++) {
        const ts = start + t + k;
        if (out.length && ts <= out[out.length - 1].ts) continue;
        out.push({
          ts, power: st.watts[i] == null ? null : Math.round(st.watts[i]),
          hr: st.heartrate ? st.heartrate[i] || null : null,
          cadence: st.cadence ? (st.cadence[i] == null ? null : Math.round(st.cadence[i])) : null,
          speed: st.velocity_smooth ? st.velocity_smooth[i] : null,
          distance: st.distance ? st.distance[i] : null, lap: 0,
        });
      }
    }
    return out;
  }

  function ratioStatus(r) {
    if (r == null) return { cls: "neutral", icon: "–", label: "Sin datos", text: "Hacen falta unas 4 semanas de datos para calcular el ratio: sincroniza intervals.icu para traer tu historial." };
    if (r < 0.8) return { cls: "low", icon: "↓", label: "Carga baja", text: "Estás descargado: puedes meter la sesión completa." };
    if (r < 1.0) return { cls: "fresh", icon: "●", label: "Fresco", text: "Buena zona antes de un partido." };
    if (r <= 1.3) return { cls: "ok", icon: "✓", label: "En objetivo", text: "Zona objetivo del plan (1.0–1.3): sigue como está." };
    if (r <= 1.4) return { cls: "warn", icon: "!", label: "Alta", text: "Carga alta: haz la sesión pero sin extras." };
    return { cls: "bad", icon: "!!", label: "Muy alta", text: "Por encima de 1.4: sáltate la sesión C de esta semana." };
  }

  function renderIcuStatus(cfg) {
    const text = cfg.apiKey
      ? (cfg.lastSync ? "Última sincronización: " + new Date(cfg.lastSync).toLocaleString("es") + " · " + external.length + " actividades." : "Conectado, todavía sin sincronizar.")
      : "Sin conectar: pega la API key de intervals.icu en Ajustes.";
    for (const n of document.querySelectorAll(".icu-status")) n.textContent = text;
    $("#icu-sync").hidden = !cfg.apiKey;
  }

  /** Fill the intervals.icu fields of the settings dialog. */
  function fillIcuSettings() {
    const cfg = intervalsCfg();
    $("#icu-key").value = cfg.apiKey || "";
    $("#icu-athlete").value = cfg.athleteId || "";
    loadData().then(() => renderIcuStatus(cfg));
  }

  async function renderForm() {
    await loadData();
    const cfg = intervalsCfg();
    renderIcuStatus(cfg);

    const loads = dailyLoads();
    const allDays = [...loads.total.keys()].sort();
    const today = A.dayKey(Date.now() / 1000);
    if (!allDays.length) {
      $("#form-empty").hidden = false; $("#form-charts").hidden = true;
      renderStatus(null);
      return;
    }
    $("#form-empty").hidden = true; $("#form-charts").hidden = false;
    const series = A.pmc(loads.total, allDays[0], today);
    // The ratio is meaningless until CTL has built up: hide it for the first 4 weeks of data
    series.forEach((d, i) => { if (i < 28) d.ratio = null; });
    const last = series[series.length - 1];
    renderStatus(last);

    const shown = series.slice(-formRange);
    const labels = shown.map((d) => { const [, m, dd] = d.day.split("-"); return +dd + " " + MONTHS[+m - 1]; });
    const vals = shown.flatMap((d) => [d.ctl, d.atl, d.tsb]);
    const yMin = Math.min(-10, Math.floor(Math.min(...vals) / 10) * 10), yMax = Math.max(20, Math.ceil(Math.max(...vals) / 10) * 10);
    const pmcLines = [
      { name: "Forma CTL", color: SERIES[0], values: shown.map((d) => d.ctl), width: 2.5 },
      { name: "Fatiga ATL", color: SERIES[3], values: shown.map((d) => d.atl) },
      { name: "Frescura TSB", color: SERIES[2], values: shown.map((d) => d.tsb), dash: [5, 4] },
    ];
    C.legend($("#legend-pmc"), pmcLines.map((l) => ({ name: l.name, color: l.color, dash: !!l.dash })));
    C.mount($("#chart-pmc"), {
      x: { type: "band", labels }, y: { min: yMin, max: yMax },
      refs: [{ y: 0 }],
      lines: pmcLines,
      tooltip: (i) => "<b>" + labels[i] + "</b><br>CTL " + shown[i].ctl.toFixed(1) + "<br>ATL " + shown[i].atl.toFixed(1) + "<br>TSB " + shown[i].tsb.toFixed(1) + "<br><span class=muted>Carga del día " + Math.round(shown[i].load) + "</span>",
    });

    C.mount($("#chart-ratio"), {
      x: { type: "band", labels }, y: { min: 0.4, max: 2.0, ticks: [0.5, 0.8, 1.0, 1.3, 1.6, 2.0], format: (v) => v.toFixed(1) },
      bands: [
        { y0: 0.8, y1: 1.0, color: alpha(css("--z2"), 0.14) },
        { y0: 1.0, y1: 1.3, color: alpha(css("--ok"), 0.18) },
        { y0: 1.4, y1: 2.0, color: alpha(css("--bad"), 0.14) },
      ],
      lines: [{ name: "Ratio", color: css("--fg"), values: shown.map((d) => d.ratio) }],
      tooltip: (i) => shown[i].ratio == null ? null : "<b>" + labels[i] + "</b><br>Ratio " + shown[i].ratio.toFixed(2) + "<br>" + ratioStatus(shown[i].ratio).label,
    });

    const bikeVals = shown.map((d) => loads.bike.get(d.day) || 0), otherVals = shown.map((d) => loads.other.get(d.day) || 0);
    C.legend($("#legend-load"), [{ name: "Bici (TSS)", color: SERIES[0] }, { name: "Otros deportes (TRIMP × 0.56)", color: SERIES[1] }]);
    C.mount($("#chart-load"), {
      x: { type: "band", labels }, y: { min: 0, max: Math.max(50, ...shown.map((d) => d.load)) * 1.1 },
      stacks: [{ name: "Bici", color: SERIES[0], values: bikeVals }, { name: "Otros", color: SERIES[1], values: otherVals }],
      tooltip: (i) => shown[i].load ? "<b>" + labels[i] + "</b><br>Bici " + Math.round(bikeVals[i]) + "<br>Otros " + Math.round(otherVals[i]) : null,
    });
  }

  function renderStatus(last) {
    const st = ratioStatus(last ? last.ratio : null);
    const card = $("#form-status");
    card.dataset.state = st.cls;
    $("#fs-icon").textContent = st.icon;
    $("#fs-label").textContent = st.label;
    $("#fs-text").textContent = st.text;
    $("#fs-ctl").textContent = last ? last.ctl.toFixed(0) : "—";
    $("#fs-atl").textContent = last ? last.atl.toFixed(0) : "—";
    $("#fs-tsb").textContent = last ? (last.ctl - last.atl).toFixed(0) : "—";
    $("#fs-ratio").textContent = last && last.ratio != null ? last.ratio.toFixed(2) : "—";
  }

  // ---------- Wire up ----------
  function init(helpers) {
    app = helpers;
    for (const b of document.querySelectorAll(".tabs button")) b.addEventListener("click", () => showTab(b.dataset.tab));
    $("#fit-import").addEventListener("change", (e) => { importFitFiles([...e.target.files]); e.target.value = ""; });
    try { $("#fit-forward").checked = localStorage.getItem("rodillo.fitForward") !== "0"; } catch (e) { /* ignore */ }
    $("#act-back").addEventListener("click", () => showTab("activities"));
    $("#act-share").addEventListener("click", shareCurrentFit);
    $("#act-sport").addEventListener("click", () => { if (currentExt) openSportPicker(currentExt); });
    $("#act-dropbox").addEventListener("click", uploadCurrent);
    $("#act-delete").addEventListener("click", () => { $("#confirm-delete-act").hidden = false; });
    $("#act-delete-yes").addEventListener("click", deleteCurrent);
    $("#act-delete-no").addEventListener("click", () => { $("#confirm-delete-act").hidden = true; });
    for (const b of document.querySelectorAll("[data-power-range]")) b.addEventListener("click", () => {
      powerRange = +b.dataset.powerRange;
      for (const o of document.querySelectorAll("[data-power-range]")) o.setAttribute("aria-pressed", o === b ? "true" : "false");
      renderPower();
    });
    for (const b of document.querySelectorAll("[data-form-range]")) b.addEventListener("click", () => {
      formRange = +b.dataset.formRange;
      for (const o of document.querySelectorAll("[data-form-range]")) o.setAttribute("aria-pressed", o === b ? "true" : "false");
      renderForm();
    });
    $("#btn-settings").addEventListener("click", fillIcuSettings);
    $("#icu-sync").addEventListener("click", () => syncIntervals());
    setTimeout(autoSyncIntervals, 2500);
    setInterval(autoSyncIntervals, 30 * 60 * 1000);
    document.addEventListener("visibilitychange", autoSyncIntervals);
    $("#icu-save").addEventListener("click", () => {
      const cfg = intervalsCfg();
      cfg.apiKey = $("#icu-key").value.trim();
      cfg.athleteId = $("#icu-athlete").value.trim();
      saveIntervalsCfg(cfg);
      syncIntervals();
    });
    let resizeTimer = null;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const v = document.body.dataset.view;
        if (v === "activity" && current) drawActivityCharts(current);
        else if (v !== "library" && TABS.includes(v)) render(v);
      }, 150);
    });
  }

  /**
   * Activities of one local day with their energy: kJ of mechanical work for rides with power
   * (≈ kcal burned at ~24 % efficiency), the device calories for the rest.
   */
  /** Keytel et al. (2005), male: gross kcal from average heart rate, weight and age; null without the inputs. */
  function keytelKcal(avgHr, seconds, start) {
    const birth = app.settings.birthDate;
    const weight = window.RodilloFood && window.RodilloFood.weightAt ? window.RodilloFood.weightAt(A.dayKey(start)) : app.settings.weight;
    if (!avgHr || !seconds || !birth || !weight) return null;
    const age = (start * 1000 - new Date(birth).getTime()) / (365.2425 * 86400000);
    const perMin = (-55.0969 + 0.6309 * avgHr + 0.1988 * weight + 0.2017 * age) / 4.184;
    return perMin > 0 ? Math.round(perMin * seconds / 60) : null;
  }

  async function dayActivities(day) {
    await loadData();
    const out = [];
    for (const s of summaries) {
      if (A.dayKey(s.start) !== day) continue;
      // Same session as seen by intervals.icu (matched by time, ids differ for Bryton or imported files)
      const ext = external.find((x) => x.id === s.id) || external.find((x) => x.calories && x.start < s.end + 600 && x.end > s.start - 600);
      const st = s.stats || {};
      const kcal = st.kj ? st.kj : ext && ext.calories ? ext.calories : st.deviceKcal ? st.deviceKcal : keytelKcal(st.avgHr, s.timerSeconds, s.start);
      out.push({ name: s.name, kcal, seconds: s.timerSeconds || (ext && ext.seconds) || 0 });
    }
    for (const x of externalOnly()) if (A.dayKey(x.start) === day) out.push({ name: sportFixes()[x.id] ? sportLabel(sportOf(x)) : x.name || sportLabel(x.type), kcal: x.calories, seconds: x.seconds || 0 });
    return out;
  }

  /** Highest heart rate on record across local and watch activities: {hr, name, start, open()} or null. */
  async function maxHrRecord() {
    await loadData();
    let best = null;
    for (const s of summaries) {
      const hr = s.stats && s.stats.maxHr;
      if (hr && (!best || hr > best.hr)) best = { hr, name: s.name, start: s.start, open: () => openActivity(s.id) };
    }
    for (const x of external) {
      if (x.maxHr && (!best || x.maxHr > best.hr)) best = { hr: x.maxHr, name: sportFixes()[x.id] ? sportLabel(sportOf(x)) : x.name || sportLabel(sportOf(x)), start: x.start, open: () => openExternal(x) };
    }
    return best;
  }

  window.RodilloViews = { maxHrRecord, init, showTab, loadData, dayActivities, importFitBytes, refreshDataView, summariesCache: () => summaries };
})();
