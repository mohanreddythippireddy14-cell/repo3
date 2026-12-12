"""Independent public-resource acceptance checks for the buildless Dayweave site.

By default this starts and stops only its own serve.py child. Set
DAYWEAVE_TEST_BASE to reuse an explicitly task-owned preview.
"""
from __future__ import annotations

from contextlib import contextmanager
from functools import partial
from html.parser import HTMLParser
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import runpy
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from zipfile import ZipFile
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


SOURCE = Path(__file__).resolve().parents[1]
TEST_TMPDIR = os.environ.get("DAYWEAVE_TEST_TMPDIR")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class PageAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.modules = []
        self.styles = []
        self.links = []
        self.has_html = False
        self.in_title = False
        self.title = ""

    def handle_starttag(self, tag, attrs):
        data = dict(attrs)
        if tag == "html":
            self.has_html = True
        if tag == "title":
            self.in_title = True
        if tag == "a" and data.get("href"):
            self.links.append(data["href"])
        if tag == "script" and data.get("type") == "module" and data.get("src"):
            self.modules.append(data["src"])
        if tag == "link" and "stylesheet" in data.get("rel", "").split() and data.get("href"):
            self.styles.append(data["href"])

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title += data


@contextmanager
def local_static_fixture():
    """Use the real handler with a test-owned root and no project mutations."""
    handler = runpy.run_path(str(SOURCE / "serve.py"))["Handler"]

    class QuietHandler(handler):
        def log_message(self, *args):
            pass

    with tempfile.TemporaryDirectory(prefix="dayweave-http-", dir=TEST_TMPDIR) as temporary:
        parent = Path(temporary)
        root = parent / "site"
        root.mkdir()
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=str(root)))
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()
        try:
            yield root, parent, f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)


