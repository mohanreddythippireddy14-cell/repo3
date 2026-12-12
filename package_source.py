"""Build a reproducible source archive from the public project inventory."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / 'dist' / 'dayweave-source.zip'
ROOT_FILES = {
    '.gitignore', 'LICENSE', 'README.md', 'PROJECT-BRIEF.md', 'package.json',
    'vercel.json', 'index.html', 'about.html', 'style.css', 'app.mjs',
    'planner.mjs', 'data.mjs', 'workspace.mjs', 'agent-runtime.mjs',
    'agent-manifest.json', 'dayweave.network.json',
    'dayweave-portable.network.json', 'links.json', 'favicon.svg',
    'build.mjs', 'package_source.py', 'serve.py', 'qa-responsive.html',
    'qa-responsive.css',
}
EXCLUDED = {'dist', '__pycache__', 'node_modules', 'coverage', 'htmlcov', 'build', 'venv'}


def is_public_source(path):
    relative = path.relative_to(ROOT)
    parts = relative.parts
    if not path.is_file() or any((ROOT.joinpath(*parts[:i])).is_symlink() for i in range(1, len(parts) + 1)):
        return False
    if len(parts) == 1:
        return relative.name in ROOT_FILES
    # Dot directories/files include managed hosting metadata, local env files
    # and tool caches. Only the explicitly listed root .gitignore is public.
    if any(part.startswith('.') or part in EXCLUDED for part in parts):
        return False
    suffix = path.suffix.lower()
    if parts[0] == 'api':
        return suffix in {'.mjs', '.js'}
    if parts[0] == 'tests':
        return suffix in {'.mjs', '.js', '.py'}
    if parts[0] == 'docs':
        return suffix == '.md' or (parts[:2] == ('docs', 'screenshots') and suffix in {'.jpg', '.jpeg', '.png'})
    return False

def package_source():
    files = [path for path in sorted(ROOT.rglob('*')) if is_public_source(path)]
    if len(files) > 200 or sum(p.stat().st_size for p in files) > 4 * 1024 * 1024:
        raise RuntimeError('Source inventory exceeded the expected project size; review before packaging.')
    OUTPUT.parent.mkdir(exist_ok=True)
    with ZipFile(OUTPUT, 'w', compression=ZIP_DEFLATED) as archive:
        for file in files:
            entry = ZipInfo('dayweave/' + file.relative_to(ROOT).as_posix(), date_time=(2026, 12, 12, 0, 0, 0))
            entry.compress_type = ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, file.read_bytes())
    print(f'Packaged {len(files)} source files into {OUTPUT.name}.')

if __name__ == '__main__':
    package_source()
