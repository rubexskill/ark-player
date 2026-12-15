# ARK Player

Twitch-VODs nachschauen und automatisch über alles springen, was nicht das gewählte Spiel ist (Essen, Just Chatting …). Nur zum privaten Anschauen – es wird nichts heruntergeladen, die Videos laufen über den offiziellen Twitch-Player.

**App:** https://rubexskill.github.io/ark-player/ (in Safari öffnen → Teilen → „Zum Home-Bildschirm“)

## So funktioniert es
- Eine GitHub Action (`.github/workflows/update.yml`) läuft alle 2 Stunden, liest mit yt-dlp die Kapitel (Spielwechsel) der VODs und schreibt `data/vods.json`. Nur Metadaten, kein Video-Download.
- Die App zeigt die Tage, merkt sich pro Tag, wo du warst, und springt beim Abspielen über alle Abschnitte ohne ARK.
- „Ab Zeit …“: Stelle von Hand setzen (z. B. 9:08:53).
- „Nur ARK“ oben rechts ausschalten = alles abspielen.

## Anderer Streamer / anderes Spiel
In `config.json` `streamer`, `game` (Suchbegriff im Kapitelnamen), `label` und `since` (nur VODs ab diesem Datum) ändern. Die Action läuft danach von selbst.

## Grenzen
- Pausen *mitten im Spiel* (AFK im ARK-Kapitel) werden noch nicht erkannt → „Pause überspringen (+5 min)“.
- Twitch löscht VODs nach einiger Zeit (meist 14–60 Tage).
