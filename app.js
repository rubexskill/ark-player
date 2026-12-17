'use strict';
// ARK Player – spielt Twitch-VODs ab und springt automatisch über alles, was nicht ARK ist.
const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem('ark:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ark:' + k, JSON.stringify(v)); } catch {} },
};
let data = { vods: [] };
let player = null, cur = null, ticker = null, lastSave = 0;
let onlyArk = store.get('onlyArk', true);
let missions = [];
let seekLock = 0, lastT = -1, stuckSince = 0, lastRescue = 0;
// Twitch springt beim Spulen an den Anfang des Video-Stücks (ein paar Sekunden früher).
// Darum: Ziel etwas nach hinten, danach ein paar Sekunden nicht erneut automatisch springen.
function seekTo(t, msg) {
  if (!player) return;
  player.seek(Math.max(0, t)); seekLock = Date.now() + 6000; stuckSince = 0;
  updatePos(t); if (msg) toast(msg);
}

const fmt = (s) => {
  s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
};
const hm = (s) => { const h = Math.floor(s / 3600), m = Math.round(s / 60) % 60; return h ? `${h} Std ${m} Min` : `${m} Min`; };
const dateDe = (d) => d ? new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
const parseTime = (t) => {
  const p = String(t).trim().replace(/[hms]/g, ':').split(':').filter((x) => x !== '').map(Number);
  if (p.some(isNaN) || !p.length) return null;
  return p.reduce((a, b) => a * 60 + b, 0);
};
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2200); }

const arkVods = () => data.vods.filter((v) => v.ark && v.ark.length);
const pos = (v) => store.get('pos:' + v.id, 0);
const isDone = (v) => store.get('done:' + v.id, false);
function watchedArk(v) { const p = pos(v); return v.ark.reduce((a, s) => a + Math.max(0, Math.min(p, s.end) - s.start), 0); }
function dayNo(v) { return arkVods().indexOf(v) + 1; }

async function load() {
  try {
    const r = await fetch('data/vods.json?t=' + Date.now(), { cache: 'no-store' });
    data = await r.json(); store.set('cache', data);
  } catch { data = store.get('cache', { vods: [] }); }
  try { const c = await (await fetch('config.json', { cache: 'no-store' })).json(); $('#label').textContent = c.label || 'ARK'; } catch {}
  renderHome();
}

function thumb(v, w = 640, h = 360) { return (v.thumbnail || '').replace('%{width}', w).replace('%{height}', h); }

function renderHome() {
  const vods = arkVods();
  const list = $('#list'), cont = $('#continue');
  list.innerHTML = ''; cont.innerHTML = '';
  if (!vods.length) {
    cont.innerHTML = '<div class="empty">Noch keine ARK-Streams gefunden.<br>Die Liste wird alle 2 Stunden automatisch aktualisiert.</div>';
  } else {
    const next = vods.find((v) => !isDone(v)) || vods[vods.length - 1];
    const w = watchedArk(next), pct = Math.round(100 * w / (next.arkSeconds || 1));
    cont.innerHTML = `<button class="hero" data-id="${next.id}">
      <div class="thumb" style="background-image:url('${thumb(next)}')"><div class="play">▶</div></div>
      <div class="meta"><div class="t">Tag ${dayNo(next)} · ${dateDe(next.date)}</div>
      <div class="sub">${w ? 'Noch ' + hm(next.arkSeconds - w) + ' ARK' : hm(next.arkSeconds) + ' ARK'}${next.live ? ' · <b style="color:#ff4f4f">LIVE</b>' : ''}</div>
      <div class="prog"><i style="width:${pct}%"></i></div></div></button>`;
    for (const v of [...vods].reverse()) {
      const w = watchedArk(v), done = isDone(v);
      const b = document.createElement('button'); b.className = 'row'; b.dataset.id = v.id;
      b.innerHTML = `<div class="mini" style="background-image:url('${thumb(v, 320, 180)}')">${done ? '<div class="done">✓</div>' : ''}</div>
        <div class="info"><div class="name">Tag ${dayNo(v)} · ${dateDe(v.date)} ${v.live ? '<span class="live">LIVE</span>' : ''}</div>
        <div class="sub">${hm(v.arkSeconds)} ARK von ${hm(v.duration)}${w && !done ? ' · ' + Math.round(100 * w / v.arkSeconds) + ' % gesehen' : ''}</div></div>`;
      list.appendChild(b);
    }
  }
  $('#updated').textContent = data.updated ? 'Stand: ' + new Date(data.updated * 1000).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-id]'); if (b) open(data.vods.find((v) => v.id === b.dataset.id));
});

// --- Abspielen ---
function segAt(t) { return cur.ark.find((s) => t >= s.start - 20 && t < s.end - 1); }
function nextSeg(t) { return cur.ark.find((s) => s.start > t - 20 && !(t >= s.start - 20 && t < s.end - 1)); }

