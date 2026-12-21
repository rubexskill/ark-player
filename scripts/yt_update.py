"""Hält data/serien.json aktuell: neue Folgen aus den YouTube-Playlists + Kapitel pro Folge (nur Metadaten)."""
import json, subprocess, sys
from pathlib import Path
F = Path(__file__).resolve().parent.parent / 'data' / 'serien.json'
data = json.loads(F.read_text(encoding='utf-8'))
REV = {'ark-ascended'}  # Playlist ist neueste-zuerst sortiert

def ytdlp(args, timeout=300):
    r = subprocess.run(['yt-dlp', '--no-warnings'] + args, capture_output=True, text=True, timeout=timeout)
    if r.returncode: raise RuntimeError(r.stderr[-500:])
    return json.loads(r.stdout)

budget = 40  # Kapitel-Abfragen pro Lauf
for s in data['series']:
    if s.get('type') != 'youtube' or not s.get('playlist'): continue
    try:
        pl = ytdlp(['--flat-playlist', '-J', f"https://www.youtube.com/playlist?list={s['playlist']}"])
        ents = [e for e in pl.get('entries') or [] if e.get('id')]
        if s['key'] in REV: ents = ents[::-1]
        known = {e['id'] for e in s['episodes']}
        for e in ents:
            if e['id'] not in known and e.get('duration'):
                s['episodes'].append({'id': e['id'], 'title': e.get('title') or '', 'duration': e.get('duration')})
                print('neu:', s['key'], e.get('title'))
    except Exception as ex:
        print('Playlist-Fehler', s['key'], ex, file=sys.stderr)
    for e in s['episodes']:
        if 'chapters' in e or budget <= 0: continue
        budget -= 1
        try:
            i = ytdlp(['-J', '--skip-download', f"https://www.youtube.com/watch?v={e['id']}"], 120)
            e['chapters'] = [{'t': int(c['start_time']), 'title': c.get('title') or ''} for c in (i.get('chapters') or [])]
        except Exception as ex:
            print('Kapitel-Fehler', e['id'], str(ex)[:200], file=sys.stderr)
            budget = 0  # YouTube blockt Einzelabfragen vom Server → diesen Lauf nicht weiter versuchen
F.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding='utf-8')
