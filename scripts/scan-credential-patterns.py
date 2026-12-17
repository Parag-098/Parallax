"""Report high-confidence credential patterns without printing matching values."""
import argparse
import json
import re
import subprocess
from pathlib import Path
from zipfile import ZipFile

PATTERNS = {
    'private-key': re.compile(rb'-----BEGIN (?:(?:RSA|EC|OPENSSH|DSA|ENCRYPTED) )?PRIVATE KEY-----'),
    'aws-access-key': re.compile(rb'\b(?:AKIA|ASIA)[A-Z0-9]{16}\b'),
    'github-token': re.compile(rb'\bgh[pousr]_[A-Za-z0-9]{36,}\b'),
    'openai-key': re.compile(rb'\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b'),
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--vsix', type=Path, required=True)
    parser.add_argument('--report', type=Path)
    parser.add_argument('--fail-on-package', action='store_true', help='Exit unsuccessfully if the VSIX contains a credential pattern')
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    files = subprocess.check_output(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd=root)
    findings, scanned, skipped = [], 0, 0

    def check(name, data):
        for kind, pattern in PATTERNS.items():
            if pattern.search(data):
                findings.append({'path': name, 'kind': kind})

    for name in sorted(set(files.decode('utf-8', 'surrogateescape').split('\0'))):
        if not name:
            continue
        file = root / name
        if not file.is_file() or file.stat().st_size > 5 * 1024 * 1024:
            skipped += 1
            continue
        data = file.read_bytes()
        if b'\0' in data[:8192]:
            skipped += 1
            continue
        scanned += 1
        check(name, data)
    with ZipFile(args.vsix) as archive:
        for name in archive.namelist():
            if not name.endswith('/') and archive.getinfo(name).file_size <= 12 * 1024 * 1024:
                check('vsix:' + name, archive.read(name))
    report = {'scope': 'Git tracked and unignored text files plus VSIX entries', 'filesScanned': scanned,
              'filesSkipped': skipped, 'findings': findings,
              'limitation': 'Pattern matching cannot establish absence of secrets.'}
    output = json.dumps(report, indent=2) + '\n'
    if args.report:
        args.report.write_text(output, encoding='utf-8')
    print(output, end='')
    if args.fail_on_package and any(item['path'].startswith('vsix:') for item in findings):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