function open(v) {
  if (!v) return;
  cur = v;
  $('#home').classList.add('hidden'); $('#watch').classList.remove('hidden'); $('#next').classList.add('hidden');
  $('#w-title').textContent = `Tag ${dayNo(v)} · ${dateDe(v.date)}`;
  $('#w-sub').textContent = v.title;
  missions = []; renderMissions();
  loadMissions(v);
  drawTimeline();
  let start = pos(v);
  if (!start || isDone(v)) start = v.ark[0].start;
  if (onlyArk && !segAt(start)) { const n = nextSeg(start); start = n ? n.start : v.ark[0].start; }
  createPlayer(start);
  clearInterval(ticker); ticker = setInterval(tick, 1000);
  history.pushState({ v: v.id }, '');
}

function close() {
  if (cur && player) save(true);
  clearInterval(ticker); ticker = null; player = null; cur = null;
  $('#player').innerHTML = '';
  $('#watch').classList.add('hidden'); $('#home').classList.remove('hidden');
  renderHome();
}

function save(force) {
  if (!player || !cur) return;
  const t = player.getCurrentTime ? player.getCurrentTime() : 0;
  if (!t || (t < 5 && pos(cur) > 60)) return;
  if (force || Date.now() - lastSave > 5000) { store.set('pos:' + cur.id, Math.floor(t)); lastSave = Date.now(); }
}

function tick() {
  if (!player || !cur || !player.getCurrentTime) return;
  const t = player.getCurrentTime();
  if (t < 1 && lastT > 60) { watchdog(t); return; }
  if (player.isPaused && player.isPaused()) { updatePos(t); return; }
  watchdog(t);
  if (Date.now() < seekLock) { updatePos(t); return; }
  const sk = onlyArk && missions.find((m) => m.skip && t >= m.from && t < m.to - 20);
  if (sk) { seekTo(sk.to + 5, 'Pause übersprungen ›'); return; }
  if (onlyArk && t > 0 && !segAt(t)) {
    const n = nextSeg(t);
    if (n) { seekTo(n.start + 5, 'Pause übersprungen ›'); return; }
    const last = cur.ark[cur.ark.length - 1];
    if (t >= last.end - 1 && !cur.live) { finished(); return; }
  }
  updatePos(t); save(false);
}

// Hängt das Video (läuft angeblich, aber die Zeit bewegt sich 15 s nicht), Player an gleicher Stelle neu laden.
function watchdog(t) {
  if (t < 1 && lastT > 60 && Date.now() > seekLock) { lastRescue = Date.now(); reloadPlayer('Player war kaputt – neu geladen'); return; }
  if (Math.abs(t - lastT) > 0.2) { lastT = t; stuckSince = 0; return; }
  if (!stuckSince) { stuckSince = Date.now(); return; }
  if (Date.now() - stuckSince < 8000) return;
  // Twitch-VODs haben manchmal kaputte Stellen. Erst 10 s vorspringen, hilft das nicht: Player neu laden, etwas weiter.
  if (Date.now() - lastRescue > 60000) { lastRescue = Date.now(); seekTo(t + 10, 'Video hing – 10 s übersprungen'); }
  else { lastRescue = Date.now(); lastT = t + 20; reloadPlayer('Video hing – neu geladen'); }
}
function reloadPlayer(msg) {
  if (!cur) return;
  const t = (lastT > 0 ? lastT : 0) || pos(cur) || cur.ark[0].start;
  store.set('pos:' + cur.id, Math.floor(t));
  createPlayer(t); if (msg) toast(msg);
}
function createPlayer(start) {
  $('#player').innerHTML = '';
  player = new Twitch.Player('player', {
    video: 'v' + cur.id, parent: [location.hostname], width: '100%', height: '100%', autoplay: true,
    time: `${Math.floor(start / 3600)}h${Math.floor(start / 60) % 60}m${Math.floor(start % 60)}s`,
  });
  player.addEventListener(Twitch.Player.ENDED, finished);
  seekLock = Date.now() + 8000; stuckSince = 0; lastT = -1;
}

function updatePos(t) {
  const d = cur.duration || 1;
  updateMission(t);
  $('#tl-pos').style.left = (100 * t / d) + '%';
  const skipped = missions.filter((m) => m.skip).reduce((a, m) => a + Math.max(0, m.to - Math.max(m.from, t)), 0);
  const remain = Math.max(0, cur.ark.reduce((a, s) => a + Math.max(0, s.end - Math.max(s.start, t)), 0) - (onlyArk ? skipped : 0));
  $('#t-now').textContent = fmt(t);
  $('#t-left').textContent = 'noch ' + hm(remain) + ' ARK';
}

function finished() {
  if (!cur) return;
  store.set('done:' + cur.id, true); store.set('pos:' + cur.id, cur.ark[cur.ark.length - 1].end);
  if (player && player.pause) player.pause();
  const vods = arkVods(), i = vods.indexOf(cur);
  if (vods[i + 1]) { $('#next').classList.remove('hidden'); $('#next-btn').onclick = () => open(vods[i + 1]); }
  else toast('Alles geschaut – neue Tage kommen automatisch.');
}

