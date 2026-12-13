"""Development-only Chromium harness. Requires websocket-client."""

import argparse
from contextlib import closing
import functools
import http.server
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.request

import websocket


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, fixture, **kwargs):
        self.fixture = fixture
        super().__init__(*args, **kwargs)

    def translate_path(self, path):
        if path == "/_fixture.wav" and self.fixture:
            return str(self.fixture)
        return super().translate_path(path)

    def log_message(self, *args):
        pass


def wait_until(function, seconds=180):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = function()
        if result:
            return result
        time.sleep(0.2)
    raise TimeoutError("Browser did not complete")


def run_browser(browser, url):
    with tempfile.TemporaryDirectory(prefix="sugar-chrome-", ignore_cleanup_errors=True) as profile:
        process = subprocess.Popen(
            [browser, "--headless", "--no-first-run", "--disable-background-networking", "--disable-crash-reporter",
             "--disable-component-update", "--enable-precise-memory-info",
             "--remote-debugging-port=0", "--user-data-dir=" + profile, url],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            active = Path(profile) / "DevToolsActivePort"
            wait_until(active.is_file, 20)
            port = active.read_text(encoding="utf-8").splitlines()[0]

            def find_target():
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=5) as response:
                    tabs = json.load(response)
                return next((tab for tab in tabs if tab.get("url") == url), None)

            target = wait_until(find_target, 20)
            with closing(websocket.create_connection(target["webSocketDebuggerUrl"], timeout=12,
                                                     suppress_origin=True)) as connection:
                sequence = 0

                def state():
                    nonlocal sequence
                    sequence += 1
                    connection.send(json.dumps({
                        "id": sequence, "method": "Runtime.evaluate",
                        "params": {
                            "expression": "({status: document.documentElement.dataset.status, "
                                          "text: document.querySelector('#output')?.textContent})",
                            "returnByValue": True,
                        },
                    }))
                    while True:
                        response = json.loads(connection.recv())
                        if response.get("id") == sequence:
                            value = response.get("result", {}).get("result", {}).get("value", {})
                            return value if value.get("status") else None

                result = wait_until(state)
                print(result["text"])
                connection.send(json.dumps({"id": sequence + 1, "method": "Browser.close"}))
                process.wait(timeout=10)
                return int(result["status"] != "passed")
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--chrome", default=shutil.which("chrome"))
    parser.add_argument("--fixture", type=Path)
    args = parser.parse_args()
    if not args.chrome or (args.fixture and not args.fixture.is_file()):
        parser.error("Provide a Chromium executable and an existing optional WAV")
    root = Path(__file__).resolve().parent.parent
    factory = functools.partial(Handler, directory=str(root), fixture=args.fixture)
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), factory) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}/tests/browser.html"
        if args.fixture:
            url += "?recording=1"
        try:
            return run_browser(args.chrome, url)
        finally:
            server.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
