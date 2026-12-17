"""Generate the completion matrix from the task inventory and acceptance map.

Edit docs/requirement-matrix-map.tsv to update paths, entry points and gaps.
Run with Python 3 from any directory. No network or build is required.
"""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
MAP = ROOT / "docs/requirement-matrix-map.tsv"
OUTPUT = ROOT / "docs/REQUIREMENT_MATRIX.md"
STATUS = {
    "DONE": "VERIFIED",
    "PARTIAL": "PARTIALLY IMPLEMENTED",
    "PLANNED": "NOT STARTED",
    "IN PROGRESS": "IN PROGRESS",
    "RESEARCH": "IN PROGRESS",
}
ACCEPT_STATUS = {
    "Implemented": "VERIFIED",
    "Partial": "PARTIALLY IMPLEMENTED",
    "Planned": "NOT STARTED",
    "Research": "IN PROGRESS",
}
DISPLAY_STATUS = {
    "VERIFIED": "IMPLEMENTED AND VERIFIED",
    "IMPLEMENTED — UNVERIFIED": "IMPLEMENTED BUT EXTERNALLY UNVERIFIED",
    "PARTIALLY IMPLEMENTED": "PARTIALLY IMPLEMENTED",
    "NOT STARTED": "NOT IMPLEMENTED",
    "IN PROGRESS": "PARTIALLY IMPLEMENTED",
    "BLOCKED — EXTERNAL DEPENDENCY": "BLOCKED BY EXTERNAL DEPENDENCY",
    "OUTSIDE CURRENT RELEASE SCOPE": "OUTSIDE CURRENT RELEASE SCOPE",
}
# Each criterion maps to the inventory tasks which supply its evidence.
CRITERION_TASKS = {
    1: "TOOL-001 RELEASE-001", 2: "CORE-006 TEST-001",
    3: "RELEASE-001 COMPAT-001", 4: "AUD-002 CORE-002 TEST-001",
    5: "CORE-002 CORE-005 BLACKBOX-001", 6: "CORE-003 TIME-001",
    7: "TIME-003 CORE-003", 8: "TIME-002 TIME-005 TEMP-002",
    9: "BLACKBOX-001 BLACKBOX-002 BLACKBOX-003 AGENT-002",
    10: "VER-001 VER-002", 11: "VER-003 VER-004",
    12: "CAUSAL-001 CAUSAL-002 CAUSAL-003 EXP-001",
    13: "REC-003", 14: "REC-001 REC-002 CORE-007",
    15: "AGENT-001 AGENT-002", 16: "AGENT-002 RISK-001",
    17: "RISK-001", 18: "EXP-001", 19: "TEMP-001 TEMP-002",
    20: "MEM-001", 21: "INTEROP-001", 22: "INTEROP-002",
    23: "EXPORT-001", 24: "CORE-004 CORE-003",
    25: "PRIV-001 CORE-007", 26: "UI-001",
    27: "TEST-001", 28: "TEST-001 COMPAT-001 CI-001",
    29: "TEST-001 CAUSAL-003 REC-003", 30: "PRIV-001 TEST-001",
    31: "PERF-001 CORE-003", 32: "TEST-001 CORE-001 REC-002",
    33: "ACCEPT-001 REVIEW-001 RELEASE-001", 34: "DOC-001 DOC-002 OSS-001",
    35: "RELEASE-001 COMPAT-001", 36: "DEMO-001",
    37: "RELEASE-001 OSS-001", 38: "PRIV-001 TEST-001",
    39: "COMPAT-001 DOC-002", 40: "ACCEPT-001 REVIEW-001",
}
CRITERION_TEXT = [
    "The repository builds from a clean dependency installation.",
    "The extension activates successfully.",
    "The production extension package installs successfully where local tooling permits.",
    "Existing useful functionality remains operational.",
    "Development history records correctly.",
    "Historical workspace reconstruction is accurate.",
    "Checkpoints work.",
    "Historical search works.",
    "The Development Black Box works with supported capture sources.",
    "Verification outcomes are associated with correct workspace states.",
    "Last Known Working State works.",
    "Causal Rewind isolates reproducible regression-inducing changes in representative test scenarios.",
    "Selective recovery preserves unrelated changes in supported scenarios.",
    "Recovery conflicts and failures are handled safely.",
    "Agent task recording works through verified integration mechanisms.",
    "Unsupported attribution is clearly identified.",
    "Risk detection produces evidence-backed warnings.",
    "Parallel development universes work.",
    "Historical structural search works for documented supported languages.",
    "Development memory is evidence-linked.",
    "The CLI works.",
    "The MCP server works.",
    "Reproducible bug packages work.",
    "Storage quotas and maintenance work.",
    "Privacy controls work.",
    "The UI is coherent and functional.",
    "Meaningful unit tests pass.",
    "Integration tests pass.",
    "End-to-end workflows pass.",
    "Security tests pass.",
    "Performance benchmarks have been executed and documented.",
    "Critical data integrity invariants are tested.",
    "No known unresolved release-blocking defects remain.",
    "Documentation matches actual functionality.",
    "The extension package contains the required runtime files.",
    "Demonstration scenarios execute successfully.",
    "Release artifacts and publication instructions exist.",
    "No secrets are included in the repository or packaged release.",
    "Known platform limitations are accurately documented.",
    "Every mandatory requirement has corresponding implementation and verification evidence.",
]
# Current code contains a regression comparison and multi-file planner.
# Their full acceptance and integrated validation remain outstanding.
STATUS_OVERRIDES = {
    "CAUSAL-003": "PARTIALLY IMPLEMENTED",
    "REC-003": "PARTIALLY IMPLEMENTED",
}
CRITERION_OVERRIDES = {
    1: "VERIFIED",
    2: "VERIFIED",
    3: "VERIFIED",
    12: "PARTIALLY IMPLEMENTED",
    34: "PARTIALLY IMPLEMENTED",
    35: "VERIFIED",
    40: "PARTIALLY IMPLEMENTED",
}


