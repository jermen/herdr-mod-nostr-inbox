"""Build both packages and install them the way a person would, in a throwaway home."""
import importlib.util
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT/f'{name}.py')
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


build, installer = module('build'), module('install')
NAME, VERSION = build.NAME, build.version()
LAYOUT = {'id': 'root', 'type': 'row', 'children': [{'id': 'sidebar', 'type': 'column', 'children': [
    {'type': 'block', 'id': 'spaces', 'content': {'mod': 'spaces'}},
    {'type': 'block', 'id': 'agents', 'content': {'mod': 'agents-with-usage'}}]}]}


class Packages(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='package tests ')
        self.addCleanup(tmp.cleanup)
        self.tmp, self.home = Path(tmp.name), Path(tmp.name)/'home'
        self.app = self.home/'.config/herdr-app'
        # A herdr-app that shows the layout "mine" and passes every check.
        self.asked = self.tmp/'asked'
        fake = self.tmp/'herdr-app'
        fake.write_text(f'#!/bin/sh\necho "$1" >> {shlex.quote(str(self.asked))}\n'
                        '[ "$1" = status ] && echo \'{"layout": "mine"}\'\nexit 0\n')
        fake.chmod(0o755)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith(('XDG_', 'HERDR_', 'HC_'))}
        self.env.update(HOME=str(self.home), HERDR_APP_BIN=str(fake))

    def run_(self, *command):
        return subprocess.run([str(c) for c in command], env=self.env, capture_output=True, text=True)

    def herdr(self):
        """Herdr's home as it is after its first start, on a personal layout."""
        (self.app/'mods').mkdir(parents=True)
        (self.app/'layouts').mkdir()
        (self.app/'layouts/mine.json').write_text(json.dumps(LAYOUT))

    def mod(self):
        return {p.name: p.read_bytes() for p in (self.app/'mods/nostr-inbox').iterdir()}

    def test_the_payload_is_the_mod_the_installer_copies(self):
        self.assertEqual(sorted(build.MOD), sorted(installer.shipped_files()))
        self.assertEqual([name for name in build.PAYLOAD if not (ROOT/name).is_file()], [])
        self.assertIn(str(installer.FIXTURE.relative_to(ROOT)), build.PAYLOAD)

    def test_pyz_installs_and_upgrades_for_one_user(self):
        pyz, copy = build.build_pyz(self.tmp), self.home/'.local/share'/NAME
        for flag in ('--version', '--help'):
            self.assertIn(f'{NAME} {VERSION}' if flag == '--version' else 'without root', self.run_(sys.executable, pyz, flag).stdout)
        self.assertFalse(self.home.exists())  # asking is not installing
        first = self.run_(sys.executable, pyz)
        self.assertEqual((first.returncode, first.stdout.splitlines()[0]), (0, f'{NAME} {VERSION} is in {copy}'))
        self.assertIn('Nothing of this mod is installed', first.stdout)
        self.assertEqual(sorted(str(p.relative_to(copy)) for p in copy.rglob('*') if p.is_file()),
                         sorted(build.PAYLOAD + ['.release.json']))
        self.assertFalse(self.app.exists())

        self.herdr()
        done = self.run_(sys.executable, pyz, 'install', '--machine', 'gw')
        self.assertEqual((done.returncode, done.stderr), (0, ''))
        self.assertEqual(self.mod(), installer.shipped_files())
        block = json.loads((self.app/'layouts/mine.json').read_text())['children'][0]['children'][2]
        self.assertEqual(block['content'], {'mod': 'nostr-inbox', 'props': {'machine': 'gw'}})
        self.assertEqual(self.asked.read_text().split(), ['status', 'check', 'check'])

        # The next release, run with no action: the installed mod is brought up to it.
        (self.app/'mods/nostr-inbox/list.js').write_text('// an earlier release')
        layout = (self.app/'layouts/mine.json').read_bytes()
        again = self.run_(sys.executable, pyz)
        self.assertIn(f'Messages mod: updated ({self.app/"mods/nostr-inbox"})', again.stdout)
        self.assertEqual(self.mod(), installer.shipped_files())
        self.assertEqual(len(list(self.app.glob('nostr-inbox.before-*.bak'))), 1)
        self.assertEqual((self.app/'layouts/mine.json').read_bytes(), layout)
        self.assertIn('Messages mod: current', self.run_(sys.executable, pyz).stdout)

    def test_pyz_mirrors_only_its_own_files(self):
        pyz, copy = build.build_pyz(self.tmp), self.home/'.local/share'/NAME
        self.run_(sys.executable, pyz)
        # A file the next release dropped goes, the person's own file stays, a damaged one is restored.
        receipt = copy/'.release.json'
        receipt.write_text(json.dumps({'files': json.loads(receipt.read_text())['files'] + ['mods/dropped.js', '../outside']}))
        for name in ('mods/dropped.js', 'notes.txt', 'install.py'):
            (copy/name).write_text('x')
        (self.home/'.local/share/outside').write_text('x')
        self.assertEqual(self.run_(sys.executable, pyz).returncode, 0)
        self.assertEqual([(copy/n).exists() for n in ('mods/dropped.js', 'notes.txt')], [False, True])
        self.assertTrue((self.home/'.local/share/outside').exists())
        self.assertEqual((copy/'install.py').read_bytes(), (ROOT/'install.py').read_bytes())
        self.assertTrue(os.access(copy/'install.py', os.X_OK))
        (copy/'.git').mkdir()
        refused = self.run_(sys.executable, pyz)
        self.assertEqual((refused.returncode, 'source checkout' in refused.stderr), (1, True))

    @unittest.skipUnless(shutil.which('dpkg-deb'), 'needs dpkg-deb')
    def test_deb_puts_the_installer_on_the_path_and_touches_no_home(self):
        deb = build.build_deb(self.tmp, 'Example Person <person@example.invalid>')
        fields = self.run_('dpkg-deb', '-f', deb, 'Package', 'Version', 'Architecture', 'Depends').stdout
        self.assertEqual(fields.split('\n')[:4], [f'Package: {NAME}', f'Version: {VERSION}-1', 'Architecture: all',
                                                  'Depends: python3 (>= 3.9)'])
        listing = self.run_('dpkg-deb', '-c', deb).stdout
        self.assertNotIn('home', listing)
        self.assertTrue(all(' root/root ' in line for line in listing.splitlines()))
        self.assertEqual(self.run_('dpkg-deb', '-x', deb, self.tmp/'root').returncode, 0)
        share, command = self.tmp/'root/usr/share'/NAME, self.tmp/'root/usr/bin/herdr-nostr-inbox'
        self.assertEqual(sorted(str(p.relative_to(share)) for p in share.rglob('*') if p.is_file()), sorted(build.PAYLOAD))
        self.assertEqual(self.run_(command, '--version').stdout, f'{NAME} {VERSION}\n')
        self.assertIn('Nothing of this mod is installed', self.run_(command, 'upgrade').stdout)
        self.assertFalse(self.home.exists())
        # Each user installs for themselves, from the package's files.
        self.herdr()
        self.assertEqual(self.run_(command, 'install').returncode, 0)
        self.assertEqual(self.mod(), installer.shipped_files())
        self.assertFalse((self.home/'.local').exists())
