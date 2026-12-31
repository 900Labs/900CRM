"""Verify Linux guest profiling and observation without a guest account."""

import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch


PROBE_PATH = Path(__file__).with_name("linux-vm-probe.py")
SPEC = importlib.util.spec_from_file_location("linux_vm_probe", PROBE_PATH)
probe = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(probe)


class OpenboxReadiness(unittest.TestCase):
    supporting_window = "_NET_SUPPORTING_WM_CHECK(WINDOW) = 4194827"
    empty_client_list = "_NET_CLIENT_LIST(WINDOW) ="

    def test_waits_until_the_client_list_is_initialized(self):
        wm = Mock()
        wm.poll.return_value = None
        ready = f"{self.empty_client_list}\n{self.supporting_window}"
        with (
            patch.object(probe, "run", side_effect=[self.supporting_window, ready]) as query,
            patch.object(probe.time, "monotonic", side_effect=[100.0, 100.0, 100.25, 100.5]),
            patch.object(probe.time, "sleep") as sleep,
        ):
            self.assertEqual(probe.require_openbox_ready(wm), 0.5)

        self.assertEqual(query.call_count, 2)
        query.assert_called_with("obxprop", "--root", "_NET_SUPPORTING_WM_CHECK",
                                 "_NET_CLIENT_LIST", timeout=44.75)
        sleep.assert_called_once_with(0.25)

    def test_missing_client_list_fails_at_the_deadline(self):
        wm = Mock()
        wm.poll.return_value = None
        with (
            patch.object(probe, "run", return_value=self.supporting_window) as query,
            patch.object(probe.time, "monotonic", side_effect=[100.0, 100.0, 145.0]),
            patch.object(probe.time, "sleep"),
            self.assertRaisesRegex(RuntimeError, r"client list before app launch \(status None\)"),
        ):
            probe.require_openbox_ready(wm)

        query.assert_called_once()

    def test_window_manager_exit_fails_before_querying_readiness(self):
        wm = Mock()
        wm.poll.return_value = 1
        with (
            patch.object(probe, "run") as query,
            self.assertRaisesRegex(RuntimeError, r"client list before app launch \(status 1\)"),
        ):
            probe.require_openbox_ready(wm)

        query.assert_not_called()


