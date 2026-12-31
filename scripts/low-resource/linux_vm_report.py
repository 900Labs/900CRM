"""Read a disposable guest's serial log. Preserve partial evidence on failure."""

import base64
import json
import math
import re
import sys
from pathlib import Path


TIMING_GOALS = {
    "startup_usable_s": 5,
    "contacts_ready_s": 1,
    "contacts_filter_s": 0.3,
    "pipeline_ready_s": 1,
    "pipeline_filter_s": 0.3,
}


MEMORY_PHASES = (
    "startup", "contacts_navigation", "contacts_filtering", "pipeline_navigation",
    "pipeline_filtering", "settings", "picker_open", "picker_dismiss",
)
RESTORE_MEMORY_PHASES = ("backup_creation", "backup_validation", "restore_cancellation")
WEBKIT_ROLES = {"WebKitWebProces": "webkit_renderer", "WebKitNetworkPr": "webkit_network"}


def validate_process_attribution(row, metrics, phase, *, checkpoint=False):
    if "memory_attribution_version" not in metrics:
        if "memory_processes" in row:
            raise ValueError(f"Unversioned memory process attribution at {phase}")
        return metrics.get("peak_webkit_processes")

    processes = row.get("memory_processes")
    if not isinstance(processes, list):
        raise ValueError(f"Missing memory process attribution at {phase}")
    pids = set()
    roles = set()
    app_pss = webkit_pss = webkit_count = 0
    for process in processes:
        if not isinstance(process, dict):
            raise ValueError(f"Invalid memory process at {phase}")
        pid, comm, pss = (process.get(key) for key in ("pid", "comm", "pss_kib"))
        if (type(pid) is not int or pid <= 0 or pid in pids or not isinstance(comm, str)
                or type(pss) is not int or pss < 0):
            raise ValueError(f"Invalid memory process at {phase}")
        if comm == "ninehundredcrm" and pid == metrics["app_pid"]:
            role = "app"
            app_pss += pss
        elif comm.startswith("WebKit") and pid != metrics["app_pid"]:
            role = WEBKIT_ROLES.get(comm, "webkit_other")
            webkit_pss += pss
            webkit_count += 1
        else:
            raise ValueError(f"Unexpected memory process at {phase}")
        if process.get("role") != role:
            raise ValueError(f"Invalid memory process role at {phase}")
        pids.add(pid)
        if pss > 0:
            roles.add(role)

    if not {"app", "webkit_renderer", "webkit_network"} <= roles:
        raise ValueError(f"Missing required memory process roles at {phase}")
    if app_pss != row["app_pss_kib"] or webkit_pss != row["webkit_pss_kib"]:
        raise ValueError(f"Inconsistent per-process PSS at {phase}")
    observed_count = row.get("webkit_processes")
    if webkit_count > metrics["peak_webkit_processes"] or (checkpoint and (
            type(observed_count) is not int or observed_count != webkit_count)):
        raise ValueError(f"Inconsistent WebKit process count at {phase}")
    return webkit_count


