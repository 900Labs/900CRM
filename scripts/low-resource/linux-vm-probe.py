#!/usr/bin/env python3
"""Exercise the installed Linux app using its X11 window and accessibility tree."""

import base64
import json
import os
import pwd
import re
import sqlite3
import subprocess
import sys
import threading
import time
from contextlib import closing
from dataclasses import dataclass
from itertools import islice
from pathlib import Path


CONTACT = "Aardvark VM Fixture"
FOLLOW_UP = "VM fixture follow-up"
DEAL = "Pipeline QA 0001"
SENTINEL_LAST_NAME = "VM Fixture Retained"
GUEST_HOME = Path("/home/crmvm")
WORKSPACE_DB = Path("data/com.900labs.crm/900crm.db")


def require_guest_profile(profile, check_xdg=False):
    account = pwd.getpwuid(os.geteuid())
    if account.pw_name != "crmvm" or Path(account.pw_dir) != GUEST_HOME or Path.home().resolve() != profile:
        sys.exit("The Linux VM probe requires the dedicated crmvm guest account and profile.")
    if check_xdg:
        guest_directories = {"DATA_HOME": "data", "CONFIG_HOME": "config", "CACHE_HOME": "cache",
                             "STATE_HOME": "state", "RUNTIME_DIR": "runtime"}
        for name, directory in guest_directories.items():
            value = os.environ.get(f"XDG_{name}")
            if not value or Path(value).resolve() != profile / directory:
                sys.exit(f"XDG_{name} must point inside the dedicated crmvm guest profile.")


def seed(path):
    require_guest_profile(GUEST_HOME)
    if Path(path).resolve() != GUEST_HOME / WORKSPACE_DB:
        sys.exit("Seed only the dedicated crmvm guest workspace database.")
    with closing(sqlite3.connect(path)) as db, db:
        db.execute("PRAGMA foreign_keys=ON")
        assert db.execute("PRAGMA user_version").fetchone() == (18,)
        timestamp = "2026-01-01T10:00:00Z"
        existing_deals = db.execute("SELECT title, stage, value FROM deals").fetchall()
        if not existing_deals:
            assert db.execute("SELECT count(*) FROM contacts").fetchone() == (0,)
            assert db.execute("SELECT count(*) FROM activities").fetchone() == (0,)
            db.execute("INSERT INTO contacts(id, first_name, last_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                       ("vm-anchor-contact", "Harbor", "Workshop", timestamp, timestamp))
            db.execute("INSERT INTO deals(id, title, value, contact_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                       ("vm-anchor-deal", "Warehouse fit-out", 2000, "vm-anchor-contact", timestamp, timestamp))
            db.executemany(
                "INSERT INTO activities(id, title, contact_id, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                ((f"vm-anchor-task-{i}", title, "vm-anchor-contact", "2026-01-02", timestamp, timestamp)
                 for i, title in enumerate(("Measure floor", "Count boxes", "Check shelves", "Sweep aisle", "Check packing", "Confirm delivery"))),
            )
        else:
            assert existing_deals == [("Warehouse fit-out", "Lead", 2000)], "Use the synthetic 0.10.0 workday backup fixture"
        db.executemany(
            "INSERT INTO contacts(id, first_name, last_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            ((f"vm-contact-{i:04}", "Aardvark" if i == 1 else f"Fixture{i:04}", "VM Fixture", timestamp, timestamp)
             for i in range(1, 51)),
        )
        db.executemany(
            "INSERT INTO deals(id, title, value, contact_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            ((f"vm-deal-{i:04}", f"Pipeline QA {i:04}", i, "vm-contact-0001" if i == 1 else None,
              timestamp, timestamp) for i in range(1, 601)),
        )
        db.executemany(
            "INSERT INTO activities(id, title, contact_id, due_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            ((f"vm-activity-{i:05}", FOLLOW_UP if i == 0 else f"Unrelated VM activity {i}",
              "vm-contact-0001" if i == 0 else None, "2090-01-02", timestamp, timestamp)
             for i in range(10001)),
        )
        # Schema 18 puts contact FTS maintenance in the repository, so direct fixture inserts rebuild it.
        db.execute("INSERT INTO contacts_fts(contacts_fts) VALUES('rebuild')")
        assert db.execute("SELECT count(*) FROM contacts_fts WHERE contacts_fts MATCH 'Aardvark'").fetchone() == (1,)
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        print("Fixture: 51 contacts, 601 Lead deals, 10007 activities", flush=True)