class FilterObservation(unittest.TestCase):
    ready = f"{probe.CONTACT} - Person Customer - On Track {probe.FOLLOW_UP}"

    @staticmethod
    def accessible(name, role, children=(), text=None):
        node = Mock()
        node.name = name
        node.getRoleName.return_value = role
        node.children = children
        if text is not None:
            node.queryText.return_value.getText.return_value = text
        return node

    def walk(self, node, strict=False):
        if node is None and strict:
            raise LookupError("Accessible child disappeared during observation")
        yield node.name, node, node.getRoleName()
        for child in node.children:
            yield from self.walk(child, strict)

    def observe(self, table):
        desktop = self.accessible("", "desktop frame", [table])
        return probe.observation_rows(desktop, self.walk, {"nodes": 0}, [], contacts=True)

    def legacy_table(self, labels):
        table = self.accessible("Contacts", "table", [self.accessible(label, "push button") for label in labels])
        table.queryTable.side_effect = NotImplementedError
        return table

    def native_table(self, rows):
        table = self.accessible("Contacts", "table")
        matrix = table.queryTable.return_value
        matrix.nRows = len(rows) + 1
        matrix.nColumns = 9
        cells = {}
        for index, (name, health, follow_up) in enumerate(rows, 1):
            cells[index, 0] = self.accessible("", "table cell", [self.accessible(name, "push button")])
            cells[index, 7] = self.accessible("", "table cell", text=health)
            cells[index, 8] = self.accessible("", "table cell", [self.accessible(follow_up, "static")],
                                              text=follow_up)
        matrix.getAccessibleAt.side_effect = lambda row, column: cells.get((row, column))
        return table

    def test_requires_exactly_one_ready_legacy_result(self):
        for label in ("Loading… Loading…", "On Track Loading…", f"Loading… {probe.FOLLOW_UP}"):
            table = self.legacy_table([f"{probe.CONTACT} - Person Customer - {label}"])
            self.assertFalse(probe.selected_contact_only(self.observe(table)))
        self.assertFalse(probe.selected_contact_only(self.observe(self.legacy_table([]))))
        self.assertTrue(probe.selected_contact_only(self.observe(self.legacy_table([self.ready]))))
        for extra in (self.ready, "Fixture0002 VM Fixture - Person Customer", "Harbor Workshop - Person Customer"):
            table = self.legacy_table([self.ready, extra])
            self.assertFalse(probe.selected_contact_only(self.observe(table)))

    def test_reads_native_button_health_and_follow_up_by_row(self):
        row = (probe.CONTACT, "On Track", probe.FOLLOW_UP)
        self.assertTrue(probe.selected_contact_only(self.observe(self.native_table([row]))))
        wrong = [
            [(probe.CONTACT, "Loading…", f"On Track {probe.FOLLOW_UP}")],
            [(probe.CONTACT, "On Track", "Loading…"), ("Fixture0002 VM Fixture", "On Track", probe.FOLLOW_UP)],
            [(probe.CONTACT.lower(), "On Track", probe.FOLLOW_UP)],
            [row, ("Fixture0002 VM Fixture", "Loading…", "Loading…")],
        ]
        for rows in wrong:
            with self.subTest(rows=rows):
                table = self.native_table(rows)
                self.assertFalse(probe.selected_contact_only(self.observe(table)))

    def test_ready_contacts_requires_exact_second_fixture_name(self):
        row = (probe.CONTACT, "On Track", probe.FOLLOW_UP)
        for name, expected in (("Fixture0002 VM Fixture", True), ("Fixture0002 VM Fixture Other", False)):
            table = self.native_table([row, (name, "", "")])
            self.assertEqual(probe.ready_contacts_table(self.observe(table)), expected)

    def test_native_row_change_rejects_partial_result(self):
        table = self.native_table([(probe.CONTACT, "On Track", probe.FOLLOW_UP)])
        matrix = table.queryTable.return_value
        original = matrix.getAccessibleAt.side_effect
        first_cells = iter((original(1, 0), self.accessible("", "table cell")))
        matrix.getAccessibleAt.side_effect = lambda row, column: (
            next(first_cells) if column == 0 else original(row, column)
        )
        with self.assertRaises(LookupError):
            probe.selected_contact_only(self.observe(table))

    def test_reacquires_replaced_table_and_rejects_partial_result(self):
        desktop, stale, fresh = object(), self.legacy_table([]), self.legacy_table([self.ready])
        tables = iter([stale, fresh])
        stats = {"nodes": 0}

        def walk(tree, strict=False):
            if tree is desktop:
                self.assertFalse(strict)
                yield "Contacts", next(tables), "table"
            else:
                self.assertTrue(strict)
                if tree is stale:
                    yield self.ready, self.accessible(self.ready, "push button"), "push button"
                    raise LookupError("table was replaced during traversal")
                self.assertIs(tree, fresh)
                yield from self.walk(tree, strict)

        def observe():
            rows = probe.observation_rows(desktop, walk, stats, [], contacts=True)
            return probe.selected_contact_only(rows)

        with self.assertRaises(LookupError):
            observe()
        self.assertTrue(observe())

    def test_missing_table_cannot_match_an_unrelated_label(self):
        desktop = self.accessible(self.ready, "text")
        rows = probe.observation_rows(desktop, self.walk, {"nodes": 0}, [], contacts=True)
        self.assertFalse(probe.selected_contact_only(rows))


