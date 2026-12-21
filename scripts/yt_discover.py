import json, subprocess, sys
def run(args):
    r = subprocess.run(["yt-dlp", "--flat-playlist", "-J", "--no-warnings"] + args, capture_output=True, text=True, timeout=600)
    if r.returncode != 0:
        return {"error": r.stderr[-2000:]}
    d = json.loads(r.stdout)
    return {"title": d.get("title"), "channel": d.get("channel") or d.get("uploader"),
            "entries": [{"id": e.get("id"), "title": e.get("title"), "duration": e.get("duration"),
                         "channel": e.get("channel") or e.get("uploader"), "channel_id": e.get("channel_id"),
                         "upload_date": e.get("upload_date")} for e in d.get("entries") or []]}
out = {
  "playlist": run(["https://www.youtube.com/playlist?list=PLrSXstIVF5x4w3LGFhgMb6Zz5fqTcIgae"]),
  "search1": run(["ytsearch60:Trymacs ARK Survival Ascended Monte Eli Willy"]),
  "search2": run(["ytsearch60:Trymacs ARK Ascended ganzer Stream"]),
  "search3": run(["ytsearch60:Trymacs Live ARK"]),
}
json.dump(out, open("data/yt/discover.json", "w"), ensure_ascii=False, indent=1)
