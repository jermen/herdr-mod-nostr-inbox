#!/usr/bin/env python3
"""Put the Nostr Messages block below Agents in a personal Herdr layout.

Run it on the UI computer (where herdr-app runs). `install` copies the mod, has
herdr-app check it, and only then edits the layout, keeping the previous
layout beside it. `upgrade` replaces the mod that is already there, checked the
same way, and leaves the layout alone. Nothing switches layouts or restarts anything.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parent
PROJECT = 'herdr-mod-nostr-inbox'
MOD = 'nostr-inbox'
SOURCE = ROOT/'mods'/MOD
FIXTURE = ROOT/'tests/fixture/main.js'
BUILTIN = {'main', 'terminals', 'win98'}
# The shipped Agents mod, and the one herdr-mod-status-indicator puts in its slot.
AGENTS = {'agents', 'agents-with-usage'}
# Written into a mod folder by the app itself.
GENERATED = {'gpui-kit.d.ts', 'herdr.d.ts', 'jsconfig.json'}
BLOCK = {'type': 'block', 'size': {'px': 220}, 'min': 90}


def mod_of(node):
    return (node.get('content') or {}).get('mod') if node.get('type') == 'block' else None


def walk(node, parent=None):
    yield node, parent
    for child in node.get('children') or []:
        if isinstance(child, dict):
            yield from walk(child, node)


def place_block(layout, machine=None):
    """Adds the block right below Agents, once. Returns True if the tree changed."""
    before = json.dumps(layout, sort_keys=True)
    ours = [n for n, _ in walk(layout) if mod_of(n) == MOD]
    if len(ours) > 1:
        raise ValueError(f'The layout has {len(ours)} Messages blocks. Remove the extra ones first. Layout unchanged.')
    if ours:
        block = ours[0]
    else:
        slots = [(n, p) for n, p in walk(layout) if mod_of(n) in AGENTS or (mod_of(n) and n.get('id') == 'agents')]
        if len(slots) != 1:
            raise ValueError(f'Expected one Agents block, found {len(slots)}. Layout unchanged.')
        agents, parent = slots[0]
        if parent is None or parent.get('type') != 'column':
            raise ValueError('The Agents block is not in a column, so nothing can go below it. Layout unchanged.')
        taken = {n.get('id') for n, _ in walk(layout)}
        name = next(n for n in [MOD] + [f'{MOD}-{i}' for i in range(2, 100)] if n not in taken)
        block = {'id': name, **json.loads(json.dumps(BLOCK)), 'content': {'mod': MOD}}
        children = parent['children']
        children.insert(next(i for i, c in enumerate(children) if c is agents) + 1, block)
    if machine is not None:
        block['content'].setdefault('props', {})['machine'] = machine
    return json.dumps(layout, sort_keys=True) != before


def remove_block(layout):
    """Takes every Messages block out. Returns True if the tree changed."""
    found = False
    for node, _ in list(walk(layout)):
        children = node.get('children')
        if not children:
            continue
        kept = [c for c in children if not (isinstance(c, dict) and mod_of(c) == MOD)]
        found = found or len(kept) != len(children)
        node['children'] = kept
    return found


def shipped_files():
    return {p.name: p.read_bytes() for p in sorted(SOURCE.iterdir())
            if p.is_file() and p.name not in GENERATED and not p.name.startswith('.')}


def write(path, data, scratch):
    """Replaces a file in one step. The temporary file is made in scratch, outside the watched mods."""
    with tempfile.NamedTemporaryFile(dir=scratch, delete=False) as f:
        try:
            f.write(data)
            f.close()
            os.chmod(f.name, 0o644)
            os.replace(f.name, path)
        finally:
            Path(f.name).unlink(missing_ok=True)


def install_files(app):
    """Copies the mod into the app home. Returns (changed, undo)."""
    mods = app/'mods'
    if not mods.is_dir():
        raise ValueError(f'{mods} not found. Run this on the UI computer, after Herdr has started once.')
    dest = mods/MOD
    if dest.is_symlink():
        raise ValueError(f'{dest} is a symlink; not replacing it.')
    files = shipped_files()
    existed = dest.exists()
    current = {p.name: p.read_bytes() for p in dest.iterdir()
               if p.is_file() and p.name not in GENERATED} if existed else {}
    if current == files:
        return False, lambda: None
    backup = None
    if existed:
        backup = app/f'{MOD}.before-{time.time_ns()}.bak'
        shutil.copytree(dest, backup)
        print(f'Previous mod files: {backup}')
    else:
        dest.mkdir()
    for name, data in files.items():
        if current.get(name) != data:
            write(dest/name, data, app)
    for name in current.keys() - files.keys():
        (dest/name).unlink()

    def undo():
        if backup is None:
            shutil.rmtree(dest)
            return
        for path in dest.iterdir():
            if path.is_file() and path.name not in GENERATED:
                path.unlink()
        for name, data in current.items():
            write(dest/name, data, app)
    return True, undo


def check(checker, folder):
    done = subprocess.run([checker, 'check', str(folder)], capture_output=True, text=True, encoding='utf-8', errors='replace')
    if done.returncode:
        raise ValueError(f'herdr-app check failed for {folder}:\n{(done.stdout + done.stderr).strip()}')


def check_mod(app, checker):
    """The mod as installed, then populated rows and a message dialog (see tests/fixture)."""
    check(checker, app/'mods'/MOD)
    # Beside mods/, so a failed check never registers a second mod.
    with tempfile.TemporaryDirectory(dir=app) as tmp:
        fixture = Path(tmp)/f'{MOD}-fixture'
        fixture.mkdir()
        for name, data in shipped_files().items():
            (fixture/name).write_bytes(data)
        (fixture/'main.js').write_bytes(FIXTURE.read_bytes())
        check(checker, fixture)


def edit_layout(app, name, change):
    """Works out change(layout) for a personal layout file without writing it.

    Returns save(), which writes the layout and returns the path of the previous
    one, or None if the change leaves the layout as it is.
    """
    if not name or Path(name).name != name or name in BUILTIN:
        raise ValueError('Use a personal layout: Herdr replaces its own layouts on every start. '
                         'Clone the shown one first:\n'
                         '  herdr-app do layout.clone \'{"name":"main","as":"my-layout"}\'\nthen run this again.')
    path = app/'layouts'/f'{name}.json'
    if path.is_symlink():
        raise ValueError(f'Not overwriting symlink {path}')
    if not path.is_file():
        raise ValueError(f'No layout {path}')
    before = path.read_bytes()
    layout = json.loads(before)
    if not change(layout):
        return None

    def save():
        if path.read_bytes() != before:
            raise ValueError('The layout changed meanwhile. Run this again to use the newer version.')
        backup = path.with_suffix(f'.before-{MOD}-{time.time_ns()}.bak')
        with backup.open('xb') as f:
            f.write(before)
        shutil.copymode(path, backup)
        with tempfile.NamedTemporaryFile('w', encoding='utf-8', newline='\n', dir=path.parent, delete=False) as f:
            try:
                json.dump(layout, f, ensure_ascii=False, indent=2)
                f.write('\n')
                f.close()
                shutil.copymode(path, f.name)
                os.replace(f.name, path)
            finally:
                Path(f.name).unlink(missing_ok=True)
        return backup
    return save


def shown_layout(checker):
    try:
        return json.loads(subprocess.check_output([checker, 'status']))['layout']
    except (subprocess.CalledProcessError, ValueError, KeyError, TypeError) as exc:
        raise ValueError(f'Cannot ask the running Herdr window for its layout ({exc}). '
                         'Open Herdr, or name the layout with --layout.') from exc


def upgrade(app, checker, no_check=False):
    """Brings the mod this user already has here to this release. Installs nothing new."""
    dest = app/'mods'/MOD
    if not dest.is_dir():
        return ('Nothing of this mod is installed for this user here. On the UI computer, with Herdr open '
                'on a personal layout, run the install action.')
    if not checker and not no_check:
        raise ValueError('herdr-app is not in PATH; it checks the mod before the installed one is replaced. '
                         'Set HERDR_APP_BIN, or pass --no-check.')
    changed, undo = install_files(app)
    if changed and not no_check:
        try:
            check_mod(app, checker)
        except (ValueError, OSError):
            undo()
            raise
    return f'Messages mod: {"updated" if changed else "current"} ({dest})'


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument('--version', action='version', version=f'{PROJECT} {(ROOT/"VERSION").read_text(encoding="utf-8").strip()}')
    actions = p.add_subparsers(dest='action', required=True)
    layout = {'help': 'personal layout to edit (default: the one the running window shows)'}
    a = actions.add_parser('install', help='Copy the mod and put its block below Agents in a personal layout')
    a.add_argument('--layout', **layout)
    a.add_argument('--machine', help='machine from `hc machine ls` whose nostr-agent to use; "" for this computer '
                                     '(default: this computer, else the first connected machine that has it)')
    a.add_argument('--no-check', action='store_true', help='skip herdr-app check (needs --layout)')
    a = actions.add_parser('upgrade', help='Update the mod this user already has here to this release; the layout stays')
    a.add_argument('--no-check', action='store_true', help='skip herdr-app check')
    a = actions.add_parser('uninstall', help='Take the block out of the layout and set the mod folder aside')
    a.add_argument('--layout', **layout)
    args = p.parse_args(argv)

    app = Path(os.getenv('HERDR_APP_HOME') or Path.home()/'.config/herdr-app')
    checker = os.getenv('HERDR_APP_BIN') or shutil.which('herdr-app')
    if args.action == 'upgrade':
        print(upgrade(app, checker, args.no_check))
        return
    uninstall = args.action == 'uninstall'
    if not checker and not (args.layout and (uninstall or args.no_check)):
        raise ValueError('herdr-app is not in PATH. Run this on the UI computer, set HERDR_APP_BIN, '
                         'or pass --layout NAME' + ('.' if uninstall else ' --no-check.'))
    name = args.layout or shown_layout(checker)

    if uninstall:
        save = edit_layout(app, name, remove_block)
        if save:
            print(f'Removed the Messages block from {name}. Previous layout: {save()}')
        else:
            print(f'No Messages block in {name}.')
        dest = app/'mods'/MOD
        if dest.is_dir() and not dest.is_symlink():
            aside = app/f'{MOD}.removed-{time.time_ns()}.bak'
            dest.rename(aside)
            print(f'Mod folder set aside: {aside}')
        return

    # Work out the layout edit first: an unsuitable layout must not leave files behind.
    save = edit_layout(app, name, lambda layout: place_block(layout, args.machine))
    changed, undo = install_files(app)
    if not args.no_check:
        try:
            check_mod(app, checker)
        except (ValueError, OSError):
            undo()
            raise
    print(f'Mod files {"installed" if changed else "already current"}: {app/"mods"/MOD}')
    if save:
        print(f'Layout {name} updated: Messages is below Agents. Previous layout: {save()}')
    else:
        print(f'Layout {name} already has Messages below Agents.')
    print('Drag the edge between Agents and Messages to resize it. If the block stays empty: herdr-app status')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