class DayweavePublicAcceptance(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.process = None
        cls.log = None
        cls.opener = build_opener(NoRedirect(), ProxyHandler({}))
        cls.base = os.environ.get("DAYWEAVE_TEST_BASE", "").rstrip("/")
        if cls.base:
            return
        if not (SOURCE / "serve.py").exists():
            raise RuntimeError("serve.py is not present yet; wait for the server implementation")
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        cls.base = f"http://127.0.0.1:{port}"
        cls.log = tempfile.TemporaryFile(mode="w+b")
        cls.process = subprocess.Popen(
            [sys.executable, str(SOURCE / "serve.py"), "--port", str(port)],
            cwd=SOURCE, stdout=cls.log, stderr=subprocess.STDOUT,
        )
        try:
            deadline = time.monotonic() + 15
            while time.monotonic() < deadline:
                if cls.process.poll() is not None:
                    break
                try:
                    with cls.opener.open(cls.base + "/", timeout=0.5) as response:
                        if response.status == 200:
                            return
                except (URLError, TimeoutError, OSError):
                    time.sleep(0.05)
            cls.log.seek(0)
            raise RuntimeError("Dayweave test server did not start: " + cls.log.read().decode("utf-8", "replace")[-4000:])
        except BaseException:
            cls.tearDownClass()
            raise

    @classmethod
    def tearDownClass(cls):
        if cls.process is not None and cls.process.poll() is None:
            cls.process.terminate()
            try:
                cls.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                cls.process.kill()
                cls.process.wait(timeout=5)
        if cls.log is not None:
            cls.log.close()

    def fetch(self, path, method="GET", base=None):
        # No cookies, Authorization, client certificate, login or redirect following.
        request = Request(urljoin((base or self.base) + "/", path), headers={"Accept": "*/*"}, method=method)
        try:
            response = self.opener.open(request, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            return response.status, response.headers, response.read(512 * 1024 + 1)

    def public_text(self, path, allowed_types):
        status, headers, body = self.fetch(path)
        self.assertEqual(status, 200, f"{path} must be public without credentials")
        self.assertLessEqual(len(body), 512 * 1024)
        self.assertIn(headers.get_content_type(), allowed_types, path)
        text = body.decode("utf-8", "strict")
        self.assertTrue(text.strip(), path)
        if headers.get_content_type() != "text/html":
            self.assertFalse(text.lstrip().startswith("<"), f"{path} cannot be an access page or HTML fallback")
        return headers, text

    def test_landing_page_and_complete_local_module_graph_are_public(self):
        _, html = self.public_text("/", {"text/html"})
        page = PageAssets()
        page.feed(html)
        self.assertTrue(page.has_html)
        self.assertIn("Dayweave", page.title)
        self.assertTrue(page.modules, "The page must actually load a browser module")
        self.assertTrue(page.styles, "The stylesheet must be linked from the page")
        for path in page.styles:
            if urlsplit(urljoin(self.base + "/", path)).netloc == urlsplit(self.base).netloc:
                self.public_text(path, {"text/css"})
        pending = [urljoin(self.base + "/", path) for path in page.modules]
        pending += [self.base + path for path in ["/planner.mjs", "/data.mjs", "/agent-runtime.mjs"]]
        visited = set()
        while pending:
            url = pending.pop()
            if url in visited:
                continue
            self.assertEqual(urlsplit(url).netloc, urlsplit(self.base).netloc,
                "Core module execution must not depend on an unverified external module")
            visited.add(url)
            self.assertLess(len(visited), 40)
            if urlsplit(url).path.endswith(".json"):
                headers, source = self.public_text(url, {"application/json"})
                self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")
                json.loads(source)
                continue
            _, source = self.public_text(url, {"text/javascript", "application/javascript"})
            imports = re.findall(r"(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)[\"']([^\"']+)[\"']", source)
            for dependency in imports:
                if dependency.startswith(("./", "../", "/")):
                    pending.append(urljoin(url, dependency))

    def test_agent_discovery_points_to_real_public_network_and_capabilities(self):
        headers, text = self.public_text("/agent-manifest.json", {"application/json"})
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")
        manifest = json.loads(text)
        networks = manifest.get("networks")
        self.assertIsInstance(networks, list)
        matching = [network for network in networks if network.get("name") == "dayweave"]
        self.assertEqual(len(matching), 1)
        entry = matching[0]
        self.assertTrue(entry.get("front_man"))
        self.assertTrue(entry.get("hocon"))
        headers, text = self.public_text(urljoin(self.base + "/agent-manifest.json", entry["hocon"]), {"application/json"})
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")
        network = json.loads(text)
        self.assertIsInstance(network.get("tools"), list)
        tools = {tool.get("name"): tool for tool in network["tools"]}
        self.assertIn(entry["front_man"], tools)
        self.assertIn("budget_agent", tools)
        self.assertIn("schedule_agent", tools)
        self.assertIn("interests_agent", tools)
        headers, text = self.public_text("/links.json", {"application/json"})
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")
        links = json.loads(text)
        self.assertEqual(links.get("version"), 1)
        self.assertIn("dayweave", links.get("networks", {}))
        self.public_text("/agent-runtime.mjs", {"text/javascript", "application/javascript"})

    def test_about_link_works_for_get_and_head(self):
        _, html = self.public_text("/", {"text/html"})
        page = PageAssets()
        page.feed(html)
        self.assertIn("./about.html", page.links)
        status, headers, body = self.fetch("/about.html")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get_content_type(), "text/html")
        about = PageAssets()
        about.feed(body.decode("utf-8"))
        self.assertEqual(about.title, "About this prototype — Dayweave")
        self.assertIn("./index.html#planner", about.links)
        status, headers, head_body = self.fetch("/about.html", method="HEAD")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get_content_type(), "text/html")
        self.assertEqual(int(headers["Content-Length"]), len(body))
        self.assertEqual(head_body, b"")

    def test_source_archive_get_and_head_use_only_the_built_artifact(self):
        with local_static_fixture() as (root, _, base):
            (root / "dist").mkdir()
            archive = root / "dist" / "dayweave-source.zip"
            with ZipFile(archive, "w") as output:
                output.writestr("dayweave/README.md", "Public fixture source")
            expected = archive.read_bytes()
            (root / "dayweave-source.zip").write_bytes(b"stale-root-decoy")
            (root / "dist" / "private.json").write_text('{"private":"not public"}')
            status, headers, body = self.fetch("/dayweave-source.zip?download=1", base=base)
            self.assertEqual(status, 200)
            self.assertEqual(headers.get_content_type(), "application/zip")
            self.assertEqual(body, expected)
            status, headers, body = self.fetch("/dayweave-source.zip", method="HEAD", base=base)
            self.assertEqual(status, 200)
            self.assertEqual(headers.get_content_type(), "application/zip")
            self.assertEqual(int(headers["Content-Length"]), len(expected))
            self.assertEqual(body, b"")
            for path in ("/dist/", "/dist/dayweave-source.zip", "/dist/private.json"):
                with self.subTest(path=path):
                    self.assertEqual(self.fetch(path, base=base)[0], 404)

    def test_missing_or_symlinked_archive_never_exposes_another_file(self):
        with local_static_fixture() as (root, parent, base):
            marker = b"private-artifact-must-not-be-served"
            (root / "dayweave-source.zip").write_bytes(marker)
            (root / "dist").mkdir()
            for method in ("GET", "HEAD"):
                with self.subTest(state="not built", method=method):
                    status, _, body = self.fetch("/dayweave-source.zip", method=method, base=base)
                    self.assertEqual(status, 404)
                    self.assertNotIn(marker, body)
            private = parent / "private.txt"
            private.write_bytes(marker)
            (root / "dist" / "dayweave-source.zip").symlink_to(private)
            for method in ("GET", "HEAD"):
                with self.subTest(state="symlink outside root", method=method):
                    status, _, body = self.fetch("/dayweave-source.zip", method=method, base=base)
                    self.assertEqual(status, 404)
                    self.assertNotIn(marker, body)

    def test_missing_assets_and_path_traversal_cannot_masquerade_as_public_resources(self):
        status, _, body = self.fetch("/missing-acceptance-module.mjs")
        self.assertEqual(status, 404, "A missing module must not silently receive the homepage")
        self.assertNotIn(b"<title>Dayweave", body)
        if os.environ.get("DAYWEAVE_TEST_BASE"):
            # A remote preview has no local evidence directory to use as an oracle.
            return
        marker = b"dayweave-acceptance-outside-public-root"
        with tempfile.NamedTemporaryFile(dir=TEST_TMPDIR, prefix="dayweave-http-boundary-", suffix=".txt", delete=False) as handle:
            handle.write(marker)
            sentinel = Path(handle.name)
        try:
            relative = os.path.relpath(sentinel, SOURCE).replace(os.sep, "/")
            for path in [
                "/" + relative.replace("..", "%2e%2e"),
                "/" + relative.replace("/", "%2f"),
            ]:
                status, _, body = self.fetch(path)
                self.assertIn(status, (400, 403, 404), path)
                self.assertNotIn(marker, body)
        finally:
            sentinel.unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
