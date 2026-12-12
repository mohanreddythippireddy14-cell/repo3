"""Public source archive regressions; all generated files are temporary."""
from contextlib import contextmanager
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

SOURCE = Path(__file__).resolve().parents[1]
TEST_TMPDIR = os.environ.get("DAYWEAVE_TEST_TMPDIR")
PRIVATE_MARKER = b"DO-NOT-PUBLISH-PRIVATE-FIXTURE"


@contextmanager
def archive_fixture():
    with tempfile.TemporaryDirectory(prefix="dayweave-package-", dir=TEST_TMPDIR) as temporary:
        root = Path(temporary) / "project"
        root.mkdir()
        (root / "package_source.py").write_bytes((SOURCE / "package_source.py").read_bytes())
        files = {
            ".gitignore": b"dist/\n.env*\n",
            "README.md": b"Public README with docs/screenshots/example.jpg",
            "PROJECT-BRIEF.md": b"Sanitized public product brief",
            "LICENSE": b"MIT fixture",
            "index.html": b"<!doctype html><title>Dayweave</title>",
            "api/mcp.mjs": b"export default function() {}",
            "docs/agent-contract.md": b"Public contract",
            "tests/public.test.mjs": b"export {};",
            "tests/package_test.py": b"# Public regression tests",
            "docs/screenshots/example.jpg": b"\xff\xd8\xffpublic-jpeg-fixture\xff\xd9",
            "docs/screenshots/example.jpeg": b"\xff\xd8\xffpublic-jpeg-fixture\xff\xd9",
            "docs/screenshots/example.png": b"\x89PNG\r\n\x1a\npublic-png-fixture",
        }
        for name, content in files.items():
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content)
        yield root, files, Path(temporary)


def package(root):
    result = subprocess.run([sys.executable, str(root / "package_source.py")], cwd=root,
                            capture_output=True, text=True, check=True)
    path = root / "dist" / "dayweave-source.zip"
    with ZipFile(path) as archive:
        return path.read_bytes(), {name: archive.read(name) for name in archive.namelist()}, result.stdout


class DayweaveArchiveAcceptance(unittest.TestCase):
    def test_archive_contains_public_source_screenshots_gitignore_and_sanitized_brief(self):
        with archive_fixture() as (root, files, _):
            _, contents, _ = package(root)
            expected = {"dayweave/" + name for name in files} | {"dayweave/package_source.py"}
            self.assertEqual(set(contents), expected)
            for name, content in files.items():
                self.assertEqual(contents["dayweave/" + name], content)

    def test_internal_generated_environment_and_symlinked_files_are_excluded(self):
        with archive_fixture() as (root, _, parent):
            private_paths = [
                ".openai/hosting.json", ".vercel/project.json", ".env.local.json",
                "credentials.json", "private-notes.md", "dist/old-source.py",
                "node_modules/package/index.js", "tests/__pycache__/cache.py",
                "tests/.pytest_cache/README.md", "docs/.private/notes.md",
                "docs/coverage/report.md", "temporary/generated.md",
            ]
            for name in private_paths:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(PRIVATE_MARKER)
            private_file = parent / "private.py"
            private_file.write_bytes(PRIVATE_MARKER)
            (root / "tests" / "linked.py").symlink_to(private_file)
            private_directory = parent / "private-docs"
            private_directory.mkdir()
            (private_directory / "notes.md").write_bytes(PRIVATE_MARKER)
            (root / "docs" / "linked").symlink_to(private_directory, target_is_directory=True)
            _, contents, _ = package(root)
            for name in private_paths + ["tests/linked.py", "docs/linked/notes.md"]:
                self.assertNotIn("dayweave/" + name, contents)
            self.assertFalse(any(PRIVATE_MARKER in data for data in contents.values()))

    def test_identical_source_produces_identical_archive_bytes(self):
        with archive_fixture() as (root, _, _):
            first, _, _ = package(root)
            os.utime(root / "README.md", (1700000000, 1700000000))
            second, _, _ = package(root)
            self.assertEqual(first, second)


if __name__ == "__main__":
    unittest.main(verbosity=2)
