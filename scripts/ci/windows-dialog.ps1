[CmdletBinding()]
param(
    [Parameter(Mandatory)][int]$ParentProcessId,
    [Parameter(Mandatory)][ValidateSet('open', 'save', 'folder', 'settings-restore', 'import-rollback', 'import-restore')]
    [string]$Mode,
    [ValidateSet('cancel', 'ok')][string]$Answer
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($env:GITHUB_ACTIONS -cne 'true' -or $env:RUNNER_ENVIRONMENT -cne 'github-hosted') {
    throw 'Native dialog automation requires a disposable GitHub-hosted runner.'
}

$apps = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $ParentProcessId AND Name = 'ninehundredcrm.exe'" |
    Where-Object { $_.ExecutablePath -eq $env:CRM_EXE })
if ($apps.Count -ne 1) {
    throw 'Expected exactly one installed 900CRM child of the acceptance process.'
}
$app = Get-Process -Id $apps[0].ProcessId
$mainWindow = $app.MainWindowHandle
if ($mainWindow -eq [IntPtr]::Zero) {
    throw 'The installed app has no native main window on this desktop.'
}

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class CrmDialogWindow {
    [DllImport("user32.dll")]
    public static extern IntPtr GetWindow(IntPtr hWnd, uint command);

    [DllImport("user32.dll")]
    public static extern IntPtr GetLastActivePopup(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetAncestor(IntPtr hWnd, uint flags);

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    private delegate bool Visit(IntPtr h, IntPtr param);
    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(IntPtr parent, Visit visit, IntPtr param);
    [DllImport("user32.dll")]
    private static extern int GetDlgCtrlID(IntPtr h);
    [DllImport("user32.dll")]
    private static extern IntPtr GetParent(IntPtr h);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")]
    private static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern int GetClassName(IntPtr h, StringBuilder value, int capacity);

    [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")]
    private static extern IntPtr SetText(IntPtr h, uint msg, IntPtr size, string value);
    [DllImport("user32.dll", EntryPoint="SendMessageW")]
    private static extern IntPtr SelectText(IntPtr h, uint msg, IntPtr start, IntPtr end);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")]
    private static extern IntPtr GetText(IntPtr h, uint msg, IntPtr size, StringBuilder value);
    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);

    public static string TextOf(IntPtr h) {
        var text = new StringBuilder(2048);
        GetText(h, 0xD, (IntPtr)text.Capacity, text); // WM_GETTEXT
        return text.ToString();
    }
    public static bool SetPath(IntPtr edit, string path) {
        SetText(edit, 0xC, IntPtr.Zero, path); // WM_SETTEXT
        return TextOf(edit) == path;
    }
    public static bool ReplaceFilename(IntPtr edit, string path) {
        // Select the suggested filename and replace it as an edit. A plain
        // WM_SETTEXT can change the display without updating the chosen file.
        SelectText(edit, 0xB1, IntPtr.Zero, (IntPtr)(-1)); // EM_SETSEL
        SetText(edit, 0xC2, (IntPtr)1, path); // EM_REPLACESEL
        return TextOf(edit) == path;
    }
    public static bool InvokeButton(IntPtr button) {
        return PostMessage(button, 0xF5, IntPtr.Zero, IntPtr.Zero); // BM_CLICK
    }
    public static string Summary;
    public static IntPtr[] Controls(IntPtr dialog, string kind, int id, uint process) {
        var matches = new List<IntPtr>();
        var summary = new List<string>();
        EnumChildWindows(dialog, delegate(IntPtr h, IntPtr ignored) {
            uint pid;
            GetWindowThreadProcessId(h, out pid);
            if (pid != process || !IsWindowVisible(h)) return true;
            var name = new StringBuilder(128);
            GetClassName(h, name, name.Capacity);
            if (name.ToString() != kind) return true;
            var ids = new List<int>();
            for (var p = h; p != dialog && p != IntPtr.Zero; p = GetParent(p))
                ids.Add(GetDlgCtrlID(p));
            summary.Add(kind + ":" + String.Join("/", ids));
            if (kind == "Static" || (IsWindowEnabled(h) && (id == 0 || (kind == "Edit" ? ids.Contains(id) : ids[0] == id))))
                matches.Add(h);
            return true;
        }, IntPtr.Zero);
        Summary = String.Join(", ", summary);
        return matches.ToArray();
    }
}
'@

$element = [System.Windows.Automation.AutomationElement]
$propertyCondition = [System.Windows.Automation.PropertyCondition]
$controlType = [System.Windows.Automation.ControlType]
$descendants = [System.Windows.Automation.TreeScope]::Descendants
$message = $null
switch ($Mode) {
    open {
        $titles = @('900CRM: Choose a file to import', '900CRM: Choose a document bookmark')
        $buttonName = 'Open'
    }
    save {
        $titles = @('900CRM: Save a CRM export', '900CRM: Save a report export')
        $buttonName = 'Save'
    }
    folder {
        $titles = @(
            '900CRM: Choose a folder to create a backup'
            '900CRM: Choose a backup to validate or restore'
            '900CRM: Choose a folder for a CRM transfer'
        )
        $buttonName = 'Select Folder'
    }
    'settings-restore' {
        $message = 'Restore this backup? This replaces the current local 900CRM database. Continue only if you have a current backup.'
    }
    'import-rollback' {
        $message = 'Rollback the rows changed by this import? This does not restore the full pre-import backup and skips records changed after import.'
    }
    'import-restore' {
        $message = 'Restore the automatic pre-import backup? This replaces the current local 900CRM database.'
    }
}
$isConfirmation = $null -ne $message
if ($isConfirmation) {
    if (!$Answer) { throw 'Expected an explicit answer to the known confirmation.' }
    $messageCondition = $propertyCondition::new($element::NameProperty, $message)
    $buttonName = if ($Answer -eq 'ok') { 'OK' } else { 'Cancel' }
} else {
    if ($Answer) { throw 'A picker does not take a confirmation answer.' }
    $target = $env:CRM_PICKER_TARGET
    if ($target -notmatch '^[a-z]:\\' -or ($Mode -eq 'save' -and (Test-Path -LiteralPath $target))) {
        throw 'Expected a local synthetic path and a fresh destination for Save.'
    }
}

function Find-ExpectedDialog {
    # Owned modal dialogs can be nested under the app rather than the desktop
    # in the automation tree. Query the enabled popup (GW_ENABLEDPOPUP) first.
    $handles = @([CrmDialogWindow]::GetWindow($mainWindow, 6), [CrmDialogWindow]::GetLastActivePopup($mainWindow))
    foreach ($handle in ($handles | Select-Object -Unique)) {
        if ($handle -eq [IntPtr]::Zero -or $handle -eq $mainWindow) { continue }
        if ([CrmDialogWindow]::GetAncestor($handle, 3) -ne $mainWindow) { continue }
        $candidate = $element::FromHandle($handle)
        $properties = $candidate.Current
        if ($properties.ProcessId -ne $app.Id -or $properties.ClassName -cne '#32770' -or $properties.IsOffscreen) {
            $script:lastObservation = "popup class $($properties.ClassName) offscreen=$($properties.IsOffscreen) same process=$($properties.ProcessId -eq $app.Id)"
            continue
        }
        $script:lastObservation = 'owned popup found but expected title or message not present'
        if ($isConfirmation) {
            $labels = [CrmDialogWindow]::Controls($handle, 'Static', 0, $app.Id)
            $exact = @($labels | Where-Object { [CrmDialogWindow]::TextOf($_) -ceq $message })
            if ($properties.Name -ceq '900CRM' -and ($exact.Count -eq 1 -or $candidate.FindFirst($descendants, $messageCondition))) {
                $candidate
            }
        } elseif ($titles -ccontains ($properties.Name -split (' ' + [char]0x2014 + ' '), 2)[0]) {
            $candidate
        }
    }
}

function Find-Button($Dialog, [string]$Name) {
    # Tauri task dialogs expose both controls as ID 0. Require the exact
    # confirmation text above and exactly one enabled button with this label.
    $id = if ($isConfirmation -or $Mode -eq 'save') { 0 } else { 1 }
    $controls = [CrmDialogWindow]::Controls([IntPtr]$Dialog.Current.NativeWindowHandle, 'Button', $id, $app.Id)
    foreach ($control in $controls) {
        $label = ([CrmDialogWindow]::TextOf($control) -creplace '&', '').Trim()
        if (!$label) { $label = ($element::FromHandle($control).Current.Name -creplace '&', '').Trim() }
        if ($label -eq $Name) { $control }
    }
    $script:lastObservation = "looking for $Name by ID $id found $($controls.Count) controls $([CrmDialogWindow]::Summary)"
}

function Find-NameField($Dialog) {
    $id = switch ($Mode) {
        folder { 1152 }
        save   { 1001 }
        open   { 1148 }
    }
    [CrmDialogWindow]::Controls([IntPtr]$Dialog.Current.NativeWindowHandle, 'Edit', $id, $app.Id)
}

function Submit-Dialog($Dialog, $Button) {
    $handle = [IntPtr]$Dialog.Current.NativeWindowHandle
    if (![CrmDialogWindow]::InvokeButton($Button)) { throw 'The verified action button was unavailable.' }
    $closeWait = [Diagnostics.Stopwatch]::StartNew()
    while ([CrmDialogWindow]::IsWindow($handle) -and $closeWait.ElapsedMilliseconds -lt 4000) {
        Start-Sleep -Milliseconds 100
    }
    return ![CrmDialogWindow]::IsWindow($handle)
}

function Test-CurrentFolder($Dialog, [string]$Path) {
    $toolbarCondition = $propertyCondition::new($element::ControlTypeProperty, $controlType::ToolBar)
    foreach ($toolbar in $Dialog.FindAll($descendants, $toolbarCondition)) {
        $address = ([string]$toolbar.Current.Name) -replace '^Address: ', ''
        if ($address.TrimEnd('\') -eq $Path.TrimEnd('\')) { return $true }
    }
    return $false
}

if (@(Find-ExpectedDialog).Count) {
    throw 'The expected native dialog was already open before the acceptance action.'
}
[Console]::WriteLine('READY')
[Console]::Out.Flush()

$watch = [Diagnostics.Stopwatch]::StartNew()
$lastObservation = 'no matching owned window'
while ($watch.ElapsedMilliseconds -lt 18000) {
    $dialogs = @(Find-ExpectedDialog)
    if ($dialogs.Count -gt 1) { throw 'Found multiple matching native dialogs.' }
    if ($dialogs.Count -eq 1) {
        $dialog = $dialogs[0]
        # File dialogs can disable their submit button until a path is present.
        if (!$isConfirmation) {
            $fields = @(Find-NameField $dialog)
            if ($fields.Count -ne 1) {
                $lastObservation = "matched the window but found $($fields.Count) path fields $([CrmDialogWindow]::Summary)"
                Start-Sleep -Milliseconds 125
                continue
            }
            if ($Mode -eq 'save') {
                # The shell populates its suggested name after showing the dialog.
                Start-Sleep -Milliseconds 750
                if (![CrmDialogWindow]::ReplaceFilename($fields[0], $target)) {
                    throw 'The Windows Save dialog did not accept the requested path.'
                }
                Start-Sleep -Milliseconds 500
                if ([CrmDialogWindow]::TextOf($fields[0]) -cne $target) {
                    throw 'The Windows Save dialog replaced the requested path.'
                }
            } elseif (![CrmDialogWindow]::SetPath($fields[0], $target)) {
                throw 'The Windows dialog did not retain the requested path.'
            }
        }
        $buttons = @(Find-Button $dialog $buttonName)
        if ($buttons.Count -gt 1) { throw 'Found multiple matching native buttons.' }
        if ($buttons.Count -eq 1) {
            $closed = Submit-Dialog $dialog $buttons[0]
            # A folder picker can navigate the typed path first. Select its current
            # folder only after the native address bar shows the requested path.
            if (!$closed -and $Mode -eq 'folder' -and (Test-CurrentFolder $dialog $target)) {
                $fields = @(Find-NameField $dialog)
                $buttons = @(Find-Button $dialog $buttonName)
                if ($fields.Count -eq 1 -and $buttons.Count -eq 1) {
                    if (![CrmDialogWindow]::SetPath($fields[0], '')) { throw 'Could not select the current folder.' }
                    $closed = Submit-Dialog $dialog $buttons[0]
                }
            }
            if (!$closed) {
                throw 'The native dialog remained open after the selected action.'
            }
            [Console]::WriteLine('DONE')
            exit 0
        }
    }
    Start-Sleep -Milliseconds 125
}
throw "The 900CRM $Mode dialog did not expose its native controls ($lastObservation)."
