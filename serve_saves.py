"""TO:R Save Editor: a small local server for editing Tactics Ogre: Reborn saves.

    python serve_saves.py [--saves "<folder with GAME-*.SAV>"] [--data "<game Data folder>"]
                          [--port 8650] [--readonly] [--no-browser]

This is the save editor built into the TO:R Editor (Files -> Save Editor...), packaged on its
own. The page (web/save-editor), the TO:R Editor modules it uses (web/js) and the save
handling (backend/save_editor.py, tools/menu_mods/compiler) are copied unchanged from the
TO:R Editor; this file is only the server around them.

Saves are found in Documents\\My Games\\Tactics Ogre Reborn, or in the folder chosen with
"Save folder..." on the page (kept in .save-folder.json beside this file), or in --saves.
Names, classes and items are read (never written) from the game's Data folder. A save is
only written on request, after:
  - the game is confirmed closed,
  - the file on disk is checked to be the one that was opened,
  - a copy of the file is kept in save-editor/backups/<time>/,
  - the written file is read back and compared.
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import socket
import stat
import sys
import tempfile
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from backend import save_editor  # noqa: E402

ROOT = HERE.parent
WEB = HERE / "web"
PAGE = WEB / "save-editor" / "index.html"
API_HEADER = "X-TOR-Editor"
# Ports the TO:R Editor uses; never share them.
EDITOR_PORTS = {8642, 8643, 8644, 8645}
# The TO:R Editor's record of what it applied to the game (read only): when it is installed
# beside this folder, the page knows whether the Expanded spell and skill slots mod is on.
EDITOR_STATE = ROOT / "editor" / "projects" / ".state.json"
TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
         ".json": "application/json", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml"}


class Config:
    """The parts of the TO:R Editor's server config that backend/save_editor.py reads."""

    def __init__(self, data_root: Path, saves_root: Path | None, backup_root: Path, read_only: bool):
        self.data_root = data_root
        self.saves_root = saves_root  # --saves; None = automatic or the chosen folder
        self.save_backup_root = backup_root
        self.project_root = HERE  # where .save-folder.json (the chosen folder) is kept
        self.read_only = read_only
        self.write_lock = threading.Lock()

    def resolve(self, rel: str) -> Path:
        """Map a client path (relative to Data/) to a real path inside the data root."""
        rel = unquote(rel or "").replace("\\", "/").lstrip("/")
        target = (self.data_root / rel).resolve()
        if target != self.data_root and self.data_root not in target.parents:
            raise PermissionError("path escapes data root")
        return target

    @staticmethod
    def state() -> dict:
        try:
            value = json.loads(EDITOR_STATE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return value if isinstance(value, dict) else {}


def atomic_replace(path: Path, data: bytes):
    """Write data to path via a temp file, keeping the original read-only flag."""
    original_mode = path.stat().st_mode if path.exists() else None
    if original_mode is not None and not original_mode & stat.S_IWRITE:
        os.chmod(path, original_mode | stat.S_IWRITE)
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=".tor-save-editor-", suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    if original_mode is not None:
        os.chmod(path, original_mode)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128  # the page loads many modules at once; a backlog of 5 resets some

    def handle_error(self, request, client_address):
        if isinstance(sys.exc_info()[1], ConnectionError):
            return  # the browser closed a connection (page reload, tab closed): nothing to report
        super().handle_error(request, client_address)


class Handler(BaseHTTPRequestHandler):
    config: Config
    protocol_version = "HTTP/1.1"  # keep-alive for the many small module reads

    def log_message(self, fmt, *args):  # keep the console quiet except errors
        if len(args) > 1 and str(args[1])[:1] in "45":
            super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        if self.close_connection:
            self.send_header("Connection", "close")
        super().end_headers()

    # ---- helpers used by backend/save_editor.py -------------------------
    def _query(self) -> dict:
        return {k: v[-1] for k, v in parse_qs(urlparse(self.path).query).items()}

    def _json(self, value, status=HTTPStatus.OK):
        body = json.dumps(value).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _error(self, status, message):
        self._json({"error": message}, status)

    # ---- the page and its modules --------------------------------------
    def _static(self, route: str, body: bool = True):
        if route in ("/", "/index.html"):
            path = PAGE
        else:
            path = (WEB / unquote(route).lstrip("/")).resolve()
            if WEB not in path.parents:
                return self._error(HTTPStatus.FORBIDDEN, "bad path")
        if not path.is_file():
            return self._error(HTTPStatus.NOT_FOUND, "not found")
        data = path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", TYPES.get(path.suffix.lower())
                         or mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if body:
            self.wfile.write(data)

    # ---- routing (as in the TO:R Editor's serve.py) ----------------------
    def _api(self, route: str, post: bool):
        if self.headers.get(API_HEADER) != "1":
            return self._error(HTTPStatus.FORBIDDEN, "missing editor header")
        try:
            if not route.startswith(save_editor.API):
                return self._error(HTTPStatus.NOT_FOUND, "unknown endpoint")
            if not post:
                return save_editor.get(self, route)
            if route == save_editor.API + "folder":
                # Only where to read saves from: allowed in read-only mode too.
                return save_editor.choose_folder(self, atomic_replace)
            if self.config.read_only:
                return self._error(HTTPStatus.FORBIDDEN, "server started with --readonly")
            if route == save_editor.API + "slot":
                return save_editor.write(self, atomic_replace)
            return self._error(HTTPStatus.NOT_FOUND, "unknown endpoint")
        except PermissionError as e:
            return self._error(HTTPStatus.FORBIDDEN, str(e))
        except FileNotFoundError:
            return self._error(HTTPStatus.NOT_FOUND, "file not found")
        except ValueError as e:
            return self._error(HTTPStatus.UNPROCESSABLE_ENTITY, str(e))
        except OSError as e:
            return self._error(HTTPStatus.INTERNAL_SERVER_ERROR, str(e))

    def do_GET(self):
        route = urlparse(self.path).path
        if not route.startswith("/api/"):
            return self._static(route)
        return self._api(route, post=False)

    def do_HEAD(self):
        self.close_connection = True  # an error reply has a body
        route = urlparse(self.path).path
        if route.startswith("/api/"):
            return self._error(HTTPStatus.METHOD_NOT_ALLOWED, "use GET")
        return self._static(route, body=False)

    def do_POST(self):
        # A refused request may leave its body unread: never read it as the next request.
        self.close_connection = True
        return self._api(urlparse(self.path).path, post=True)


def free_port(preferred: int) -> int:
    port = preferred
    while True:
        if port not in EDITOR_PORTS:
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                if s.connect_ex(("127.0.0.1", port)) != 0:
                    return port
        port += 1


def main():
    parser = argparse.ArgumentParser(description="TO:R Save Editor")
    parser.add_argument("--saves", type=Path,
                        help="folder holding GAME-*.SAV (default: found in Documents, or chosen on the page)")
    parser.add_argument("--data", type=Path, help="the game's Data folder, for names and art")
    parser.add_argument("--backups", type=Path, default=HERE / "backups")
    parser.add_argument("--port", type=int, default=8650)
    parser.add_argument("--readonly", action="store_true", help="never write saves")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    saves = None
    if args.saves is not None:
        saves = args.saves.expanduser().resolve()
        if not saves.is_dir():
            sys.exit(f"Save folder not found: {saves}")
    candidates = [args.data] if args.data is not None else [ROOT / "Data", ROOT / "Tactics Ogre Reborn" / "Data"]
    data = next((path for path in candidates if (path / "FileTable.bin").is_file()), None)
    if data is None:
        sys.exit("Could not find the game Data folder. Place the save-editor folder beside Data or use --data.")
    config = Config(data.resolve(), saves, args.backups.resolve(), args.readonly)
    save_editor.attach(config)
    Handler.config = config
    port = free_port(args.port)
    server = Server(("127.0.0.1", port), Handler)
    url = f"http://127.0.0.1:{port}/"
    profiles = save_editor.save_profiles(config)
    first = next(iter(profiles.values()), None)
    found = str(first) if first is not None else "none found yet: choose the folder with \"Save folder...\" on the page"
    print(f"TO:R Save Editor: {url}\n  saves: {found}\n  data:  {data}\n  backups: {args.backups}"
          + ("\n  read-only: saving is off" if args.readonly else ""))
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
