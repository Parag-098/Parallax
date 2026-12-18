"""Linux integration check. Run inside a delegated cgroup v2 user service.

Usage: /usr/bin/python3 linux-experiment-check.py HELPER CGROUP
All fixture code is synthetic and is run only inside the provider sandbox.
"""
import hashlib
import ctypes
import importlib.util
import json
import os
import re
import select
import signal
import socket
import subprocess
import sys
import tempfile
import time
import uuid
from unittest import mock

HELPER, CGROUP = sys.argv[1:]
FIXTURE = """
import ctypes, errno, os, resource, socket, time, unittest

class Example(unittest.TestCase):
    def test_isolation(self):
        for kind, maximum in ((resource.RLIMIT_CORE, 0), (resource.RLIMIT_CPU, 10),
                              (resource.RLIMIT_NOFILE, 128)):
            soft, hard = resource.getrlimit(kind)
            self.assertTrue(0 <= soft <= hard <= maximum)
            with self.assertRaises((ValueError, OSError)):
                resource.setrlimit(kind, (hard + 1, hard + 1))
        self.assertNotIn('PARALLAX_HOST_SECRET', os.environ)
        self.assertFalse(os.path.exists('/etc/passwd'))
        self.assertFalse(os.path.exists('/sys/fs/cgroup'))
        with self.assertRaises(PermissionError):
            socket.socket()
        libc = ctypes.CDLL(None, use_errno=True)
        for number, args in ((157, (4, 1, 0, 0, 0)), (59, (0, 0, 0)),
                             (322, (-1, 0, 0, 0, 0)), (105, (os.getuid(),)),
                             (106, (os.getgid(),)), (126, (0, 0))):
            ctypes.set_errno(0)
            self.assertEqual(libc.syscall(number, *args), -1)
            self.assertEqual(ctypes.get_errno(), errno.EPERM)
        child = os.fork()
        if child == 0:
            ctypes.set_errno(0)
            result = libc.syscall(157, 4, 1, 0, 0, 0)
            os._exit(0 if result == -1 and ctypes.get_errno() == errno.EPERM else 1)
        _, status = os.waitpid(child, 0)
        self.assertTrue(os.WIFEXITED(status) and os.WEXITSTATUS(status) == 0)
        self.assertTrue(os.statvfs('/usr').f_flag & os.ST_RDONLY)
        self.assertTrue(os.statvfs('/').f_flag & os.ST_RDONLY)
        with self.assertRaises(OSError) as full:
            with open('/work/fill', 'wb') as output:
                for _ in range(24):
                    output.write(b'x' * (1024 * 1024))
        self.assertEqual(full.exception.errno, errno.ENOSPC)

    def test_failure(self):
        self.fail('synthetic assertion')

    def test_error(self):
        raise ValueError('synthetic error')

    def test_timeout(self):
        time.sleep(30)

    def test_output(self):
        print('synthetic output that must be discarded')
        os.write(2, b'synthetic stderr')

    def forge(self, outcome):
        # Deliberately hostile project code shares the runner's interpreter.
        import json, sys
        frame = sys._getframe()
        while frame and 'result_fd' not in frame.f_globals:
            frame = frame.f_back
        if not frame:
            os._exit(2)
        payload = dict(version=1, kind='test', outcome=outcome)
        if outcome == 'target-failure':
            payload['signature'] = 'a' * 64
        os.write(frame.f_globals['result_fd'], json.dumps(payload).encode('ascii'))
        os._exit(0)

    def test_forged_pass(self):
        self.forge('pass')
        self.fail('this assertion would fail')

    def test_forged_failure(self):
        self.forge('target-failure')

"""