function drawTimeline() {
  const tl = $('#timeline'); tl.querySelectorAll('.seg').forEach((e) => e.remove());
  tl.querySelectorAll('.mk').forEach((e) => e.remove());
  const d = cur.duration || 1;
  for (const m of missions) { const e = document.createElement('div'); e.className = 'mk'; e.style.left = (100 * m.from / d) + '%'; tl.appendChild(e); }
  for (const s of cur.ark) {
    const e = document.createElement('div'); e.className = 'seg';
    e.style.left = (100 * s.start / d) + '%'; e.style.width = (100 * (s.end - s.start) / d) + '%';
    tl.appendChild(e);
  }
}

// --- Missionen: was die Leute gerade machen (aus der Mitschrift zusammengefasst) ---
async function loadMissions(v) {
  try {
    const r = await fetch(`data/missions/${v.id}.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const m = await r.json();
    if (cur !== v) return;
    missions = (m.missions || m).filter((x) => x && x.text).sort((a, b) => a.from - b.from);
    renderMissions(); drawTimeline();
  } catch {}
}
function missionAt(t) { let m = null; for (const x of missions) { if (x.from <= t + 1) m = x; else break; } return m; }
function renderMissions() {
  const list = $('#m-list'); list.innerHTML = '';
  $('#m-head').classList.toggle('hidden', !missions.length); $('#mission').classList.toggle('hidden', !missions.length);
  for (const m of missions) {
    const b = document.createElement('button'); b.className = 'm-row'; b.dataset.from = m.from;
    b.innerHTML = `<span class="m-t">${fmt(m.from)}</span><span><span class="m-title">${m.skip ? '⏭ ' : ''}${m.text}</span>${m.detail ? `<span class="m-detail">${m.detail}</span>` : ''}</span>`;
    b.addEventListener('click', () => seekTo(m.from, 'Springe zu: ' + m.text));
    list.appendChild(b);
  }
}
let lastMission = null;
function updateMission(t) {
  if (!missions.length) return;
  const m = missionAt(t);
  if (m === lastMission) return; lastMission = m;
  $('#m-now').textContent = m ? m.text : '–';
  $('#m-detail').textContent = (m && m.detail) || '';
  $('#m-goal').textContent = (m && m.goal) ? 'Ziel: ' + m.goal : '';
  $('#m-part').textContent = (m && m.part) || '';
  document.querySelectorAll('.m-row').forEach((r) => r.classList.toggle('cur', m && +r.dataset.from === m.from));
}

// Antippen/Ziehen auf der Zeitleiste = springen
function seekFromTimeline(ev) {
  if (!cur || !player) return;
  const r = $('#timeline').getBoundingClientRect();
  const x = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
  const t = Math.max(0, Math.min(1, x / r.width)) * cur.duration;
  seekTo(t);
}
$('#timeline').addEventListener('pointerdown', (e) => { seekFromTimeline(e); });

document.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
  if (!player) return; seekTo(player.getCurrentTime() + Number(b.dataset.jump));
}));
$('#skip-pause').addEventListener('click', () => { if (!player) return; seekTo(player.getCurrentTime() + 300, '+5 Minuten'); });
$('#reload').addEventListener('click', () => reloadPlayer('Neu geladen'));
$('#time-set').addEventListener('click', () => {
  if (!cur || !player) return;
  const v = prompt('Ab welcher Stelle im VOD? (z. B. 9:08:53)', fmt(player.getCurrentTime()));
  const t = v == null ? null : parseTime(v);
  if (t == null) return;
  store.set('pos:' + cur.id, t); seekTo(t, 'Weiter ab ' + fmt(t));
});
function setToggle() { const b = $('#skip-toggle'); b.classList.toggle('off', !onlyArk); b.textContent = onlyArk ? 'Nur ARK' : 'Alles'; }
$('#skip-toggle').addEventListener('click', () => { onlyArk = !onlyArk; store.set('onlyArk', onlyArk); setToggle(); toast(onlyArk ? 'Springt über alles außer ARK' : 'Spielt alles ab'); });
$('#back').addEventListener('click', () => history.back());
window.addEventListener('popstate', () => { if (cur) close(); });
$('#refresh').addEventListener('click', load);
// iPhone/iPad: Nach dem Rauswischen ist der Twitch-Player oft kaputt (schwarz, Fehler #3000, Zeit 0:00).
// Darum beim Verlassen die Stelle sichern und beim Zurückkommen den Player an genau dieser Stelle neu aufbauen.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { save(true); hiddenAt = Date.now(); return; }
  if (!cur) { load(); return; }
  if (Date.now() - hiddenAt > 1500) { const t = pos(cur); lastT = t; createPlayer(t); toast('Weiter ab ' + fmt(t)); }
});
window.addEventListener('pageshow', (e) => { if (e.persisted && cur) { const t = pos(cur); lastT = t; createPlayer(t); } });
window.addEventListener('pagehide', () => save(true));
setToggle();
load();
