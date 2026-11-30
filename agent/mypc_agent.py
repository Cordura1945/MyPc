#!/usr/bin/env python3
"""MyPC Agent - macht den PC als Handy-App steuerbar.

Nur Python-Standardbibliothek. Lauscht standardmaessig nur auf 127.0.0.1;
von aussen erreichbar ist er ausschliesslich ueber `tailscale serve`.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import http.server
import json
import logging
import logging.handlers
import mimetypes
import os
import platform
import secrets
import shlex
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
from pathlib import Path

VERSION = "1.0.0"
IS_WIN = os.name == "nt"
DEFAULT_PORT = 8765
JSON_LIMIT = 1_000_000
CHUNK = 1 << 20
OUTPUT_LIMIT = 200_000
SESSION_SECONDS = 30 * 24 * 3600
MAX_FAILS = 5
LOCK_SECONDS = 300
CWD_MARK = "__MYPC_CWD__"
COOKIE = "mypc_session"
NO_WINDOW = 0x08000000 if IS_WIN else 0  # CREATE_NO_WINDOW

log = logging.getLogger("mypc")

STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
}


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


# --------------------------------------------------------------------------
# Pfade, Konfiguration, PIN
# --------------------------------------------------------------------------

def web_dir() -> Path:
    base = getattr(sys, "_MEIPASS", None)
    if base:
        return Path(base) / "web"
    return Path(__file__).resolve().parent.parent / "web"


def data_dir() -> Path:
    env = os.environ.get("MYPC_HOME")
    if env:
        p = Path(env)
    elif IS_WIN:
        p = Path(os.environ.get("APPDATA", str(Path.home()))) / "MyPC"
    else:
        p = Path.home() / ".mypc"
    p.mkdir(parents=True, exist_ok=True)
    return p


def hash_pin(pin: str, salt: bytes | None = None) -> dict:
    salt = salt or secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode(), salt, 200_000)
    return {"salt": salt.hex(), "hash": dk.hex()}


def check_pin(pin: str, rec: dict | None) -> bool:
    if not rec or not isinstance(pin, str):
        return False
    dk = hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(rec["salt"]), 200_000)
    return hmac.compare_digest(dk.hex(), rec["hash"])


def valid_new_pin(pin) -> bool:
    return isinstance(pin, str) and pin.isdigit() and 4 <= len(pin) <= 12


def default_config() -> dict:
    if IS_WIN:
        apps = [
            {"id": "explorer", "name": "Explorer", "path": "explorer.exe", "args": ""},
            {"id": "notepad", "name": "Editor", "path": "notepad.exe", "args": ""},
        ]
        actions = [
            {"id": "net", "name": "Netzwerk-Info", "command": "ipconfig"},
            {"id": "disk", "name": "Speicherplatz", "command": "Get-PSDrive -PSProvider FileSystem"},
            {"id": "clip", "name": "PC-Zwischenablage", "command": "Get-Clipboard"},
        ]
    else:
        apps = []
        actions = [{"id": "disk", "name": "Speicherplatz", "command": "df -h"}]
    return {
        "port": DEFAULT_PORT,
        "pin": None,
        "secure_cookie": True,
        "file_roots": "auto",
        "terminal_timeout": 120,
        "keep_awake": True,
        "allowed_tailscale_users": [],
        "remote_view_url": "",
        "apps": apps,
        "actions": actions,
    }


class Config:
    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.Lock()
        self.data = default_config()
        if path.exists():
            self.data.update(json.loads(path.read_text("utf-8")))
        else:
            self.save()

    def __getitem__(self, key):
        return self.data[key]

    def save(self) -> None:
        with self.lock:
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.data, indent=2, ensure_ascii=False), "utf-8")
            os.replace(tmp, self.path)

    def update(self, **kw) -> None:
        self.data.update(kw)
        self.save()


class Sessions:
    """Speichert nur SHA-256 der Tokens, ueberlebt Neustarts des Agents."""

    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.Lock()
        self.items: dict[str, float] = {}
        if path.exists():
            try:
                self.items = json.loads(path.read_text("utf-8"))
            except ValueError:
                self.items = {}

    @staticmethod
    def _h(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()

    def _save(self) -> None:
        now = time.time()
        self.items = {k: v for k, v in self.items.items() if v > now}
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.items), "utf-8")
        os.replace(tmp, self.path)

    def create(self) -> str:
        token = secrets.token_urlsafe(32)
        with self.lock:
            self.items[self._h(token)] = time.time() + SESSION_SECONDS
            self._save()
        return token

    def valid(self, token: str | None) -> bool:
        if not token:
            return False
        with self.lock:
            exp = self.items.get(self._h(token))
            return bool(exp and exp > time.time())

    def revoke(self, token: str | None) -> None:
        with self.lock:
            if token and self.items.pop(self._h(token), None) is not None:
                self._save()

    def revoke_all(self) -> None:
        with self.lock:
            self.items = {}
            self._save()


class LoginGuard:
    def __init__(self):
        self.lock = threading.Lock()
        self.fails = 0
        self.until = 0.0

    def check(self) -> None:
        with self.lock:
            if time.time() < self.until:
                raise ApiError(429, f"Zu viele Fehlversuche. Warte {int(self.until - time.time()) + 1} s.")

    def failed(self) -> None:
        with self.lock:
            self.fails += 1
            if self.fails >= MAX_FAILS:
                self.fails = 0
                self.until = time.time() + LOCK_SECONDS

    def ok(self) -> None:
        with self.lock:
            self.fails = 0


# --------------------------------------------------------------------------
# System: Status, Prozesse, Befehle
# --------------------------------------------------------------------------

def popen_kw() -> dict:
    kw = {"stdin": subprocess.DEVNULL, "stdout": subprocess.PIPE, "stderr": subprocess.STDOUT}
    if IS_WIN:
        kw["creationflags"] = NO_WINDOW
    else:
        kw["start_new_session"] = True
    return kw


def ps_argv(script: str) -> list[str]:
    script = ("[Console]::OutputEncoding=[System.Text.Encoding]::UTF8\n"
              "$ProgressPreference='SilentlyContinue'\n" + script)
    enc = base64.b64encode(script.encode("utf-16-le")).decode()
    return ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
            "-EncodedCommand", enc]


def ps_quote(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def kill_tree(proc: subprocess.Popen) -> None:
    try:
        if IS_WIN:
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                           capture_output=True, creationflags=NO_WINDOW)
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except (OSError, ProcessLookupError):
        pass


def run_capture(argv: list[str], timeout: float) -> tuple[str, bool]:
    proc = subprocess.Popen(argv, **popen_kw())
    try:
        out, _ = proc.communicate(timeout=timeout)
        return out.decode("utf-8", "replace"), False
    except subprocess.TimeoutExpired:
        kill_tree(proc)
        out, _ = proc.communicate()
        return out.decode("utf-8", "replace"), True


def run_shell(cmd: str, cwd: str, timeout: float) -> dict:
    """Fuehrt einen Befehl aus (Windows: PowerShell, sonst sh) und merkt sich das Verzeichnis."""
    if IS_WIN:
        script = (f"Set-Location -LiteralPath {ps_quote(cwd)}\n"
                  "$global:LASTEXITCODE = 0\n"
                  f"try {{ & ([ScriptBlock]::Create({ps_quote(cmd)})) 2>&1 | Out-String -Width 250 }}\n"
                  "catch { $_ | Out-String -Width 250 }\n"
                  f"Write-Output ('{CWD_MARK}' + $global:LASTEXITCODE + '|' + (Get-Location).Path)")
        argv = ps_argv(script)
    else:
        script = ('cd -- "$1" 2>/dev/null; eval "$2" 2>&1; __c=$?; '
                  f'printf "\\n%s%s|%s" "{CWD_MARK}" "$__c" "$PWD"')
        argv = ["/bin/sh", "-c", script, "mypc", cwd, cmd]
    out, timed_out = run_capture(argv, timeout)
    code, new_cwd = None, cwd
    idx = out.rfind(CWD_MARK)
    if idx != -1:
        tail = out[idx + len(CWD_MARK):].strip()
        out = out[:idx]
        c, _, p = tail.partition("|")
        code = int(c) if c.lstrip("-").isdigit() else None
        if p and os.path.isdir(p):
            new_cwd = p
    out = out.rstrip()
    if len(out) > OUTPUT_LIMIT:
        out = out[-OUTPUT_LIMIT:]
        out = "... (gekuerzt)\n" + out
    if timed_out:
        out += f"\n[Abgebrochen nach {int(timeout)} s]"
    return {"output": out, "cwd": new_cwd, "code": code, "timeout": timed_out}


class CpuSampler(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True)
        self.percent: float | None = None

    @staticmethod
    def _times():
        if IS_WIN:
            import ctypes
            from ctypes import wintypes
            idle, kern, user = wintypes.FILETIME(), wintypes.FILETIME(), wintypes.FILETIME()
            ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kern), ctypes.byref(user))
            f = lambda t: (t.dwHighDateTime << 32) | t.dwLowDateTime  # noqa: E731
            return f(idle), f(kern) + f(user)  # Kernelzeit enthaelt Leerlauf
        if os.path.exists("/proc/stat"):
            with open("/proc/stat") as fh:
                vals = [int(v) for v in fh.readline().split()[1:]]
            return vals[3] + (vals[4] if len(vals) > 4 else 0), sum(vals)
        return None

    def run(self):
        prev = self._times()
        while prev:
            time.sleep(2)
            cur = self._times()
            d_idle, d_total = cur[0] - prev[0], cur[1] - prev[1]
            if d_total > 0:
                self.percent = round(100 * (1 - d_idle / d_total), 1)
            prev = cur


def memory_info() -> dict:
    if IS_WIN:
        import ctypes
        from ctypes import wintypes

        class MEMSTAT(ctypes.Structure):
            _fields_ = [("dwLength", wintypes.DWORD), ("dwMemoryLoad", wintypes.DWORD)] + [
                (n, ctypes.c_ulonglong) for n in ("total", "avail", "tpf", "apf", "tv", "av", "aev")]

        m = MEMSTAT()
        m.dwLength = ctypes.sizeof(MEMSTAT)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
        return {"total": m.total, "used": m.total - m.avail}
    if os.path.exists("/proc/meminfo"):
        info = {}
        with open("/proc/meminfo") as fh:
            for line in fh:
                k, v = line.split(":", 1)
                info[k] = int(v.split()[0]) * 1024
        return {"total": info["MemTotal"], "used": info["MemTotal"] - info.get("MemAvailable", 0)}
    return {"total": 0, "used": 0}


def uptime_seconds() -> int | None:
    if IS_WIN:
        import ctypes
        f = ctypes.windll.kernel32.GetTickCount64
        f.restype = ctypes.c_ulonglong
        return int(f() / 1000)
    try:
        with open("/proc/uptime") as fh:
            return int(float(fh.read().split()[0]))
    except OSError:
        return None


def list_processes() -> list[dict]:
    procs = []
    if IS_WIN:
        out = subprocess.run(["tasklist", "/fo", "csv", "/nh"], capture_output=True,
                             creationflags=NO_WINDOW).stdout.decode("mbcs", "replace")
        import csv
        for row in csv.reader(out.splitlines()):
            if len(row) >= 5 and row[1].isdigit():
                mem = int("".join(ch for ch in row[4] if ch.isdigit()) or 0) * 1024
                procs.append({"pid": int(row[1]), "name": row[0], "mem": mem})
    else:
        out = subprocess.run(["ps", "-eo", "pid=,rss=,comm="], capture_output=True).stdout.decode("utf-8", "replace")
        for line in out.splitlines():
            parts = line.split(None, 2)
            if len(parts) == 3 and parts[0].isdigit():
                procs.append({"pid": int(parts[0]), "name": parts[2], "mem": int(parts[1]) * 1024})
    procs.sort(key=lambda p: p["mem"], reverse=True)
    return procs


def kill_process(pid: int) -> None:
    if pid == os.getpid():
        raise ApiError(400, "Der Agent kann sich nicht selbst beenden.")
    if IS_WIN:
        r = subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True,
                           creationflags=NO_WINDOW)
        if r.returncode != 0:
            raise ApiError(400, r.stdout.decode("mbcs", "replace").strip() or "Beenden fehlgeschlagen")
    else:
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            raise ApiError(404, "Prozess nicht gefunden")
        except PermissionError:
            raise ApiError(403, "Keine Berechtigung")


def drive_roots() -> list[str]:
    if IS_WIN:
        import ctypes
        mask = ctypes.windll.kernel32.GetLogicalDrives()
        return [f"{chr(65 + i)}:\\" for i in range(2, 26) if mask & (1 << i)]
    return [str(Path.home())]


# --------------------------------------------------------------------------
# Programme
# --------------------------------------------------------------------------

class StartMenu:
    """Alle installierten Programme. Windows: Get-StartApps (inkl. Store-Apps)."""

    def __init__(self):
        self.cache: list[dict] = []
        self.stamp = 0.0
        self.lock = threading.Lock()

    def list(self) -> list[dict]:
        with self.lock:
            if time.time() - self.stamp > 60 or not self.cache:
                self.cache = self._scan()
                self.stamp = time.time()
            return self.cache

    def get(self, app_id: str) -> dict:
        for item in self.list():
            if item["id"] == app_id:
                return item
        raise ApiError(404, "Programm nicht gefunden")

    @staticmethod
    def _scan() -> list[dict]:
        items = []
        if IS_WIN:
            out, _ = run_capture(ps_argv("Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress"), 30)
            try:
                data = json.loads(out.strip() or "[]")
                data = [data] if isinstance(data, dict) else data
                for d in data:
                    name, appid = d.get("Name"), d.get("AppID")
                    if name and appid and "uninstall" not in name.lower() and "deinstall" not in name.lower():
                        items.append({"id": hashlib.sha1(appid.encode()).hexdigest()[:16],
                                      "name": name, "appid": appid})
            except ValueError:
                log.warning("Get-StartApps lieferte kein JSON")
        else:
            for d in (Path.home() / ".local/share/applications", Path("/usr/share/applications")):
                for f in sorted(d.glob("*.desktop")) if d.is_dir() else []:
                    name = next((ln[5:].strip() for ln in f.read_text("utf-8", "replace").splitlines()
                                 if ln.startswith("Name=")), f.stem)
                    items.append({"id": hashlib.sha1(str(f).encode()).hexdigest()[:16],
                                  "name": name, "path": str(f)})
        items.sort(key=lambda i: i["name"].lower())
        return items


def launch(entry: dict) -> None:
    try:
        if entry.get("appid"):
            if not IS_WIN:
                raise ApiError(501, "Nur unter Windows")
            subprocess.Popen(["explorer.exe", "shell:AppsFolder\\" + entry["appid"]], creationflags=NO_WINDOW)
        elif IS_WIN:
            os.startfile(entry["path"], arguments=entry.get("args") or "")  # type: ignore[attr-defined]
        else:
            opener = ["xdg-open", entry["path"]] if entry["path"].endswith(".desktop") else \
                [entry["path"], *shlex.split(entry.get("args") or "")]
            subprocess.Popen(opener, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, start_new_session=True)
    except OSError as e:
        raise ApiError(400, f"Start fehlgeschlagen: {e}")


POWER_WIN = {
    "lock": ["rundll32.exe", "user32.dll,LockWorkStation"],
    "logoff": ["shutdown", "/l"],
    "restart": ["shutdown", "/r", "/t", "3"],
    "shutdown": ["shutdown", "/s", "/t", "3"],
    "sleep": ps_argv("Add-Type -AssemblyName System.Windows.Forms;"
                     "[System.Windows.Forms.Application]::SetSuspendState('Suspend',$false,$false)"),
}


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

def new_id(name: str) -> str:
    return hashlib.sha1(f"{name}{time.time()}{secrets.token_hex(4)}".encode()).hexdigest()[:12]


def clean_name(name) -> str:
    if not isinstance(name, str):
        raise ApiError(400, "Name fehlt")
    name = name.strip()
    bad = set('<>:"/\\|?*') | {chr(i) for i in range(32)}
    if not name or name in (".", "..") or any(c in bad for c in name) or len(name) > 255:
        raise ApiError(400, "Ungueltiger Name")
    return name


class App:
    def __init__(self, home: Path):
        self.home = home
        self.config = Config(home / "config.json")
        self.sessions = Sessions(home / "sessions.json")
        self.guard = LoginGuard()
        self.cpu = CpuSampler()
        self.cpu.start()
        self.startmenu = StartMenu()
        self.web = web_dir()

    # Dateisystem ----------------------------------------------------------
    def roots(self) -> list[str]:
        r = self.config["file_roots"]
        return drive_roots() if r == "auto" else list(r)

    def safe_path(self, raw) -> str:
        if not isinstance(raw, str) or not raw:
            raise ApiError(400, "Pfad fehlt")
        p = os.path.normcase(os.path.realpath(raw))
        for root in self.roots():
            rr = os.path.normcase(os.path.realpath(root))
            try:
                if os.path.commonpath([p, rr]) == rr:
                    return os.path.realpath(raw)
            except ValueError:
                continue
        raise ApiError(403, "Pfad nicht freigegeben")

    def is_root(self, path: str) -> bool:
        n = os.path.normcase(os.path.realpath(path))
        return any(n == os.path.normcase(os.path.realpath(r)) for r in self.roots())


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = "MyPC"
    sys_version = ""
    app: App  # wird gesetzt

    # Infrastruktur -------------------------------------------------------
    def log_message(self, fmt, *args):  # leise
        pass

    def _headers(self, status: int, ctype: str, length: int | None, extra: dict | None = None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        if length is not None:
            self.send_header("Content-Length", str(length))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; "
                         "script-src 'self'; connect-src 'self'; frame-ancestors 'none'")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()

    def send_json(self, data, status: int = 200, extra: dict | None = None):
        body = json.dumps(data, ensure_ascii=False).encode()
        self._headers(status, "application/json; charset=utf-8", len(body),
                      {"Cache-Control": "no-store", **(extra or {})})
        self.wfile.write(body)

    def read_json(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if n > JSON_LIMIT:
            raise ApiError(413, "Anfrage zu gross")
        try:
            data = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            raise ApiError(400, "Ungueltiges JSON")
        if not isinstance(data, dict):
            raise ApiError(400, "Ungueltiges JSON")
        return data

    def token(self) -> str | None:
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == COOKIE:
                return v
        return None

    def cookie(self, token: str, max_age: int) -> str:
        c = f"{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}"
        return c + "; Secure" if self.app.config["secure_cookie"] else c

    def audit(self, what: str):
        user = self.headers.get("Tailscale-User-Login") or "-"
        log.info("%s | %s", user, what)

    # Routing ---------------------------------------------------------------
    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def dispatch(self, method: str):
        url = urllib.parse.urlsplit(self.path)
        try:
            if not url.path.startswith("/api/"):
                if method != "GET":
                    raise ApiError(405, "Nicht erlaubt")
                return self.static(url.path)
            allowed = self.app.config["allowed_tailscale_users"]
            if allowed and self.headers.get("Tailscale-User-Login") not in allowed:
                raise ApiError(403, "Tailscale-Benutzer nicht erlaubt")
            if self.headers.get("X-MyPC") != "1":  # CSRF-Schutz
                raise ApiError(403, "Fehlender Header")
            query = dict(urllib.parse.parse_qsl(url.query))
            route = ROUTES.get((method, url.path))
            if not route:
                raise ApiError(404, "Unbekannter Endpunkt")
            fn, public = route
            if not public and not self.app.sessions.valid(self.token()):
                raise ApiError(401, "Nicht angemeldet")
            fn(self, query)
        except ApiError as e:
            self.send_json({"error": e.message}, e.status)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # noqa: BLE001
            log.exception("Fehler bei %s %s", method, url.path)
            try:
                self.send_json({"error": f"Interner Fehler: {e}"}, 500)
            except OSError:
                pass

    def static(self, path: str):
        rel = urllib.parse.unquote(path).lstrip("/") or "index.html"
        base = os.path.realpath(self.app.web)
        full = os.path.realpath(os.path.join(base, rel))
        if os.path.commonpath([full, base]) != base or not os.path.isfile(full):
            raise ApiError(404, "Nicht gefunden")
        # Feste Typen: unter Windows liefert mimetypes je nach Registry falsche Werte (z. B. .js)
        ctype = STATIC_TYPES.get(os.path.splitext(full)[1].lower()) or \
            mimetypes.guess_type(full)[0] or "application/octet-stream"
        with open(full, "rb") as fh:
            body = fh.read()
        cache = "no-cache" if rel in ("sw.js", "index.html") else "public, max-age=300"
        self._headers(200, ctype, len(body), {"Cache-Control": cache})
        self.wfile.write(body)

    # Auth ------------------------------------------------------------------
    def api_login(self, q):
        self.app.guard.check()
        pin = self.read_json().get("pin")
        if not check_pin(pin, self.app.config["pin"]):
            self.app.guard.failed()
            self.audit("Login fehlgeschlagen")
            raise ApiError(401, "Falsche PIN")
        self.app.guard.ok()
        token = self.app.sessions.create()
        self.audit("Login")
        self.send_json({"ok": True}, extra={"Set-Cookie": self.cookie(token, SESSION_SECONDS)})

    def api_logout(self, q):
        self.app.sessions.revoke(self.token())
        self.send_json({"ok": True}, extra={"Set-Cookie": self.cookie("", 0)})

    def api_pin(self, q):
        d = self.read_json()
        self.app.guard.check()
        if not check_pin(d.get("old"), self.app.config["pin"]):
            self.app.guard.failed()
            raise ApiError(401, "Alte PIN falsch")
        if not valid_new_pin(d.get("new")):
            raise ApiError(400, "Neue PIN: 4 bis 12 Ziffern")
        self.app.config.update(pin=hash_pin(d["new"]))
        self.app.sessions.revoke_all()
        token = self.app.sessions.create()
        self.audit("PIN geaendert, alle Geraete abgemeldet")
        self.send_json({"ok": True}, extra={"Set-Cookie": self.cookie(token, SESSION_SECONDS)})

    def api_logout_all(self, q):
        self.app.sessions.revoke_all()
        self.audit("Alle Geraete abgemeldet")
        self.send_json({"ok": True}, extra={"Set-Cookie": self.cookie("", 0)})

    def api_settings(self, q):
        url = self.read_json().get("remote_view_url", "")
        if not isinstance(url, str) or len(url) > 500:
            raise ApiError(400, "Ungueltiger Link")
        self.app.config.update(remote_view_url=url.strip())
        self.send_json({"ok": True})

    # Info / Status ---------------------------------------------------------
    def api_info(self, q):
        self.send_json({
            "name": socket.gethostname(),
            "os": f"{platform.system()} {platform.release()}",
            "version": VERSION,
            "remote_view_url": self.app.config["remote_view_url"],
            "windows": IS_WIN,
        })

    def api_status(self, q):
        disks = []
        for r in self.app.roots():
            try:
                du = shutil.disk_usage(r)
                disks.append({"root": r, "total": du.total, "used": du.used})
            except OSError:
                pass
        self.send_json({"cpu": self.app.cpu.percent, "mem": memory_info(),
                        "uptime": uptime_seconds(), "disks": disks})

    # Prozesse --------------------------------------------------------------
    def api_processes(self, q):
        self.send_json({"processes": list_processes()})

    def api_kill(self, q):
        pid = self.read_json().get("pid")
        if not isinstance(pid, int):
            raise ApiError(400, "PID fehlt")
        kill_process(pid)
        self.audit(f"Prozess beendet: {pid}")
        self.send_json({"ok": True})

    # Programme -------------------------------------------------------------
    def api_apps(self, q):
        self.send_json({"apps": self.app.config["apps"]})

    def api_app_add(self, q):
        d = self.read_json()
        if d.get("startmenu_id"):
            src = self.app.startmenu.get(d["startmenu_id"])
            entry = {"id": new_id(src["name"]), "name": src["name"]}
            entry.update({k: src[k] for k in ("appid", "path") if k in src})
        else:
            name, path = d.get("name"), d.get("path")
            if not (isinstance(name, str) and name.strip() and isinstance(path, str) and path.strip()):
                raise ApiError(400, "Name und Pfad noetig")
            entry = {"id": new_id(name), "name": name.strip()[:60], "path": path.strip(),
                     "args": str(d.get("args") or "")}
        self.app.config.update(apps=self.app.config["apps"] + [entry])
        self.send_json({"ok": True, "app": entry})

    def api_app_remove(self, q):
        app_id = self.read_json().get("id")
        self.app.config.update(apps=[a for a in self.app.config["apps"] if a["id"] != app_id])
        self.send_json({"ok": True})

    def api_app_launch(self, q):
        app_id = self.read_json().get("id")
        entry = next((a for a in self.app.config["apps"] if a["id"] == app_id), None)
        if not entry:
            raise ApiError(404, "Kachel nicht gefunden")
        launch(entry)
        self.audit(f"Gestartet: {entry['name']}")
        self.send_json({"ok": True})

    def api_startmenu(self, q):
        self.send_json({"apps": [{"id": a["id"], "name": a["name"]} for a in self.app.startmenu.list()]})

    def api_startmenu_launch(self, q):
        entry = self.app.startmenu.get(self.read_json().get("id"))
        launch(entry)
        self.audit(f"Gestartet: {entry['name']}")
        self.send_json({"ok": True})

    # Terminal & Aktionen ---------------------------------------------------
    def api_terminal(self, q):
        d = self.read_json()
        cmd, cwd = d.get("cmd"), d.get("cwd") or str(Path.home())
        if not isinstance(cmd, str) or not cmd.strip():
            raise ApiError(400, "Befehl fehlt")
        if not os.path.isdir(cwd):
            cwd = str(Path.home())
        self.audit(f"Terminal [{cwd}]: {cmd[:500]}")
        self.send_json(run_shell(cmd, cwd, float(self.app.config["terminal_timeout"])))

    def api_actions(self, q):
        self.send_json({"actions": self.app.config["actions"]})

    def api_action_add(self, q):
        d = self.read_json()
        name, cmd = d.get("name"), d.get("command")
        if not (isinstance(name, str) and name.strip() and isinstance(cmd, str) and cmd.strip()):
            raise ApiError(400, "Name und Befehl noetig")
        entry = {"id": new_id(name), "name": name.strip()[:60], "command": cmd}
        self.app.config.update(actions=self.app.config["actions"] + [entry])
        self.send_json({"ok": True, "action": entry})

    def api_action_remove(self, q):
        aid = self.read_json().get("id")
        self.app.config.update(actions=[a for a in self.app.config["actions"] if a["id"] != aid])
        self.send_json({"ok": True})

    def api_action_run(self, q):
        aid = self.read_json().get("id")
        entry = next((a for a in self.app.config["actions"] if a["id"] == aid), None)
        if not entry:
            raise ApiError(404, "Aktion nicht gefunden")
        self.audit(f"Aktion: {entry['name']}")
        self.send_json(run_shell(entry["command"], str(Path.home()), float(self.app.config["terminal_timeout"])))

    def api_power(self, q):
        action = self.read_json().get("action")
        if not IS_WIN:
            raise ApiError(501, "Nur unter Windows")
        argv = POWER_WIN.get(action)
        if not argv:
            raise ApiError(400, "Unbekannte Aktion")
        self.audit(f"Energie: {action}")
        self.send_json({"ok": True})
        subprocess.Popen(argv, creationflags=NO_WINDOW)

    # Dateien ---------------------------------------------------------------
    def api_files_list(self, q):
        path = q.get("path")
        if not path:
            items = [{"name": r, "path": r, "dir": True, "size": None, "mtime": None} for r in self.app.roots()]
            return self.send_json({"path": "", "parent": None, "items": items})
        path = self.app.safe_path(path)
        if not os.path.isdir(path):
            raise ApiError(404, "Ordner nicht gefunden")
        items = []
        try:
            with os.scandir(path) as it:
                for e in it:
                    try:
                        is_dir = e.is_dir()
                        st = e.stat()
                        items.append({"name": e.name, "path": e.path, "dir": is_dir,
                                      "size": None if is_dir else st.st_size, "mtime": int(st.st_mtime)})
                    except OSError:
                        continue
        except PermissionError:
            raise ApiError(403, "Kein Zugriff auf diesen Ordner")
        except OSError as e:  # z. B. leerer Kartenleser
            raise ApiError(400, f"Ordner nicht lesbar: {e.strerror or e}")
        items.sort(key=lambda i: (not i["dir"], i["name"].lower()))
        parent = None if self.app.is_root(path) else os.path.dirname(path)
        self.send_json({"path": path, "parent": parent, "items": items})

    def api_files_download(self, q):
        path = self.app.safe_path(q.get("path"))
        if not os.path.isfile(path):
            raise ApiError(404, "Datei nicht gefunden")
        size = os.path.getsize(path)
        name = urllib.parse.quote(os.path.basename(path))
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        self._headers(200, ctype, size, {"Content-Disposition": f"attachment; filename*=UTF-8''{name}",
                                         "Cache-Control": "no-store"})
        with open(path, "rb") as fh:
            shutil.copyfileobj(fh, self.wfile, CHUNK)
        self.audit(f"Download: {path}")

    def api_files_upload(self, q):
        folder = self.app.safe_path(q.get("dir"))
        if not os.path.isdir(folder):
            raise ApiError(404, "Zielordner nicht gefunden")
        name = clean_name(q.get("name"))
        n = int(self.headers.get("Content-Length") or -1)
        if n < 0:
            raise ApiError(411, "Content-Length fehlt")
        stem, ext = os.path.splitext(name)
        target, i = os.path.join(folder, name), 1
        while os.path.exists(target):
            target = os.path.join(folder, f"{stem} ({i}){ext}")
            i += 1
        part = target + ".mypc-part"
        try:
            with open(part, "wb") as fh:
                left = n
                while left > 0:
                    buf = self.rfile.read(min(CHUNK, left))
                    if not buf:
                        raise ApiError(400, "Upload abgebrochen")
                    fh.write(buf)
                    left -= len(buf)
            os.replace(part, target)
        finally:
            if os.path.exists(part):
                os.remove(part)
        self.audit(f"Upload: {target}")
        self.send_json({"ok": True, "path": target})

    def api_files_mkdir(self, q):
        d = self.read_json()
        folder = self.app.safe_path(d.get("dir"))
        target = os.path.join(folder, clean_name(d.get("name")))
        try:
            os.mkdir(target)
        except FileExistsError:
            raise ApiError(409, "Existiert bereits")
        self.send_json({"ok": True, "path": target})

    def api_files_rename(self, q):
        d = self.read_json()
        src = self.app.safe_path(d.get("path"))
        if self.app.is_root(src):
            raise ApiError(400, "Laufwerk kann nicht umbenannt werden")
        dst = os.path.join(os.path.dirname(src), clean_name(d.get("name")))
        if os.path.exists(dst):
            raise ApiError(409, "Name existiert bereits")
        os.rename(src, dst)
        self.audit(f"Umbenannt: {src} -> {dst}")
        self.send_json({"ok": True, "path": dst})

    def api_files_delete(self, q):
        path = self.app.safe_path(self.read_json().get("path"))
        if self.app.is_root(path):
            raise ApiError(400, "Laufwerk kann nicht geloescht werden")
        if os.path.isdir(path) and not os.path.islink(path):
            shutil.rmtree(path)
        elif os.path.lexists(path):
            os.remove(path)
        else:
            raise ApiError(404, "Nicht gefunden")
        self.audit(f"Geloescht: {path}")
        self.send_json({"ok": True})


H = Handler
ROUTES = {
    ("POST", "/api/login"): (H.api_login, True),
    ("POST", "/api/logout"): (H.api_logout, True),
    ("POST", "/api/settings/pin"): (H.api_pin, False),
    ("POST", "/api/settings/logout-all"): (H.api_logout_all, False),
    ("POST", "/api/settings"): (H.api_settings, False),
    ("GET", "/api/info"): (H.api_info, False),
    ("GET", "/api/status"): (H.api_status, False),
    ("GET", "/api/processes"): (H.api_processes, False),
    ("POST", "/api/processes/kill"): (H.api_kill, False),
    ("GET", "/api/apps"): (H.api_apps, False),
    ("POST", "/api/apps"): (H.api_app_add, False),
    ("POST", "/api/apps/remove"): (H.api_app_remove, False),
    ("POST", "/api/apps/launch"): (H.api_app_launch, False),
    ("GET", "/api/startmenu"): (H.api_startmenu, False),
    ("POST", "/api/startmenu/launch"): (H.api_startmenu_launch, False),
    ("POST", "/api/terminal"): (H.api_terminal, False),
    ("GET", "/api/actions"): (H.api_actions, False),
    ("POST", "/api/actions"): (H.api_action_add, False),
    ("POST", "/api/actions/remove"): (H.api_action_remove, False),
    ("POST", "/api/actions/run"): (H.api_action_run, False),
    ("POST", "/api/power"): (H.api_power, False),
    ("GET", "/api/files/list"): (H.api_files_list, False),
    ("GET", "/api/files/download"): (H.api_files_download, False),
    ("POST", "/api/files/upload"): (H.api_files_upload, False),
    ("POST", "/api/files/mkdir"): (H.api_files_mkdir, False),
    ("POST", "/api/files/rename"): (H.api_files_rename, False),
    ("POST", "/api/files/delete"): (H.api_files_delete, False),
}


# --------------------------------------------------------------------------
# Start
# --------------------------------------------------------------------------

def notify(text: str, error: bool = False) -> None:
    """Meldung: Windows-Fenster bei .exe ohne Konsole, sonst Konsole."""
    if IS_WIN and getattr(sys, "frozen", False):
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, "MyPC", 0x10 if error else 0x40)
    else:
        print(text, file=sys.stderr if error else sys.stdout, flush=True)


def set_autostart() -> None:
    if not (IS_WIN and getattr(sys, "frozen", False)):
        return
    import winreg
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Run",
                        0, winreg.KEY_SET_VALUE) as k:
        winreg.SetValueEx(k, "MyPC", 0, winreg.REG_SZ, f'"{sys.executable}"')


def new_random_pin(app: App) -> str:
    pin = "".join(str(secrets.randbelow(10)) for _ in range(6))
    app.config.update(pin=hash_pin(pin))
    app.sessions.revoke_all()
    return pin


def make_server(app: App, host: str, port: int) -> http.server.ThreadingHTTPServer:
    handler = type("BoundHandler", (Handler,), {"app": app})
    srv = http.server.ThreadingHTTPServer((host, port), handler)
    srv.daemon_threads = True
    return srv


def main(argv=None) -> None:
    ap = argparse.ArgumentParser(description="MyPC Agent")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int)
    ap.add_argument("--reset-pin", action="store_true", help="neue zufaellige PIN erzeugen")
    ap.add_argument("--set-pin", help="PIN festlegen (4-12 Ziffern)")
    ap.add_argument("--no-autostart", action="store_true")
    args = ap.parse_args(argv)

    home = data_dir()
    handler = logging.handlers.RotatingFileHandler(home / "mypc.log", maxBytes=1_000_000, backupCount=3,
                                                   encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)

    app = App(home)
    first_run = app.config["pin"] is None
    if args.set_pin:
        if not valid_new_pin(args.set_pin):
            return notify("PIN muss aus 4 bis 12 Ziffern bestehen.", error=True)
        app.config.update(pin=hash_pin(args.set_pin))
        app.sessions.revoke_all()
        return notify("PIN gesetzt.")
    if args.reset_pin:
        return notify(f"Neue PIN: {new_random_pin(app)}\n\nAlle Geraete wurden abgemeldet.")

    port = args.port or int(app.config["port"])
    try:
        srv = make_server(app, args.host, port)
    except OSError as e:
        return notify(f"Port {port} ist belegt oder nicht nutzbar ({e}).\nLaeuft MyPC schon?", error=True)

    if not args.no_autostart:
        try:
            set_autostart()
        except OSError as e:
            log.warning("Autostart nicht gesetzt: %s", e)

    if IS_WIN and app.config["keep_awake"]:
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x00000001)  # ES_CONTINUOUS|SYSTEM_REQUIRED

    log.info("MyPC %s gestartet auf %s:%s", VERSION, args.host, port)
    if first_run:
        pin = new_random_pin(app)
        threading.Thread(target=notify, args=(
            f"MyPC laeuft.\n\nDeine PIN: {pin}\n\nNotiere sie dir. Aendern kannst du sie spaeter in der App.\n"
            f"Autostart ist eingerichtet.",), daemon=True).start()
    else:
        print(f"MyPC laeuft auf http://{args.host}:{port}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
