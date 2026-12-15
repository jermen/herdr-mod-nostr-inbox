import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('install', ROOT/'install.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


def block(mod, id, **more):
    return {'type': 'block', 'id': id, 'content': {'mod': mod}, **more}


def sidebar(agents='agents'):
    """The shipped main layout's shape: Spaces and Agents share a column inside the sidebar."""
    return {'id': 'root', 'type': 'row', 'children': [
        {'id': 'sidebar', 'type': 'column', 'size': {'px': 268}, 'children': [
            block('workspace-chrome', 'brand', size={'px': 46}),
            {'id': 'sidebar-lists', 'type': 'column', 'children': [
                block('spaces', 'spaces', size={'weight': 1}, min=90),
                block(agents, 'agents', size={'weight': 1}, min=90)]},
            block('workspace-chrome', 'sidebar-footer', size={'px': 69})]},
        {'id': 'work', 'type': 'column', 'children': [block('tabs', 'tabs')]}]}


def lists(layout):
    return layout['children'][0]['children'][1]['children']


OURS = {'type': 'block', 'id': 'nostr-inbox', 'size': {'px': 220}, 'min': 90, 'content': {'mod': 'nostr-inbox'}}


class Tree(unittest.TestCase):
    def test_block_goes_right_below_agents_once(self):
        for agents in ('agents', 'agents-with-usage'):
            layout = sidebar(agents)
            untouched = sidebar(agents)
            self.assertTrue(m.place_block(layout))
            self.assertEqual([c['id'] for c in lists(layout)], ['spaces', 'agents', 'nostr-inbox'])
            self.assertEqual(lists(layout)[2], OURS)
            # Nothing else moved or changed.
            del lists(layout)[2]
            self.assertEqual(layout, untouched)
            m.place_block(layout)
            self.assertFalse(m.place_block(layout))
            self.assertEqual(len(lists(layout)), 3)

    def test_stays_below_agents_when_something_follows(self):
        layout = sidebar()
        lists(layout).append(block('files', 'files'))
        m.place_block(layout)
        self.assertEqual([c['id'] for c in lists(layout)], ['spaces', 'agents', 'nostr-inbox', 'files'])

    def test_a_renamed_agents_mod_is_found_by_its_slot(self):
        layout = sidebar('my-agents')
        m.place_block(layout)
        self.assertEqual([c['id'] for c in lists(layout)], ['spaces', 'agents', 'nostr-inbox'])

    def test_machine_is_written_and_updated_without_a_second_block(self):
        layout = sidebar()
        self.assertTrue(m.place_block(layout, 'gateway'))
        self.assertEqual(lists(layout)[2]['content'], {'mod': 'nostr-inbox', 'props': {'machine': 'gateway'}})
        lists(layout)[2]['content']['props']['poll'] = 300
        self.assertTrue(m.place_block(layout, ''))
        self.assertEqual(lists(layout)[2]['content']['props'], {'machine': '', 'poll': 300})
        self.assertFalse(m.place_block(layout))
        self.assertEqual(len(lists(layout)), 3)

    def test_a_taken_id_gets_a_suffix(self):
        layout = sidebar()
        layout['children'][1]['children'].append(block('files', 'nostr-inbox'))
        m.place_block(layout)
        self.assertEqual(lists(layout)[2]['id'], 'nostr-inbox-2')

    def test_unsuitable_layouts_are_refused_unchanged(self):
        none = sidebar()
        del lists(none)[1]
        two = sidebar()
        two['children'][1]['children'].append(block('agents', 'agents-2'))
        in_row = {'id': 'root', 'type': 'row', 'children': [block('agents', 'agents')]}
        alone = block('agents', 'agents')
        doubled = sidebar()
        lists(doubled).extend([dict(OURS), dict(OURS, id='again')])
        for layout in (none, two, in_row, alone, doubled):
            before = json.dumps(layout)
            with self.assertRaises(ValueError):
                m.place_block(layout)
            self.assertEqual(json.dumps(layout), before)

    def test_remove_takes_only_our_blocks(self):
        layout = sidebar()
        self.assertFalse(m.remove_block(layout))
        m.place_block(layout, 'gw')
        self.assertTrue(m.remove_block(layout))
        self.assertEqual(layout, sidebar())


class Files(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.app = Path(tmp.name)
        (self.app/'mods').mkdir()
        (self.app/'layouts').mkdir()
        self.layout = self.app/'layouts/mine.json'
        self.layout.write_text(json.dumps(sidebar('agents-with-usage')))
        self.dest = self.app/'mods/nostr-inbox'

    def run_main(self, *argv, check=None):
        calls = []

        def fake(cmd, **_):
            calls.append([str(c) for c in cmd])
            return (check or (lambda cmd: unittest.mock.Mock(returncode=0, stdout='', stderr='')))(cmd)
        env = {'HERDR_APP_HOME': str(self.app), 'HERDR_APP_BIN': 'herdr-app-test'}
        out = io.StringIO()
        with patch.dict('os.environ', env), patch.object(m.subprocess, 'run', fake), \
                patch.object(m.subprocess, 'check_output', lambda cmd: json.dumps({'layout': 'mine'})), \
                contextlib.redirect_stdout(out):
            m.main(list(argv))
        return calls, out.getvalue()

    def installed(self):
        return {p.name: p.read_bytes() for p in self.dest.iterdir()}

    def test_install_checks_then_edits_the_shown_layout_and_is_repeatable(self):
        calls, out = self.run_main('install')
        self.assertEqual(self.installed(), m.shipped_files())
        self.assertEqual(set(self.installed()), {'main.js', 'list.js', 'dialog.js', 'filter.js', 'inbox.js', 'store.js', 'agent.js',
                                                 'mod.json', 'mail.svg', 'mail-open.svg', 'read-all.svg', 'filter.svg',
                                                 'check.svg', 'refresh.svg', 'send.svg'})
        # The installed mod, then the populated fixture from a folder outside mods/.
        self.assertEqual(calls[0], ['herdr-app-test', 'check', str(self.dest)])
        self.assertEqual(calls[1][:2], ['herdr-app-test', 'check'])
        fixture = Path(calls[1][2])
        self.assertEqual(fixture.parent.parent, self.app)
        self.assertFalse(fixture.exists())
        self.assertEqual(len(calls), 2)
        layout = json.loads(self.layout.read_text())
        self.assertEqual([c['id'] for c in lists(layout)], ['spaces', 'agents', 'nostr-inbox'])
        backups = list(self.app.glob('layouts/*.bak'))
        self.assertEqual([json.loads(b.read_text()) for b in backups], [sidebar('agents-with-usage')])
        self.assertIn('Layout mine updated: Messages is below Agents', out)
        self.assertEqual([p.name for p in self.app.iterdir() if p.name not in ('mods', 'layouts')], [], 'no stray temp files')

        _, out = self.run_main('install')
        self.assertIn('already current', out)
        self.assertIn('already has Messages below Agents', out)
        self.assertEqual(len(list(self.app.glob('layouts/*.bak'))), 1)
        self.assertEqual(len(list(self.app.glob('*.bak'))), 0)

    def test_fixture_is_the_mod_with_a_populated_main(self):
        seen = {}

        def check(cmd):
            folder = Path(cmd[2])
            seen[folder.name] = {p.name: p.read_bytes() for p in folder.iterdir()}
            return unittest.mock.Mock(returncode=0, stdout='', stderr='')
        self.run_main('install', check=check)
        fixture = seen['nostr-inbox-fixture']
        shipped = m.shipped_files()
        self.assertEqual(fixture['main.js'], (ROOT/'tests/fixture/main.js').read_bytes())
        self.assertEqual({k: v for k, v in fixture.items() if k != 'main.js'}, {k: v for k, v in shipped.items() if k != 'main.js'})

    def test_failed_check_removes_a_new_mod_and_leaves_the_layout(self):
        before = self.layout.read_bytes()

        def check(cmd):
            return unittest.mock.Mock(returncode=1, stdout='', stderr='TypeError: not a function')
        with self.assertRaisesRegex(ValueError, 'TypeError: not a function'):
            self.run_main('install', check=check)
        self.assertFalse(self.dest.exists())
        self.assertEqual(self.layout.read_bytes(), before)
        self.assertEqual(list(self.app.glob('layouts/*.bak')), [])

    def test_upgrade_keeps_a_backup_and_a_failed_one_restores_it(self):
        self.dest.mkdir()
        old = {'main.js': b'// old', 'gone.js': b'// removed in this version', 'gpui-kit.d.ts': b'// generated'}
        for name, data in old.items():
            (self.dest/name).write_bytes(data)

        def broken(cmd):
            return unittest.mock.Mock(returncode=1, stdout='boom', stderr='')
        with self.assertRaisesRegex(ValueError, 'boom'):
            self.run_main('install', check=broken)
        self.assertEqual(self.installed(), old)

        self.run_main('install')
        self.assertEqual(self.installed(), {**m.shipped_files(), 'gpui-kit.d.ts': b'// generated'})
        backups = sorted(self.app.glob('nostr-inbox.before-*.bak'))
        self.assertEqual(len(backups), 2)
        self.assertEqual({p.name: p.read_bytes() for p in backups[0].iterdir()}, old)

    def test_shipped_and_unknown_layouts_are_refused_before_any_file_is_copied(self):
        for name in ('main', 'terminals', 'win98', 'missing', '../mine'):
            with self.assertRaises(ValueError):
                self.run_main('install', '--layout', name)
            self.assertFalse(self.dest.exists())
        self.layout.write_text(json.dumps({'id': 'root', 'type': 'row', 'children': []}))
        with self.assertRaisesRegex(ValueError, 'Expected one Agents block'):
            self.run_main('install')
        self.assertFalse(self.dest.exists())

    def test_machine_and_no_check_and_uninstall(self):
        calls, _ = self.run_main('install', '--layout', 'mine', '--machine', 'gateway', '--no-check')
        self.assertEqual(calls, [])
        layout = json.loads(self.layout.read_text())
        self.assertEqual(lists(layout)[2]['content'], {'mod': 'nostr-inbox', 'props': {'machine': 'gateway'}})

        _, out = self.run_main('uninstall')
        self.assertEqual(json.loads(self.layout.read_text()), sidebar('agents-with-usage'))
        self.assertFalse(self.dest.exists())
        self.assertEqual(len(list(self.app.glob('nostr-inbox.removed-*.bak'))), 1)
        self.assertIn('Removed the Messages block', out)
        _, out = self.run_main('uninstall')
        self.assertIn('No Messages block', out)

    def test_needs_herdr_app_or_an_explicit_layout(self):
        with patch.dict('os.environ', {'HERDR_APP_HOME': str(self.app), 'HERDR_APP_BIN': ''}), \
                patch.object(m.shutil, 'which', lambda _: None):
            with self.assertRaisesRegex(ValueError, 'herdr-app is not in PATH'):
                m.main(['install'])
            with self.assertRaisesRegex(ValueError, 'herdr-app is not in PATH'):
                m.main(['install', '--layout', 'mine'])
            with self.assertRaisesRegex(ValueError, 'herdr-app is not in PATH'):
                m.main(['uninstall'])
        self.assertFalse(self.dest.exists())
        for none in ([], ['--layout', 'mine']):  # how it was run before it had actions
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                m.main(none)

    def test_upgrade_replaces_only_a_mod_that_is_there_and_leaves_the_layout(self):
        before = self.layout.read_bytes()
        calls, out = self.run_main('upgrade')
        self.assertIn('Nothing of this mod is installed', out)
        self.assertEqual((calls, self.dest.exists()), ([], False))

        self.dest.mkdir()
        old = {'main.js': b'// 1.0', 'gone.js': b'// dropped since', 'herdr.d.ts': b'// the app wrote this'}
        for name, data in old.items():
            (self.dest/name).write_bytes(data)
        calls, out = self.run_main('upgrade')
        self.assertIn(f'Messages mod: updated ({self.dest})', out)
        self.assertEqual(self.installed(), {**m.shipped_files(), 'herdr.d.ts': old['herdr.d.ts']})
        # Checked like an install: the mod in place, then the populated fixture.
        self.assertEqual([c[:2] for c in calls], [['herdr-app-test', 'check']]*2)
        self.assertEqual(calls[0][2], str(self.dest))
        backups = list(self.app.glob('nostr-inbox.before-*.bak'))
        self.assertEqual([{p.name: p.read_bytes() for p in b.iterdir()} for b in backups], [old])
        self.assertEqual((self.layout.read_bytes(), list(self.app.glob('layouts/*.bak'))), (before, []))

        calls, out = self.run_main('upgrade')
        self.assertIn('Messages mod: current', out)
        self.assertEqual((calls, len(list(self.app.glob('nostr-inbox.before-*.bak')))), ([], 1))

    def test_upgrade_that_fails_its_check_puts_the_mod_back(self):
        self.dest.mkdir()
        (self.dest/'main.js').write_bytes(b'// 1.0')

        def broken(cmd):
            return unittest.mock.Mock(returncode=1, stdout='', stderr='SyntaxError: nope')
        with self.assertRaisesRegex(ValueError, 'SyntaxError: nope'):
            self.run_main('upgrade', check=broken)
        self.assertEqual(self.installed(), {'main.js': b'// 1.0'})
        with patch.dict('os.environ', {'HERDR_APP_HOME': str(self.app), 'HERDR_APP_BIN': ''}), \
                patch.object(m.shutil, 'which', lambda _: None):
            with self.assertRaisesRegex(ValueError, 'herdr-app is not in PATH'):
                m.main(['upgrade'])
            self.assertEqual(self.installed(), {'main.js': b'// 1.0'})
            with contextlib.redirect_stdout(io.StringIO()):
                m.main(['upgrade', '--no-check'])
        self.assertEqual(self.installed(), m.shipped_files())

    def test_symlinked_mod_and_layout_are_left_alone(self):
        target = self.app/'elsewhere'
        target.mkdir()
        self.dest.symlink_to(target)
        with self.assertRaisesRegex(ValueError, 'symlink'):
            self.run_main('install')
        with self.assertRaisesRegex(ValueError, 'symlink'):
            self.run_main('upgrade')
        self.assertEqual(list(target.iterdir()), [])
        self.assertEqual(json.loads(self.layout.read_text()), sidebar('agents-with-usage'))


if __name__ == '__main__':
    unittest.main()
