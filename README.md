# MyPC – dein PC als App auf dem iPhone

Du tippst auf das MyPC-Icon, siehst eine Boot-Animation und landest auf einem Handy-Startbildschirm: Dateien, Terminal (PowerShell), Task-Manager, alle installierten Programme, eigene Aktionen, Energie (Sperren, Neustart, Herunterfahren).

**So funktioniert es:** Auf dem PC läuft `MyPC-Agent.exe`. Er stellt die App bereit und ist **nur über dein Tailscale-Netz** erreichbar, nicht öffentlich im Internet. Auf dem iPhone legst du die Seite als App auf den Home-Bildschirm. Es gibt kein Sideloading und kein Neusignieren.

---

## Einrichtung (einmalig)

### 1. PC vorbereiten
- Mini-PC mit Windows 11, am besten per **LAN-Kabel** am Router.
- **BIOS:** „Restore on AC Power Loss“ bzw. „Power On after Power Failure“ auf **On**. Dann startet der PC nach einem Stromausfall wieder.
- **Automatische Anmeldung** einrichten, damit MyPC nach einem Neustart ohne Eingabe am PC wieder läuft. Unter Windows 11 kann Microsoft das je nach Konto verhindern: bei Microsoft-Konten erst unter *Einstellungen → Konten → Anmeldeoptionen* „Windows Hello-Anmeldung … erforderlich“ ausschalten, dann `netplwiz` → Haken entfernen.
  ⚠️ Folge: Wer physisch am PC sitzt, ist sofort angemeldet. Für einen Mini-PC, der zu Hause steht, ist das meist okay.

### 2. Tailscale
1. Tailscale auf PC **und** iPhone installieren, mit demselben Konto anmelden.
2. In der Tailscale-Verwaltung (login.tailscale.com → DNS): **MagicDNS** und **HTTPS Certificates** aktivieren.

### 3. MyPC-Agent installieren
1. Die `MyPC-Agent.exe` aus GitHub Actions laden (Repo → *Actions* → letzter Lauf → *Artifacts*).
2. Auf dem PC z. B. nach `C:\MyPC\` kopieren und doppelklicken.
   SmartScreen meldet „unbekannte App“, weil die Datei nicht signiert ist: *Weitere Informationen → Trotzdem ausführen*.
3. Ein Fenster zeigt deine **PIN**. Schreib sie dir auf. Autostart wird automatisch eingerichtet.
4. PowerShell öffnen und einmal ausführen:
   ```
   tailscale serve --bg 8765
   ```
   Es erscheint deine Adresse, z. B. `https://mini-pc.tailxxxx.ts.net`.

### 4. iPhone
1. Tailscale einschalten.
2. Die Adresse in **Safari** öffnen und die PIN eingeben.
3. *Teilen → Zum Home-Bildschirm*. Ab jetzt startet MyPC im Vollbild wie eine App.

### 4b. Alternativ: echte iPhone-App (.ipa)
`MyPC.ipa` aus dem Branch **`builds`** laden (Repo → Branch `builds` → `MyPC.ipa` → *Download*) und mit SideStore installieren. Jeder Push baut sie neu.
Beim Start bootet die App wie ein echter PC: BIOS mit Speichertest und echter Verbindungsprüfung, danach das Boot-Logo und dann MyPC.
- Beim ersten Start: „CMOS checksum error“ → **Setup** öffnet sich → PC-Adresse eintragen → *F10 Speichern*.
- **[DEL]** im BIOS öffnet das Setup jederzeit. Antippen überspringt die Animation.
- Im Setup lässt sich die Boot-Animation auf *Voll*, *Kurz* oder *Aus* stellen.
- In MyPC unter *Einstellungen* gibt es „App-Setup (BIOS)“ und „Neu booten“.

**Mullvad:** iOS erlaubt nur **ein** VPN gleichzeitig. Entweder Mullvad für MyPC kurz aus, oder das *Mullvad-Add-on* in Tailscale nutzen (Mullvad als Exit-Node). Dann läuft beides über Tailscale.

---

## Bedienung
- **Startbildschirm = dein Windows-Desktop:** mit echtem Hintergrundbild und echten Icons vom PC. Antippen öffnet, Ordner gehen in *Dateien* auf, alles andere startet **auf dem PC**. **Lange drücken** öffnet das Menü wie ein Rechtsklick: Öffnen, Aufs iPhone laden, Kopieren, Ausschneiden, Umbenennen, Eigenschaften, Löschen (in den Papierkorb).
- **„+“ oben rechts:** Neuer Ordner, Neue Textdatei, Vom iPhone hochladen, Einfügen. Alles landet auf dem Desktop.
- **Papierkorb:** antippen zeigt den Inhalt und bietet „Papierkorb leeren“.
- **Dateien wie im Explorer:** Schnellzugriff (Desktop, Dokumente, Downloads, Bilder). Über *⋯* gibt es Suchen, Auswählen (mehrere Dateien kopieren, ausschneiden oder löschen), Neu, Hochladen und Einfügen.
- **Kachel antippen** startet das Programm. **Lange drücken** öffnet ein Menü (z. B. Kachel entfernen).
- **Alle Apps:** Liste aller installierten Programme. Mit 📌 heftest du eins an den Startbildschirm.
- **Dateien:** Laufwerke durchsuchen, aufs iPhone laden (Teilen → „In Dateien sichern“) und vom iPhone hochladen. Lange drücken zum Umbenennen oder Löschen.
- **Terminal:** PowerShell. Das Verzeichnis bleibt erhalten, Variablen nicht, weil jeder Befehl einzeln läuft. Abbruch nach 120 s.
- **Bildschirm:** Der PC-Desktop live, gesteuert per Finger. Tippen = Klick, lange drücken = Rechtsklick, ziehen = Maus ziehen, zwei Finger = scrollen, spreizen = zoomen. *Verschieben* bewegt den vergrößerten Ausschnitt. *Tastatur* tippt Text, *Tasten* bietet Sondertasten und Kürzel wie Strg+C oder Alt+Tab. *Sparsam* spart Datenvolumen. Dreht man das iPhone, läuft die Ansicht im Querformat. *Füllen* nutzt die ganze iPhone-Fläche: Das Bild wird unten bündig ausgerichtet, oben fehlt etwas, das du per *Verschieben* erreichst, und die Ansicht folgt dem Mauszeiger. *Vollbild* blendet die Leiste aus, der Griff am linken Rand holt sie zurück. *Hochladen* legt Dateien vom iPhone direkt auf den Windows-Desktop.
- **Auf dem PC öffnen:** im Dateimanager eine Datei oder .exe antippen → „Auf dem PC öffnen“. Danach springt die App in die Bildschirmansicht.