def validate_memory_phases(metrics, restore):
    expected = (*MEMORY_PHASES, *(RESTORE_MEMORY_PHASES if restore else ()),
                "contacts_return", "shutdown")
    phases = metrics.get("memory_phases")
    if not isinstance(phases, dict) or set(phases) != set(expected):
        raise ValueError("Missing or unexpected memory phases")
    total_samples = 0
    total_complete = 0
    peaks = {}
    for phase in expected:
        row = phases[phase]
        if not isinstance(row, dict):
            raise ValueError(f"Invalid memory phase {phase}")
        samples, complete = row.get("samples"), row.get("complete_samples")
        if (type(samples) is not int or type(complete) is not int
                or samples < 0 or complete < 0 or complete > samples
                or (phase != "shutdown" and complete == 0)):
            raise ValueError(f"Invalid memory sample counts at {phase}")
        total_samples += samples
        total_complete += complete
        peak = row.get("peak")
        if complete == 0:
            if peak is not None or "peak" not in row:
                raise ValueError(f"Invalid memory peak at {phase}")
            continue
        if not isinstance(peak, dict):
            raise ValueError(f"Missing memory peak at {phase}")
        for process in ("app", "webkit", "combined"):
            key = f"{process}_pss_kib"
            if type(peak.get(key)) is not int or not 0 < peak[key] <= metrics[f"peak_{key}"]:
                raise ValueError(f"Invalid {phase} {key}")
        if peak["app_pss_kib"] + peak["webkit_pss_kib"] != peak["combined_pss_kib"]:
            raise ValueError(f"Inconsistent combined PSS at {phase}")
        webkit_count = validate_process_attribution(peak, metrics, phase)
        for component in ("anon", "file", "shmem"):
            keys = [f"{process}_pss_{component}_kib" for process in ("app", "webkit", "combined")]
            if any(key not in peak or (peak[key] is not None and
                   (type(peak[key]) is not int or peak[key] < 0)) for key in keys):
                raise ValueError(f"Invalid {phase} PSS {component}")
            app, webkit, combined = (peak[key] for key in keys)
            if any(peak[key] is not None and peak[key] > peak[f"{process}_pss_kib"]
                   for key, process in zip(keys, ("app", "webkit", "combined"))):
                raise ValueError(f"Excessive {phase} PSS {component}")
            if combined != (app + webkit if app is not None and webkit is not None else None):
                raise ValueError(f"Inconsistent {phase} PSS {component}")
        for process in ("app", "webkit"):
            components = [peak[f"{process}_pss_{component}_kib"]
                          for component in ("anon", "file", "shmem")]
            if all(value is not None for value in components):
                process_count = 1 if process == "app" else webkit_count
                if type(process_count) is not int or process_count < 1:
                    raise ValueError(f"Invalid {process} process count")
                if abs(sum(components) - peak[f"{process}_pss_kib"]) > 2 * process_count:
                    raise ValueError(f"Inconsistent {phase} {process} PSS components")
        peaks[phase] = peak
    if total_samples != metrics["memory_samples"]:
        raise ValueError("Inconsistent total memory samples")
    overall = metrics.get("memory_overall_peak")
    if (not isinstance(overall, dict) or not isinstance(overall.get("phase"), str)
            or overall["phase"] not in peaks):
        raise ValueError("Missing overall memory peak")
    phase = overall["phase"]
    if ({key: value for key, value in overall.items() if key != "phase"} != peaks[phase]
            or overall["combined_pss_kib"] != max(peak["combined_pss_kib"] for peak in peaks.values())):
        raise ValueError("Inconsistent overall memory peak")
    if total_complete == total_samples and overall["combined_pss_kib"] != metrics["peak_combined_pss_kib"]:
        raise ValueError("Inconsistent complete-sample combined peak")


def validate_observations(metrics, restore):
    # The first window can map before WebKit starts. Require both processes
    # from the first populated screen through the last requested operation.
    checkpoints = metrics.get("memory_at_checkpoints")
    phases = [key.removesuffix("_s") for key in TIMING_GOALS] + ["picker_open", "picker_cancel"]
    if restore:
        phases.append("restore_cancel")
    for phase in phases:
        row = checkpoints.get(phase) if isinstance(checkpoints, dict) else None
        if not isinstance(row, dict):
            raise ValueError(f"Missing memory checkpoint {phase}")
        error_keys = ("memory_access_denied", "memory_incomplete_process_reads")
        attributed = "memory_attribution_version" in metrics
        if attributed:
            error_keys += ("memory_unexpected_app_processes",)
        for error_key in error_keys:
            if (attributed or error_key in row) and (type(row.get(error_key)) is not int or row[error_key] != 0):
                raise ValueError(f"Invalid {phase} {error_key}")
        for process in ("app", "webkit", "combined"):
            key = f"{process}_pss_kib"
            value = row.get(key)
            if type(value) is not int or not 0 < value <= metrics[f"peak_{key}"]:
                raise ValueError(f"Invalid {phase} {key}")
        if row["app_pss_kib"] + row["webkit_pss_kib"] != row["combined_pss_kib"]:
            raise ValueError(f"Inconsistent combined PSS at {phase}")
        validate_process_attribution(row, metrics, phase, checkpoint=True)

    observations = metrics.get("accessibility_observations")
    for phase in ("startup", "contacts_ready", "contacts_filter"):
        row = observations.get(phase) if isinstance(observations, dict) else None
        if not isinstance(row, dict):
            raise ValueError(f"Missing accessibility observation {phase}")
        for key in ("attempts", "nodes"):
            if type(row.get(key)) is not int or row[key] <= 0:
                raise ValueError(f"Invalid {phase} {key}")
        # A fast probe can round to zero milliseconds.
        for key in ("probe_s", "first_probe_s"):
            value = row.get(key)
            if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
                raise ValueError(f"Invalid {phase} {key}")
        elapsed = metrics["startup_usable_s" if phase == "startup" else f"{phase}_s"]
        if not row["first_probe_s"] <= row["probe_s"] <= elapsed:
            raise ValueError(f"Inconsistent accessibility duration at {phase}")


