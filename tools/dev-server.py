from argparse import ArgumentParser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from re import sub
from uuid import uuid4


class DevelopmentHandler(SimpleHTTPRequestHandler):
    def send_head(self):
        del self.headers["If-Modified-Since"]
        if self.path.partition("?")[0] not in ("/src/ui/", "/src/ui/index.html"):
            return super().send_head()

        page = Path(self.translate_path("/src/ui/index.html")).read_bytes()
        # Relative module imports, including the Worker, stay within this fresh URL prefix.
        asset_base = f"/_dev/{uuid4().hex}/src/ui/".encode()
        for asset in (b"styles.css", b"app.js"):
            page = page.replace(b'"./' + asset + b'"', b'"' + asset_base + asset + b'"', 1)
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(page)))
        self.end_headers()
        return BytesIO(page)

    def translate_path(self, path):
        return super().translate_path(sub(r"^/_dev/[0-9a-f]{32}(?=/)", "", path))

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def main():
    parser = ArgumentParser()
    parser.add_argument("--port", type=int, default=8080)
    options = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    handler = partial(DevelopmentHandler, directory=str(root))
    with ThreadingHTTPServer(("127.0.0.1", options.port), handler) as server:
        print(f"http://127.0.0.1:{server.server_port}/src/ui/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
