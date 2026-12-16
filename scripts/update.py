"""Sammelt die ARK-Abschnitte der Twitch-VODs (nur Metadaten, kein Download).
Läuft automatisch per GitHub Action und schreibt data/vods.json."""
import json, re, sys, time
from pathlib import Path
import yt_dlp

ROOT = Path(__file__).resolve().parent.parent
cfg = json.loads((ROOT / 'config.json').read_text(encoding='utf-8'))
out = ROOT / 'data' / 'vods.json'
old = json.loads(out.read_text(encoding='utf-8')) if out.exists() else {'vods': []}
known = {v['id']: v for v in old.get('vods', [])}
game_re = re.compile(cfg['game'], re.I)
since = (cfg.get('since') or '').replace('-', '')  # JJJJMMTT
opts = {'quiet': True, 'skip_download': True, 'ignoreerrors': True, 'noplaylist': False}

def list_archives():
    url = f"https://www.twitch.tv/{cfg['streamer']}/videos?filter=archives&sort=time"
    with yt_dlp.YoutubeDL({**opts, 'extract_flat': True, 'playlistend': cfg.get('max_vods', 30)}) as y:
        info = y.extract_info(url, download=False) or {}
    return [e for e in (info.get('entries') or []) if e]

def vod_info(vid):
    with yt_dlp.YoutubeDL(opts) as y:
        return y.extract_info(f'https://www.twitch.tv/videos/{vid}', download=False)

entries = list_archives()
if not entries:
    print('Twitch-Liste leer oder nicht erreichbar – alte Daten bleiben'); sys.exit(0)
vods = []
for e in entries:
    vid = str(e.get('id') or e.get('url', '')).lstrip('v').split('/')[-1].lstrip('v')
    if not vid.isdigit():
        continue
    prev = known.get(vid)
    # Fertige VODs (nicht mehr live, gleiche Länge) nicht neu abfragen
    if prev and not prev.get('live') and prev.get('duration') == e.get('duration'):
        vods.append(prev); continue
    try:
        i = vod_info(vid)
    except Exception as ex:  # einzelner Fehler soll den Rest nicht stoppen
        print('Fehler bei', vid, ex, file=sys.stderr)
        if prev: vods.append(prev)
        continue
    if not i:
        continue
    if since and (i.get('upload_date') or '99999999') < since:
        continue  # älter als das aktuelle Projekt
    dur = int(i.get('duration') or 0)
    chapters = i.get('chapters') or []
    if not chapters:  # ohne Kapitel: ganzes VOD als ein Abschnitt (Spiel unbekannt)
        chapters = [{'start_time': 0, 'end_time': dur, 'title': i.get('game') or ''}]
    segs = [{'start': int(c['start_time']), 'end': int(c.get('end_time') or dur), 'game': c.get('title') or ''} for c in chapters]
    if segs:  # letztes Kapitel läuft bis zum Ende (bei Live-VODs fehlt sonst das Ende)
        segs[-1]['end'] = max(segs[-1]['end'], dur)
    segs = [s for s in segs if s['end'] > s['start']]
    ark = [s for s in segs if game_re.search(s['game'])]
    vods.append({
        'id': vid, 'title': i.get('title') or '', 'date': i.get('upload_date') or '',
        'timestamp': i.get('timestamp'), 'duration': dur,
        'live': i.get('live_status') == 'is_live', 'thumbnail': i.get('thumbnail'),
        'segments': segs, 'ark': ark, 'arkSeconds': sum(s['end'] - s['start'] for s in ark),
    })
    time.sleep(2)

# VODs mit ARK nie verlieren, auch wenn Twitch sie gerade nicht mitliefert
seen = {v['id'] for v in vods}
vods += [v for v in known.values() if v['id'] not in seen and v.get('ark')]
vods.sort(key=lambda v: v.get('timestamp') or 0)
data = {'streamer': cfg['streamer'], 'game': cfg['game'], 'updated': int(time.time()), 'vods': vods}
new_txt = json.dumps(data, ensure_ascii=False, indent=1)
old_cmp = json.dumps({**old, 'updated': 0}, ensure_ascii=False, indent=1) if old else ''
if json.dumps({**data, 'updated': 0}, ensure_ascii=False, indent=1) != old_cmp or not out.exists():
    out.write_text(new_txt, encoding='utf-8')
    print('aktualisiert:', len(vods), 'VODs,', sum(1 for v in vods if v['ark']), 'mit ARK')
else:
    print('keine Änderung')
