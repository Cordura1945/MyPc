"""Tests fuer den MyPC-Agent. Laufen unter Linux und Windows (GitHub Actions)."""
import http.client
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
