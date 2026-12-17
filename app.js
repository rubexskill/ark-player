'use strict';
// ARK Player – spielt Twitch-VODs ab und springt automatisch über alles, was nicht ARK ist.
// Jeder ARK-Abschnitt eines Streams ist ein eigener „Tag“. Alle Zeiten intern = Twitch-Zeit im VOD (Sekunden).
const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem('ark:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ark:' + k, JSON.stringify(v)); } catch {} },
};
let data = { vods: [] };
let days = [];
let onlyArk = store.get('onlyArk', true);
let missions = [];
// Abspiel-Zustand
let player = null, day = null, ticker = null;
let want = 0;          // Stelle, an der wir sein wollen (nach Start/Spulen)
let synced = false;    // true, sobald der Player wirklich an „want“ angekommen ist
let seekLock = 0;      // bis wann keine automatischen Sprünge (Twitch braucht nach dem Spulen etwas)
let lastT = 0, stuckSince = 0, lastRescue = 0, lastSave = 0, hiddenAt = 0;

// ---------- Hilfen ----------
const fmt = (s) => {
  s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
};
const hm = (s) => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h} Std ${m} Min` : `${m} Min`; };
const dateDe = (ts) => new Date(ts * 1000).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
const parseTime = (t) => {
  const p = String(t).trim().replace(/[hms]/g, ':').split(':').filter((x) => x !== '').map(Number);
  if (!p.length || p.some(isNaN)) return null;
  return p.reduce((a, b) => a * 60 + b, 0);
};
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2500); }
const pos = (vid) => store.get('pos:' + vid, 0);
function savePos(vid, t) { if (t > 0) store.set('pos:' + vid, Math.floor(t)); store.set('last', vid); }
function thumb(v, w = 640, h = 360) { return (v.thumbnail || '').replace('%{width}', w).replace('%{height}', h); }

// ---------- Tage bilden ----------
function buildDays() {
  days = [];
  const vods = data.vods.filter((v) => v.ark && v.ark.length).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  for (const v of vods) v.ark.forEach((s, i) => days.push({ key: v.id + ':' + i, vod: v, start: s.start, end: s.end, ts: (v.timestamp || 0) + s.start }));
  days.forEach((d, i) => { d.n = i + 1; });
}
function dayWatched(d) { const p = pos(d.vod.id); return Math.max(0, Math.min(p, d.end) - d.start); }
function dayDone(d) { return pos(d.vod.id) >= d.end - 120 && !(d.vod.live && d === days[days.length - 1]); }
function dayOf(vid, t) { return days.find((d) => d.vod.id === vid && t >= d.start - 60 && t < d.end) || null; }
function currentDay() {
  const last = store.get('last', null);
  if (last) { const d = dayOf(last, pos(last)); if (d) return d; }
  return days.find((d) => !dayDone(d)) || days[days.length - 1];
}

// ---------- Startseite ----------
async function load() {
  try {
    const r = await fetch('data/vods.json?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    if (j && j.vods && j.vods.length) { data = j; store.set('cache', j); } else data = store.get('cache', j);
  } catch { data = store.get('cache', { vods: [] }); }
  try { const c = await (await fetch('config.json', { cache: 'no-store' })).json(); $('#label').textContent = c.label || 'ARK'; } catch {}
  buildDays(); renderHome();
}

function renderHome() {
  const list = $('#list'), cont = $('#continue');
  list.innerHTML = ''; cont.innerHTML = '';
  if (!days.length) {
    cont.innerHTML = '<div class="empty">Noch keine ARK-Streams gefunden.<br>Die Liste wird alle 2 Stunden automatisch aktualisiert.</div>';
  } else {
    const d = currentDay(); const len = d.end - d.start, w = dayWatched(d);
    cont.innerHTML = `<button class="hero" data-day="${d.key}">
      <div class="thumb" style="background-image:url('${thumb(d.vod)}')"><div class="play">▶</div></div>
      <div class="meta"><div class="t">Tag ${d.n} · ${dateDe(d.ts)}</div>
      <div class="sub">${w > 60 ? 'Bei ' + fmt(w) + ' von ' + fmt(len) : hm(len) + ' ARK'}${d.vod.live && d === days[days.length - 1] ? ' · <b style="color:#ff4f4f">LIVE</b>' : ''}</div>
      <div class="prog"><i style="width:${Math.round(100 * w / (len || 1))}%"></i></div></div></button>`;
    for (const x of [...days].reverse()) {
      const w2 = dayWatched(x), done = dayDone(x), l2 = x.end - x.start;
      const b = document.createElement('button'); b.className = 'row'; b.dataset.day = x.key;
      b.innerHTML = `<div class="mini" style="background-image:url('${thumb(x.vod, 320, 180)}')">${done ? '<div class="done">✓</div>' : ''}</div>
        <div class="info"><div class="name">Tag ${x.n} · ${dateDe(x.ts)}</div>
        <div class="sub">${hm(l2)} ARK${w2 > 60 && !done ? ' · ' + Math.round(100 * w2 / l2) + ' % gesehen' : ''}</div></div>`;
      list.appendChild(b);
    }
  }
  $('#updated').textContent = data.updated ? 'Stand: ' + new Date(data.updated * 1000).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-day]'); if (b) open(days.find((d) => d.key === b.dataset.day)); });

// ---------- Abspielen ----------
function open(d) {
  if (!d) return;
  day = d;
  $('#home').classList.add('hidden'); $('#watch').classList.remove('hidden'); $('#next').classList.add('hidden');
  $('#w-title').textContent = `Tag ${d.n} · ${dateDe(d.ts)}`;
  $('#w-sub').textContent = d.vod.title;
  missions = []; renderMissions(); loadMissions(d.vod);
  let start = pos(d.vod.id);
  if (start < d.start || start >= d.end - 30) start = d.start + 5;
  start = skipTarget(start);
  drawTimeline();
  createPlayer(start);
  clearInterval(ticker); ticker = setInterval(tick, 1000);
  history.pushState({ day: d.key }, '');
}

function close() {
  if (day && synced) savePos(day.vod.id, curTime());
  clearInterval(ticker); ticker = null; player = null; day = null;
  $('#player').innerHTML = '';
  $('#watch').classList.add('hidden'); $('#home').classList.remove('hidden');
  renderHome();
}

function curTime() { try { return player && player.getCurrentTime ? player.getCurrentTime() || 0 : 0; } catch { return 0; } }
function paused() { try { return player && player.isPaused ? player.isPaused() : false; } catch { return false; } }

function createPlayer(start) {
  want = start; synced = false; lastT = start; stuckSince = 0; seekLock = Date.now() + 4000;
  savePos(day.vod.id, start);
  $('#player').innerHTML = '';
  player = new Twitch.Player('player', {
    video: 'v' + day.vod.id, parent: [location.hostname], width: '100%', height: '100%', autoplay: true,
    time: `${Math.floor(start / 3600)}h${Math.floor(start / 60) % 60}m${Math.floor(start % 60)}s`,
  });
  // iPhone/iPad ignorieren die Startzeit oft (Start bei 0:00). Darum beim ersten Abspielen selbst an die Stelle springen.
  const fix = () => {
    const t = curTime();
    if (Math.abs(t - want) > 15) { player.seek(want); seekLock = Date.now() + 5000; }
    synced = true; lastT = want;
  };
  player.addEventListener(Twitch.Player.PLAYING, () => { if (!synced) fix(); });
  player.addEventListener(Twitch.Player.ENDED, () => toNextDay());
  updatePos(start);
}

// Spulen (von Knöpfen, Zeitleiste, Missionen, automatischen Sprüngen)
function seekTo(t, msg) {
  if (!player || !day) return;
  t = Math.max(0, t);
  want = t; seekLock = Date.now() + 5000; stuckSince = 0; lastT = t;
  if (synced) player.seek(t);           // vor dem ersten Abspielen übernimmt fix() den Sprung
  savePos(day.vod.id, t);
  updatePos(t); if (msg) toast(msg);
}

// Wohin, wenn t in einer Pause/Nicht-ARK-Stelle liegt?
function skipTarget(t) {
  if (!onlyArk || !day) return t;
  for (let i = 0; i < 5; i++) {
    const m = missions.find((x) => x.skip && t >= x.from && t < x.to - 20);
    if (m) { t = m.to + 5; continue; }
    break;
  }
  return t;
}

function tick() {
  if (!player || !day) return;
  const t = curTime();
  if (!synced) {
    // Fallback, falls Twitch kein PLAYING-Ereignis schickt: läuft die Zeit, selbst synchronisieren
    if (t > 0 && !paused()) { if (Math.abs(t - want) > 15) { player.seek(want); seekLock = Date.now() + 5000; } synced = true; lastT = want; }
    updatePos(want); return;
  }
  // Player kaputt (Fehler #3000 o. Ä.): steht bei 0, obwohl wir weiter hinten waren → an gespeicherter Stelle neu aufbauen
  if (t < 3 && want > 60 && Date.now() > seekLock) { rebuild('Player war hängen geblieben – neu geladen'); return; }
  if (paused()) { updatePos(t); stuckSince = 0; return; }
  if (Date.now() < seekLock) { updatePos(t); return; }
  watchdog(t);
  want = t;
  // Automatisch springen
  if (onlyArk) {
    const s = skipTarget(t);
    if (s !== t) { seekTo(s, 'Pause übersprungen ›'); return; }
    if (t >= day.end - 2) { toNextDay(); return; }
  }
  updatePos(t);
  if (Date.now() - lastSave > 4000) { savePos(day.vod.id, t); lastSave = Date.now(); }
}

// Hängt das Video (Zeit bewegt sich 20 s nicht, obwohl es läuft)?
function watchdog(t) {
  if (Math.abs(t - lastT) > 0.3) { lastT = t; stuckSince = 0; return; }
  if (!stuckSince) { stuckSince = Date.now(); return; }
  if (Date.now() - stuckSince < 20000) return;
  stuckSince = 0;
  if (Date.now() - lastRescue > 90000) { lastRescue = Date.now(); seekTo(t + 10, 'Video hing – 10 s übersprungen'); }
  else { lastRescue = Date.now(); want = t + 20; rebuild('Video hing – neu geladen'); }
}

function rebuild(msg) {
  if (!day) return;
  const t = want > 0 ? want : pos(day.vod.id);
  createPlayer(t); if (msg) toast(msg);
}

function toNextDay() {
  if (!day) return;
  savePos(day.vod.id, day.end);
  const i = days.indexOf(day), nx = days[i + 1];
  if (!nx) { try { player.pause(); } catch {} toast('Alles geschaut – neue Tage kommen automatisch.'); return; }
  if (nx.vod.id === day.vod.id) {
    // gleicher Stream: einfach weiterspringen
    day = nx; $('#w-title').textContent = `Tag ${nx.n} · ${dateDe(nx.ts)}`; drawTimeline(); renderMissions();
    seekTo(nx.start + 5, `Tag ${nx.n} beginnt`);
  } else {
    try { player.pause(); } catch {}
    $('#next').classList.remove('hidden'); $('#next-btn').onclick = () => open(nx);
  }
}

// ---------- Anzeige ----------
function updatePos(t) {
  if (!day) return;
  const len = day.end - day.start, rel = Math.min(Math.max(t - day.start, 0), len);
  $('#tl-pos').style.left = (100 * rel / (len || 1)) + '%';
  $('#t-now').textContent = `${fmt(rel)} / ${fmt(len)}`;
  $('#t-left').textContent = `Twitch-Zeit ${fmt(t)}`;
  updateMission(t);
}

function drawTimeline() {
  const tl = $('#timeline'); tl.querySelectorAll('.seg,.mk,.skp').forEach((e) => e.remove());
  if (!day) return;
  const len = day.end - day.start || 1;
  const base = document.createElement('div'); base.className = 'seg'; base.style.left = '0'; base.style.width = '100%'; tl.appendChild(base);
  for (const m of dayMissions()) {
    const e = document.createElement('div');
    if (m.skip) { e.className = 'skp'; e.style.left = (100 * (m.from - day.start) / len) + '%'; e.style.width = (100 * (m.to - m.from) / len) + '%'; }
    else { e.className = 'mk'; e.style.left = (100 * (m.from - day.start) / len) + '%'; }
    tl.appendChild(e);
  }
}
function timelineSeek(ev) {
  if (!day) return;
  const r = $('#timeline').getBoundingClientRect();
  const f = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
  seekTo(day.start + f * (day.end - day.start));
}
$('#timeline').addEventListener('pointerup', timelineSeek);

// ---------- Missionen ----------
async function loadMissions(v) {
  try {
    const r = await fetch(`data/missions/${v.id}.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const m = await r.json();
    if (!day || day.vod !== v) return;
    missions = (m.missions || m).filter((x) => x && x.text).sort((a, b) => a.from - b.from);
    renderMissions(); drawTimeline();
  } catch {}
}
function dayMissions() { return day ? missions.filter((m) => m.from >= day.start - 60 && m.from < day.end) : []; }
function missionAt(t) { let m = null; for (const x of dayMissions()) { if (x.from <= t + 1) m = x; else break; } return m; }
function renderMissions() {
  const list = $('#m-list'); list.innerHTML = '';
  const ms = dayMissions();
  $('#m-head').classList.toggle('hidden', !ms.length); $('#mission').classList.toggle('hidden', !ms.length);
  $('#m-none').classList.toggle('hidden', !!ms.length || !day);
  for (const m of ms) {
    const b = document.createElement('button'); b.className = 'm-row'; b.dataset.from = m.from;
    b.innerHTML = `<span class="m-t">${fmt(m.from - day.start)}</span><span><span class="m-title">${m.skip ? '⏭ ' : ''}${m.text}</span>${m.detail ? `<span class="m-detail">${m.detail}</span>` : ''}</span>`;
    b.addEventListener('click', () => { seekTo(m.from, 'Springe zu: ' + m.text); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    list.appendChild(b);
  }
  lastMission = undefined;
}
let lastMission;
function updateMission(t) {
  const m = missionAt(t);
  if (m === lastMission) return; lastMission = m;
  $('#m-now').textContent = m ? m.text : '–';
  $('#m-detail').textContent = (m && m.detail) || '';
  $('#m-goal').textContent = (m && m.goal) ? 'Ziel: ' + m.goal : '';
  document.querySelectorAll('.m-row').forEach((r) => r.classList.toggle('cur', !!m && +r.dataset.from === m.from));
}

// ---------- Bedienung ----------
document.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
  if (!player) return; seekTo((synced ? curTime() : want) + Number(b.dataset.jump));
}));
$('#skip-pause').addEventListener('click', () => { if (player) seekTo((synced ? curTime() : want) + 300, '+5 Minuten'); });
$('#reload').addEventListener('click', () => { if (synced) want = curTime() || want; rebuild('Neu geladen'); });
$('#time-set').addEventListener('click', () => {
  if (!day) return;
  const v = prompt('Twitch-Zeit eingeben (steht unten im Twitch-Player), z. B. 26:39:20', fmt(synced ? curTime() : want));
  const t = v == null ? null : parseTime(v);
  if (t == null) return;
  const d = dayOf(day.vod.id, t);
  if (d && d !== day) { savePos(day.vod.id, t); open(d); return; }
  seekTo(t, 'Weiter ab ' + fmt(t));
});
function setToggle() { const b = $('#skip-toggle'); b.classList.toggle('off', !onlyArk); b.textContent = onlyArk ? 'Nur ARK' : 'Alles'; }
$('#skip-toggle').addEventListener('click', () => { onlyArk = !onlyArk; store.set('onlyArk', onlyArk); setToggle(); toast(onlyArk ? 'Springt über Pausen' : 'Spielt alles ab'); });
$('#back').addEventListener('click', () => history.back());
window.addEventListener('popstate', () => { if (day) close(); });
$('#refresh').addEventListener('click', load);

// iPhone/iPad: Beim Rauswischen Stelle sichern. Beim Zurückkommen prüfen, ob der Player noch lebt – sonst an der Stelle neu aufbauen.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (day && synced) { const t = curTime(); if (t > 1) { want = t; savePos(day.vod.id, t); } } hiddenAt = Date.now(); return; }
  if (!day) { load(); return; }
  setTimeout(() => {
    if (!day) return;
    const t = curTime();
    if (!synced) return;
    if (t < 1 || Math.abs(t - want) > 120) rebuild('Weiter ab ' + fmt(want));
  }, 2500);
});
window.addEventListener('pagehide', () => { if (day && synced) { const t = curTime(); if (t > 1) savePos(day.vod.id, t); } });

setToggle();
load();