def validate(serial, metrics, restore, *, require_attribution=False):
    if (re.findall(r"^CRM_VM_GUEST_EXIT=(.*)$", serial, re.M) != ["0"]
            or "reboot: Power down" not in serial
            or "Kernel panic" in serial or "CRM_VM_POWEROFF_FAILED" in serial):
        raise ValueError("The guest did not finish and power off cleanly")

    required = [
        *TIMING_GOALS, "window_mapped_s", "picker_open_s", "picker_cancel_s", "quit_s",
        "peak_app_pss_kib", "peak_webkit_pss_kib", "peak_combined_pss_kib",
        "peak_combined_rss_kib", "memory_samples",
    ]
    if restore:
        required.append("restore_cancel_s")
    for key in required:
        value = metrics.get(key)
        if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
            raise ValueError(f"Missing or invalid measurement {key}")
    if (type(metrics["memory_samples"]) is not int or metrics["memory_samples"] < 3
            or metrics.get("peak_memory_access_denied") != 0):
        raise ValueError("Incomplete memory samples")
    if "memory_attribution_version" in metrics:
        for key, allowed in (
            ("memory_attribution_version", lambda n: n == 1),
            ("app_pid", lambda n: n > 0),
            ("peak_webkit_processes", lambda n: n >= 2),
            ("peak_memory_unexpected_app_processes", lambda n: n == 0),
        ):
            value = metrics.get(key)
            if type(value) is not int or not allowed(value):
                raise ValueError(f"Invalid memory attribution {key}")
    elif "app_pid" in metrics or "peak_memory_unexpected_app_processes" in metrics:
        raise ValueError("Unversioned memory process attribution")
    elif require_attribution:
        raise ValueError("Live guest verification requires memory attribution version 1")
    if metrics.get("quit_status") != 0 or metrics.get("db_integrity") != "ok":
        raise ValueError("Application exit or database audit failed")
    validate_observations(metrics, restore)
    validate_memory_phases(metrics, restore)

    warnings = [
        f"{key} was {metrics[key]} s (goal under {goal} s)"
        for key, goal in TIMING_GOALS.items() if metrics[key] >= goal
    ]
    raw_peak = metrics["peak_combined_pss_kib"]
    complete_peak = metrics["memory_overall_peak"]["combined_pss_kib"]
    raw_mb = raw_peak * 1024 / 1_000_000
    complete_mb = complete_peak * 1024 / 1_000_000
    if raw_mb >= 500:
        if raw_peak > complete_peak:
            warnings.append(f"Raw incomplete app and WebKit PSS reached {raw_mb:.1f} MB, "
                            f"with a complete peak of {complete_mb:.1f} MB (goal under 500 MB)")
        else:
            warnings.append(f"Complete app and WebKit PSS reached {complete_mb:.1f} MB (goal under 500 MB)")
    return warnings


def read_report(output, restore, *, require_attribution=False):
    serial = (output / "serial.log").read_text(errors="replace")
    for name, data in re.findall(r"CRM_VM_PNG_BEGIN ([a-z0-9-]+)\n(.*?)\nCRM_VM_PNG_END", serial, re.S):
        (output / f"{name}.png").write_bytes(base64.b64decode(data))
    records = re.findall(r"^CRM_VM_METRICS=(.+)$", serial, re.M)
    if len(records) != 1:
        raise ValueError("Expected one guest metrics record")
    metrics = json.loads(records[0])
    if not isinstance(metrics, dict):
        raise ValueError("Malformed guest measurements")
    (output / "metrics.json").write_text(records[0] + "\n")
    print(records[0])
    warnings = validate(serial, metrics, restore, require_attribution=require_attribution)
    if "memory_attribution_version" not in metrics:
        print("Legacy guest report without per-process memory attribution.", file=sys.stderr)
    for warning in warnings:
        print(f"Warning: {warning}", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) < 3 or sys.argv[2] not in ("0", "1") or sys.argv[3:] not in ([], ["--require-attribution"]):
        sys.exit("Usage: linux_vm_report.py OUTPUT_DIR TEST_RESTORE_0_OR_1 [--require-attribution]")
    try:
        read_report(Path(sys.argv[1]), sys.argv[2] == "1", require_attribution=len(sys.argv) == 4)
    except (ValueError, OSError) as exc:
        sys.exit(f"{exc}. Inspect serial.log.")
