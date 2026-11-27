"""Scoped online-table release. Back up live WAL data, probe a clone, then activate.

Run as the existing deploy user. No production table rows are changed by this script.
The model/ERP service and its environment files are outside this release's scope.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

stage = Path(sys.argv[1])
mode = sys.argv[2]
if stage.parent != Path('/home/deploy') or stage.resolve() != stage or not re.fullmatch(r'productC-table-upload-[a-f0-9-]{36}', stage.name):
    raise SystemExit('Invalid staging directory')
if mode not in ('prepare', 'activate', 'site'):
    raise SystemExit('Invalid release phase')
root = Path('/home/wsf/productC')
service_file = root / 'online-table/server.mjs'
database = root / 'online-table/data/online-tables.sqlite'
site_file = root / 'site/maishou/index.html'
table_site = site_file.parent / 'table'
web_targets = {
    'table.js': table_site / 'table.js',
    'table.css': table_site / 'table.css',
    'table-index.html': table_site / 'index.html',
    'index.html': site_file,
}
feed_file = root / 'updates/latest.yml'
download_file = root / 'index.html'
unit = 'maishou-online-table.service'
manifest = json.loads((stage / 'service-manifest.json').read_text())
version = manifest['version']
if not re.fullmatch(r'\d+\.\d+\.\d+-v\d+', version):
    raise SystemExit('Invalid version')
digest = lambda file: hashlib.sha256(file.read_bytes()).hexdigest()
for name in ('server.mjs', 'probe-release.mjs', *web_targets):
    file = stage / name
    if file.is_symlink() or digest(file) != manifest['files'][name]:
        raise SystemExit('Staged file mismatch: ' + name)
for file in (service_file, database, feed_file, download_file, *web_targets.values()):
    if file.resolve() != file or not file.is_file():
        raise SystemExit('Unsafe or missing production path: ' + str(file))
state_file = stage / 'release-state.json'

def write_json(file, value):
    file.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding='utf-8')
    file.chmod(0o600)

def stats():
    with sqlite3.connect(f'file:{database}?mode=ro', uri=True) as conn:
        return {name: conn.execute('SELECT COUNT(*) FROM ' + name).fetchone()[0] for name in ('tables', 'rows', 'table_history')}

def verify_live_data(saved_database):
    with sqlite3.connect(f'file:{database}?mode=ro', uri=True) as conn:
        conn.execute('ATTACH DATABASE ? AS prior', (f'file:{saved_database}?mode=ro',))
        conn.execute('BEGIN')
        if conn.execute('PRAGMA main.integrity_check').fetchone()[0] != 'ok':
            raise RuntimeError('Live database integrity check failed')
        # Normal claims and progress updates continue to add history during a release.
        for name, key in (('tables', 'id'), ('rows', 'id'), ('table_history', 'id'), ('events', 'seq')):
            missing = conn.execute(
                f'SELECT {key} FROM prior.{name} EXCEPT SELECT {key} FROM main.{name}'
            ).fetchone()
            if missing:
                raise RuntimeError(f'Production {name} lost an existing record')
        return {name: conn.execute(f'SELECT COUNT(*) FROM main.{name}').fetchone()[0]
                for name in ('tables', 'rows', 'table_history')}

def atomic_copy(source, target):
    temp = target.with_name(target.name + '.release-new')
    if temp.exists() or temp.is_symlink():
        raise RuntimeError('Temporary release file already exists')
    with temp.open('xb') as output, source.open('rb') as incoming:
        shutil.copyfileobj(incoming, output)
        output.flush()
        os.fsync(output.fileno())
    temp.chmod(0o644)
    os.replace(temp, target)

def request_status(route):
    try:
        with urllib.request.urlopen('http://127.0.0.1:43900' + route, timeout=5) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return error.code

if mode == 'prepare':
    if state_file.exists():
        raise SystemExit('Release already prepared')
    subprocess.run(['node', '--check', str(stage / 'server.mjs')], check=True)
    backup = Path('/home/deploy/productC-release-backups') / (version + '-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    backup.mkdir(parents=True, mode=0o700, exist_ok=False)
    backup.parent.chmod(0o700)
    web_backups = {name: 'web-before-' + name for name in web_targets}
    files = [(service_file, 'server-before.mjs'), (feed_file, 'latest-before.yml'), (download_file, 'downloads-before.html')]
    files.extend((target, web_backups[name]) for name, target in web_targets.items())
    for source, name in files:
        shutil.copy2(source, backup / name)
        (backup / name).chmod(0o600)
    db_backup = backup / 'online-tables.sqlite'
    with sqlite3.connect(database) as live, sqlite3.connect(db_backup) as saved:
        live.backup(saved)
        if saved.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise RuntimeError('Database backup failed integrity check')
    db_backup.chmod(0o600)
    probe = subprocess.run(['node', str(stage / 'probe-release.mjs'), str(db_backup), str(stage / 'migration-clone')], check=True, capture_output=True, text=True)
    result = json.loads(probe.stdout.strip().splitlines()[-1])
    state = {'version': version, 'backup': str(backup), 'databaseBefore': stats(), 'previousServerSha256': digest(service_file),
             'previousWebSha256': {name: digest(backup / saved) for name, saved in web_backups.items()}, 'probe': result}
    write_json(state_file, state)
    print(json.dumps(state))
else:
    state = json.loads(state_file.read_text())
    backup = Path(state['backup'])
    if backup.resolve() != backup or backup.parent != Path('/home/deploy/productC-release-backups'):
        raise SystemExit('Unsafe backup path')
    if mode == 'activate':
        if digest(service_file) != state['previousServerSha256']:
            raise SystemExit('Production source changed since backup; stop and inspect')
        atomic_copy(stage / 'server.mjs', service_file)
        try:
            subprocess.run(['sudo', '-n', 'systemctl', 'restart', unit], check=True)
            for _ in range(10):
                try:
                    if request_status('/health') == 200:
                        break
                except OSError:
                    pass
                time.sleep(0.5)
            else:
                raise RuntimeError('Updated service is not healthy')
            if request_status('/api/tables') != 401:
                raise RuntimeError('Unauthenticated table access was not rejected')
            counts = verify_live_data(backup / 'online-tables.sqlite')
        except Exception:
            atomic_copy(backup / 'server-before.mjs', service_file)
            subprocess.run(['sudo', '-n', 'systemctl', 'restart', unit], check=True)
            raise
        state.update({'active': True, 'serverSha256': digest(service_file), 'health': 200, 'unauthenticatedTables': 401,
                      'databaseAfter': counts, 'databaseIntegrity': 'ok', 'priorRecordIdsPreserved': True})
    else:
        if not state.get('active') or f'releaseName: {version}' not in feed_file.read_text():
            raise SystemExit('Publish matching update artifacts before changing the guide')
        for name, target in web_targets.items():
            if digest(target) != state['previousWebSha256'][name]:
                raise SystemExit('Production page changed since backup: ' + name)
        updated = []
        try:
            for name, target in web_targets.items():
                atomic_copy(stage / name, target)
                updated.append(name)
        except Exception:
            for name in reversed(updated):
                atomic_copy(backup / ('web-before-' + name), web_targets[name])
            raise
        state.update({'sitePublished': True, 'webSha256': {name: digest(target) for name, target in web_targets.items()}})
    write_json(state_file, state)
    print(json.dumps(state))