## Grenzen
- Windows-Bestätigungsfenster („Darf diese App Änderungen vornehmen?“), der Sperrbildschirm und Strg+Alt+Entf laufen auf einem geschützten Desktop. Sie lassen sich weder sehen noch bedienen.
- Programme, die als Administrator laufen, nehmen keine Maus- oder Tastatureingaben an.
- Die Bildschirmansicht zeigt nur den Hauptmonitor.
- Interaktive Konsolenprogramme, die auf Eingaben warten, funktionieren im Terminal nicht.
- Nach **Herunterfahren** oder **Energie sparen** ist der PC aus der App nicht mehr erreichbar.
- Der Agent hält den PC wach, solange er läuft (`keep_awake`).

## Sicherheit
- Der Agent lauscht nur auf `127.0.0.1`. Von außen kommt man nur über `tailscale serve` heran, also nur mit deinen eigenen Tailscale-Geräten. **Nie `tailscale funnel` verwenden**, das würde ihn öffentlich machen.
- PIN-Login. Die PIN ist mit PBKDF2 gehasht. Nach 5 Fehlversuchen folgen 5 Minuten Sperre.
- Sitzungs-Cookie mit HttpOnly, Secure und SameSite=Strict, dazu CSRF-Header und eine strenge Content-Security-Policy.
- Jede Aktion steht im Protokoll: `%APPDATA%\MyPC\mypc.log`.
- Optional in `%APPDATA%\MyPC\config.json`: `allowed_tailscale_users` = Liste erlaubter Tailscale-Konten.

## Hilfe
| Problem | Lösung |
|---|---|
| PIN vergessen | `MyPC-Agent.exe --reset-pin` ausführen. Die neue PIN erscheint im Fenster. |
| „PC nicht erreichbar“ | Tailscale auf dem iPhone an? PC an? Läuft `MyPC-Agent.exe` im Task-Manager? |
| Port belegt | In `config.json` `"port"` ändern und `tailscale serve --bg <port>` erneut ausführen. |
| Autostart abschalten | Task-Manager → Autostart-Apps → MyPC deaktivieren |

## Test-PC ohne eigene Hardware
Ein Windows-Rechner bei GitHub mit MyPC-Agent in deinem Tailscale-Netz. Kostenlos, solange das Repo öffentlich ist, und bis zu ca. 5,5 Stunden pro Lauf.

**Einmalig:**
1. Tailscale-Verwaltung → *Settings → Keys → Generate auth key*. **Ephemeral** und **Pre-approved** anhaken. Ephemeral heißt: Der Test-PC verschwindet danach automatisch aus deinem Netz.
2. In der Tailscale-Verwaltung unter *DNS* **MagicDNS** und **HTTPS Certificates** aktivieren.
3. GitHub → *Settings → Secrets and variables → Actions*: `TS_AUTHKEY` (Schlüssel aus Schritt 1) und `MYPC_PIN` (4–12 Ziffern) anlegen.

**Starten:** *Actions* → „Test-PC starten“ → *Run workflow*, Laufzeit wählen. Nach ca. 3 Minuten erscheint das Gerät **mypc-test** in Tailscale. In der App ins Setup gehen und `https://mypc-test.<dein-tailnet>.ts.net` eintragen.
**Beenden:** Lauf abbrechen (*Cancel*). Auch Neustart oder Herunterfahren aus der App beendet ihn.

Unterschiede zum echten PC: Windows Server statt Windows 11, nach dem Lauf ist alles gelöscht, und Energie-Funktionen oder Autostart lassen sich dort nicht sinnvoll testen. Einen sichtbaren Desktop gibt es, mit 1024 × 768.
Die Logs sind öffentlich. Der Workflow gibt deshalb weder deine Adresse noch deine Eingaben aus.

## Entwicklung
```
python agent/mypc_agent.py               # startet lokal auf http://127.0.0.1:8765
python -m unittest discover -s tests -v  # Tests
python tools/make_icons.py               # Icons neu erzeugen (Pillow)
```
Lokal ohne HTTPS: in der Konfiguration `"secure_cookie": false` setzen.