def run(*args, check=True, timeout=12):
    return subprocess.run(args, check=check, text=True, capture_output=True, timeout=timeout).stdout.strip()


def emit_screenshot(name):
    path = Path.home() / f"{name}.png"
    run("scrot", "--overwrite", str(path))
    contents = base64.encodebytes(path.read_bytes()).decode().strip()
    print(f"CRM_VM_PNG_BEGIN {name}\n{contents}\nCRM_VM_PNG_END", flush=True)
    return path


PSS_COMPONENTS = ("Pss_Anon", "Pss_File", "Pss_Shmem")
# Linux /proc/<pid>/comm truncates these executable names to 15 bytes.
WEBKIT_ROLES = {"WebKitWebProces": "webkit_renderer", "WebKitNetworkPr": "webkit_network"}
LEGACY_MEMORY_FIELDS = (
    "app_rss_kib", "app_pss_kib", "webkit_rss_kib", "webkit_pss_kib",
    "combined_rss_kib", "combined_pss_kib", "webkit_processes", "memory_access_denied",
)


def memory_reading(proc=Path("/proc"), *, app_pid=None):
    totals = {"app_rss_kib": 0, "app_pss_kib": 0, "webkit_rss_kib": 0, "webkit_pss_kib": 0,
              "webkit_processes": 0, "memory_access_denied": 0, "memory_incomplete_process_reads": 0,
              "memory_unexpected_app_processes": 0, "memory_processes": []}
    components = {"app": [], "webkit": []}
    fields = {"Rss", "Pss", *PSS_COMPONENTS}
    for entry in proc.iterdir():
        if not entry.name.isdecimal():
            continue
        pid = int(entry.name)
        try:
            command = (entry / "comm").read_text(errors="replace").strip()
        except PermissionError:
            totals["memory_access_denied"] += 1
            continue
        except OSError:
            continue
        if command.startswith("WebKit"):
            prefix = "webkit"
            role = WEBKIT_ROLES.get(command, "webkit_other")
        elif command == "ninehundredcrm":
            if app_pid is not None and pid != app_pid:
                totals["memory_unexpected_app_processes"] += 1
                continue
            prefix = "app"
            role = "app"
        else:
            continue
        try:
            memory = {}
            for line in (entry / "smaps_rollup").read_text().splitlines():
                key, _, content = line.partition(":")
                if key in fields:
                    value, unit = content.split()
                    if unit != "kB":
                        raise ValueError("Unexpected smaps_rollup unit")
                    memory[key] = int(value)
            rss, pss = memory["Rss"], memory["Pss"]
        except PermissionError:
            totals["memory_access_denied"] += 1
            continue
        except (KeyError, OSError, ValueError):
            totals["memory_incomplete_process_reads"] += 1
            continue
        totals[f"{prefix}_rss_kib"] += rss
        totals[f"{prefix}_pss_kib"] += pss
        totals["memory_processes"].append(dict(pid=pid, comm=command, role=role, pss_kib=pss))
        components[prefix].append(memory)
        if prefix == "webkit":
            totals["webkit_processes"] += 1
    for key in ("rss", "pss"):
        totals[f"combined_{key}_kib"] = totals[f"app_{key}_kib"] + totals[f"webkit_{key}_kib"]
    for field in PSS_COMPONENTS:
        key = field.lower()
        for prefix, processes in components.items():
            totals[f"{prefix}_{key}_kib"] = (
                sum(process[field] for process in processes)
                if processes and all(field in process for process in processes) else None
            )
        app, webkit = totals[f"app_{key}_kib"], totals[f"webkit_{key}_kib"]
        totals[f"combined_{key}_kib"] = app + webkit if app is not None and webkit is not None else None
    totals["memory_processes"].sort(key=lambda process: process["pid"])
    return totals


