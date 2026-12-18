#!/usr/bin/python3
"""Linux experiment supervisor. Run with /usr/bin/python3 -I and a bounded JSON request."""
import ctypes
import errno
import json
import os
import re
import selectors
import shutil
import signal
import stat
import struct
import subprocess
import sys
import tempfile
import time

MAX_REQUEST = 1024 * 1024
MAX_RESULT = 4096
STOP = False

# Linux x86-64 only. The audit architecture and x32 checks are mandatory
# because syscall numbers differ across ABIs. Unsupported hosts fail closed.
AUDIT_ARCH_X86_64 = 0xc000003e
X32_SYSCALL_BIT = 0x40000000
SECCOMP_DENIED = 0x00050000 | errno.EPERM
SECCOMP_KILL = 0x80000000
SECCOMP_ALLOW = 0x7fff0000
# Socket operations, alternate FD acquisition and asynchronous syscall paths.
# x86 compat socketcall has a different audit architecture and is killed above.
DENIED_SYSCALLS = (*range(41, 56), 248, 249, 250, 288, 299, 307, 425, 426, 427, 438,
                   101, 272, 304, 308, 310, 311, 321)
# Prevent exec and credential changes from resetting the non-dumpable state.
LOCKED_SYSCALLS = (59, 322, 157, 105, 106, 113, 114, 116, 117, 119, 122, 123, 126)

def seccomp_program(locked=False):
    if sys.platform != 'linux' or os.uname().machine != 'x86_64' or sys.byteorder != 'little':
        raise ValueError('unsupported seccomp architecture')
    # struct sock_filter is u16 code, u8 jt, u8 jf, u32 k.
    instructions = [(0x20, 0, 0, 4),                         # load audit arch
                    (0x15, 1, 0, AUDIT_ARCH_X86_64),
                    (0x06, 0, 0, SECCOMP_KILL),
                    (0x20, 0, 0, 0),                         # load syscall number
                    (0x35, 0, 1, X32_SYSCALL_BIT),
                    (0x06, 0, 0, SECCOMP_KILL)]
    for number in DENIED_SYSCALLS + (LOCKED_SYSCALLS if locked else ()):
        instructions.extend(((0x15, 0, 1, number), (0x06, 0, 0, SECCOMP_DENIED)))
    instructions.append((0x06, 0, 0, SECCOMP_ALLOW))
    return b''.join(struct.pack('<HBBI', *instruction) for instruction in instructions)

class StopRequested(Exception):
    pass

class GroupCleanupError(Exception):
    def __init__(self, group):
        super().__init__('could not remove incomplete cgroup')
        self.group = group

# Install this second filter only after Python has started. execve resets
# dumpability, so subsequent executable launches are deliberately prohibited.
LOCKDOWN = r'''
import ctypes, errno, os
def lock_down():
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(4, 0, 0, 0, 0) != 0 or libc.prctl(3, 0, 0, 0, 0) != 0:
        raise RuntimeError('cannot disable core dumps')
    child = os.fork()
    if child == 0:
        os._exit(0 if libc.prctl(3, 0, 0, 0, 0) == 0 else 1)
    _, status = os.waitpid(child, 0)
    if not os.WIFEXITED(status) or os.WEXITSTATUS(status) != 0:
        raise RuntimeError('dumpability inheritance unavailable')
    class Filter(ctypes.Structure):
        _fields_ = [('code', ctypes.c_ushort), ('jt', ctypes.c_ubyte),
                    ('jf', ctypes.c_ubyte), ('k', ctypes.c_uint32)]
    class Program(ctypes.Structure):
        _fields_ = [('length', ctypes.c_ushort), ('filter', ctypes.POINTER(Filter))]
    with open('/parallax/lockdown.bpf', 'rb') as stream:
        data = stream.read(8193)
    if not data or len(data) > 8192 or len(data) % ctypes.sizeof(Filter):
        raise RuntimeError('invalid lockdown filter')
    filters = (Filter * (len(data) // ctypes.sizeof(Filter))).from_buffer_copy(data)
    program = Program(len(filters), filters)
    if (libc.prctl(38, 1, 0, 0, 0) != 0
        or libc.prctl(22, 2, ctypes.byref(program), 0, 0) != 0):
        raise RuntimeError('cannot lock dumpability')
    for number, args in ((157, (3, 0, 0, 0, 0)), (59, (0, 0, 0)), (105, (0,))):
        ctypes.set_errno(0)
        if libc.syscall(number, *args) != -1 or ctypes.get_errno() != errno.EPERM:
            raise RuntimeError('lockdown verification failed')
'''

