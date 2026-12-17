"""Hört in jeden 10-Minuten-Block der ARK-Abschnitte kurz rein (60 s) und schreibt mit,
was gesagt wird. Daraus entstehen die Missions-Infos in der App. Nur Text wird gespeichert."""
import json, subprocess, sys, time, os
import numpy as np
from pathlib import Path
from faster_whisper import WhisperModel

ROOT = Path(__file__).resolve().parent.parent
BLOCK, SAMPLE = 300, 90  # alle 5 Minuten 90 Sekunden reinhören
PRIORITY_FROM = int(os.environ.get('PRIORITY_FROM', '0'))
MAX_SAMPLES = int(os.environ.get('MAX_SAMPLES', '80'))
data = json.loads((ROOT / 'data/vods.json').read_text(encoding='utf-8'))
model = None
done_total = 0

def audio_url(vid):
    r = subprocess.run(['yt-dlp', '-g', '-f', 'audio_only/bestaudio/worst', f'https://www.twitch.tv/videos/{vid}'],
                       capture_output=True, text=True, timeout=120)
    return r.stdout.strip().splitlines()[0] if r.returncode == 0 and r.stdout.strip() else None

for v in data['vods']:
    if not v.get('ark') or done_total >= MAX_SAMPLES:
        continue
    out = ROOT / 'data/transcripts' / f"{v['id']}.json"
    tr = json.loads(out.read_text(encoding='utf-8')) if out.exists() else {}
    todo = []
    for s in v['ark']:
        t = s['start'] - s['start'] % BLOCK
        while t < s['end']:
            mid = max(t + BLOCK // 2 - SAMPLE // 2, s['start'])
            if str(t) not in tr and mid + SAMPLE < min(s['end'], v['duration'] - 120):
                todo.append((t, mid))
            t += BLOCK
    if not todo:
        continue
    # neueste Teile bzw. ab PRIORITY_FROM zuerst
    # erst grob (alle 10 Min.), dann fein (dazwischen); ab PRIORITY_FROM zuerst
    todo.sort(key=lambda x: (x[0] < PRIORITY_FROM, x[0] % 600 != 0, x[0]))
    url = audio_url(v['id'])
    if not url:
        print('keine Audio-URL für', v['id'], file=sys.stderr); continue
    if model is None:
        model = WhisperModel('small', device='cpu', compute_type='int8')
    for t, mid in todo:
        if done_total >= MAX_SAMPLES:
            break
        # Audio direkt als Zahlenreihe holen (kein PyAV nötig)
        try:
            r = subprocess.run(['ffmpeg', '-v', 'error', '-rw_timeout', '30000000', '-ss', str(mid), '-i', url, '-t', str(SAMPLE), '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'],
                               capture_output=True, timeout=90)
        except subprocess.TimeoutExpired:
            print('Zeitüberschreitung', v['id'], t, file=sys.stderr); continue
        if r.returncode != 0 or len(r.stdout) < 16000 * 4:
            print('Ausschnitt fehlgeschlagen', v['id'], t, r.stderr[-300:], file=sys.stderr); continue
        audio = np.frombuffer(r.stdout, dtype=np.float32)
        segs, _ = model.transcribe(audio, language='de', vad_filter=True, beam_size=1)
        tr[str(t)] = ' '.join(x.text.strip() for x in segs).strip()
        done_total += 1
        out.write_text(json.dumps(dict(sorted(tr.items(), key=lambda kv: int(kv[0]))), ensure_ascii=False, indent=1), encoding='utf-8')
        print(v['id'], t, len(tr[str(t)]), 'Zeichen')
print('fertig,', done_total, 'neue Ausschnitte')