def table_rows(filename):
    for line in (ROOT / filename).read_text(encoding="utf-8-sig").splitlines():
        if line.startswith("|") and line.endswith("|"):
            yield [cell.strip() for cell in line[1:-1].split("|")]


def expand(token):
    kind, name = token.split(":", 1)
    if kind == "c":
        return "src/core/" + name + ".ts"
    if kind == "s":
        return "src/" + name
    if kind == "t":
        return "test/" + (name if name.endswith(".ts") else name + ".test.ts")
    if kind == "d":
        return "docs/" + name
    if kind == "r":
        return name
    raise ValueError("Unknown path prefix: " + token)


def links(field):
    values = [x.strip() for x in field.split(",") if x.strip()]
    result = []
    for token in values:
        path = expand(token)
        if not (ROOT / path).is_file():
            raise ValueError("Missing path " + path)
        result.append("[" + path + "](../" + path + ")")
    return ", ".join(result) or "No automated test mapped"


def excerpt(text, limit=340):
    text = text.replace("\n", " ").strip()
    if len(text) <= limit:
        return text
    end = text.rfind(". ", 0, limit)
    return text[:end + 1] if end > 70 else text[:limit].rsplit(" ", 1)[0] + "…"


def main():
    tasks = {row[0]: row for row in table_rows("TASKS.md")
             if re.fullmatch(r"[A-Z]+-\d{3}", row[0])}
    mapping = {}
    for line in MAP.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        fields = [field.strip() for field in line.split("|")]
        if len(fields) != 5 or fields[0] in mapping:
            raise ValueError("Invalid or duplicate map row: " + line)
        mapping[fields[0]] = fields[1:]
    if set(tasks) != set(mapping):
        raise ValueError("Task map mismatch: " + repr(set(tasks) ^ set(mapping)))
    criteria = {int(row[0]): row for row in table_rows("RELEASE_ACCEPTANCE.md")
                if row[0].isdigit()}
    if set(criteria) != set(range(1, 41)):
        raise ValueError("Expected all 40 acceptance criteria")
    out = [
        "# Requirement completion matrix", "",
        "This is the authoritative cross reference for the master directive. "
        "The task inventory holds the detailed evidence and the acceptance document "
        "holds the original criterion wording. A status applies to its named scope. "
        "Earlier host and package results do not verify newer changes.", "",
        "## Status meanings", "",
        "- NOT IMPLEMENTED means the required implementation has not started.",
        "- PARTIALLY IMPLEMENTED means some required behavior exists and gaps remain.",
        "- IMPLEMENTED BUT EXTERNALLY UNVERIFIED means code exists without sufficient external verification.",
        "- IMPLEMENTED AND VERIFIED means the named scope has observed verification evidence.",
        "- BLOCKED BY EXTERNAL DEPENDENCY means an identified external dependency prevents progress.",
        "- OUTSIDE CURRENT RELEASE SCOPE applies to macOS compatibility and verification.", "",
        "## Maintenance", "",
        "Edit [TASKS.md](../TASKS.md) and [the path and gap map](requirement-matrix-map.tsv), "
        "then run python scripts/generate-requirement-matrix.py. "
        "The generator checks task coverage, criterion coverage and referenced files. "
        "Update criterion mappings and status overrides in the generator when scope changes. "
        "Detailed evidence remains in [TASKS.md](../TASKS.md), [TEST_MATRIX.md](../TEST_MATRIX.md) "
        "and [RELEASE_ACCEPTANCE.md](../RELEASE_ACCEPTANCE.md).", "",
        "## Original acceptance criteria", "",
        "Task links expand to source paths, entry points, tests, dependencies and remaining work below. "
        "All unmet mandatory criteria block full release acceptance.", "",
        "| ID and criterion | Status | Evidence and dependencies | Release blocking |",
        "|---|---|---|---|",
    ]
    for number in range(1, 41):
        row = criteria[number]
        status = CRITERION_OVERRIDES.get(number, ACCEPT_STATUS[row[2]])
        ids = CRITERION_TASKS[number].split()
        if any(task not in tasks for task in ids):
            raise ValueError("Unknown criterion dependency")
        refs = ", ".join("[" + task + "](#task-" + task.lower() + ")" for task in ids)
        evidence = excerpt(row[3]).replace("|", "\\|")
        out.append("| 34-" + str(number).zfill(2) + " · " + CRITERION_TEXT[number - 1] + " | " + DISPLAY_STATUS[status] +
                   " | " + refs + "<br>" + evidence + " | " +
                   ("No, for the verified scope" if status == "VERIFIED" else "Yes") + " |")
    out += ["", "## Task requirements", ""]
    for task, row in tasks.items():
        source, entry, tests, gap = mapping[task]
        status = STATUS_OVERRIDES.get(task, STATUS[row[3]])
        depends = row[2]
        evidence = excerpt(row[4])
        out += [
            '<a id="task-' + task.lower() + '"></a>',
            "### " + task, "",
            "- **Status** " + DISPLAY_STATUS[status],
            "- **Source** " + links(source),
            "- **Entry points** " + entry,
            "- **Tests** " + links(tests),
            "- **Recorded evidence** " + evidence + " See [task inventory](../TASKS.md) for the full record.",
            "- **Dependencies** " + depends,
            "- **Remaining work** " + gap,
            "- **Release blocking** " + ("No, for the verified scope" if status == "VERIFIED" else "Yes"),
            "",
        ]
    generated = "\n".join(out)
    if "--check" in sys.argv:
        if not OUTPUT.is_file() or OUTPUT.read_text(encoding="utf-8") != generated:
            raise SystemExit("Requirement matrix is out of date")
    else:
        OUTPUT.write_text(generated, encoding="utf-8")
    print(f"Mapped {len(tasks)} tasks and {len(criteria)} acceptance criteria")


if __name__ == "__main__":
    main()