def complete_memory(reading):
    roles = {process["role"] for process in reading["memory_processes"] if process["pss_kib"] > 0}
    return ({"app", "webkit_renderer", "webkit_network"} <= roles
            and reading["memory_access_denied"] == 0 and reading["memory_incomplete_process_reads"] == 0
            and reading["memory_unexpected_app_processes"] == 0)


def require_idle_desktop():
    # Only the measured application may own WebKit processes in this guest.
    # A previous schema bootstrap can briefly outlive its parent.
    for _ in range(20):
        reading = memory_reading()
        if not (reading["app_rss_kib"] or reading["webkit_processes"]
                or reading["memory_incomplete_process_reads"] or reading["memory_access_denied"]):
            return
        time.sleep(0.25)
    raise RuntimeError("Cannot isolate 900CRM and WebKit memory before launch")


def pss_snapshot(reading):
    return {name: value for name, value in reading.items() if "_pss" in name or name == "memory_processes"}


class MemorySampler:
    def __init__(self, app_pid):
        self.app_pid = app_pid
        self.samples = []
        self.phases = {}
        self.phase = None
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.wake = threading.Event()
        self.thread = threading.Thread(target=self.sample, daemon=True)

    def record(self):
        reading = memory_reading(app_pid=self.app_pid)
        self.phases[self.phase].append(reading)
        self.samples.append(reading)
        return reading

    def checkpoint(self):
        # A short operation may finish before even one periodic reading.
        # Read after stopping its clock, while still in the same phase.
        with self.lock:
            reading = self.record()
            if not complete_memory(reading):
                reading = self.record()
                if not complete_memory(reading):
                    raise RuntimeError(f"Incomplete memory checkpoint at {self.phase}")
            return reading

    def begin(self, name, *, capture=False):
        with self.lock:
            # Capture the completed action in a short phase after its timing checkpoint.
            if self.phase is not None and not any(map(complete_memory, self.phases[self.phase])):
                self.record()
            self.phase = name
            self.phases.setdefault(name, [])
            if capture:
                self.record()
        self.wake.set()

    def sample(self):
        while not self.stop.is_set():
            self.wake.clear()
            with self.lock:
                if self.phase is not None and not self.stop.is_set():
                    self.record()
            self.wake.wait(0.25)

    def finish(self):
        self.stop.set()
        self.wake.set()
        if self.thread.is_alive():
            self.thread.join()

    def report(self):
        phases = {}
        overall = None
        for name, readings in self.phases.items():
            complete = [reading for reading in readings if complete_memory(reading)]
            peak = max(complete, key=lambda reading: reading["combined_pss_kib"], default=None)
            phases[name] = {
                "samples": len(readings),
                "complete_samples": len(complete),
                "peak": pss_snapshot(peak) if peak is not None else None,
            }
            if peak is not None and (overall is None or peak["combined_pss_kib"] > overall["combined_pss_kib"]):
                overall = {"phase": name, **phases[name]["peak"]}
        return {"memory_phases": phases, "memory_overall_peak": overall}


@dataclass(frozen=True)
class ContactRow:
    name: str
    health: str
    follow_up: str


LEGACY_CONTACT_ROW = re.compile(
    r"^(Aardvark VM Fixture(?: Retained)?|Fixture[0-9]{4} VM Fixture|Harbor Workshop)"
    r"(?: .+)? Person Customer\b"
)


def contact_cell_text(cell, entries):
    if cell is None:
        raise LookupError("Contact cell disappeared during observation")
    names = [name for name, _ in entries(cell, strict=True)]
    if not names:
        try:
            return " ".join(cell.queryText().getText(0, -1).split())
        except NotImplementedError:
            pass
    return " ".join(names)