class ProcFixture(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.proc = Path(directory.name)
        self.add_process(1, "ninehundredcrm", Rss=160, Pss=100, Pss_Anon=60, Pss_File=30, Pss_Shmem=10)
        self.add_process(2, "WebKitWebProces", Rss=360, Pss=200, Pss_Anon=110, Pss_File=70, Pss_Shmem=20)
        self.add_process(3, "WebKitNetworkPr", Rss=70, Pss=50, Pss_Anon=25, Pss_File=25, Pss_Shmem=0)

    def add_process(self, pid, command, **fields):
        entry = self.proc / str(pid)
        entry.mkdir()
        (entry / "comm").write_text(command + "\n")
        if fields:
            (entry / "smaps_rollup").write_text("".join(f"{key}: {value} kB\n" for key, value in fields.items()))

    def test_sums_app_and_webkit_processes(self):
        self.add_process(4, "unrelated", Rss=1000, Pss=1000)

        reading = probe.memory_reading(self.proc, app_pid=1)

        self.assertEqual(reading["webkit_processes"], 2)
        self.assertEqual(reading["app_pss_kib"], 100)
        self.assertEqual(reading["webkit_pss_kib"], 250)
        self.assertEqual(reading["combined_pss_kib"], 350)
        self.assertEqual(reading["combined_rss_kib"], 590)
        self.assertEqual(reading["combined_pss_anon_kib"], 195)
        self.assertEqual(reading["combined_pss_file_kib"], 125)
        self.assertEqual(reading["combined_pss_shmem_kib"], 30)
        self.assertEqual(reading["memory_processes"], [
            dict(pid=1, comm="ninehundredcrm", role="app", pss_kib=100),
            dict(pid=2, comm="WebKitWebProces", role="webkit_renderer", pss_kib=200),
            dict(pid=3, comm="WebKitNetworkPr", role="webkit_network", pss_kib=50),
        ])
        self.assertTrue(probe.complete_memory(reading))

    def test_requires_both_roles_and_includes_additional_webkit_helpers(self):
        self.add_process(4, "WebKitGPUProces", Rss=60, Pss=40)
        reading = probe.memory_reading(self.proc, app_pid=1)
        self.assertTrue(probe.complete_memory(reading))
        self.assertEqual(reading["webkit_pss_kib"], 290)
        self.assertEqual(reading["memory_processes"][-1],
                         dict(pid=4, comm="WebKitGPUProces", role="webkit_other", pss_kib=40))
        for pid in (2, 3):
            comm = self.proc / str(pid) / "comm"
            original = comm.read_text()
            comm.write_text("unrelated\n")
            with self.subTest(missing_pid=pid):
                self.assertFalse(probe.complete_memory(probe.memory_reading(self.proc, app_pid=1)))
            comm.write_text(original)

    def test_excludes_second_app_and_rejects_an_unidentified_app(self):
        self.add_process(4, "ninehundredcrm", Rss=500, Pss=250)
        reading = probe.memory_reading(self.proc, app_pid=1)
        self.assertEqual(reading["app_pss_kib"], 100)
        self.assertEqual(reading["memory_unexpected_app_processes"], 1)
        self.assertFalse(probe.complete_memory(reading))
        reading = probe.memory_reading(self.proc, app_pid=10)
        self.assertEqual(reading["app_pss_kib"], 0)
        self.assertEqual(reading["memory_unexpected_app_processes"], 2)
        self.assertFalse(probe.complete_memory(reading))

    def test_missing_component_propagates_only_to_affected_totals(self):
        self.add_process(4, "WebKitWebProces", Rss=60, Pss=40, Pss_Anon=20, Pss_File=20)

        reading = probe.memory_reading(self.proc)

        self.assertEqual(reading["app_pss_shmem_kib"], 10)
        self.assertIsNone(reading["webkit_pss_shmem_kib"])
        self.assertIsNone(reading["combined_pss_shmem_kib"])
        self.assertEqual(reading["combined_pss_file_kib"], 145)
        self.assertTrue(probe.complete_memory(reading))

    def test_disappearing_process_and_missing_pss_make_sample_incomplete(self):
        self.add_process(4, "WebKitWebProces")
        self.add_process(5, "WebKitWebProces", Rss=1000)

        reading = probe.memory_reading(self.proc)

        self.assertEqual(reading["memory_incomplete_process_reads"], 2)
        self.assertEqual(reading["combined_rss_kib"], 590)
        self.assertEqual(reading["combined_pss_kib"], 350)
        self.assertFalse(probe.complete_memory(reading))

    def test_permission_error_makes_sample_incomplete(self):
        unreadable = self.proc / "3" / "smaps_rollup"
        read_text = Path.read_text

        def guarded_read(path, **kwargs):
            if path == unreadable:
                raise PermissionError
            return read_text(path, **kwargs)

        with patch.object(Path, "read_text", guarded_read):
            reading = probe.memory_reading(self.proc)

        self.assertEqual(reading["memory_access_denied"], 1)
        self.assertEqual(reading["webkit_processes"], 1)
        self.assertFalse(probe.complete_memory(reading))

    def test_preexisting_webkit_must_exit_before_profiling(self):
        busy = probe.memory_reading(self.proc)
        idle = busy | {"app_rss_kib": 0, "webkit_processes": 0}
        with patch.object(probe.time, "sleep"), patch.object(probe, "memory_reading", side_effect=[busy, idle]):
            probe.require_idle_desktop()
        with patch.object(probe.time, "sleep"), patch.object(probe, "memory_reading", return_value=busy):
            with self.assertRaisesRegex(RuntimeError, "isolate"):
                probe.require_idle_desktop()

    def test_checkpoint_never_reuses_previous_phase_or_incomplete_read(self):
        reading = probe.memory_reading(self.proc)
        partial = reading | {"memory_incomplete_process_reads": 1}
        sampler = probe.MemorySampler(1)
        with patch.object(probe, "memory_reading",
                          side_effect=[partial, reading, partial, reading, partial, partial]) as read_memory:
            sampler.begin("startup", capture=True)
            self.assertIs(sampler.checkpoint(), reading)
            sampler.begin("contacts_navigation")
            self.assertIs(sampler.checkpoint(), reading)
            self.assertEqual(len(sampler.phases["contacts_navigation"]), 2)
            with self.assertRaisesRegex(RuntimeError, "contacts_navigation"):
                sampler.checkpoint()
        read_memory.assert_called_with(app_pid=1)

    def test_short_phases_get_a_boundary_sample_and_shutdown_gets_a_preclose_sample(self):
        reading = probe.memory_reading(self.proc)
        sampler = probe.MemorySampler(1)

        with patch.object(probe, "memory_reading", return_value=reading):
            sampler.begin("startup")
            sampler.begin("settings")
            sampler.begin("shutdown", capture=True)
            sampler.finish()

        phases = sampler.report()["memory_phases"]
        self.assertEqual(list(phases), ["startup", "settings", "shutdown"])
        self.assertEqual(len(sampler.samples), 3)
        for phase in phases.values():
            self.assertEqual(phase["samples"], 1)
            self.assertEqual(phase["complete_samples"], 1)
            self.assertEqual(phase["peak"]["combined_pss_kib"], 350)
            self.assertEqual(phase["peak"]["memory_processes"], reading["memory_processes"])

    def test_peak_uses_simultaneous_totals_and_excludes_incomplete_reads(self):
        reading = probe.memory_reading(self.proc)
        more_app = reading | {"app_pss_kib": 130, "app_pss_anon_kib": 90, "combined_pss_kib": 380,
                              "combined_pss_anon_kib": 225}
        more_webkit = reading | {"webkit_pss_kib": 300, "webkit_pss_anon_kib": 185, "combined_pss_kib": 400,
                                 "combined_pss_anon_kib": 245}
        partial = reading | {"app_pss_kib": 300, "combined_pss_kib": 550, "memory_incomplete_process_reads": 1}
        sampler = probe.MemorySampler(1)

        with patch.object(probe, "memory_reading", side_effect=[reading, more_app, more_webkit, partial, partial]):
            sampler.begin("startup", capture=True)
            sampler.begin("contacts_navigation", capture=True)
            sampler.record()
            sampler.record()
            sampler.begin("shutdown", capture=True)
            sampler.finish()

        report = sampler.report()
        phases = report["memory_phases"]
        peak = phases["contacts_navigation"]["peak"]
        self.assertEqual(phases["contacts_navigation"]["samples"], 3)
        self.assertEqual(phases["contacts_navigation"]["complete_samples"], 2)
        self.assertEqual(peak["app_pss_kib"], 100)
        self.assertEqual(peak["webkit_pss_kib"], 300)
        self.assertEqual(peak["combined_pss_kib"], 400)
        self.assertEqual(peak["combined_pss_anon_kib"], 245)
        self.assertIsNone(phases["shutdown"]["peak"])
        self.assertEqual(report["memory_overall_peak"], {"phase": "contacts_navigation", **peak})


if __name__ == "__main__":
    unittest.main()