# This adapter runs inside the sandbox. It discards all test output before
# importing project code and returns only the selected unittest's outcome.
# The test shares this interpreter and can forge the outcome. This is evidence
# from cooperative tests, never an attestation of test execution or causation.
RUNNER = r'''
import ctypes, errno, hashlib, json, os, resource, shutil, socket, sys, unittest
result_fd = os.dup(1)
os.set_inheritable(result_fd, False)
null = os.open(os.devnull, os.O_RDWR)
os.dup2(null, 1)
os.dup2(null, 2)
os.close(null)
def emit(value):
    os.write(result_fd, json.dumps(value, separators=(',', ':')).encode('ascii'))
def ns(name):
    return os.stat('/proc/self/ns/' + name).st_ino
def constrain(resource_id, ceiling):
    # Preserve stricter inherited hard limits and prohibit raising them.
    _, hard = resource.getrlimit(resource_id)
    limit = ceiling if hard == resource.RLIM_INFINITY else min(ceiling, hard)
    resource.setrlimit(resource_id, (limit, limit))
    if resource.getrlimit(resource_id) != (limit, limit):
        raise RuntimeError('process limit unavailable')
try:
    with open('/parallax/request.json', 'r', encoding='utf8') as stream:
        request = json.load(stream)
    with open('/parallax/lockdown.py', 'rb') as stream:
        exec(compile(stream.read(), '/parallax/lockdown.py', 'exec'))
    # Cgroups bound aggregate memory and task count. These inherited limits
    # additionally bound each process's CPU time and open descriptors.
    constrain(resource.RLIMIT_CORE, 0)
    constrain(resource.RLIMIT_CPU, (request['timeoutMs'] + 999) // 1000)
    constrain(resource.RLIMIT_NOFILE, 128)
    lock_down()
    disk = os.statvfs('/work')
    # Verify the filter before loading any project code. A network namespace
    # alone leaves host pathname Unix sockets reachable through read-only binds.
    libc = ctypes.CDLL(None, use_errno=True)
    for number, args in ((41, (-1, -1, -1)), (42, (-1, 0, 0)),
                         (53, (-1, -1, -1, 0)), (248, (0, 0, 0, 0, 0)),
                         (249, (0, 0, 0, 0)), (250, (0, 0, 0, 0, 0)), (425, (0, 0))):
        ctypes.set_errno(0)
        if libc.syscall(number, *args) != -1 or ctypes.get_errno() != errno.EPERM:
            raise RuntimeError('seccomp verification failed')
    if (ns('net') == request['hostNet'] or ns('pid') == request['hostPid']
        or not (os.statvfs('/').f_flag & os.ST_RDONLY)
        or not (os.statvfs('/usr').f_flag & os.ST_RDONLY)
        or disk.f_blocks * disk.f_frsize > request['diskBytes']
        or os.path.exists('/etc/passwd') or os.path.exists('/sys/fs/cgroup')
        or any(key not in ('PWD', 'PATH', 'HOME', 'TMPDIR', 'LANG') for key in os.environ)):
        raise RuntimeError('sandbox checks failed')
    if request['mode'] == 'probe':
        emit({'version': 1, 'kind': 'probe', 'ok': True})
    else:
        os.mkdir('/work/.tmp')
        for entry in request['files']:
            source, dest = '/input/' + entry['path'], '/work/' + entry['path']
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with open(source, 'rb') as incoming, open(dest, 'xb') as outgoing:
                shutil.copyfileobj(incoming, outgoing, 65536)
        os.chdir('/work')
        if request.get('framework', 'unittest') == 'doctest':
            # Match the supported `python -m doctest module.py` invocation.
            import doctest, importlib, importlib.util, importlib.machinery, hashlib
            target = request['testId']
            sys.path.insert(0, '/work')
            if '/' not in target:
                spec = importlib.util.spec_from_file_location(target[:-3], '/work/' + target)
                module = importlib.util.module_from_spec(spec)
                sys.modules[target[:-3]] = module
                spec.loader.exec_module(module)
            else:
                # Import each verified regular package in order so relative
                # imports use its package context. Never fall back to a module
                # already loaded from the interpreter's standard library.
                parts = target[:-3].split('/')
                if parts[-1] == '__init__':
                    parts.pop()
                module = None
                for index in range(len(parts)):
                    fullname = '.'.join(parts[:index + 1])
                    parent = '/work/' + '/'.join(parts[:index]) if index else '/work'
                    is_package = index < len(parts) - 1 or target.endswith('/__init__.py')
                    expected = (parent + '/' + parts[index] + '/__init__.py' if is_package
                                else parent + '/' + parts[index] + '.py')
                    spec = importlib.machinery.PathFinder.find_spec(fullname, [parent])
                    loaded = sys.modules.get(fullname)
                    if (spec is None or spec.origin != expected or os.path.realpath(expected) != expected
                        or loaded is not None and getattr(loaded, '__file__', None) != expected):
                        raise ImportError('unsupported doctest package')
                    module = importlib.import_module(fullname)
                    if getattr(module, '__file__', None) != expected:
                        raise ImportError('unexpected doctest module')
            cases = doctest.DocTestFinder().find(module)
            if (len(cases) > 1000 or sum(len(case.examples) for case in cases) > 10000 or not cases
                or any(example.options.get(doctest.SKIP) for case in cases for example in case.examples)):
                emit({'version': 1, 'kind': 'test', 'outcome': 'other-failure'})
            else:
                class EvidenceRunner(doctest.DocTestRunner):
                    def __init__(self):
                        super().__init__()
                        self.evidence = []
                    def record(self, category, test, example, typ=None):
                        identity = (test.name, example.lineno,
                                    (typ.__module__, typ.__qualname__) if typ else None)
                        signature = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
                        self.evidence.append((category, signature))
                    def report_failure(self, out, test, example, got):
                        self.record('assertion', test, example)
                    def report_unexpected_exception(self, out, test, example, exc_info):
                        self.record('error', test, example, exc_info[0])
                runner = EvidenceRunner()
                for case in cases:
                    runner.run(case, out=lambda _text: None)
                response = {'version': 1, 'kind': 'test', 'outcome': 'other-failure'}
                if not runner.evidence:
                    response['outcome'] = 'pass'
                elif len(runner.evidence) == 1 and runner.evidence[0][0] == request['category']:
                    response.update(outcome='target-failure', signature=runner.evidence[0][1])
                emit(response)
        elif request.get('framework', 'unittest') == 'pytest':
            # Resolve the system pytest before exposing workspace imports.
            adapter = {}
            with open('/parallax/causal-pytest.py', 'rb') as stream:
                exec(compile(stream.read(), '/parallax/causal-pytest.py', 'exec'), adapter)
            emit(adapter['run_pytest'](request))
        else:
            sys.path.insert(0, '/work')
            target = request['testId']
            suite = unittest.defaultTestLoader.loadTestsFromName(target)
            def flatten(value):
                if isinstance(value, unittest.TestSuite):
                    for item in value:
                        yield from flatten(item)
                else:
                    yield value
            tests = list(flatten(suite))
            if len(tests) != 1 or tests[0].id() != target:
                emit({'version': 1, 'kind': 'test', 'outcome': 'other-failure'})
            else:
                class EvidenceResult(unittest.TestResult):
                    signature = None
                    def capture(self, err):
                        typ, _, trace = err
                        location = None
                        while trace is not None:
                            filename = trace.tb_frame.f_code.co_filename
                            if filename.startswith('/work/'):
                                location = (filename[len('/work/'):], trace.tb_lineno)
                            trace = trace.tb_next
                        # Keep exception type and source location only. Messages may contain secrets.
                        value = (typ.__module__, typ.__qualname__, location)
                        self.signature = hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()
                    def addFailure(self, test, err):
                        self.capture(err)
                        super().addFailure(test, err)
                    def addError(self, test, err):
                        self.capture(err)
                        super().addError(test, err)
                result = EvidenceResult()
                suite.run(result)
                if (result.testsRun != 1 or result.skipped or result.expectedFailures
                    or result.unexpectedSuccesses):
                    outcome = 'other-failure'
                elif result.errors:
                    outcome = 'target-failure' if request['category'] == 'error' else 'other-failure'
                elif result.failures:
                    outcome = 'target-failure' if request['category'] == 'assertion' else 'other-failure'
                else:
                    outcome = 'pass'
                response = {'version': 1, 'kind': 'test', 'outcome': outcome}
                if outcome == 'target-failure' and result.signature:
                    response['signature'] = result.signature
                emit(response)
except BaseException:
    emit({'version': 1, 'kind': 'error'})
'''

