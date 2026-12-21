import json, subprocess, os
PL = ["PLrSXstIVF5x4w3LGFhgMb6Zz5fqTcIgae","PLGEoaSh3znqCcHM6gDfhaJWDIgcolWtjk","PLo3zYgcRVV5UNL5ca5vGYpfHHBnWSPS9B","PLrSXstIVF5x5hYEvkD3IaizYJ6lprTbCM","PLrSXstIVF5x5IFKgctdayTIy_KkU-xFWB"]
os.makedirs("data/yt", exist_ok=True)
out = {}
for p in PL:
    try:
        r = subprocess.run(["yt-dlp","--flat-playlist","-J","--no-warnings","--extractor-args","youtubetab:skip=authcheck",
                            f"https://www.youtube.com/playlist?list={p}"], capture_output=True, text=True, timeout=300)
        if r.returncode:
            out[p] = {"error": r.stderr[-1500:]}; continue
        d = json.loads(r.stdout)
        out[p] = {"title": d.get("title"), "channel": d.get("channel") or d.get("uploader"),
                  "entries": [{"id": e.get("id"), "title": e.get("title"), "duration": e.get("duration")} for e in d.get("entries") or []]}
    except Exception as ex:
        out[p] = {"error": repr(ex)}
json.dump(out, open("data/yt/discover.json","w"), ensure_ascii=False, indent=1)
print(json.dumps({k:(v.get('title'), len(v.get('entries',[])), v.get('error','')[:200]) for k,v in out.items()}, ensure_ascii=False))
