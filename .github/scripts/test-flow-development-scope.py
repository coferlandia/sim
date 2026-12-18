"""Regression contract for the focused Development gate."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location(
    "flow_development_scope", Path(__file__).with_name("flow-development-scope.py")
)
scope = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scope)

ROUTE = "apps/sim/app/api/flow/workspaces/[workspaceId]/summary/route.ts"
ROUTE_TEST = ROUTE.removesuffix(".ts") + ".test.ts"
CONTRACT = "apps/sim/lib/api/contracts/flow.ts"
OTHER_TEST = "apps/sim/lib/api/server/routes/internal-json-route.test.ts"


class ScopeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for name in (ROUTE, ROUTE_TEST, CONTRACT, OTHER_TEST):
            self.touch(name)

    def touch(self, name):
        file = self.root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.touch()

    def test_explicit_mapping_and_adjacent_test(self):
        tests, sources = scope.select_scope(
            self.root, [ROUTE, CONTRACT, ROUTE_TEST], {CONTRACT: [ROUTE_TEST]}
        )
        self.assertEqual(set(tests), {ROUTE_TEST})
        self.assertEqual(set(sources), {ROUTE, CONTRACT, ROUTE_TEST})

    def test_unrelated_test_does_not_mask_untested_source(self):
        with self.assertRaises(ValueError):
            scope.select_scope(self.root, [CONTRACT, OTHER_TEST], {})

    def test_missing_explicit_test_is_rejected(self):
        with self.assertRaises(ValueError):
            scope.select_scope(
                self.root, [CONTRACT], {CONTRACT: ["apps/sim/lib/missing.test.ts"]}
            )

    def test_mapping_cannot_target_nonunit_test(self):
        for name in (
            "apps/sim/lib/example.live.test.ts",
            "apps/sim/lib/example.integration.test.ts",
            "apps/sim/lib/example.e2e.test.ts",
        ):
            with self.subTest(name=name):
                self.touch(name)
                with self.assertRaises(ValueError):
                    scope.select_scope(self.root, [CONTRACT], {CONTRACT: [name]})

    def test_unsupported_paths_rejected_even_with_unit_test(self):
        for name in (
            "apps/sim/vitest.config.ts",
            "apps/sim/vitest.setup.ts",
            "apps/sim/scripts/check.ts",
            "apps/sim/lib/example.live.test.ts",
            "apps/sim/lib/example.integration.test.ts",
            "apps/sim/lib/example.e2e.test.ts",
            "apps/sim/package.json",
            "apps/sim/lib/../lib/example.ts",
        ):
            with self.subTest(name=name):
                self.touch(name)
                with self.assertRaises(ValueError):
                    scope.select_scope(self.root, [name, OTHER_TEST], {})

    def test_deleted_source_is_rejected(self):
        (self.root / ROUTE).unlink()
        with self.assertRaises(ValueError):
            scope.select_scope(self.root, [ROUTE, ROUTE_TEST], {})

    def test_no_affected_tests_is_rejected(self):
        with self.assertRaises(ValueError):
            scope.select_scope(self.root, [], {})

    def test_symlink_is_rejected(self):
        link = self.root / "apps/sim/lib/link.test.ts"
        link.symlink_to(self.root / OTHER_TEST)
        with self.assertRaises(ValueError):
            scope.select_scope(self.root, ["apps/sim/lib/link.test.ts"], {})

    def test_pr_mapping_is_data_not_a_command(self):
        body = 'Test Impact\n\n' + '\x60'*3 + 'flow-test-impact\n' + (
            '{"' + CONTRACT + '":["' + ROUTE_TEST + '"]}'
        ) + '\n' + '\x60'*3
        self.assertEqual(scope.read_mapping(body), {CONTRACT: [ROUTE_TEST]})
        self.assertEqual(scope.read_mapping("No mapping"), {})
        with self.assertRaises(ValueError):
            scope.read_mapping(body + "\n" + body)
        with self.assertRaises(ValueError):
            scope.read_mapping(body.replace('["', '"').replace('"]', '"'))


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def report(self, files):
        return {
            "success": True,
            "testResults": [
                {
                    "name": str(self.root / name),
                    "status": "passed",
                    "assertionResults": [{"status": status} for status in statuses],
                }
                for name, statuses in files
            ],
        }

    def test_exact_files_with_passed_assertions(self):
        scope.verify_report(self.root, [ROUTE_TEST, OTHER_TEST], self.report([
            (ROUTE_TEST, ["passed", "pending"]), (OTHER_TEST, ["passed"]),
        ]))

    def test_missing_skipped_unexpected_or_duplicate_file_fails(self):
        for files in (
            [(ROUTE_TEST, ["passed"])],
            [(ROUTE_TEST, ["passed"]), (OTHER_TEST, ["pending"])],
            [(ROUTE_TEST, ["passed"]), (OTHER_TEST, [])],
            [(ROUTE_TEST, ["passed"]), (OTHER_TEST, ["passed"]), (CONTRACT, ["passed"])],
            [(ROUTE_TEST, ["passed"]), (OTHER_TEST, ["passed"]), (OTHER_TEST, ["passed"])],
        ):
            with self.subTest(files=files), self.assertRaises(ValueError):
                scope.verify_report(self.root, [ROUTE_TEST, OTHER_TEST], self.report(files))

    def test_failed_report_is_rejected(self):
        report = self.report([(ROUTE_TEST, ["passed"])])
        report["success"] = False
        with self.assertRaises(ValueError):
            scope.verify_report(self.root, [ROUTE_TEST], report)


if __name__ == "__main__":
    unittest.main()
