"""Structured, cooperative pytest adapter for the isolated experiment runner."""
import hashlib
import json
import os
import sys


def run_pytest(request, root='/work'):
    # Import the system package before making the project importable.
    try:
        import pytest
    except ModuleNotFoundError as error:
        if error.name != 'pytest':
            raise
        return {'version': 1, 'kind': 'error'}
    sys.path.insert(0, root)

    class Evidence:
        def __init__(self):
            self.invalid = False
            self.phases = []
            self.failure = None

        def pytest_collectreport(self, report):
            if not report.passed:
                self.invalid = True

        @pytest.hookimpl(hookwrapper=True)
        def pytest_runtest_makereport(self, item, call):
            result = yield
            report = result.get_result()
            if item.nodeid != request['testId'] or hasattr(report, 'wasxfail'):
                self.invalid = True
            self.phases.append((report.when, report.outcome))
            if call.when == 'call' and call.excinfo is not None:
                typ = call.excinfo.type
                location = None
                trace = call.excinfo.value.__traceback__
                while trace is not None:
                    filename = trace.tb_frame.f_code.co_filename
                    relative = os.path.relpath(filename, root).replace(os.sep, '/')
                    if os.path.isabs(filename) and relative != '..' and not relative.startswith('../') and not os.path.isabs(relative):
                        location = (relative, trace.tb_lineno)
                    trace = trace.tb_next
                category = 'assertion' if issubclass(typ, AssertionError) else 'error'
                value = (typ.__module__, typ.__qualname__, location)
                self.failure = (category, hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest())

    evidence = Evidence()
    os.environ['PYTEST_DISABLE_PLUGIN_AUTOLOAD'] = '1'
    code = pytest.main(['--rootdir=' + root, '-o', 'addopts=', '-p', 'no:cacheprovider',
                        '-q', request['testId']], plugins=[evidence])
    response = {'version': 1, 'kind': 'test', 'outcome': 'other-failure'}
    if evidence.invalid or len(evidence.phases) != 3:
        return response
    setup, call, teardown = evidence.phases
    if setup != ('setup', 'passed') or teardown != ('teardown', 'passed') or call[0] != 'call':
        return response
    if code == 0 and call[1] == 'passed' and evidence.failure is None:
        response['outcome'] = 'pass'
    elif code == 1 and call[1] == 'failed' and evidence.failure and evidence.failure[0] == request['category']:
        response.update(outcome='target-failure', signature=evidence.failure[1])
    return response
