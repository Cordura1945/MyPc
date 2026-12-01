"""Vorschau-Screenshots der App mit echten Windows-Icons und echtem Hintergrund.

Laeuft im Windows-Build bei GitHub (Chrome ist dort installiert). Legt auf dem Desktop
ein paar typische Dateien an, startet den Agent und fotografiert die App im iPhone-Format.
Aufruf: python tools/preview.py <ausgabeordner>
"""
import os
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "agent"))
import mypc_agent as m  # noqa: E402
from PIL import Image  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

out = Path(sys.argv[1] if len(sys.argv) > 1 else "preview")
out.mkdir(parents=True, exist_ok=True)

desk = Path(m.desktop_dir())
(desk / "Projekte").mkdir(exist_ok=True)
for name, data in (("Bericht.docx", b"x"), ("Notizen.txt", b"Hallo"), ("Tabelle.xlsx", b"x"),
                   ("Archiv.zip", b"PK"), ("Vortrag.pdf", b"%PDF")):
    (desk / name).write_bytes(data)
Image.new("RGB", (64, 64), (200, 120, 40)).save(desk / "Urlaub.jpg")

home = Path(tempfile.mkdtemp())
app = m.App(home)
app.config.update(pin=m.hash_pin("123456"), secure_cookie=False)
srv = m.make_server(app, "127.0.0.1", 8790)
threading.Thread(target=srv.serve_forever, daemon=True).start()

with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome")
    ctx = browser.new_context(viewport={"width": 430, "height": 932}, device_scale_factor=2,
                              has_touch=True, is_mobile=True)
    pg = ctx.new_page()
    pg.goto("http://127.0.0.1:8790/")
    pg.wait_for_selector("#lock:not(.hidden)")
    for k in "123456":
        pg.click(f'#keypad button[aria-label="{k}"]')
    pg.click('#keypad button[aria-label="ok"]')
    pg.wait_for_selector("#home:not(.hidden)")
    pg.wait_for_timeout(4000)
    pg.screenshot(path=str(out / "1_startbildschirm.png"))
    pg.click("#dock .tb >> nth=0")
    pg.wait_for_timeout(2500)
    pg.screenshot(path=str(out / "2_dieser_pc.png"))
    pg.click("#view-body .row >> nth=0")  # Schnellzugriff: Desktop
    pg.wait_for_timeout(2500)
    pg.screenshot(path=str(out / "3_desktop_ordner.png"))
    browser.close()
print("Vorschau erstellt:", sorted(x.name for x in out.iterdir()))