def contact_table_rows(table, entries):
    try:
        matrix = table.queryTable()
        row_count = matrix.nRows
        # The nine-column Contacts table starts with a header row and ends
        # with Health and Next follow-up.
        first_cell = matrix.getAccessibleAt(1, 0) if matrix.nColumns == 9 and row_count > 1 else None
    except NotImplementedError:
        first_cell = None

    if first_cell is None:
        # Older packages expose each contact as a single button label.
        for label, item in entries(table, strict=True):
            if (match := LEGACY_CONTACT_ROW.match(label)) and item.getRoleName() == "push button":
                yield ContactRow(match[1], label, label)
        return

    for row in range(1, row_count):
        name_cell = first_cell if row == 1 else matrix.getAccessibleAt(row, 0)
        name = next((label for label, item in entries(name_cell, strict=True)
                     if item.getRoleName() == "push button"), "")
        health = contact_cell_text(matrix.getAccessibleAt(row, 7), entries)
        follow_up = contact_cell_text(matrix.getAccessibleAt(row, 8), entries)
        if matrix.getAccessibleAt(row, 0) != name_cell:
            raise LookupError("Contact row changed during observation")
        yield ContactRow(name, health, follow_up)
    if matrix.nRows != row_count:
        raise LookupError("Contacts table changed during observation")


def observation_rows(desktop, walk, stats, attempt, *, contacts=False):
    def entries(tree, strict=False):
        for name, item, _ in walk(tree, strict=strict):
            stats["nodes"] += 1
            if name:
                attempt.append(name)
                yield name, item

    if not contacts:
        yield from entries(desktop)
        return
    # Filtering can replace the accessible table. Resolve it on each attempt,
    # then require an uninterrupted observation before asserting row absence.
    table = next((item for name, item in islice(entries(desktop), 1200)
                  if name.casefold() == "contacts" and item.getRoleName() == "table"), None)
    if table is not None:
        try:
            yield from contact_table_rows(table, entries)
        except RuntimeError as error:
            raise LookupError(f"Contacts table changed during observation: {error}") from error


def has_contact_follow_up(row, name, health=None):
    return (row.name == name and FOLLOW_UP.casefold() in row.follow_up.casefold()
            and (health is None or health.casefold() in row.health.casefold()))


def selected_contact_only(items):
    selected = next(items, None)
    return (selected is not None and has_contact_follow_up(selected, CONTACT, "On Track")
            and next(items, None) is None)


def ready_contacts_table(items):
    selected = False
    another_contact = False
    for row in items:
        selected = selected or has_contact_follow_up(row, CONTACT, "On Track")
        another_contact = another_contact or row.name == "Fixture0002 VM Fixture"
        if selected and another_contact:
            return True
    return False


def require_openbox_ready(wm):
    # Openbox may publish the supporting window before initializing its client
    # list. Wait for both before launching the app in a newly started desktop.
    started = time.monotonic()
    deadline = started + 45
    while wm.poll() is None:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        properties = run("obxprop", "--root", "_NET_SUPPORTING_WM_CHECK", "_NET_CLIENT_LIST",
                         timeout=remaining)
        if ("_NET_SUPPORTING_WM_CHECK(WINDOW) =" in properties
                and "_NET_CLIENT_LIST(WINDOW) =" in properties):
            return time.monotonic() - started
        time.sleep(0.25)
    raise RuntimeError(f"Openbox did not initialize its client list before app launch (status {wm.poll()})")


def mapped_window(app, started):
    while True:
        window = run("xdotool", "search", "--onlyvisible", "--limit", "1", "--name", "^900CRM$", check=False)
        if window:
            return window
        if app.poll() is not None or time.monotonic() - started > 150:
            visible = run("xdotool", "search", "--onlyvisible", "--name", ".", check=False).splitlines()
            titles = {window_id: run("xdotool", "getwindowname", window_id, check=False) for window_id in visible}
            raise RuntimeError(f"900CRM window did not map. App status: {app.poll()}. Visible X11 windows: {titles}")
        time.sleep(0.2)


