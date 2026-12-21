'use strict';
// Mediathek: ganze Projekte (YouTube-Playlists, Twitch-Abschnitte) am Stück schauen, mit Fortschritt pro Folge.
const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem('med:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('med:' + k, JSON.stringify(v)); } catch {} },
};
let S = [], cur = null, idx = 0, player = null, kind = '', tick = null, want = 0, synced = false, lastSave = 0;
let seekLock = 0, lastT = 0, stuckSince = 0, hiddenAt = 0, playing = false, adv = 0, seekTried = false, syncSince = 0;
const fmt = (s) => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const hm = (s) => { const h = Math.floor(s / 3600), m = Math.round(s / 60) % 60; return h ? `${h} Std ${m} Min` : `${m} Min`; };
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.add('hidden'), 2200); }
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const thumbOf = (e) => e.thumb || `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg`;
const len = (e) => e.end ? e.end - e.start : (e.duration || 0);
const pkey = (s, e) => s.key + ':' + e.id;
const watched = (s, e) => Math.min(len(e), store.get('p:' + pkey(s, e), 0));
const done = (s, e) => store.get('d:' + pkey(s, e), false) || (len(e) && watched(s, e) >= len(e) - 60);
function save(s, e, rel, force) {
  if (rel < 1) return;
  store.set('p:' + pkey(s, e), Math.floor(rel)); store.set('last:' + s.key, s.episodes.indexOf(e)); store.set('lastSeries', s.key);
  if (rel >= len(e) - 60) store.set('d:' + pkey(s, e), true);
}
function curIdx(s) {
  const l = store.get('last:' + s.key, null);
  if (l != null && s.episodes[l] && !done(s, s.episodes[l])) return l;
  const f = s.episodes.findIndex((e) => !done(s, e)); return f < 0 ? (l ?? 0) : f;
}
function sProg(s) { const tot = s.episodes.reduce((a, e) => a + len(e), 0); const w = s.episodes.reduce((a, e) => a + (done(s, e) ? len(e) : watched(s, e)), 0); return { tot, w }; }

async function load() {
  try { const r = await fetch('data/serien.json?t=' + Date.now(), { cache: 'no-store' }); S = (await r.json()).series; store.set('cache', S); }
  catch { S = store.get('cache', []); }
  renderHome();
  const open = new URLSearchParams(location.search).get('s'); if (open) openSeries(open);
}
function renderHome() {
  const c = $('#continue'), l = $('#list'); c.innerHTML = ''; l.innerHTML = '';
  const last = S.find((s) => s.key === store.get('lastSeries', '')) || null;
  if (last) {
    const i = curIdx(last), e = last.episodes[i], w = watched(last, e);
    c.innerHTML = `<button class="hero" data-s="${last.key}"><div class="thumb" style="background-image:url('${thumbOf(e)}')"><div class="play">▶</div></div>
      <div class="meta"><div class="t">${esc(last.title)}</div><div class="sub">Folge ${i + 1} von ${last.episodes.length}${w > 60 ? ' · bei ' + fmt(w) : ''}</div>
      <div class="prog"><i style="width:${Math.round(100 * w / (len(e) || 1))}%"></i></div></div></button>`;
  }
  for (const s of S) {
    const p = sProg(s), n = s.episodes.filter((e) => done(s, e)).length;
    const b = document.createElement('button'); b.className = 'row'; b.dataset.s = s.key;
    b.innerHTML = `<div class="mini" style="background-image:url('${thumbOf(s.episodes[0])}')">${n === s.episodes.length ? '<div class="done">✓</div>' : ''}</div>
      <div class="info"><div class="name">${esc(s.title)}</div><div class="sub">${esc(s.sub)} · ${s.episodes.length} ${s.episodes.length === 1 ? 'Teil' : 'Folgen'} · ${hm(p.tot)}</div>
      <div class="prog"><i style="width:${Math.round(100 * p.w / (p.tot || 1))}%"></i></div></div>`;
    l.appendChild(b);
  }
}
document.addEventListener('click', (ev) => {
  const h = ev.target.closest('[data-s]'); if (h) openSeries(h.dataset.s);
  const e = ev.target.closest('[data-ep]'); if (e) playEp(+e.dataset.ep, true);
  const j = ev.target.closest('[data-jump]'); if (j) jump(+j.dataset.jump);
});
$('#back').onclick = () => { stopPlayer(); $('#series').classList.add('hidden'); $('#home').classList.remove('hidden'); history.replaceState(null, '', 'serien.html'); renderHome(); };
$('#prev').onclick = () => { if (idx > 0) playEp(idx - 1, true); };
$('#next').onclick = () => { if (idx < cur.episodes.length - 1) playEp(idx + 1, true); else toast('Das war die letzte Folge.'); };