def load_helper():
    spec = importlib.util.spec_from_file_location('parallax_test_helper', HELPER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

def check_socket_boundary(module, root):
    address = os.path.join(root, 'host.sock')
    with socket.socket(socket.AF_UNIX) as server:
        server.bind(address)
        server.listen(2)
        args = ['/usr/bin/bwrap', '--unshare-user', '--unshare-pid', '--unshare-net',
                '--disable-userns', '--cap-drop', 'ALL', '--clearenv', '--ro-bind', '/usr', '/usr']
        for directory in ('/lib', '/lib64'):
            if os.path.exists(directory):
                args += ['--ro-bind', directory, directory]
        args += ['--ro-bind', root, '/socket-test', '--proc', '/proc']
        for proc_file in ('/proc/keys', '/proc/key-users'):
            if os.path.exists(proc_file):
                args += ['--ro-bind', '/dev/null', proc_file]
        args += ['--dev', '/dev', '--remount-ro', '/', '--', '/usr/bin/python3', '-I', '-c']
        connect = "import socket; s=socket.socket(socket.AF_UNIX); s.connect('/socket-test/host.sock')"
        # Prove the read-only bind alone exposes the synthetic host socket.
        subprocess.run(args + [connect], check=True, timeout=10)
        connection, _ = server.accept()
        connection.close()
        # A dedicated, process-local session keyring is optional on Linux.
        # Some hosts disable keyrings. No existing host key is inspected.
        libc = ctypes.CDLL(None, use_errno=True)
        libc.syscall.restype = ctypes.c_long
        key = None
        if libc.syscall(250, 1, 0) >= 0:  # KEYCTL_JOIN_SESSION_KEYRING
            payload = ctypes.create_string_buffer(b'parallax-synthetic')
            candidate = libc.syscall(248, ctypes.c_char_p(b'user'),
                ctypes.c_char_p(b'parallax-test-sentinel'), payload,
                ctypes.c_size_t(len(b'parallax-synthetic')), ctypes.c_long(-3))
            if candidate >= 0:
                key = candidate
                read_key = ("import ctypes; l=ctypes.CDLL(None); b=ctypes.create_string_buffer(64); "
                    f"n=l.syscall(250,11,{key},b,64,0); "
                    "assert n==18 and b.raw[:n]==b'parallax-synthetic'")
                subprocess.run(args + [read_key], check=True, timeout=10)
        with tempfile.TemporaryFile() as filter_file:
            filter_file.write(module.seccomp_program())
            filter_file.flush()
            filter_file.seek(0)
            filtered = args[:1] + ['--seccomp', str(filter_file.fileno())] + args[1:]
            denied = """import ctypes, errno, socket, subprocess, sys
try:
    socket.socket(socket.AF_UNIX).connect('/socket-test/host.sock')
    raise AssertionError('pathname socket reachable')
except PermissionError:
    pass
libc=ctypes.CDLL(None, use_errno=True)
for number, args in ((42, (-1, 0, 0)), (53, (-1, -1, -1, 0)), (425, (0, 0)),
                     (248, (0, 0, 0, 0, 0)), (249, (0, 0, 0, 0)), (250, (0, 0, 0, 0, 0))):
    ctypes.set_errno(0)
    assert libc.syscall(number, *args) == -1 and ctypes.get_errno() == errno.EPERM
for name in ('/proc/keys', '/proc/key-users'):
    try:
        with open(name, 'rb') as stream:
            assert stream.read(1) == b''
    except (FileNotFoundError, PermissionError):
        pass
code = 'import ctypes; ctypes.CDLL(None).syscall(0x40000029, -1, -1, -1)'
assert subprocess.run([sys.executable, '-I', '-c', code]).returncode == -31
"""
            if key is not None:
                denied += (f"ctypes.set_errno(0)\nassert libc.syscall(250, 11, {key}, 0, 0, 0) == -1 "
                           "and ctypes.get_errno() == errno.EPERM\n")
            subprocess.run(filtered + [denied], pass_fds=(filter_file.fileno(),), check=True, timeout=10)
        assert not select.select([server], [], [], 0)[0], 'filtered client connected to host'
        print('Host session key sentinel:', 'verified blocked' if key is not None else 'unavailable; syscall denial verified')

def check_cleanup_failures(module):
    group = '/synthetic/group'
    with mock.patch.object(module.os, 'mkdir'), \
         mock.patch.object(module, 'write_control', side_effect=OSError('controller failed')), \
         mock.patch.object(module.os, 'rmdir', side_effect=OSError('rmdir failed')):
        try:
            module.group_create('/synthetic', {'nonce': 'a'*32})
            raise AssertionError('expected group cleanup failure')
        except module.GroupCleanupError as error:
            assert error.group == '/synthetic/parallax-' + 'a'*32
    child = mock.Mock(pid=123)
    child.wait.side_effect = subprocess.TimeoutExpired('synthetic', 1)
    child.kill.side_effect = OSError('kill failed')
    with mock.patch.object(module, 'cleanup_group', side_effect=OSError('group failed')), \
         mock.patch.object(module.shutil, 'rmtree', side_effect=OSError('remove failed')) as remove:
        failures = module.cleanup_resources(group, child, '/synthetic/temp')
        assert failures == {'group': group, 'childPid': 123, 'temporaryRoot': '/synthetic/temp'}
        remove.assert_called_once_with('/synthetic/temp')
    module.STOP = True
    try:
        try:
            module.stage(os.path.dirname(HELPER), [{'path': os.path.basename(HELPER), 'hash': '0'*64}], '/unused')
            raise AssertionError('stage ignored cancellation')
        except module.StopRequested:
            pass
    finally:
        module.STOP = False

def check_runner_lockdown(module, root):
    """Exercise the actual runner and mounts without requiring a delegated cgroup."""
    source, control = os.path.join(root, 'input'), os.path.join(root, 'control')
    os.mkdir(source)
    os.mkdir(control)
    data = FIXTURE.encode()
    with open(os.path.join(source, 'test_example.py'), 'wb') as stream:
        stream.write(data)
    for name, content in (('runner.py', module.RUNNER), ('lockdown.py', module.LOCKDOWN)):
        with open(os.path.join(control, name), 'w', encoding='utf8') as stream:
            stream.write(content)
    with open(os.path.join(control, 'lockdown.bpf'), 'wb') as stream:
        stream.write(module.seccomp_program(locked=True))
    request = dict(mode='test', diskBytes=16*1024*1024, timeoutMs=10000,
                   files=[dict(path='test_example.py', hash=hashlib.sha256(data).hexdigest())],
                   hostNet=os.stat('/proc/self/ns/net').st_ino, hostPid=os.stat('/proc/self/ns/pid').st_ino,
                   testId='test_example.Example.test_isolation', category='assertion')
    with open(os.path.join(control, 'request.json'), 'w', encoding='utf8') as stream:
        json.dump(request, stream)
    with tempfile.TemporaryFile() as filter_file:
        filter_file.write(module.seccomp_program())
        filter_file.flush()
        filter_file.seek(0)
        args = module.sandbox_args(request, source, control)
        args[1:1] = ['--seccomp', str(filter_file.fileno())]
        result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True,
                                pass_fds=(filter_file.fileno(),), timeout=10)
    assert result.returncode == 0, (result.returncode, result.stderr)
    assert json.loads(result.stdout) == dict(version=1, kind='test', outcome='pass'), result.stdout
    # Document the trust boundary: a test can fabricate the runner's result.
    # The sandbox protects the host, but cannot attest to cooperative test behavior.
    for method, outcome in (('test_forged_pass', 'pass'), ('test_forged_failure', 'target-failure')):
        request['testId'] = 'test_example.Example.' + method
        with open(os.path.join(control, 'request.json'), 'w', encoding='utf8') as stream:
            json.dump(request, stream)
        with tempfile.TemporaryFile() as filter_file:
            filter_file.write(module.seccomp_program())
            filter_file.flush()
            filter_file.seek(0)
            args = module.sandbox_args(request, source, control)
            args[1:1] = ['--seccomp', str(filter_file.fileno())]
            forged = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True,
                                    pass_fds=(filter_file.fileno(),), timeout=10)
        assert forged.returncode == 0, (forged.returncode, forged.stderr)
        expected = dict(version=1, kind='test', outcome=outcome)
        if outcome == 'target-failure':
            expected['signature'] = 'a' * 64
        assert json.loads(forged.stdout) == expected, forged.stdout