def stop(_signum, _frame):
    global STOP
    STOP = True

def write_control(path, value):
    with open(path, 'w', encoding='ascii') as stream:
        stream.write(str(value))

def read_control(path):
    with open(path, 'r', encoding='ascii') as stream:
        return stream.read(4096).strip()

def safe_path(value):
    return (isinstance(value, str) and 0 < len(value) <= 4096
            and not re.search(r'[\\\\:\x00-\x1f\x7f]', value)
            and all(part not in ('', '.', '..') for part in value.split('/')))

def stage(source, entries, destination):
    """Read each file using no-follow directory descriptors, then verify bytes."""
    import hashlib
    root_fd = os.open(source, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    total = 0
    try:
        for entry in entries:
            if STOP:
                raise StopRequested()
            name, expected = entry['path'], entry['hash']
            parts = name.split('/')
            directory = os.dup(root_fd)
            try:
                for part in parts[:-1]:
                    child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
                    os.close(directory)
                    directory = child
                fd = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
                with os.fdopen(fd, 'rb') as stream:
                    info = os.fstat(stream.fileno())
                    if not stat.S_ISREG(info.st_mode) or info.st_size > 10 * 1024 * 1024:
                        raise ValueError('invalid source file')
                    target = os.path.join(destination, *parts)
                    os.makedirs(os.path.dirname(target), mode=0o700, exist_ok=True)
                    digest, size = hashlib.sha256(), 0
                    with open(target, 'xb') as output:
                        while True:
                            if STOP:
                                raise StopRequested()
                            chunk = stream.read(65536)
                            if not chunk:
                                break
                            size += len(chunk)
                            total += len(chunk)
                            if size > 10 * 1024 * 1024 or total > 64 * 1024 * 1024:
                                raise ValueError('source exceeds size limit')
                            digest.update(chunk)
                            output.write(chunk)
                    if digest.hexdigest() != expected:
                        raise ValueError('source integrity')
            finally:
                os.close(directory)
    finally:
        os.close(root_fd)

def validate(req):
    if not isinstance(req, dict) or req.get('version') != 1 or req.get('mode') not in ('probe', 'test'):
        raise ValueError('request')
    for key, low, high in (('diskBytes', 16*1024*1024, 512*1024*1024),
                            ('memoryBytes', 64*1024*1024, 2*1024*1024*1024),
                            ('tasks', 8, 64), ('timeoutMs', 1000, 120000)):
        value = req.get(key)
        if type(value) is not int or not low <= value <= high:
            raise ValueError('limits')
    if req['diskBytes'] % 4096:
        raise ValueError('disk alignment')
    if not isinstance(req.get('nonce'), str) or not re.fullmatch('[a-f0-9]{32}', req['nonce']):
        raise ValueError('ownership nonce')
    group = req.get('cgroup')
    if (not isinstance(group, str) or not group.startswith('/sys/fs/cgroup/')
        or len(group) > 2048 or re.search(r'[\x00-\x1f\x7f]', group)):
        raise ValueError('cgroup')
    if os.path.realpath(group) != group or not os.path.isdir(group):
        raise ValueError('cgroup path')
    if req['mode'] == 'test':
        if (not isinstance(req.get('source'), str) or not os.path.isabs(req['source'])
            or os.path.realpath(req['source']) != req['source']):
            raise ValueError('source')
        framework = req.get('framework', 'unittest')
        target = req.get('testId', '')
        if not isinstance(target, str) or len(target) > 256 or framework not in ('unittest', 'pytest', 'doctest'):
            raise ValueError('test id')
        patterns = {'unittest': r'[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*){1,20}',
                    'pytest': r'(?:[A-Za-z_][A-Za-z0-9_-]*/)*[A-Za-z_][A-Za-z0-9_]*\.py(?:::[A-Za-z_][A-Za-z0-9_]*){1,3}(?:\[[A-Za-z0-9_.-]{1,32}\])?',
                    'doctest': r'(?:[A-Za-z_][A-Za-z0-9_]*/){0,8}[A-Za-z_][A-Za-z0-9_]*\.py'}
        pattern = patterns[framework]
        if not re.fullmatch(pattern, target):
            raise ValueError('test id')
        if framework == 'pytest' and re.search(
            r'\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,}'
            r'|xox[baprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}'
            r'|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b', target):
            raise ValueError('test id')
        if req.get('category') not in ('assertion', 'error'):
            raise ValueError('category')
    entries = req.get('files', [])
    if not isinstance(entries, list) or len(entries) > 5000:
        raise ValueError('files')
    seen = set()
    for entry in entries:
        if (not isinstance(entry, dict) or not safe_path(entry.get('path'))
            or not re.fullmatch('[a-f0-9]{64}', entry.get('hash', '')) or entry['path'] in seen):
            raise ValueError('file')
        seen.add(entry['path'])
    if req['mode'] == 'test' and req.get('framework') == 'doctest':
        parts = req['testId'].split('/')
        if (req['testId'] not in seen or any('/'.join(parts[:i]) + '/__init__.py' not in seen
                                              for i in range(1, len(parts)))):
            raise ValueError('doctest package missing from manifest')

def group_create(parent, req):
    group = os.path.join(parent, 'parallax-' + req['nonce'])
    os.mkdir(group, 0o700)
    try:
        for name, value in (('pids.max', req['tasks']), ('memory.max', req['memoryBytes']), ('memory.swap.max', 0)):
            write_control(os.path.join(group, name), value)
            if read_control(os.path.join(group, name)) != str(value):
                raise ValueError('limit not applied')
        if not os.path.isfile(os.path.join(group, 'cgroup.kill')):
            raise ValueError('cgroup kill unavailable')
        return group
    except BaseException:
        try:
            os.rmdir(group)
        except OSError as error:
            raise GroupCleanupError(group) from error
        raise

def cleanup_group(group):
    try:
        write_control(os.path.join(group, 'cgroup.kill'), 1)
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if 'populated 0' in read_control(os.path.join(group, 'cgroup.events')).splitlines():
                os.rmdir(group)
                return True
            time.sleep(0.05)
    except OSError:
        pass
    return False

def cleanup_resources(group, child, temp):
    """Attempt every teardown even if another teardown fails."""
    failures = {}
    if group:
        try:
            if not cleanup_group(group):
                failures['group'] = group
        except Exception:
            failures['group'] = group
    if child:
        try:
            child.wait(timeout=1)
        except subprocess.TimeoutExpired:
            try:
                child.kill()
                child.wait(timeout=1)
            except (OSError, subprocess.SubprocessError):
                failures['childPid'] = child.pid
        except (OSError, subprocess.SubprocessError):
            failures['childPid'] = child.pid
        if child.stdout:
            try:
                child.stdout.close()
            except OSError:
                failures['childPid'] = child.pid
    if temp:
        try:
            shutil.rmtree(temp)
        except OSError:
            failures['temporaryRoot'] = temp
    return failures

def sandbox_args(req, source, control):
    args = ['/usr/bin/bwrap', '--unshare-user', '--unshare-pid', '--unshare-net', '--unshare-ipc',
            '--unshare-uts', '--unshare-cgroup', '--disable-userns', '--die-with-parent', '--new-session',
            '--cap-drop', 'ALL', '--clearenv', '--setenv', 'PATH', '/usr/bin',
            '--setenv', 'HOME', '/work', '--setenv', 'TMPDIR', '/work/.tmp',
            '--setenv', 'LANG', 'C.UTF-8', '--ro-bind', '/usr', '/usr']
    for directory in ('/lib', '/lib64'):
        if os.path.exists(directory):
            args += ['--ro-bind', directory, directory]
    args += ['--proc', '/proc']
    # Key descriptions can contain sensitive metadata even when keyctl
    # is denied. Hide the proc views as well as blocking key syscalls.
    for proc_file in ('/proc/keys', '/proc/key-users'):
        if os.path.exists(proc_file):
            args += ['--ro-bind', '/dev/null', proc_file]
    args += ['--remount-ro', '/proc', '--dev', '/dev', '--remount-ro', '/dev',
             '--size', str(req['diskBytes']), '--tmpfs', '/work',
             '--symlink', '/work/.tmp', '/tmp', '--ro-bind', source, '/input',
             '--ro-bind', control, '/parallax', '--remount-ro', '/', '--chdir', '/work',
             '--', '/usr/bin/python3', '-I', '/parallax/runner.py']
    return args

def execute(req):
    if sys.platform != 'linux' or os.getuid() == 0:
        raise ValueError('unprivileged Linux required')
    for binary in ('/usr/bin/bwrap', '/usr/bin/python3'):
        info = os.stat(binary)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError('untrusted runtime')
    filter_bytes = seccomp_program()
    lockdown_bytes = seccomp_program(locked=True)
    if os.path.realpath('/tmp') != '/tmp':
        raise ValueError('unsupported temporary directory')
    # Only the supervisor owns stderr. Sandbox stderr is redirected to
    # /dev/null, so this bounded record cannot be forged by project code.
    planned_group = os.path.join(req['cgroup'], 'parallax-' + req['nonce'])
    planned_temp = os.path.join('/tmp', 'parallax-experiment-' + req['nonce'])
    ownership = dict(version=1, kind='ownership', nonce=req['nonce'],
                     group=planned_group, temporaryRoot=planned_temp)
    sys.stderr.write(json.dumps(ownership, separators=(',', ':')) + '\n')
    sys.stderr.flush()
    result = {'version': 1, 'kind': 'error', 'cleanup': 'complete'}
    group = None
    temp = None
    child = None
    try:
        group = group_create(req['cgroup'], req)
        if STOP:
            raise StopRequested()
        os.mkdir(planned_temp, 0o700)
        temp = planned_temp
        source = os.path.join(temp, 'input')
        control = os.path.join(temp, 'control')
        os.mkdir(source, 0o700)
        os.mkdir(control, 0o700)
        if req['mode'] == 'test':
            stage(req['source'], req['files'], source)
            if req.get('framework') == 'doctest' and req['testId'] not in {entry['path'] for entry in req['files']}:
                raise ValueError('doctest target missing from manifest')
            if req.get('framework') == 'pytest':
                if req['testId'].split('::')[0] not in {entry['path'] for entry in req['files']}:
                    raise ValueError('pytest target missing from manifest')
                adapter_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'causal-pytest.py')
                with open(adapter_path, 'rb') as incoming, open(os.path.join(control, 'causal-pytest.py'), 'xb') as outgoing:
                    shutil.copyfileobj(incoming, outgoing)
        with open(os.path.join(control, 'runner.py'), 'x', encoding='utf8') as stream:
            stream.write(RUNNER)
        with open(os.path.join(control, 'lockdown.py'), 'x', encoding='utf8') as stream:
            stream.write(LOCKDOWN)
        with open(os.path.join(control, 'lockdown.bpf'), 'xb') as stream:
            stream.write(lockdown_bytes)
        request = {key: req[key] for key in ('mode', 'diskBytes', 'timeoutMs', 'files')}
        request.update(hostNet=os.stat('/proc/self/ns/net').st_ino, hostPid=os.stat('/proc/self/ns/pid').st_ino)
        if req['mode'] == 'test':
            request.update(testId=req['testId'], category=req['category'])
            if req.get('framework') in ('pytest', 'doctest'):
                request['framework'] = req['framework']
        with open(os.path.join(control, 'request.json'), 'x', encoding='utf8') as stream:
            json.dump(request, stream, separators=(',', ':'))
        args = sandbox_args(req, source, control)
        def enter_group():
            write_control(os.path.join(group, 'cgroup.procs'), os.getpid())
        if STOP:
            result['kind'] = 'cancelled'
            raise InterruptedError()
        with tempfile.TemporaryFile() as filter_file:
            filter_file.write(filter_bytes)
            filter_file.flush()
            filter_file.seek(0)
            args[1:1] = ['--seccomp', str(filter_file.fileno())]
            child = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                     stderr=subprocess.DEVNULL, env={}, close_fds=True,
                                     pass_fds=(filter_file.fileno(),), preexec_fn=enter_group)
        deadline = time.monotonic() + req['timeoutMs'] / 1000
        output = bytearray()
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            while not STOP and time.monotonic() < deadline:
                if not selector.select(min(0.1, max(0, deadline - time.monotonic()))):
                    continue
                chunk = os.read(child.stdout.fileno(), MAX_RESULT + 1 - len(output))
                if not chunk:
                    try:
                        child.wait(timeout=max(0.01, min(1, deadline - time.monotonic())))
                    except subprocess.TimeoutExpired:
                        pass
                    break
                output.extend(chunk)
                if len(output) > MAX_RESULT:
                    break
            else:
                result['kind'] = 'cancelled' if STOP else 'timed-out'
        if result['kind'] == 'error' and len(output) <= MAX_RESULT and child.poll() == 0:
            try:
                parsed = json.loads(output)
                if (isinstance(parsed, dict) and parsed.get('version') == 1
                    and ((req['mode'] == 'probe' and parsed == {'version': 1, 'kind': 'probe', 'ok': True})
                         or (req['mode'] == 'test' and
                             (set(parsed) == {'version', 'kind', 'outcome'} and parsed.get('outcome') != 'target-failure'
                              or set(parsed) == {'version', 'kind', 'outcome', 'signature'}
                              and parsed.get('outcome') == 'target-failure'
                              and isinstance(parsed.get('signature'), str)
                              and re.fullmatch(r'[a-f0-9]{64}', parsed['signature']))
                             and parsed['kind'] == 'test' and parsed['outcome'] in ('pass', 'target-failure', 'other-failure')))):
                    result.update(parsed)
            except (ValueError, UnicodeError):
                pass
    except GroupCleanupError as error:
        group = error.group
        result['kind'] = 'error'
    except StopRequested:
        result['kind'] = 'cancelled'
    except (OSError, ValueError, subprocess.SubprocessError):
        if not STOP:
            result['kind'] = 'error'
    finally:
        failures = cleanup_resources(group, child, temp)
        if failures:
            result = dict(version=1, kind='error', cleanup='incomplete', **failures)
    return result

def main():
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    # If the extension host exits, request cleanup while the supervisor lives.
    libc = ctypes.CDLL(None, use_errno=True)
    parent = os.getppid()
    if libc.prctl(1, signal.SIGTERM, 0, 0, 0) != 0 or os.getppid() != parent:
        raise ValueError('parent death signal unavailable')
    raw = sys.stdin.buffer.read(MAX_REQUEST + 1)
    if len(raw) > MAX_REQUEST:
        raise ValueError('request exceeds limit')
    req = json.loads(raw)
    validate(req)
    return execute(req)

if __name__ == '__main__':
    try:
        answer = main()
    except BaseException:
        answer = {'version': 1, 'kind': 'error', 'cleanup': 'unknown'}
    sys.stdout.write(json.dumps(answer, separators=(',', ':')))
    sys.stdout.flush()
