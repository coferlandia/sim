"""Select focused native unit tests and verify their Vitest execution receipt."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys

PRODUCT_ROOTS = {
    "app", "lib", "components", "hooks", "stores", "blocks", "tools",
    "providers", "executor", "serializer", "connectors", "enrichments",
    "background", "ee", "emails", "triggers", "types",
}
GATE_FILES = {
    ".github/workflows/flow-development.yml",
    ".github/scripts/flow-development-scope.py",
    ".github/scripts/test-flow-development-scope.py",
}
SMOKE_SOURCE = "apps/sim/lib/api/server/routes/internal-json-route.ts"
SMOKE_TEST = "apps/sim/lib/api/server/routes/internal-json-route.test.ts"


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"Duplicate JSON key: {key}")
        result[key] = value
    return result


def read_mapping(body):
    body = body or ""
    marker = "\x60" * 3
    blocks = re.findall(
        rf"^{marker}flow-test-impact[ \t]*\r?\n(.*?)\r?\n^{marker}[ \t]*$",
        body, re.MULTILINE | re.DOTALL,
    )
    if len(blocks) != body.count(marker + "flow-test-impact") or len(blocks) > 1:
        raise ValueError("Expected at most one complete flow-test-impact block")
    if not blocks:
        return {}
    mapping = json.loads(blocks[0], object_pairs_hook=unique_object)
    if not isinstance(mapping, dict) or any(
        not isinstance(tests, list) or not tests
        or any(not isinstance(test, str) for test in tests)
        for tests in mapping.values()
    ):
        raise ValueError("Test Impact must map source paths to nonempty test path lists")
    return mapping


def product_kind(path):
    parts = PurePosixPath(path).parts
    if (
        len(parts) < 4 or parts[:2] != ("apps", "sim")
        or parts[2] not in PRODUCT_ROOTS
        or PurePosixPath(path).as_posix() != path
        or any(part in (".", "..") or part.startswith("-") for part in parts)
        or any(ord(char) < 32 or ord(char) == 127 or char == "\\" for char in path)
        or not path.endswith((".ts", ".tsx"))
    ):
        raise ValueError(f"Unsupported focused Development path: {path!r}")
    # Reject test infrastructure and non-unit surfaces, including nested helpers.
    if any(
        re.search(r"(?:^|[._-])(?:integration|e2e|live|vitest|playwright|fixtures?|mocks?|test[-_]?(?:helpers?|utils?|setup|config)|__tests__|__mocks__)(?:$|[._-])", part, re.I)
        for part in parts[3:]
    ):
        raise ValueError(f"Separate validation required: {path!r}")
    return "test" if path.endswith((".test.ts", ".test.tsx")) else "source"


def require_file(root, path):
    file = root / path
    if not file.is_file() or file.resolve() != file:
        raise ValueError(f"Missing, removed or symlinked file: {path!r}")


def select_scope(root, changed, mapping):
    root = root.resolve()
    changed = set(changed)
    kinds = {path: product_kind(path) for path in changed}
    sources = {path for path, kind in kinds.items() if kind == "source"}
    if set(mapping) - sources:
        raise ValueError("Test Impact contains a path that is not a changed source")
    tests = {path for path, kind in kinds.items() if kind == "test"}
    for path in changed:
        require_file(root, path)
    for source in sorted(sources):
        stem = source.rsplit(".", 1)[0]
        related = set(mapping.get(source, []))
        for suffix in (".test.ts", ".test.tsx"):
            candidate = stem + suffix
            if (root / candidate).exists():
                related.add(candidate)
        if not related:
            raise ValueError(f"Unresolved Test Impact for {source!r}")
        for test in related:
            if product_kind(test) != "test":
                raise ValueError(f"Not a native unit test: {test!r}")
            require_file(root, test)
        tests.update(related)
    if not tests:
        raise ValueError("No affected native unit tests")
    return sorted(tests), sorted(changed)


def verify_report(root, tests, report):
    root = root.resolve()
    expected = {str(root / test) for test in tests}
    seen = set()
    if report.get("success") is not True:
        raise ValueError("Vitest did not report success")
    for result in report["testResults"]:
        name = result["name"]
        if name not in expected or name in seen:
            raise ValueError(f"Unexpected or duplicate Vitest result: {name!r}")
        assertions = result["assertionResults"]
        if result["status"] != "passed" or not any(
            item["status"] == "passed" for item in assertions
        ) or any(item["status"] == "failed" for item in assertions):
            raise ValueError(f"No successful execution for {name!r}")
        seen.add(name)
    if not expected or seen != expected:
        raise ValueError(f"Missing Vitest results: {sorted(expected - seen)}")


def write_paths(file, paths):
    file.write_bytes(b"".join(os.fsencode(path) + b"\0" for path in paths))


def main():
    root = Path.cwd().resolve()
    temp = Path(os.environ["RUNNER_TEMP"])
    if sys.argv[1:] == ["select"]:
        changed = subprocess.check_output([
            "git", "diff", "--name-only", "--no-renames", "-z",
            os.environ["BASE_SHA"], os.environ["HEAD_SHA"],
        ]).decode().split("\0")
        changed = {path for path in changed if path}
        event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
        mapping = read_mapping(event["pull_request"]["body"])
        bootstrap = changed == GATE_FILES
        if bootstrap:
            if mapping:
                raise ValueError("Gate bootstrap does not admit a product mapping")
            for file in GATE_FILES:
                require_file(root, file)
            # Exercise the same source/test path and native checks on an unchanged
            # real source boundary. This is gate smoke, not product coverage.
            changed = {SMOKE_SOURCE, SMOKE_TEST}
        tests, sources = select_scope(root, changed, mapping)
        write_paths(temp / "flow-tests", [str(root / test) for test in tests])
        write_paths(temp / "flow-sources", sources)
        digest = hashlib.sha256(json.dumps(
            {"mapping": mapping, "tests": tests, "sources": sources},
            sort_keys=True, separators=(",", ":"),
        ).encode()).hexdigest()
        (temp / "flow-impact").write_text(digest)
        (temp / "flow-mode").write_text("bootstrap" if bootstrap else "product")
        print(f"Test Impact SHA256: {digest}")
        print(f"Validation mode: {'bootstrap' if bootstrap else 'product'}")
        for test in tests:
            print(f"Selected test: {test!r}")
    elif sys.argv[1:] == ["verify"]:
        paths = (temp / "flow-tests").read_bytes().decode().split("\0")
        tests = [str(Path(path).relative_to(root)) for path in paths if path]
        verify_report(root, tests, json.loads((temp / "flow-vitest.json").read_text()))
        print(f"Verified exact executed native unit files: {len(tests)}")
    else:
        raise ValueError("Expected select or verify")


if __name__ == "__main__":
    main()