def check_missing_pytest():
    adapter_path = os.path.join(os.path.dirname(HELPER), 'causal-pytest.py')
    spec = importlib.util.spec_from_file_location('parallax_pytest_adapter', adapter_path)
    adapter = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(adapter)
    with mock.patch.dict(sys.modules, {'pytest': None}):
        assert adapter.run_pytest({'testId': 'test_example.py::test_value'}) == {'version': 1, 'kind': 'error'}

def check_doctest_runner(module, root):
    source, control = os.path.join(root, 'doc-input'), os.path.join(root, 'doc-control')
    os.mkdir(source)
    os.mkdir(control)
    for name, content in (('runner.py', module.RUNNER), ('lockdown.py', module.LOCKDOWN)):
        with open(os.path.join(control, name), 'w', encoding='utf8') as stream:
            stream.write(content)
    with open(os.path.join(control, 'lockdown.bpf'), 'wb') as stream:
        stream.write(module.seccomp_program(locked=True))
    cases = [
        ('"""\n>>> 2 + 2\n4\n"""\n', 'assertion', 'pass'),
        ('"""\n>>> 2 + 2\n5\n"""\n', 'assertion', 'target-failure'),
        ('"""\n>>> 1 / 0\n0\n"""\n', 'error', 'target-failure'),
        ('"""\n>>> 1 / 0\n0\n"""\n', 'assertion', 'other-failure'),
        ('"""\n>>> 1\n2\n>>> 3\n4\n"""\n', 'assertion', 'other-failure'),
        ('"""\n>>> 1  # doctest: +SKIP\n1\n"""\n', 'assertion', 'other-failure'),
        ('value = 1\n', 'assertion', 'other-failure'),
    ]
    signatures = []
    for content, category, outcome in cases:
        data = content.encode()
        with open(os.path.join(source, 'example.py'), 'wb') as stream:
            stream.write(data)
        request = dict(mode='test', framework='doctest', testId='example.py', category=category,
                       diskBytes=16*1024*1024, timeoutMs=10000,
                       files=[dict(path='example.py', hash=hashlib.sha256(data).hexdigest())],
                       hostNet=os.stat('/proc/self/ns/net').st_ino, hostPid=os.stat('/proc/self/ns/pid').st_ino)
        with open(os.path.join(control, 'request.json'), 'w', encoding='utf8') as stream:
            json.dump(request, stream)
        with tempfile.TemporaryFile() as filter_file:
            filter_file.write(module.seccomp_program())
            filter_file.flush()
            filter_file.seek(0)
            args = module.sandbox_args(request, source, control)
            args[1:1] = ['--seccomp', str(filter_file.fileno())]
            result = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True,
                                    pass_fds=(filter_file.fileno(),), timeout=10)
        assert result.returncode == 0, (result.returncode, result.stderr)
        response = json.loads(result.stdout)
        assert response['outcome'] == outcome, (content, response)
        if outcome == 'target-failure':
            assert len(response['signature']) == 64
            signatures.append(response['signature'])
    assert len(set(signatures)) == len(signatures)


