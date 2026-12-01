"""Tests fuer den MyPC-Agent. Laufen unter Linux und Windows (GitHub Actions)."""
import http.client
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "agent"))
import mypc_agent as m  # noqa: E402


class AgentTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        cls.home = cls.tmp / "home"
        cls.files = cls.tmp / "files"
        cls.outside = cls.tmp / "outside"
        for d in (cls.home, cls.files, cls.outside):
            d.mkdir()
        (cls.outside / "secret.txt").write_text("geheim")
        cls.app = m.App(cls.home)
        cls.app.config.update(pin=m.hash_pin("1234"), secure_cookie=False,
                              file_roots=[str(cls.files)], terminal_timeout=20)
        cls.srv = m.make_server(cls.app, "127.0.0.1", 0)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.cookie = cls.login("1234")

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    @classmethod
    def req(cls, method, path, body=None, cookie=None, headers=None, raw=None):
        c = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=60)
        h = {"X-MyPC": "1"}
        if cookie:
            h["Cookie"] = cookie
        if body is not None:
            raw = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        h.update(headers or {})
        c.request(method, path, body=raw, headers=h)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r, data

    @classmethod
    def login(cls, pin):
        r, d = cls.req("POST", "/api/login", {"pin": pin})
        assert r.status == 200, d
        return r.getheader("Set-Cookie").split(";")[0]

    def api(self, method, path, body=None, raw=None):
        r, d = self.req(method, path, body, self.cookie, raw=raw)
        if (r.getheader("Content-Type") or "").startswith("application/json"):
            d = json.loads(d)
        return r.status, d

    # --- Zugriffsschutz -------------------------------------------------
    def test_requires_login(self):
        r, _ = self.req("GET", "/api/status")
        self.assertEqual(r.status, 401)

    def test_requires_csrf_header(self):
        r, _ = self.req("GET", "/api/status", cookie=self.cookie, headers={"X-MyPC": "0"})
        self.assertEqual(r.status, 403)

    def test_cookie_flags(self):
        r, _ = self.req("POST", "/api/login", {"pin": "1234"})
        c = r.getheader("Set-Cookie")
        self.assertIn("HttpOnly", c)
        self.assertIn("SameSite=Strict", c)

    def test_wrong_pin_lockout(self):
        self.app.guard = m.LoginGuard()  # Fehlversuche aus anderen Tests zaehlen sonst mit
        try:
            for _ in range(m.MAX_FAILS):
                r, _ = self.req("POST", "/api/login", {"pin": "0000"})
                self.assertEqual(r.status, 401)
            r, _ = self.req("POST", "/api/login", {"pin": "1234"})
            self.assertEqual(r.status, 429)  # gesperrt trotz richtiger PIN
        finally:
            self.app.guard = m.LoginGuard()

    def test_tailscale_user_allowlist(self):
        self.app.config.update(allowed_tailscale_users=["ich@example.com"])
        try:
            r, _ = self.req("GET", "/api/info", cookie=self.cookie)
            self.assertEqual(r.status, 403)
            r, _ = self.req("GET", "/api/info", cookie=self.cookie, headers={"Tailscale-User-Login": "ich@example.com"})
            self.assertEqual(r.status, 200)
        finally:
            self.app.config.update(allowed_tailscale_users=[])

    def test_sessions_survive_restart(self):
        s = m.Sessions(self.home / "sessions.json")
        self.assertTrue(s.valid(self.cookie.split("=", 1)[1]))
        self.assertFalse(s.valid("falsch"))

    def test_pin_change(self):
        st, _ = self.api("POST", "/api/settings/pin", {"old": "9999", "new": "5678"})
        self.assertEqual(st, 401)
        st, _ = self.api("POST", "/api/settings/pin", {"old": "1234", "new": "12"})
        self.assertEqual(st, 400)
        r, _ = self.req("POST", "/api/settings/pin", {"old": "1234", "new": "5678"}, cookie=self.cookie)
        self.assertEqual(r.status, 200)
        new_cookie = r.getheader("Set-Cookie").split(";")[0]
        old_cookie = self.cookie
        type(self).cookie = new_cookie
        r, _ = self.req("GET", "/api/info", cookie=old_cookie)
        self.assertEqual(r.status, 401)  # alte Sitzung ungueltig
        r, _ = self.req("POST", "/api/settings/pin", {"old": "5678", "new": "1234"}, cookie=new_cookie)
        self.assertEqual(r.status, 200)
        type(self).cookie = r.getheader("Set-Cookie").split(";")[0]

    # --- Info / System --------------------------------------------------
    def test_info_and_status(self):
        st, d = self.api("GET", "/api/info")
        self.assertEqual(st, 200)
        self.assertIn("name", d)
        self.assertTrue(os.path.isdir(d["desktop"]))
        st, d = self.api("GET", "/api/status")
        self.assertEqual(st, 200)
        self.assertGreater(d["mem"]["total"], 0)
        self.assertEqual(len(d["disks"]), 1)

    def test_processes(self):
        st, d = self.api("GET", "/api/processes")
        self.assertEqual(st, 200)
        self.assertTrue(any(p["pid"] == os.getpid() for p in d["processes"]))
        st, d = self.api("POST", "/api/processes/kill", {"pid": os.getpid()})
        self.assertEqual(st, 400)

    # --- Dateien --------------------------------------------------------
    def test_path_traversal_blocked(self):
        q = lambda p: "/api/files/list?path=" + __import__("urllib.parse").parse.quote(p)  # noqa: E731
        self.assertEqual(self.api("GET", q(str(self.outside)))[0], 403)
        self.assertEqual(self.api("GET", q(str(self.files / ".." / "outside")))[0], 403)
        st, _ = self.api("GET", "/api/files/download?path=" + str(self.outside / "secret.txt"))
        self.assertEqual(st, 403)
        if os.name != "nt":
            os.symlink(self.outside, self.files / "link")
            try:
                self.assertEqual(self.api("GET", q(str(self.files / "link")))[0], 403)
            finally:
                os.unlink(self.files / "link")

    def test_roots_listing(self):
        st, d = self.api("GET", "/api/files/list")
        self.assertEqual(st, 200)
        self.assertEqual(d["items"][0]["path"], str(self.files))

    def test_upload_download_roundtrip(self):
        import urllib.parse as up
        data = os.urandom(3 * 1024 * 1024 + 7)
        url = f"/api/files/upload?dir={up.quote(str(self.files))}&name={up.quote('ä b.bin')}"
        st, d = self.api("POST", url, raw=data)
        self.assertEqual(st, 200, d)
        st, d2 = self.api("POST", url, raw=b"x")
        self.assertTrue(d2["path"].endswith("ä b (1).bin"))
        st, body = self.api("GET", "/api/files/download?path=" + up.quote(d["path"]))
        self.assertEqual(st, 200)
        self.assertEqual(body, data)
        self.assertFalse(any(p.name.endswith(".mypc-part") for p in self.files.iterdir()))

    def test_upload_bad_name(self):
        import urllib.parse as up
        st, _ = self.api("POST", f"/api/files/upload?dir={up.quote(str(self.files))}&name={up.quote('../x')}", raw=b"x")
        self.assertEqual(st, 400)

    def test_mkdir_rename_delete(self):
        st, d = self.api("POST", "/api/files/mkdir", {"dir": str(self.files), "name": "neu"})
        self.assertEqual(st, 200)
        (Path(d["path"]) / "a.txt").write_text("a")
        st, d = self.api("POST", "/api/files/rename", {"path": d["path"], "name": "umbenannt"})
        self.assertEqual(st, 200)
        self.assertTrue((self.files / "umbenannt" / "a.txt").exists())
        self.assertEqual(self.api("POST", "/api/files/delete", {"path": d["path"]})[0], 200)
        self.assertFalse((self.files / "umbenannt").exists())
        self.assertEqual(self.api("POST", "/api/files/delete", {"path": str(self.files)})[0], 400)

    # --- Terminal / Aktionen / Programme ---------------------------------
    def test_terminal_cwd_and_output(self):
        (self.files / "sub").mkdir(exist_ok=True)
        st, d = self.api("POST", "/api/terminal", {"cmd": "cd sub", "cwd": str(self.files)})
        self.assertEqual(st, 200, d)
        self.assertEqual(os.path.realpath(d["cwd"]), os.path.realpath(self.files / "sub"))
        st, d = self.api("POST", "/api/terminal", {"cmd": "echo hallo-welt", "cwd": d["cwd"]})
        self.assertIn("hallo-welt", d["output"])
        self.assertNotIn(m.CWD_MARK, d["output"])

    def test_terminal_syntax_error_keeps_working(self):
        st, d = self.api("POST", "/api/terminal", {"cmd": "if (", "cwd": str(self.files)})
        self.assertEqual(st, 200)
        self.assertEqual(os.path.realpath(d["cwd"]), os.path.realpath(self.files))

    def test_terminal_timeout(self):
        self.app.config.update(terminal_timeout=3)
        try:
            cmd = "Start-Sleep 30" if os.name == "nt" else "sleep 30"
            st, d = self.api("POST", "/api/terminal", {"cmd": cmd, "cwd": str(self.files)})
            self.assertTrue(d["timeout"])
        finally:
            self.app.config.update(terminal_timeout=20)

    def test_actions_crud(self):
        st, d = self.api("POST", "/api/actions", {"name": "Test", "command": "echo aktion-ok"})
        aid = d["action"]["id"]
        st, d = self.api("POST", "/api/actions/run", {"id": aid})
        self.assertIn("aktion-ok", d["output"])
        self.api("POST", "/api/actions/remove", {"id": aid})
        st, d = self.api("GET", "/api/actions")
        self.assertFalse(any(a["id"] == aid for a in d["actions"]))

    def test_apps_crud(self):
        st, d = self.api("POST", "/api/apps", {"name": "X", "path": "x.exe"})
        aid = d["app"]["id"]
        self.assertTrue(any(a["id"] == aid for a in self.api("GET", "/api/apps")[1]["apps"]))
        self.api("POST", "/api/apps/remove", {"id": aid})
        self.assertFalse(any(a["id"] == aid for a in self.api("GET", "/api/apps")[1]["apps"]))
        self.assertEqual(self.api("POST", "/api/apps/launch", {"id": "gibtsnicht"})[0], 404)

    # --- Datei auf dem PC oeffnen ------------------------------------------
    def test_files_open_outside_blocked(self):
        st, _ = self.api("POST", "/api/files/open", {"path": str(self.outside / "secret.txt")})
        self.assertEqual(st, 403)

    # --- Desktop-Modus: Desktop, Kopieren/Verschieben, neue Dateien --------
    def test_desktop_listing(self):
        desk = self.files / "Desktop"
        desk.mkdir(exist_ok=True)
        (desk / "Bericht.docx").write_text("x")
        (desk / "desktop.ini").write_text("x")
        (desk / "Projekte").mkdir(exist_ok=True)
        saved = m.desktop_dir
        m.desktop_dir = lambda: str(desk)
        try:
            st, d = self.api("GET", "/api/desktop")
        finally:
            m.desktop_dir = saved
        self.assertEqual(st, 200)
        labels = [(i["label"], i["dir"], i["ext"]) for i in d["items"]]
        self.assertEqual(labels, [("Projekte", True, ""), ("Bericht", False, ".docx")])  # Ordner zuerst, ohne desktop.ini

    def test_copy_move_newfile_mkdir(self):
        src = self.files / "quelle"
        dst = self.files / "ziel"
        for d in (src, dst):
            d.mkdir(exist_ok=True)
        (src / "a.txt").write_text("A")
        (src / "ordner").mkdir(exist_ok=True)
        (src / "ordner" / "b.txt").write_text("B")
        st, d = self.api("POST", "/api/files/copy", {"paths": [str(src / "a.txt"), str(src / "ordner")], "dest": str(dst)})
        self.assertEqual(st, 200, d)
        self.assertTrue((dst / "a.txt").exists() and (dst / "ordner" / "b.txt").exists())
        st, d = self.api("POST", "/api/files/copy", {"paths": [str(src / "a.txt")], "dest": str(dst)})
        self.assertTrue(d["paths"][0].endswith("a - Kopie.txt"))
        st, d = self.api("POST", "/api/files/copy", {"paths": [str(src / "a.txt")], "dest": str(dst), "move": True})
        self.assertFalse((src / "a.txt").exists())
        self.assertTrue(d["paths"][0].endswith("a - Kopie (2).txt"))
        # Ordner nicht in sich selbst
        st, _ = self.api("POST", "/api/files/copy", {"paths": [str(src / "ordner")], "dest": str(src / "ordner")})
        self.assertEqual(st, 400)
        # nichts von ausserhalb
        st, _ = self.api("POST", "/api/files/copy", {"paths": [str(self.outside / "secret.txt")], "dest": str(dst)})
        self.assertEqual(st, 403)
        st, d = self.api("POST", "/api/files/newfile", {"dir": str(dst), "name": "Neues Textdokument.txt"})
        st, d2 = self.api("POST", "/api/files/newfile", {"dir": str(dst), "name": "Neues Textdokument.txt"})
        self.assertTrue(d2["path"].endswith("Neues Textdokument (2).txt"))
        self.api("POST", "/api/files/mkdir", {"dir": str(dst), "name": "Neuer Ordner", "unique": True})
        st, d = self.api("POST", "/api/files/mkdir", {"dir": str(dst), "name": "Neuer Ordner", "unique": True})
        self.assertTrue(d["path"].endswith("Neuer Ordner (2)"))

    def test_icon_and_wallpaper_stub(self):
        from PIL import Image
        shell = self.app.shell
        saved = (shell.icon, shell.wallpaper, dict(shell.cache))
        calls = []
        shell.icon = lambda src: calls.append(src) or Image.new("RGBA", (256, 256), (255, 0, 0, 255))
        shell.wallpaper = lambda: Image.new("RGB", (3840, 2160), (0, 90, 200))
        shell.cache.clear()
        try:
            (self.files / "bild.png").write_bytes(b"x")
            # Bilder laden ohne X-MyPC-Header (fuer <img>), aber nur mit Login
            r, body = self.req("GET", "/api/icon?s=64&path=" + str(self.files / "bild.png"), cookie=self.cookie, headers={"X-MyPC": "0"})
            self.assertEqual((r.status, Image.open(io.BytesIO(body)).size), (200, (64, 64)))
            r, _ = self.req("GET", "/api/icon?s=64&path=" + str(self.files / "bild.png"), headers={"X-MyPC": "0"})
            self.assertEqual(r.status, 401)
            r, _ = self.req("GET", "/api/icon?s=64&path=" + str(self.outside / "secret.txt"), cookie=self.cookie)
            self.assertEqual(r.status, 403)
            self.req("GET", "/api/icon?s=64&path=" + str(self.files / "bild.png"), cookie=self.cookie)
            self.assertEqual(len(calls), 1)  # zweiter Abruf aus dem Zwischenspeicher
            r, body = self.req("GET", "/api/wallpaper?w=1290", cookie=self.cookie, headers={"X-MyPC": "0"})
            self.assertEqual((r.status, Image.open(io.BytesIO(body)).width), (200, 1290))
            r, _ = self.req("GET", "/api/icon?sys=gibtsnicht", cookie=self.cookie)
            self.assertEqual(r.status, 404)
        finally:
            shell.icon, shell.wallpaper = saved[0], saved[1]
            shell.cache.clear()
            shell.cache.update(saved[2])

    # --- Desktop-Modus echt (nur Windows) ---------------------------------
    @unittest.skipUnless(os.name == "nt", "nur Windows")
    def test_windows_icons_wallpaper(self):
        from PIL import Image
        (self.files / "notiz.txt").write_text("x")
        for q in ("path=" + str(self.files / "notiz.txt"), "path=" + str(self.files), "sys=explorer",
                  "sys=taskmgr", "sys=screen", "sys=settings", "sys=terminal", "sys=actions", "sys=trash", "sys=power"):
            r, body = self.req("GET", "/api/icon?s=96&" + q, cookie=self.cookie)
            self.assertEqual(r.status, 200, (q, body[:200]))
            img = Image.open(io.BytesIO(body))
            self.assertEqual(img.size, (96, 96), q)
            alpha = img.getchannel("A").getextrema()
            self.assertTrue(alpha[1] >= 200 and alpha[0] == 0, (q, alpha))  # deutlich sichtbar, Hintergrund transparent
        r, body = self.req("GET", "/api/wallpaper?w=800", cookie=self.cookie)
        self.assertIn(r.status, (200, 404))  # 404 = kein Bild gesetzt
        if r.status == 200:
            self.assertEqual(Image.open(io.BytesIO(body)).format, "JPEG")

    @unittest.skipUnless(os.name == "nt", "nur Windows")
    def test_windows_hidden_files_not_listed(self):
        import ctypes
        f = self.files / "versteckt.ini"
        f.write_text("x")
        ctypes.windll.kernel32.SetFileAttributesW(str(f), 0x2 | 0x4)  # versteckt + System
        st, d = self.api("GET", "/api/files/list?path=" + str(self.files))
        self.assertNotIn("versteckt.ini", [i["name"] for i in d["items"]])

    @unittest.skipUnless(os.name == "nt", "nur Windows")
    def test_windows_recycle_bin(self):
        f = self.files / "weg.txt"
        f.write_text("x")
        st, _ = self.api("POST", "/api/files/delete", {"path": str(f)})
        self.assertEqual(st, 200)
        self.assertFalse(f.exists())
        st, d = self.api("GET", "/api/trash")
        self.assertGreaterEqual(d["trash"]["count"], 1)
        st, d = self.api("POST", "/api/trash/empty", {})
        self.assertEqual(st, 200, d)
        self.assertEqual(d["trash"]["count"], 0)

    # --- Bildschirm (mit Ersatz-Bildschirm, laeuft ueberall) ---------------
    def test_screen_frame_and_input_stub(self):
        from PIL import Image
        scr = self.app.screen
        saved = (scr.grab, scr.cursor, scr.send)
        color, sent = ["red"], []
        scr.grab = lambda: Image.new("RGB", (1600, 900), color[0])
        scr.cursor = lambda: (800, 450)
        scr.send = sent.extend
        try:
            st, d = self.api("GET", "/api/info")
            self.assertTrue(d["screen"])
            r, body = self.req("GET", "/api/screen/frame?w=800&q=50", cookie=self.cookie)
            self.assertEqual(r.status, 200)
            self.assertEqual(r.getheader("Content-Type"), "image/jpeg")
            self.assertEqual(r.getheader("X-Screen"), "1600x900")
            self.assertEqual(r.getheader("X-Cursor"), "800,450")
            self.assertEqual(Image.open(io.BytesIO(body)).size, (800, 450))
            fid = r.getheader("X-Frame-Id")
            # unveraendert -> 204 ohne Bild
            r, body = self.req("GET", "/api/screen/frame?w=800&q=50", cookie=self.cookie, headers={"X-Since": fid})
            self.assertEqual((r.status, body), (204, b""))
            color[0] = "blue"
            r, _ = self.req("GET", "/api/screen/frame?w=800&q=50", cookie=self.cookie, headers={"X-Since": fid})
            self.assertEqual(r.status, 200)
            # Eingaben werden geprueft und bereinigt weitergegeben
            st, _ = self.api("POST", "/api/screen/input", {"events": [
                {"t": "click", "x": 0.5, "y": 2, "b": "left"},
                {"t": "key", "k": "C", "mods": ["ctrl", "ctrl"]},
                {"t": "scroll", "x": 0.1, "y": 0.1, "dy": -3},
                {"t": "text", "s": "Hallo äöü"}]})
            self.assertEqual(st, 200)
            self.assertEqual(sent[0], {"t": "click", "x": 0.5, "y": 1.0, "b": "left", "n": 1})
            self.assertEqual(sent[1], {"t": "key", "k": "c", "mods": ["ctrl"]})
            for bad in ({"t": "key", "k": "rm -rf"}, {"t": "bogus"}, {"t": "key", "k": "a", "mods": ["root"]},
                        {"t": "click", "x": "a", "y": 0}, {"t": "scroll", "x": 0, "y": 0, "dy": 999}):
                self.assertEqual(self.api("POST", "/api/screen/input", {"events": [bad]})[0], 400, bad)
            self.assertEqual(self.api("POST", "/api/screen/input", {"events": []})[0], 400)
            r, _ = self.req("GET", "/api/screen/frame", headers={"X-MyPC": "1"})
            self.assertEqual(r.status, 401)  # ohne Login kein Bild
        finally:
            scr.grab, scr.cursor, scr.send = saved

    # --- Bildschirm echt (nur Windows mit Desktop, z. B. GitHub Actions) ---
    @unittest.skipUnless(os.name == "nt", "nur Windows")
    def test_windows_screen_and_mouse(self):
        import ctypes
        from ctypes import wintypes
        from PIL import Image
        r, body = self.req("GET", "/api/screen/frame?w=640&q=50", cookie=self.cookie)
        self.assertEqual(r.status, 200, body[:200])
        self.assertEqual(Image.open(io.BytesIO(body)).width, 640)
        sw, sh = (int(v) for v in r.getheader("X-Screen").split("x"))
        st, _ = self.api("POST", "/api/screen/input", {"events": [{"t": "move", "x": 0.25, "y": 0.5}]})
        self.assertEqual(st, 200)
        pt = wintypes.POINT()
        ctypes.windll.user32.GetCursorPos(ctypes.byref(pt))
        self.assertAlmostEqual(pt.x, 0.25 * sw, delta=3)
        self.assertAlmostEqual(pt.y, 0.5 * sh, delta=3)

    @unittest.skipUnless(os.name == "nt", "nur Windows")
    def test_windows_typing_into_notepad(self):
        import ctypes
        import subprocess
        import time
        from ctypes import wintypes
        user32 = ctypes.windll.user32
        proc = subprocess.Popen(["notepad.exe"])
        try:
            hwnd = 0
            for _ in range(50):
                hwnd = user32.FindWindowW("Notepad", None)
                if hwnd:
                    break
                time.sleep(0.2)
            self.assertTrue(hwnd, "Editor-Fenster nicht gefunden")
            time.sleep(1)
            rect = wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            sw, sh = user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)
            cx, cy = (rect.left + rect.right) / 2 / sw, (rect.top + rect.bottom) / 2 / sh
            text = "MyPC äöü 123"
            clip = ""
            for _ in range(2):  # ein Wiederholungsversuch, falls der Fokus zu spaet kommt
                self.api("POST", "/api/screen/input", {"events": [{"t": "click", "x": cx, "y": cy}]})
                time.sleep(0.6)
                st, _ = self.api("POST", "/api/screen/input", {"events": [
                    {"t": "key", "k": "a", "mods": ["ctrl"]}, {"t": "text", "s": text},
                    {"t": "key", "k": "a", "mods": ["ctrl"]}, {"t": "key", "k": "c", "mods": ["ctrl"]}]})
                self.assertEqual(st, 200)
                time.sleep(1)
                clip = m.run_capture(m.ps_argv("Get-Clipboard"), 20)[0].strip()
                if clip == text:
                    break
            self.assertEqual(clip, text)
        finally:
            subprocess.run(["taskkill", "/IM", "notepad.exe", "/F"], capture_output=True)

    # --- Statische Dateien ---------------------------------------------
    def test_static(self):
        r, body = self.req("GET", "/")
        self.assertEqual(r.status, 200)
        self.assertIn(b"MyPC", body)
        self.assertIn("default-src 'self'", r.getheader("Content-Security-Policy"))
        r, _ = self.req("GET", "/app.js")
        self.assertTrue(r.getheader("Content-Type").startswith("text/javascript"))
        for p in ("/../agent/mypc_agent.py", "/%2e%2e/agent/mypc_agent.py", "/..%5cagent%5cmypc_agent.py"):
            r, _ = self.req("GET", p)
            self.assertEqual(r.status, 404, p)


if __name__ == "__main__":
    unittest.main()
