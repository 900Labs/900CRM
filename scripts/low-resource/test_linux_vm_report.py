"""Exercise the VM result checks on hosts without QEMU."""

import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from linux_vm_report import MEMORY_PHASES, RESTORE_MEMORY_PHASES, validate


SUCCESS = "CRM_VM_GUEST_EXIT=0\n[  218.27] reboot: Power down\n"
CHECKPOINT = dict(app_pss_kib=95000, webkit_pss_kib=205000, combined_pss_kib=300000)
PHASE_PEAK = dict(CHECKPOINT, **{
    f"{process}_pss_{component}_kib": None
    for process in ("app", "webkit", "combined") for component in ("anon", "file", "shmem")
})
PHASES = (*MEMORY_PHASES, "contacts_return", "shutdown")
OBSERVATION = dict(attempts=2, nodes=33, first_probe_s=0.01, probe_s=0.04)
SAMPLE = dict(
    startup_usable_s=3, window_mapped_s=1, contacts_ready_s=0.6,
    contacts_filter_s=0.2, pipeline_ready_s=0.5, pipeline_filter_s=0.2,
    picker_open_s=0.5, picker_cancel_s=0.5, quit_s=0.3, quit_status=0,
    peak_app_pss_kib=100000, peak_webkit_pss_kib=220000,
    peak_combined_pss_kib=300000, peak_combined_rss_kib=570000,
    peak_webkit_processes=2,
    memory_samples=10, peak_memory_access_denied=0, db_integrity="ok",
    memory_phases={name: dict(samples=1, complete_samples=1, peak=PHASE_PEAK) for name in PHASES},
    memory_overall_peak=dict(phase="startup", **PHASE_PEAK),
    memory_at_checkpoints={key: CHECKPOINT for key in (
        "startup_usable", "contacts_ready", "contacts_filter", "pipeline_ready",
        "pipeline_filter", "picker_open", "picker_cancel",
    )},
    accessibility_observations={key: OBSERVATION for key in ("startup", "contacts_ready", "contacts_filter")},
)


def attributed_sample():
    processes = [
        dict(pid=10, comm="ninehundredcrm", role="app", pss_kib=95000),
        dict(pid=11, comm="WebKitWebProces", role="webkit_renderer", pss_kib=170000),
        dict(pid=12, comm="WebKitNetworkPr", role="webkit_network", pss_kib=30000),
        dict(pid=13, comm="WebKitGPUProces", role="webkit_other", pss_kib=5000),
    ]
    metrics = copy.deepcopy(SAMPLE)
    metrics.update(memory_attribution_version=1, app_pid=10, peak_webkit_processes=3,
                   peak_memory_unexpected_app_processes=0)
    for name, row in metrics["memory_at_checkpoints"].items():
        metrics["memory_at_checkpoints"][name] = dict(
            row, webkit_processes=3, memory_access_denied=0, memory_incomplete_process_reads=0,
            memory_unexpected_app_processes=0, memory_processes=copy.deepcopy(processes),
        )
    for phase in metrics["memory_phases"].values():
        phase["peak"] = dict(phase["peak"], memory_processes=copy.deepcopy(processes))
    metrics["memory_overall_peak"]["memory_processes"] = copy.deepcopy(processes)
    return metrics


