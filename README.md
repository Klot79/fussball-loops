# 1. FC Kielen MUSIC

Song- und Loop-Player fürs iPhone, läuft über GitHub Pages. Beim ersten Öffnen lädt die App alle Songs aufs Gerät, danach spielt sie auch ohne Internet.

- **Weitergeben:** in der App auf „QR-Code“ tippen und scannen lassen.
- **Songs ändern (nur Besitzer):** `https://klot79.github.io/fc-kielen-music/#verwalten` öffnen, unten auf „Verwalten“, dann hinzufügen, umbenennen, Lautstärke einstellen oder entfernen und „Veröffentlichen“.
- Dafür nötig: ein persönlicher GitHub-Schlüssel (fine-grained token) nur für dieses Repository mit „Contents: Read and write“. Er bleibt auf dem Gerät des Besitzers und gehört nie ins Repository.

Technik: reines HTML/JS ohne Build. `loops.json` ist die Songliste, `loops/` enthält die Dateien. Enthalten: qrcode-generator (MIT), Schrift Saira (OFL).
