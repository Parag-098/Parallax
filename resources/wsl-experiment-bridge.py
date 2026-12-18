"""Unprivileged WSL bridge. Runs inside a per-run delegated systemd user scope."""
import hashlib
import json
import os
import re
import shutil
import signal
import struct
import subprocess
import sys

MAX_HEADER = 1024 * 1024
MAX_FILE = 10 * 1024 * 1024
MAX_TOTAL = 64 * 1024 * 1024
MAX_SCRIPT = 256 * 1024


class StopRequested(BaseException):
    pass


def stop(_signal, _frame):
    raise StopRequested()


def read_exact(count):
    result = bytearray()
    while len(result) < count:
        chunk = sys.stdin.buffer.read(min(65536, count - len(result)))
        if not chunk:
            raise ValueError('truncated input')
        result.extend(chunk)
    return bytes(result)


def valid_path(name):
    return (isinstance(name, str) and 0 < len(name) <= 4096
            and not re.search(r'[\\:\x00-\x1f\x7f]', name)
            and all(part not in ('', '.', '..') for part in name.split('/')))


def main():
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    line = sys.stdin.buffer.readline(MAX_HEADER + 1)
    if not line.endswith(b'\n') or len(line) > MAX_HEADER:
        raise ValueError('header')
    request = json.loads(line)
    nonce = request.get('nonce')
    if not isinstance(nonce, str) or not re.fullmatch('[a-f0-9]{32}', nonce):
        raise ValueError('nonce')
    if os.getuid() == 0 or sys.platform != 'linux':
        raise ValueError('unprivileged Linux required')
    membership = open('/proc/self/cgroup', encoding='ascii').read().strip()
    uid = str(os.getuid())
    prefix = '0::/user.slice/user-' + uid + '.slice/user@' + uid + '.service/'
    if not membership.startswith(prefix) or '\n' in membership:
        raise ValueError('user scope required')
    scope = '/sys/fs/cgroup' + membership[3:]
    if (not scope.endswith('/parallax-' + nonce + '.scope')
            or os.path.realpath(scope) != scope):
        raise ValueError('scope identity')
    supervisor = os.path.join(scope, 'supervisor')
    os.mkdir(supervisor, 0o700)
    with open(os.path.join(supervisor, 'cgroup.procs'), 'w', encoding='ascii') as stream:
        stream.write(str(os.getpid()))
    with open(os.path.join(scope, 'cgroup.subtree_control'), 'w', encoding='ascii') as stream:
        stream.write('+memory +pids')
    controllers = open(os.path.join(scope, 'cgroup.subtree_control'), encoding='ascii').read().split()
    if not {'memory', 'pids'}.issubset(controllers):
        raise ValueError('delegation unavailable')
    temporary = '/tmp/parallax-wsl-' + nonce
    ownership = dict(version=1, kind='wsl-ownership', nonce=nonce, scope=scope, temporaryRoot=temporary)
    print(json.dumps(ownership, separators=(',', ':')), file=sys.stderr, flush=True)
    child = None
    created = False
    result = None
    cleanup = 'complete'
    try:
        os.mkdir(temporary, 0o700)
        created = True
        source = os.path.join(temporary, 'source')
        os.mkdir(source, 0o700)
        scripts = request.pop('scripts', None)
        if (not isinstance(scripts, list) or len(scripts) != 2
                or [s.get('name') for s in scripts] != ['linux-experiment.py', 'causal-pytest.py']):
            raise ValueError('scripts')
        for script in scripts:
            size, expected = script.get('size'), script.get('hash')
            if type(size) is not int or not 0 < size <= MAX_SCRIPT or not re.fullmatch('[a-f0-9]{64}', str(expected)):
                raise ValueError('script bounds')
            data = read_exact(size)
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError('script integrity')
            with open(os.path.join(temporary, script['name']), 'xb') as stream:
                stream.write(data)
        entries = request.get('files')
        if not isinstance(entries, list) or len(entries) > 5000:
            raise ValueError('files')
        seen, total = set(), 0
        for entry in entries:
            name, expected = entry.get('path'), entry.get('hash')
            if not valid_path(name) or name in seen or not re.fullmatch('[a-f0-9]{64}', str(expected)):
                raise ValueError('file identity')
            seen.add(name)
            size = struct.unpack('>I', read_exact(4))[0]
            total += size
            if size > MAX_FILE or total > MAX_TOTAL:
                raise ValueError('file bounds')
            data = read_exact(size)
            if hashlib.sha256(data).hexdigest() != expected:
                raise ValueError('file integrity')
            destination = os.path.join(source, *name.split('/'))
            os.makedirs(os.path.dirname(destination), mode=0o700, exist_ok=True)
            with open(destination, 'xb') as stream:
                stream.write(data)
        if sys.stdin.buffer.read(1):
            raise ValueError('trailing input')
        request['cgroup'] = scope
        if request.get('mode') == 'test':
            request['source'] = source
        child = subprocess.Popen(
            ['/usr/bin/python3', '-I', os.path.join(temporary, 'linux-experiment.py')],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=None, env={}, close_fds=True)
        output, _ = child.communicate(json.dumps(request, separators=(',', ':')).encode('utf8'))
        if child.returncode != 0 or len(output) > 4096:
            raise ValueError('supervisor failed')
        result = json.loads(output)
    finally:
        if child is not None and child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=3)
        if created:
            try:
                shutil.rmtree(temporary)
            except OSError:
                cleanup = 'incomplete'
    print(json.dumps(dict(version=1, kind='bridge-result', cleanup=cleanup, result=result),
                     separators=(',', ':')), flush=True)


if __name__ == '__main__':
    try:
        main()
    except (Exception, StopRequested):
        sys.exit(1)