def check_pytest(module):
    """Exercise real pytest through the production supervisor when installed."""
    if importlib.util.find_spec('pytest') is None:
        print('Pytest isolation checks skipped: system pytest unavailable')
        return
    fixture = """import pytest
def test_pass():
    print('synthetic private output')
def test_assertion():
    assert False, 'synthetic private message'
def test_error():
    raise ValueError('synthetic private message')
@pytest.mark.skip(reason='synthetic')
def test_skip():
    pass
@pytest.mark.xfail(reason='')
def test_xpass_empty():
    pass
@pytest.mark.xfail(reason='synthetic')
def test_xpass():
    pass
@pytest.mark.xfail(reason='')
def test_xfail():
    assert False
@pytest.fixture
def broken():
    raise ValueError('setup failed')
def test_setup(broken):
    pass
@pytest.fixture
def broken_teardown():
    yield
    raise ValueError('teardown failed')
def test_teardown(broken_teardown):
    pass
class TestGroup:
    def test_pass(self):
        pass
@pytest.mark.parametrize('value', [1, 2], ids=['one', 'two'])
def test_parameter(value):
    assert value == 1
"""
    with tempfile.TemporaryDirectory(prefix='parallax-pytest-check-') as root:
        data = fixture.encode()
        with open(os.path.join(root, 'test_example.py'), 'wb') as stream:
            stream.write(data)
        bad_data = b'def test_broken(:\n'
        with open(os.path.join(root, 'test_bad.py'), 'wb') as stream:
            stream.write(bad_data)
        base = dict(version=1, mode='test', framework='pytest', cgroup=CGROUP, source=root,
                    files=[dict(path='test_example.py', hash=hashlib.sha256(data).hexdigest()),
                           dict(path='test_bad.py', hash=hashlib.sha256(bad_data).hexdigest())],
                    diskBytes=16*1024*1024, memoryBytes=128*1024*1024, tasks=32, timeoutMs=10000)
        def run(node, category='assertion'):
            request = dict(base, nonce=uuid.uuid4().hex, testId='test_example.py::' + node, category=category)
            module.validate(request)
            result = subprocess.run(['/usr/bin/python3', '-I', HELPER], input=json.dumps(request),
                                    text=True, capture_output=True, timeout=20)
            assert result.returncode == 0, result.stderr
            answer = json.loads(result.stdout)
            assert answer['cleanup'] == 'complete', answer
            assert 'synthetic private' not in result.stdout
            return answer
        assert run('test_pass')['outcome'] == 'pass'
        assert run('TestGroup::test_pass')['outcome'] == 'pass'
        assert run('test_parameter[one]')['outcome'] == 'pass'
        assert run('test_parameter[two]')['outcome'] == 'target-failure'
        first, second = run('test_assertion'), run('test_assertion')
        assert first['outcome'] == 'target-failure' and first['signature'] == second['signature'], (first, second)
        assert run('test_assertion', 'error')['outcome'] == 'other-failure'
        error = run('test_error', 'error')
        assert error['outcome'] == 'target-failure' and error['signature'] != first['signature'], error
        for node in ('test_skip', 'test_setup', 'test_xpass_empty', 'test_xpass', 'test_xfail', 'missing'):
            assert run(node)['outcome'] == 'other-failure', node
        assert run('test_teardown')['outcome'] == 'other-failure'
        bad = dict(base, nonce=uuid.uuid4().hex, testId='test_bad.py::test_broken', category='error')
        result = subprocess.run(['/usr/bin/python3', '-I', HELPER], input=json.dumps(bad),
                                text=True, capture_output=True, timeout=20)
        assert result.returncode == 0 and json.loads(result.stdout)['outcome'] == 'other-failure'
        for target in ('../test_example.py::test_pass', 'test_example.py::test_pass[../x]',
                       'test_example.py::test_pass[sk-12345678901234567890]',
                       'test_example.py::test_pass[github_pat_ABCDEFGHIJKLMNOPQRST]',
                       'test_example.py::test_pass[xoxb-1234567890]', '-q'):
            try:
                module.validate(dict(base, nonce=uuid.uuid4().hex, testId=target, category='assertion'))
                raise AssertionError('unsafe pytest target accepted')
            except ValueError:
                pass
    print('Pytest isolation checks passed')