class ReportTest(unittest.TestCase):
    def test_reads_versioned_attribution_with_additional_helper_and_legacy_reports(self):
        self.assertEqual(validate(SUCCESS, attributed_sample(), False), [])
        self.assertEqual(validate(SUCCESS, SAMPLE, False), [])

    def test_cli_requires_attribution_for_live_runs_and_labels_historical_replay(self):
        stripped = attributed_sample()
        for key in ("memory_attribution_version", "app_pid", "peak_memory_unexpected_app_processes"):
            del stripped[key]
        for row in stripped["memory_at_checkpoints"].values():
            del row["memory_processes"]
            del row["memory_unexpected_app_processes"]
        for phase in stripped["memory_phases"].values():
            del phase["peak"]["memory_processes"]
        del stripped["memory_overall_peak"]["memory_processes"]

        with tempfile.TemporaryDirectory() as output:
            path = Path(output)
            script = Path(__file__).with_name("linux_vm_report.py")

            def replay(metrics, *args):
                (path / "serial.log").write_text(f"{SUCCESS}CRM_VM_METRICS={json.dumps(metrics)}\n")
                return subprocess.run([sys.executable, "-B", script, output, "0", *args],
                                      capture_output=True, text=True, timeout=10)

            historical = replay(stripped)
            self.assertEqual(historical.returncode, 0, historical.stderr)
            self.assertIn("Legacy guest report", historical.stderr)
            live = replay(stripped, "--require-attribution")
            self.assertNotEqual(live.returncode, 0)
            self.assertIn("requires memory attribution version 1", live.stderr)
            self.assertEqual(json.loads((path / "metrics.json").read_text()), stripped)
            live = replay(attributed_sample(), "--require-attribution")
            self.assertEqual(live.returncode, 0, live.stderr)
            self.assertNotIn("Legacy", live.stderr)

    def test_rejects_missing_or_invalid_attribution_metadata(self):
        for field, value in (("memory_attribution_version", None), ("memory_attribution_version", 2),
                             ("app_pid", None), ("app_pid", 11),
                             ("peak_webkit_processes", None), ("peak_memory_unexpected_app_processes", 1)):
            metrics = attributed_sample()
            if value is None:
                del metrics[field]
            else:
                metrics[field] = value
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                validate(SUCCESS, metrics, False)

    def test_rejects_missing_roles_or_bad_process_totals_at_checkpoints_and_peaks(self):
        for snapshot in ("checkpoint", "peak"):
            for change in (
                lambda p: None,
                lambda p: [p[0], dict(p[2], pss_kib=200000), p[3]],  # no renderer
                lambda p: [p[0], dict(p[1], pss_kib=200000), p[3]],  # no network helper
                lambda p: [p[0], *p[1:], dict(p[0], pid=14, pss_kib=0)],
                lambda p: [p[0], dict(p[1], pid=p[0]["pid"]), *p[2:]],
                lambda p: [p[0], dict(p[1], role="webkit_other"), *p[2:]],
                lambda p: [p[0], *p[1:3], dict(p[3], pss_kib=4999)],
            ):
                metrics = attributed_sample()
                row = (metrics["memory_at_checkpoints"]["contacts_ready"] if snapshot == "checkpoint"
                       else metrics["memory_phases"]["contacts_navigation"]["peak"])
                row["memory_processes"] = change(row["memory_processes"])
                with self.subTest(snapshot=snapshot, processes=row["memory_processes"]), self.assertRaisesRegex(ValueError, "contacts_"):
                    validate(SUCCESS, metrics, False)

    def test_requires_a_complete_clean_shutdown(self):
        for log in ("", "CRM_VM_GUEST_EXIT=0\n", SUCCESS.replace("=0", "=1"),
                    "Kernel panic\n" + SUCCESS, "CRM_VM_POWEROFF_FAILED\n" + SUCCESS):
            with self.subTest(log=log), self.assertRaises(ValueError):
                validate(log, SAMPLE, False)

    def test_incomplete_measurements_and_failed_checks_are_invalid(self):
        for change in (dict(contacts_ready_s=0), dict(peak_combined_pss_kib=None),
                       dict(pipeline_ready_s=float("nan")), dict(memory_samples=2), dict(memory_samples=10.0),
                       dict(quit_status=1), dict(db_integrity="failed"), dict(peak_memory_access_denied=1)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate(SUCCESS, {**SAMPLE, **change}, False)

    def test_restore_cannot_be_skipped_if_requested(self):
        self.assertEqual(validate(SUCCESS, SAMPLE, False), [])
        with self.assertRaises(ValueError):
            validate(SUCCESS, SAMPLE, True)
        restored = dict(SAMPLE, restore_cancel_s=0.5)
        with self.assertRaisesRegex(ValueError, "restore_cancel"):
            validate(SUCCESS, restored, True)
        restored["memory_at_checkpoints"] = dict(SAMPLE["memory_at_checkpoints"], restore_cancel=CHECKPOINT)
        restored["memory_phases"] = dict(SAMPLE["memory_phases"], **{
            name: dict(samples=1, complete_samples=1, peak=PHASE_PEAK) for name in RESTORE_MEMORY_PHASES
        })
        restored["memory_samples"] += len(RESTORE_MEMORY_PHASES)
        self.assertEqual(validate(SUCCESS, restored, True), [])

    def test_requires_consistent_memory_at_each_populated_screen(self):
        for change in (None, {}, dict(CHECKPOINT, app_pss_kib=True), dict(CHECKPOINT, webkit_pss_kib=0),
                       dict(CHECKPOINT, combined_pss_kib=300001), dict(CHECKPOINT, app_pss_kib=100001)):
            checkpoints = dict(SAMPLE["memory_at_checkpoints"], contacts_filter=change)
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "contacts_filter"):
                validate(SUCCESS, dict(SAMPLE, memory_at_checkpoints=checkpoints), False)

    def test_requires_usable_accessibility_counts_and_times(self):
        for change in (None, {}, dict(OBSERVATION, attempts=0), dict(OBSERVATION, nodes=-1),
                       dict(OBSERVATION, probe_s=float("nan")), dict(OBSERVATION, first_probe_s=0.05),
                       dict(OBSERVATION, probe_s=3.001)):
            observations = dict(SAMPLE["accessibility_observations"], startup=change)
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "startup"):
                validate(SUCCESS, dict(SAMPLE, accessibility_observations=observations), False)
        observations = dict(SAMPLE["accessibility_observations"], contacts_filter=dict(OBSERVATION, probe_s=0.21))
        with self.assertRaisesRegex(ValueError, "contacts_filter"):
            validate(SUCCESS, dict(SAMPLE, accessibility_observations=observations), False)

    def test_phase_counts_and_peaks_must_agree(self):
        cases = (
            ("samples", -1), ("samples", True), ("samples", 0),
            ("complete_samples", 0), ("complete_samples", 2), ("peak", None),
            ("peak", dict(PHASE_PEAK, combined_pss_kib=300001)),
            ("peak", dict(PHASE_PEAK, app_pss_kib=100001, combined_pss_kib=305001)),
            ("peak", dict(PHASE_PEAK, app_pss_anon_kib=-1)),
            ("peak", dict(PHASE_PEAK, app_pss_anon_kib=1, webkit_pss_anon_kib=2,
                          combined_pss_anon_kib=4)),
        )
        for key, value in cases:
            metrics = copy.deepcopy(SAMPLE)
            metrics["memory_phases"]["contacts_navigation"][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                validate(SUCCESS, metrics, False)
        for field, value in (("memory_samples", 11), ("memory_overall_peak", None),
                             ("memory_overall_peak", dict(phase="missing", **PHASE_PEAK))):
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate(SUCCESS, dict(SAMPLE, **{field: value}), False)
        metrics = copy.deepcopy(SAMPLE)
        metrics["memory_phases"]["startup"]["peak"]["app_pss_anon_kib"] = 1
        with self.assertRaises(ValueError):
            validate(SUCCESS, metrics, False)

    def test_incomplete_and_shutdown_samples_are_valid(self):
        metrics = copy.deepcopy(SAMPLE)
        metrics["memory_phases"]["startup"]["samples"] = 2
        metrics["memory_phases"]["shutdown"] = dict(samples=1, complete_samples=0, peak=None)
        metrics["memory_samples"] += 1
        metrics["peak_combined_pss_kib"] = 400000  # partial sample can be larger
        self.assertEqual(validate(SUCCESS, metrics, False), [])

    def test_overall_peak_must_match_the_largest_complete_phase(self):
        metrics = copy.deepcopy(SAMPLE)
        bigger = dict(PHASE_PEAK, app_pss_kib=100000, combined_pss_kib=305000)
        metrics["memory_phases"]["contacts_filtering"]["peak"] = bigger
        metrics["peak_combined_pss_kib"] = 305000
        with self.assertRaisesRegex(ValueError, "overall"):
            validate(SUCCESS, metrics, False)
        metrics["memory_overall_peak"] = dict(phase="contacts_filtering", **bigger)
        self.assertEqual(validate(SUCCESS, metrics, False), [])

    def test_component_totals_and_rounding(self):
        metrics = copy.deepcopy(SAMPLE)
        peak = metrics["memory_phases"]["startup"]["peak"]
        peak.update(app_pss_anon_kib=90000, app_pss_file_kib=4998, app_pss_shmem_kib=0,
                    webkit_pss_anon_kib=200000, webkit_pss_file_kib=4996, webkit_pss_shmem_kib=0,
                    combined_pss_anon_kib=290000, combined_pss_file_kib=9994,
                    combined_pss_shmem_kib=0)
        metrics["memory_overall_peak"] = dict(phase="startup", **peak)
        self.assertEqual(validate(SUCCESS, metrics, False), [])
        for field, value in (("app_pss_file_kib", 4997), ("webkit_pss_file_kib", 4995)):
            bad = copy.deepcopy(metrics)
            row = bad["memory_phases"]["startup"]["peak"]
            row[field] = value
            row["combined_pss_file_kib"] -= 1
            bad["memory_overall_peak"] = dict(phase="startup", **row)
            with self.subTest(field=field), self.assertRaises(ValueError):
                validate(SUCCESS, bad, False)
        bad = copy.deepcopy(SAMPLE)
        bad["memory_phases"]["startup"]["peak"]["app_pss_anon_kib"] = 95001
        with self.assertRaisesRegex(ValueError, "Excessive"):
            validate(SUCCESS, bad, False)

    def test_complete_peaks_and_checkpoint_errors(self):
        with self.assertRaisesRegex(ValueError, "complete-sample"):
            validate(SUCCESS, dict(SAMPLE, peak_combined_pss_kib=300001), False)
        for key in ("memory_access_denied", "memory_incomplete_process_reads"):
            for value in (1, None, False):
                metrics = copy.deepcopy(SAMPLE)
                metrics["memory_at_checkpoints"]["startup_usable"][key] = value
                with self.subTest(key=key, value=value), self.assertRaisesRegex(ValueError, key):
                    validate(SUCCESS, metrics, False)
        with self.assertRaisesRegex(ValueError, "overall"):
            validate(SUCCESS, dict(SAMPLE, memory_overall_peak={"phase": []}), False)

    def test_time_and_decimal_mb_goals_are_advisory(self):
        slow = copy.deepcopy(SAMPLE)
        slow.update(startup_usable_s=5, contacts_filter_s=0.3, peak_combined_pss_kib=511126,
                    memory_samples=11)
        slow["memory_phases"]["startup"]["samples"] = 2
        warnings = validate(SUCCESS, slow, False)
        self.assertEqual(len(warnings), 3)
        self.assertEqual(warnings[-1], "Raw incomplete app and WebKit PSS reached 523.4 MB, "
                         "with a complete peak of 307.2 MB (goal under 500 MB)")

    def test_reports_complete_peak_and_larger_raw_peak_when_both_exceed_goal(self):
        metrics = copy.deepcopy(SAMPLE)
        peak = dict(PHASE_PEAK, app_pss_kib=150000, webkit_pss_kib=361126, combined_pss_kib=511126)
        metrics["memory_phases"]["startup"]["peak"] = peak
        metrics["memory_overall_peak"] = dict(phase="startup", **peak)
        metrics.update(peak_app_pss_kib=150000, peak_webkit_pss_kib=361126, peak_combined_pss_kib=511126)
        self.assertEqual(validate(SUCCESS, metrics, False), [
            "Complete app and WebKit PSS reached 523.4 MB (goal under 500 MB)",
        ])
        metrics["memory_phases"]["startup"]["samples"] += 1
        metrics.update(memory_samples=11, peak_combined_pss_kib=600000)
        self.assertEqual(validate(SUCCESS, metrics, False), [
            "Raw incomplete app and WebKit PSS reached 614.4 MB, "
            "with a complete peak of 523.4 MB (goal under 500 MB)",
        ])


if __name__ == "__main__":
    unittest.main()
