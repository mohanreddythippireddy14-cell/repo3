"""Task-local static development server. No directory listings or hidden files."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent
PUBLIC = {'index.html', 'about.html', 'style.css', 'app.mjs', 'planner.mjs', 'data.mjs', 'workspace.mjs', 'agent-runtime.mjs', 'agent-manifest.json', 'dayweave.network.json', 'dayweave-portable.network.json', 'links.json', 'favicon.svg', 'README.md', 'LICENSE', 'dayweave-source.zip', 'peer/agent-manifest.json', 'peer/outing-advisor.network.json', 'peer/links.json', 'qa-responsive.html', 'qa-responsive.css', 'docs/agent-contract.md', 'docs/MCP-FACADE.md'}


def public_name(path):
    raw = unquote(urlsplit(path).path)
    return 'index.html' if raw == '/' else raw.lstrip('/')

class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, '.mjs':'application/javascript', '.json':'application/json', '.svg':'image/svg+xml', '.md':'text/plain; charset=utf-8', '.zip':'application/zip'}

    def send_head(self):
        # The common GET/HEAD path keeps the public allowlist identical for both.
        normalized = public_name(self.path)
        if normalized not in PUBLIC or '..' in Path(normalized).parts:
            self.send_error(404, 'Not found')
            return
        if normalized == 'dayweave-source.zip':
            root = Path(self.directory).resolve()
            archive = root / 'dist' / 'dayweave-source.zip'
            if archive.parent.is_symlink() or archive.is_symlink() or not archive.is_file():
                self.send_error(404, 'Source archive unavailable; run node build.mjs')
                return
            try:
                archive.resolve().relative_to(root)
            except ValueError:
                self.send_error(404, 'Not found')
                return
        return super().send_head()

    def translate_path(self, path):
        if public_name(path) == 'dayweave-source.zip':
            # Expose this one generated artifact, never the dist directory.
            return str(Path(self.directory) / 'dist' / 'dayweave-source.zip')
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'")
        if urlsplit(self.path).path.endswith(('.json','.mjs')):
            self.send_header('Access-Control-Allow-Origin','*')
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404, 'Not found')
        return None

if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--port',type=int,default=8080)
    args=parser.parse_args()
    server=ThreadingHTTPServer(('127.0.0.1',args.port),partial(Handler,directory=str(ROOT)))
    print(f'Dayweave ready at http://127.0.0.1:{server.server_port}/',flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