def check():
    module = load_helper()
    check_cleanup_failures(module)
    check_missing_pytest()
    check_pytest(module)
    os.environ['PARALLAX_HOST_SECRET'] = 'synthetic-only'
    with tempfile.TemporaryDirectory(prefix='parallax-provider-check-') as root:
        check_runner_lockdown(module, root)
        check_doctest_runner(module, root)
        file = os.path.join(root, 'test_example.py')
        data = FIXTURE.encode()
        with open(file, 'wb') as output:
            output.write(data)
        base = dict(version=1, mode='test', cgroup=CGROUP, source=root,
                    files=[dict(path='test_example.py', hash=hashlib.sha256(data).hexdigest())],
                    diskBytes=16*1024*1024, memoryBytes=128*1024*1024, tasks=32, timeoutMs=10000,
                    category='assertion', testId='test_example.Example.test_isolation')
        def run(**changes):
            request = dict(base, nonce=uuid.uuid4().hex, **changes)
            result = subprocess.run(['/usr/bin/python3', '-I', HELPER], input=json.dumps(request),
                                    text=True, capture_output=True, timeout=20)
            if result.returncode:
                raise AssertionError((result.returncode, result.stderr))
            answer = json.loads(result.stdout)
            if result.stderr:
                metadata = json.loads(result.stderr)
                assert metadata == dict(version=1, kind='ownership', nonce=request['nonce'],
                    group=os.path.join(CGROUP, 'parallax-' + request['nonce']),
                    temporaryRoot='/tmp/parallax-experiment-' + request['nonce'])
            else:
                assert answer['cleanup'] == 'unknown'
            return answer
        check_socket_boundary(module, root)
        assert run(mode='probe')['kind'] == 'probe'
        # Exercise package imports through the production supervisor, including
        # manifest validation and the existing sandbox boundary.
        package_files = {
            'pkg/__init__.py': 'base = 2\n',
            'pkg/sub/__init__.py': '"""\n>>> base\n2\n"""\nfrom .. import base\n',
            'pkg/sub/helper.py': 'value = 3\n',
            'pkg/sub/example.py': ('"""\n>>> value + base\n5\n"""\n'
                                   'from .helper import value\nfrom .. import base\n'),
            'pkg/sub/failure.py': ('"""\n>>> value + base\n6\n"""\n'
                                   'from .helper import value\nfrom .. import base\n'),
        }
        manifest = []
        for name, content in package_files.items():
            filename = os.path.join(root, *name.split('/'))
            os.makedirs(os.path.dirname(filename), exist_ok=True)
            data_bytes = content.encode()
            with open(filename, 'wb') as stream:
                stream.write(data_bytes)
            manifest.append(dict(path=name, hash=hashlib.sha256(data_bytes).hexdigest()))
        assert run(framework='doctest', testId='pkg/sub/example.py', files=manifest)['outcome'] == 'pass'
        assert run(framework='doctest', testId='pkg/sub/__init__.py', files=manifest)['outcome'] == 'pass'
        failed = run(framework='doctest', testId='pkg/sub/failure.py', files=manifest)
        assert failed['outcome'] == 'target-failure' and re.fullmatch(r'[a-f0-9]{64}', failed['signature'])
        assert run(framework='doctest', testId='pkg/sub/failure.py', files=manifest)['signature'] == failed['signature']
        missing_init = [entry for entry in manifest if entry['path'] != 'pkg/sub/__init__.py']
        assert run(framework='doctest', testId='pkg/sub/example.py', files=missing_init)['kind'] == 'error'
        assert run()['outcome'] == 'pass'
        failure = run(testId='test_example.Example.test_failure')
        assert failure['outcome'] == 'target-failure'
        assert re.fullmatch(r'[a-f0-9]{64}', failure['signature'])
        assert run(testId='test_example.Example.test_failure')['signature'] == failure['signature']
        assert run(testId='test_example.Example.test_failure', category='error')['outcome'] == 'other-failure'
        error = run(testId='test_example.Example.test_error', category='error')
        assert error['outcome'] == 'target-failure' and error['signature'] != failure['signature']
        assert run(testId='test_example.Example.test_output')['outcome'] == 'pass'
        assert run(testId='test_example.Example.test_timeout', timeoutMs=1000)['kind'] == 'timed-out'
        assert run(files=[dict(path='../escape', hash='0'*64)])['kind'] == 'error'
        assert run(files=[dict(path='test_example.py', hash='0'*64)])['kind'] == 'error'
        link = os.path.join(root, 'linked.py')
        os.symlink(file, link)
        assert run(files=[dict(path='linked.py', hash=hashlib.sha256(data).hexdigest())])['kind'] == 'error'
        request = dict(base, nonce=uuid.uuid4().hex, testId='test_example.Example.test_timeout')
        child = subprocess.Popen(['/usr/bin/python3', '-I', HELPER], stdin=subprocess.PIPE,
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        child.stdin.write(json.dumps(request))
        child.stdin.close()
        time.sleep(0.4)
        child.send_signal(signal.SIGTERM)
        assert json.loads(child.stdout.read())['kind'] == 'cancelled'
        child.wait(timeout=10)
    print('Linux provider integration checks passed')

if __name__ == '__main__':
    check()
