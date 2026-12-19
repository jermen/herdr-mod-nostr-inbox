#!/usr/bin/env python3
"""Build this release's packages into dist/: a self-installing .pyz and a .deb."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipapp

ROOT = Path(__file__).resolve().parent
NAME = 'herdr-mod-nostr-inbox'
MOD = ['agent.js', 'check.svg', 'dialog.js', 'filter.js', 'filter.svg', 'inbox.js', 'list.js', 'mail-open.svg', 'mail.svg',
       'main.js', 'mod.json', 'read-all.svg', 'refresh.svg', 'send.svg', 'store.js']
# Exactly what a machine needs. The installer has herdr-app draw tests/fixture before it
# replaces anything; the other tests, the build tools and editor typings stay in the source.
PAYLOAD = ['CHANGELOG.md', 'README.md', 'VERSION', 'install.py', 'tests/fixture/main.js',
           *(f'mods/nostr-inbox/{name}' for name in MOD)]
PROGRAMS = ('install.py',)


def version():
    return (ROOT/'VERSION').read_text(encoding='utf-8').strip()


def stage(tree):
    """The payload with the modes it should have wherever it lands, whatever this checkout's are."""
    for name in PAYLOAD:
        (tree/name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT/name, tree/name)
        (tree/name).chmod(0o755 if name in PROGRAMS else 0o644)
    for folder in [tree, *(p for p in tree.rglob('*') if p.is_dir())]:
        folder.chmod(0o755)


def build_pyz(dist):
    out = dist/f'{NAME}-{version()}.pyz'
    with tempfile.TemporaryDirectory() as tmp:
        tree = Path(tmp)/NAME
        stage(tree)
        shutil.copyfile(ROOT/'packaging/unpack.py', tree/'__main__.py')
        zipapp.create_archive(tree, out, interpreter='/usr/bin/env python3', compressed=True)
    return out


def maintainer():
    """Whoever builds it: the Debian variables, or else the Git identity. Not kept in the source."""
    def git(key):
        return subprocess.run(['git', 'config', '--get', 'user.' + key], capture_output=True, text=True, encoding='utf-8', errors='replace').stdout.strip()
    name, email = os.getenv('DEBFULLNAME') or git('name'), os.getenv('DEBEMAIL') or git('email')
    if not name or not email:
        raise ValueError('Set DEBFULLNAME and DEBEMAIL (or a Git user.name and user.email) for the .deb')
    return f'{name} <{email}>'


def build_deb(dist, maintainer):
    out = dist/f'{NAME}_{version()}-1_all.deb'
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)/NAME
        stage(root/'usr/share'/NAME)
        (root/'usr/bin').mkdir()
        # The installer finds its release through the link, so /usr/bin needs no copy.
        (root/'usr/bin/herdr-nostr-inbox').symlink_to(f'../share/{NAME}/install.py')
        (root/'DEBIAN').mkdir()
        (root/'DEBIAN/control').write_text(f'''Package: {NAME}
Version: {version()}-1
Section: utils
Priority: optional
Architecture: all
Depends: python3 (>= 3.9)
Maintainer: {maintainer}
Description: Nostr messages in the Herdr App sidebar
 herdr-nostr-inbox puts a Messages block below Agents in one user's Herdr
 App layout on the UI computer, and upgrades it. The block shows what
 nostr-agent reads from the relays. Installing the package changes no
 user's settings.
''', encoding='utf-8')
        for folder in [root, *(p for p in root.rglob('*') if p.is_dir() and not p.is_symlink())]:
            folder.chmod(0o755)
        # xz: read by every dpkg, unlike Ubuntu's default zstd.
        subprocess.run(['dpkg-deb', '--root-owner-group', '-Zxz', '--build', str(root), str(out)],
                       check=True, stdout=subprocess.DEVNULL)
    return out


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--dist', type=Path, default=ROOT/'dist')
    args = p.parse_args()
    args.dist.mkdir(exist_ok=True)
    try:
        print(build_pyz(args.dist))
        if shutil.which('dpkg-deb'):
            print(build_deb(args.dist, maintainer()))
        else:
            print('No dpkg-deb here: the .deb was not built.', file=sys.stderr)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