def bootstrap():
    require_guest_profile(GUEST_HOME / "bootstrap", check_xdg=True)
    # Use the package's migrations once in a separate profile to obtain a genuine empty schema.
    log = Path.home() / "bootstrap.log"
    with log.open("w") as output:
        wm = subprocess.Popen(["openbox"], stdout=output, stderr=subprocess.STDOUT)
        app = None
        try:
            print(f"bootstrap_openbox_ready_wait_s={require_openbox_ready(wm):.3f}", flush=True)
            app = subprocess.Popen(["ninehundredcrm"], stdout=output, stderr=subprocess.STDOUT)
            path = Path(os.environ["XDG_DATA_HOME"]) / "com.900labs.crm/900crm.db"
            end = time.monotonic() + 90
            while time.monotonic() < end and app.poll() is None:
                if path.is_file():
                    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
                        if db.execute("PRAGMA user_version").fetchone() == (18,):
                            break
                time.sleep(0.5)
            else:
                raise RuntimeError("The installed package did not initialize a blank schema 18 database")
        finally:
            if app is not None and app.poll() is None:
                app.terminate()
                app.wait(timeout=10)
            wm.terminate()
    print(log.read_text(), flush=True)


def measure(test_restore):
    require_guest_profile(GUEST_HOME, check_xdg=True)
    import pyatspi
    from gi.repository import GLib

    traversal_errors = (LookupError, RuntimeError, GLib.Error)

    def walk(item, strict=False):
        if item is None:
            if strict:
                raise LookupError("Accessible child disappeared during observation")
            return
        try:
            role = item.getRoleName()
            label = " ".join((item.name or "").split())
            if not label and role in ("static", "text", "paragraph", "label"):
                try:
                    label = " ".join(item.queryText().getText(0, -1).split())
                except NotImplementedError:
                    pass
                except traversal_errors:
                    if strict:
                        raise
            yield label, item, role
            if role in ("combo box", "list box") and not item.getState().contains(pyatspi.STATE_EXPANDED):
                return
            for index in range(item.childCount):
                try:
                    child = item.getChildAtIndex(index)
                except traversal_errors:
                    if strict:
                        raise
                    continue
                yield from walk(child, strict=strict)
        except traversal_errors as error:
            if strict:
                raise LookupError(f"Accessible subtree changed during observation: {error}") from error

    def wait_for(description, matches, timeout=80, limit=1200, *, lazy=False, contacts=False, metric=None):
        end = time.monotonic() + timeout
        attempt = []
        stats = {"attempts": 0, "nodes": 0, "probe_s": 0.0, "first_probe_s": 0.0}

        if metric is not None:
            metrics.setdefault("accessibility_observations", {})[metric] = stats
        while time.monotonic() < end:
            attempt = []
            stats["attempts"] += 1
            began = time.monotonic()
            try:
                rows = observation_rows(pyatspi.Registry.getDesktop(0), walk, stats, attempt, contacts=contacts)
                if limit is not None:
                    rows = islice(rows, limit)
                result = matches(rows if lazy else list(rows))
                if result:
                    return result
            except (LookupError, GLib.Error):
                pass
            finally:
                duration = time.monotonic() - began
                stats["probe_s"] += duration
                if stats["attempts"] == 1:
                    stats["first_probe_s"] = duration
            if app.poll() is not None:
                raise RuntimeError(f"Application exited with {app.returncode} while waiting for {description}")
            time.sleep(0.25)
        raise RuntimeError(f"{description} was not observed. Accessible labels: {attempt[:240]}")

    def labels(*wanted):
        parts = {part.casefold() for part in wanted}

        def matches(items):
            missing = parts.copy()
            for name, _ in items:
                label = name.casefold()
                missing = {part for part in missing if part not in label}
                if not missing:
                    return True
            return False
        return matches

    def named(label, role=None):
        def matches(items):
            for name, item in items:
                if name.casefold().rstrip("…") == label.casefold().rstrip("…") and (role is None or item.getRoleName() == role):
                    return item
            return None
        return matches

    def enabled(label):
        find = named(label, "push button")

        def matches(items):
            item = find(items)
            return item is not None and item.getState().contains(pyatspi.STATE_ENABLED)
        return matches

    def lead_total(amount):
        def matches(items):
            for name, item in items:
                if name != amount:
                    continue
                ancestor = item.parent
                total_list = False
                for _ in range(6):
                    if ancestor is None:
                        break
                    if ancestor.name == "Total Value" and ancestor.getRoleName() == "list":
                        total_list = True
                    elif total_list and ancestor.name == "Lead":
                        return True
                    ancestor = ancestor.parent
            return False
        return matches

    def click(label, role=None):
        find = named(label, role)

        def locate(items):
            item = find(items)
            if item is None:
                return None
            component = item.queryComponent()
            try:
                component.scrollTo(pyatspi.SCROLL_ANYWHERE)
            except (NotImplementedError, RuntimeError, GLib.Error):
                pass
            return item, component.getExtents(pyatspi.DESKTOP_COORDS)

        item, (x, y, width, height) = wait_for(label, locate, lazy=True)
        center_x, center_y = x + width // 2, y + height // 2
        if width > 0 and height > 0 and 0 <= center_x < 1440 and 0 <= center_y < 1000:
            run("xdotool", "mousemove", str(center_x), str(center_y), "click", "1")
        else:
            action = item.queryAction()
            if not action.nActions or not action.doAction(0):
                raise RuntimeError(f"{label} is outside the visible window")

    def focus_text(label):
        item = wait_for(label, named(label), lazy=True)
        if not item.queryComponent().grabFocus():
            click(label)
        wait_for(f"focused {label}", lambda rows: any(
            name.casefold().rstrip("…") == label.casefold()
            and item.getState().contains(pyatspi.STATE_FOCUSED) for name, item in rows
        ), lazy=True)

    def key(*keys):
        run("xdotool", "key", "--clearmodifiers", *keys)

    def select_backup_folder(button, folder):
        click(button, "push button")
        wait_for("native backup folder dialog", labels("Select backup folder", "Cancel"), timeout=50)
        # Select the actual folder row. GTK can leave the location entry open after a typed path.
        key("alt+Home")
        click(folder.name, "table cell")
        click("Open", "push button")
        wait_for("backup folder picker closed", lambda rows: enabled(button)(rows)
                 and not labels("Select backup folder")(rows), timeout=50)

    def close_window():
        started = time.monotonic()
        key("alt+F4")
        status = app.wait(timeout=45)
        metrics["quit_status"] = status
        metrics["quit_s"] = round(time.monotonic() - started, 3)
        assert status == 0, f"GUI quit returned {status}"

    def elapsed(name, started):
        metrics[name] = round(time.monotonic() - started, 3)
        # The window is an intermediate milestone inside the launch timer.
        if name != "window_mapped_s":
            metrics.setdefault("memory_at_checkpoints", {})[name.removesuffix("_s")] = sampler.checkpoint()
        print(f"{name}={metrics[name]}", flush=True)

    db_path = GUEST_HOME / WORKSPACE_DB
    if db_path.resolve() != db_path:
        sys.exit("The guest workspace database must not redirect to another file.")

    def mark_live_workspace():
        with closing(sqlite3.connect(db_path)) as db, db:
            updated = db.execute("UPDATE contacts SET last_name = ? WHERE id = 'vm-contact-0001'", (SENTINEL_LAST_NAME,))
            assert updated.rowcount == 1
            db.execute("INSERT INTO contacts_fts(contacts_fts) VALUES('rebuild')")

    def audit_db(expected_last_name):
        with closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True)) as db:
            assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
            assert db.execute("SELECT sum(value), count(*) FROM deals WHERE stage='Lead'").fetchone() == (182300.0, 601)
            assert db.execute("SELECT count(*) FROM contacts").fetchone() == (51,)
            assert db.execute("SELECT count(*) FROM activities").fetchone() == (10007,)
            assert db.execute("SELECT last_name FROM contacts WHERE id = 'vm-contact-0001'").fetchone() == (expected_last_name,)
        metrics["db_integrity"] = "ok"

    log = Path.home() / "application.log"
    sampler = None
    metrics = {"memory_attribution_version": 1}
    app = None
    failed = True
    with log.open("w") as app_output, (Path.home() / "openbox.log").open("w") as wm_output:
        wm = subprocess.Popen(["openbox"], stdout=wm_output, stderr=subprocess.STDOUT)
        try:
            # Keep desktop services outside the cold start interval.
            pyatspi.Registry.getDesktop(0)
            time.sleep(1)
            require_idle_desktop()
            print(f"openbox_ready_wait_s={require_openbox_ready(wm):.3f}", flush=True)
            started = time.monotonic()
            app = subprocess.Popen(["ninehundredcrm"], stdout=app_output, stderr=subprocess.STDOUT)
            metrics["app_pid"] = app.pid
            sampler = MemorySampler(app.pid)
            sampler.begin("startup")
            sampler.thread.start()
            window = mapped_window(app, started)
            elapsed("window_mapped_s", started)
            window_geometry = dict(line.split("=", 1) for line in run("xdotool", "getwindowgeometry", "--shell", window).splitlines())
            metrics["window_width_px"] = int(window_geometry["WIDTH"])
            metrics["window_height_px"] = int(window_geometry["HEIGHT"])
            run("xdotool", "windowactivate", "--sync", window)
            wait_for("populated Day workspace", labels("Activities layout", "Up next", FOLLOW_UP),
                     timeout=150, limit=1100, lazy=True, metric="startup")
            elapsed("startup_usable_s", started)

            sampler.begin("contacts_navigation")
            started = time.monotonic()
            key("3")
            wait_for("Contacts row with the fixture follow-up", ready_contacts_table,
                     lazy=True, contacts=True, metric="contacts_ready")
            elapsed("contacts_ready_s", started)
            sampler.begin("contacts_filtering")
            focus_text("Search contacts")
            started = time.monotonic()
            run("xdotool", "type", "--clearmodifiers", "--delay", "0", "Aardvark")
            wait_for("only the selected contact with health and follow-up", selected_contact_only,
                     limit=None, lazy=True, contacts=True, metric="contacts_filter")
            elapsed("contacts_filter_s", started)

            # Focus a sidebar link before using keyboard navigation in the app.
            sampler.begin("pipeline_navigation")
            started = time.monotonic()
            click("Pipeline", "link")
            wait_for("Lead total and a populated Pipeline card", lambda rows: lead_total("$182,300")(rows)
                     and labels("Warehouse fit-out", "Pipeline QA")(rows))
            elapsed("pipeline_ready_s", started)
            sampler.begin("pipeline_filtering")
            focus_text("Search deals")
            started = time.monotonic()
            run("xdotool", "type", "--clearmodifiers", "--delay", "0", DEAL)
            wait_for("exact deal and filtered total", lambda rows: labels(DEAL)(rows) and lead_total("$1")(rows) and not labels("Pipeline QA 0002")(rows))
            elapsed("pipeline_filter_s", started)

            sampler.begin("settings")
            click("Settings", "link")
            click("Data", "page tab")
            sampler.begin("picker_open")
            started = time.monotonic()
            click("Choose Folder", "push button")
            wait_for("native backup folder dialog", labels("Select backup folder", "Cancel"), timeout=50)
            elapsed("picker_open_s", started)
            sampler.begin("picker_dismiss")
            started = time.monotonic()
            key("Escape")
            wait_for("picker dismissed and Settings usable", lambda rows: enabled("Choose Folder")(rows)
                     and not labels("Select backup folder")(rows), timeout=35)
            elapsed("picker_cancel_s", started)
            expected_last_name = "VM Fixture"
            if test_restore:
                sampler.begin("backup_creation")
                expected_last_name = SENTINEL_LAST_NAME
                backup = Path.home() / "vm-cancel-backup"
                backup.mkdir()
                select_backup_folder("Create Backup", backup)
                print("Native backup destination selected", flush=True)
                wait_for("local backup created", lambda rows: (backup / "metadata.json").is_file()
                         and (backup / "900crm.db").is_file() and enabled("Choose Folder")(rows))
                with closing(sqlite3.connect((backup / "900crm.db").as_uri() + "?mode=ro", uri=True)) as source:
                    assert source.execute("SELECT last_name FROM contacts WHERE id = 'vm-contact-0001'").fetchone() == ("VM Fixture",)
                mark_live_workspace()
                print("Backup saved and live-only sentinel written", flush=True)
                sampler.begin("backup_validation")
                select_backup_folder("Choose Folder", backup)
                wait_for("restore source selected", enabled("Validate Backup"))
                click("Validate Backup", "push button")
                wait_for("local backup validated", enabled("Restore Backup"))
                sampler.begin("restore_cancellation")
                click("Restore Backup", "push button")
                wait_for("restore explicitly awaits confirmation", labels("Restore this backup?", "Cancel"))
                started = time.monotonic()
                click("Cancel", "push button")
                wait_for("restore cancelled without a blank window", labels("Restore cancelled", "Choose Folder"))
                elapsed("restore_cancel_s", started)
            sampler.begin("contacts_return")
            click("Contacts", "link")
            wait_for("live fixture remains visible after cancellation",
                     lambda rows: any(has_contact_follow_up(row, f"Aardvark {expected_last_name}") for row in rows),
                     lazy=True, contacts=True)
            # Keep one reading before sending the close signal, which can exit between polls.
            sampler.begin("shutdown", capture=True)
            close_window()
            audit_db(expected_last_name)
            failed = False
        finally:
            samples = []
            if sampler is not None:
                sampler.finish()
                samples = sampler.samples
                metrics.update(sampler.report())
            if samples:
                metrics.update({f"peak_{name}": max(sample[name] for sample in samples)
                                for name in (*LEGACY_MEMORY_FIELDS, "memory_incomplete_process_reads",
                                             "memory_unexpected_app_processes")})
                metrics["memory_samples"] = len(samples)
            for stats in metrics.get("accessibility_observations", {}).values():
                for name in ("probe_s", "first_probe_s"):
                    stats[name] = round(stats[name], 3)
            print("CRM_VM_METRICS=" + json.dumps(metrics, sort_keys=True), flush=True)
            memory_complete = (
                len(samples) >= 3
                and all(metrics.get(f"peak_{name}", 0) > 0 for name in (
                    "app_rss_kib", "app_pss_kib", "webkit_rss_kib", "webkit_pss_kib", "webkit_processes"
                ))
                and not metrics.get("peak_memory_access_denied")
                and not metrics.get("peak_memory_unexpected_app_processes")
            )
            if failed:
                try:
                    emit_screenshot("failure")
                except (OSError, subprocess.SubprocessError):
                    pass
            if app and app.poll() is None:
                app.terminate()
            wm.terminate()
            print(log.read_text(), flush=True)
            if not failed and not memory_complete:
                raise RuntimeError("The app and WebKit RSS/PSS sample was incomplete")


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "seed":
        seed(sys.argv[2])
    elif sys.argv[1:] == ["bootstrap"]:
        bootstrap()
    elif sys.argv[1:] in ([], ["--restore"]):
        measure(sys.argv[1:] == ["--restore"])
    else:
        sys.exit("Unexpected Linux VM probe argument")