function openSeries(key) {
  cur = S.find((s) => s.key === key); if (!cur) return;
  $('#home').classList.add('hidden'); $('#series').classList.remove('hidden');
  $('#s-title').textContent = cur.title; $('#s-sub').textContent = cur.sub; $('#s-note').textContent = cur.note || '';
  history.replaceState(null, '', 'serien.html?s=' + key); store.set('lastSeries', key);
  $('#speed').textContent = store.get('rate', 1) + '×';
  playEp(curIdx(cur), false);
}
function renderEps() {
  const box = $('#eps'); box.innerHTML = '';
  cur.episodes.forEach((e, i) => {
    const w = watched(cur, e), d = done(cur, e);
    const b = document.createElement('button'); b.className = 'row' + (i === idx ? ' cur' : ''); b.dataset.ep = i;
    b.innerHTML = `<div class="mini" style="background-image:url('${thumbOf(e)}')">${d ? '<div class="done">✓</div>' : ''}</div>
      <div class="info"><div class="name">${i + 1}. ${esc(e.title)}</div><div class="sub">${fmt(len(e))}${w > 60 && !d ? ' · bei ' + fmt(w) : ''}</div>
      ${w > 60 && !d ? `<div class="prog"><i style="width:${Math.round(100 * w / (len(e) || 1))}%"></i></div>` : ''}</div>`;
    box.appendChild(b);
  });
  const e = cur.episodes[idx]; const rest = cur.episodes.reduce((a, x) => a + (done(cur, x) ? 0 : len(x) - watched(cur, x)), 0);
  $('#ep-now').textContent = `Folge ${idx + 1} von ${cur.episodes.length}: ${e.title}`; $('#s-rest').textContent = `Noch ${hm(rest)} bis zum Ende des Projekts`;
  renderChapters();
}
function renderChapters() {
  const e = cur.episodes[idx], ch = e.chapters || [], box = $('#chapters'); box.innerHTML = '';
  $('#ch-head').classList.toggle('hidden', ch.length < 2);
  if (ch.length < 2) return;
  ch.forEach((c, i) => {
    const b = document.createElement('button'); b.className = 'm-row'; b.dataset.ch = i;
    b.innerHTML = `<span class="m-t">${fmt(c.t)}</span><span>${esc(c.title)}</span>`; box.appendChild(b);
  });
}
function markChapter(t) {
  const ch = cur.episodes[idx].chapters || []; if (ch.length < 2) return;
  let k = 0; ch.forEach((c, i) => { if (t >= c.t) k = i; });
  document.querySelectorAll('#chapters .m-row').forEach((r, i) => r.classList.toggle('cur', i === k));
}
document.addEventListener('click', (ev) => {
  const c = ev.target.closest('[data-ch]'); if (!c || !player) return;
  const x = cur.episodes[idx].chapters[+c.dataset.ch].t; try { kind === 'yt' ? player.seekTo(x, true) : player.seek(x); } catch {}
});
// Schlaf-Timer: nach X Minuten oder am Ende der Folge anhalten
let sleepMode = 0, sleepUntil = 0; const SLEEP = [0, 15, 30, 60, -1];
$('#sleep').onclick = () => {
  sleepMode = (sleepMode + 1) % SLEEP.length; const m = SLEEP[sleepMode];
  sleepUntil = m > 0 ? Date.now() + m * 60000 : 0;
  $('#sleep').textContent = m === 0 ? '🌙 Aus' : m < 0 ? '🌙 Folgenende' : `🌙 ${m} Min`;
  toast(m === 0 ? 'Schlaf-Timer aus' : m < 0 ? 'Stoppt am Ende dieser Folge' : `Stoppt in ${m} Minuten`);
};
function sleepCheck() {
  if (sleepUntil && Date.now() >= sleepUntil) { sleepUntil = 0; sleepMode = 0; $('#sleep').textContent = '🌙 Aus'; try { player.pauseVideo ? player.pauseVideo() : player.pause(); } catch {} toast('Gute Nacht 🌙'); }
}
function stopPlayer() {
  clearInterval(tick); tick = null;
  try { if (player && cur) { const e = cur.episodes[idx]; const t = now(); if (synced && t != null && t > 5) save(cur, e, t - (e.start || 0)); } } catch {}
  try { player && player.destroy && player.destroy(); } catch {}
  player = null; $('#player').innerHTML = '';
}
function now() { try { return kind === 'yt' ? player.getCurrentTime() : player.getCurrentTime(); } catch { return null; } }
function playEp(i, auto, keep) {
  const e = cur.episodes[i]; let rel = done(cur, e) ? 0 : watched(cur, e); if (rel > len(e) - 30) rel = 0;
  // Gleicher YouTube-Player weiter benutzen (iPhone erlaubt Autoplay sonst nicht)
  if (keep && kind === 'yt' && player && player.loadVideoById && cur.type === 'youtube') {
    idx = i; renderEps(); want = rel; synced = want < 5; seekLock = Date.now() + 4000; lastT = 0; stuckSince = 0; playing = false; adv = 0; seekTried = false; syncSince = Date.now();
    try { player.loadVideoById({ videoId: e.id, startSeconds: Math.floor(want) }); return; } catch {}
  }
  stopPlayer(); idx = i; renderEps();
  want = (e.start || 0) + rel; synced = want < 5; seekLock = Date.now() + 4000; lastT = 0; stuckSince = 0; adv = 0; seekTried = false; syncSince = Date.now(); playing = false;
  const div = document.createElement('div'); div.id = 'pl'; $('#player').appendChild(div);
  if (cur.type === 'youtube') {
    kind = 'yt';
    const make = () => {
      player = new YT.Player('pl', { width: '100%', height: '100%', videoId: e.id,
        host: 'https://www.youtube-nocookie.com',
        playerVars: { start: Math.floor(want), playsinline: 1, rel: 0, autoplay: auto ? 1 : 0 },
        events: { onStateChange: (ev) => {
          playing = ev.data === YT.PlayerState.PLAYING;
          if (playing) { const rt = store.get('rate', 1); try { if (player.getPlaybackRate() !== rt) player.setPlaybackRate(rt); } catch {} }
          if (ev.data === YT.PlayerState.ENDED) { const ce = cur.episodes[idx]; save(cur, ce, len(ce)); nextAuto(); }
        } } });
    };
    if (window.YT && YT.Player) make(); else { const o = window.onYouTubeIframeAPIReady; window.onYouTubeIframeAPIReady = () => { o && o(); make(); }; }
  } else {
    kind = 'tw';
    player = new Twitch.Player('pl', { video: e.id, time: fmt(want).replace(/^(\d+):(\d+):(\d+)$/, '$1h$2m$3s').replace(/^(\d+):(\d+)$/, '$1m$2s'), autoplay: !!auto, width: '100%', height: '100%', parent: [location.hostname] });
    player.addEventListener(Twitch.Player.PLAYING, () => { playing = true; if (!synced) { const t = player.getCurrentTime(); if (Math.abs(t - want) > 20) { player.seek(want); seekLock = Date.now() + 5000; } else synced = true; } });
    player.addEventListener(Twitch.Player.PAUSE, () => { playing = false; });
  }
  tick = setInterval(() => {
    const e = cur.episodes[idx];
    const t = now(); if (t == null) return;
    if (!synced) {  // erst speichern, wenn der Player wirklich an der gemerkten Stelle ist
      adv = (playing && t > lastT + 0.5) ? adv + 1 : 0; lastT = t;
      if (Math.abs(t - want) < 20) synced = true;
      else if (kind === 'tw' && Date.now() > seekLock && playing) { try { player.seek(want); } catch {} seekLock = Date.now() + 5000; }
      // YouTube: Startzeit wurde ignoriert → erst springen, wenn das echte Video läuft (nicht während Werbung), und nur einmal
      else if (kind === 'yt' && adv >= 4 && !seekTried) { seekTried = true; try { player.seekTo(want, true); } catch {} }
      else if (Date.now() - syncSince > 90000) synced = true;  // nie endlos festhängen
      return;
    }
    // Hängt fest (läuft, aber Zeit bewegt sich nicht) → nach 20 s Player neu aufbauen
    // Nur bei Twitch: bei YouTube steht die Zeit während Werbung still – Neu-Laden würde nur neue Werbung auslösen
    if (kind === 'tw' && playing && Math.abs(t - lastT) < 0.5) { if (!stuckSince) stuckSince = Date.now(); else if (Date.now() - stuckSince > 20000) { stuckSince = 0; rebuild('Hing fest – neu geladen'); return; } }
    else stuckSince = 0;
    lastT = t;
    const r = t - (e.start || 0); markChapter(t); sleepCheck();
    if (Date.now() - lastSave > 4000) { save(cur, e, r); lastSave = Date.now(); }
    if (e.end && t >= e.end) { save(cur, e, len(e)); try { player.pause(); } catch {} clearInterval(tick); toast('Fertig! 🎉'); renderEps(); }
  }, 1000);
}
function rebuild(msg) {
  if (!cur) return; const e = cur.episodes[idx]; const t = now();
  if (synced && t != null && t > 5) save(cur, e, t - (e.start || 0));
  playEp(idx, true); if (msg) toast(msg);
}
function nextAuto() {
  if (SLEEP[sleepMode] < 0) { sleepMode = 0; $('#sleep').textContent = '🌙 Aus'; toast('Folge zu Ende – gute Nacht 🌙'); renderEps(); return; }
  if (idx < cur.episodes.length - 1) { toast('Nächste Folge …'); setTimeout(() => playEp(idx + 1, true, true), 1200); }
  else { toast('Projekt fertig! 🎉'); renderEps(); }
}
function jump(d) { const t = now(); if (t == null) return; const x = Math.max(0, t + d); try { kind === 'yt' ? player.seekTo(x, true) : player.seek(x); } catch {} }
document.addEventListener('visibilitychange', () => {
  if (!player || !cur || $('#series').classList.contains('hidden')) return;
  if (document.hidden) { hiddenAt = Date.now(); if (synced) { const e = cur.episodes[idx], t = now(); if (t != null && t > 5) save(cur, e, t - (e.start || 0)); } return; }
  // Zurück in der App: nach dem Wegwischen ist der Player oft kaputt (schwarz / Twitch-Fehler #3000) → prüfen und neu aufbauen
  const away = Date.now() - hiddenAt;
  setTimeout(() => {
    const e = cur.episodes[idx], t = now(), saved = (e.start || 0) + watched(cur, e);
    const broken = kind === 'tw' ? (t == null || (t < 3 && saved > 60) || away > 30000) : (t == null);
    if (broken) rebuild();
  }, 2500);
});
$('#reload').onclick = () => rebuild('Neu geladen');
$('#open-yt').onclick = () => {
  const e = cur.episodes[idx], t = now(); const rel = Math.floor(t != null && synced ? t - (e.start || 0) : watched(cur, e));
  if (synced && t != null) save(cur, e, rel);
  const url = cur.type === 'youtube' ? `https://youtu.be/${e.id}?t=${rel}` : `https://www.twitch.tv/videos/${e.id}?t=${Math.floor((e.start || 0) + rel)}s`;
  try { player.pauseVideo ? player.pauseVideo() : player.pause(); } catch {}
  window.open(url, '_blank');
};
$('#time-set').onclick = () => {
  const e = cur.episodes[idx]; const v = prompt('Ab welcher Zeit in dieser Folge? (z. B. 12:30 oder 1:05:00)', fmt(watched(cur, e)));
  if (v == null) return; const p = String(v).trim().split(':').map(Number); if (!p.length || p.some(isNaN)) return toast('Zeit nicht erkannt');
  const x = p.reduce((a, b) => a * 60 + b, 0); store.set('p:' + pkey(cur, e), x); store.set('d:' + pkey(cur, e), false); playEp(idx, true);
};
$('#mark').onclick = () => {
  const e = cur.episodes[idx], d = done(cur, e);
  store.set('d:' + pkey(cur, e), !d); if (d) store.set('p:' + pkey(cur, e), 0);
  toast(d ? 'Als ungesehen markiert' : 'Als gesehen markiert ✓'); renderEps();
};
$('#speed').onclick = () => {
  if (kind !== 'yt' || !player.setPlaybackRate) return toast('Tempo geht nur bei YouTube');
  const r = [1, 1.25, 1.5, 2]; let i = (r.indexOf(store.get('rate', 1)) + 1) % r.length;
  store.set('rate', r[i]); try { player.setPlaybackRate(r[i]); } catch {} $('#speed').textContent = r[i] + '×';
};
// Gedrückt halten = doppelte Geschwindigkeit (wie bei YouTube); geht nur bei YouTube-Videos
(() => {
  const b = $('#hold'); let on = false;
  const start = (ev) => {
    ev.preventDefault();
    if (kind !== 'yt' || !player || !player.setPlaybackRate) { toast('2× geht nur bei YouTube – Twitch erlaubt das nicht'); return; }
    on = true; b.classList.add('on'); try { player.setPlaybackRate(2); } catch {}
  };
  const stop = () => { if (!on) return; on = false; b.classList.remove('on'); try { player.setPlaybackRate(store.get('rate', 1)); } catch {} };
  b.addEventListener('touchstart', start, { passive: false });
  b.addEventListener('mousedown', start);
  ['touchend', 'touchcancel', 'mouseup', 'mouseleave'].forEach((n) => b.addEventListener(n, stop));
  b.addEventListener('contextmenu', (e) => e.preventDefault());
})();
load();
