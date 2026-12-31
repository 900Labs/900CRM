#Requires -Version 7.2

[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Package,
    [string]$Baseline,
    [switch]$TaggedWorkspace,
    [string]$EvidenceDir,
    [switch]$Encrypted,
    [ValidateSet('board', 'transfer', 'backup', 'rollback', 'exchange', 'print', 'contacts', 'drafts', 'combined')][string]$Scenario
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (-not $IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64' -or
    $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'This lifecycle check requires a disposable GitHub-hosted Windows x64 runner.'
}
if (($Baseline -and ($Encrypted -or $Scenario)) -or ($Encrypted -and $Scenario)) {
    throw 'Run the upgrade, encrypted workspace, and special scenario checks in independent jobs.'
}

$Package = (Get-Item -LiteralPath $Package).FullName
$format = [IO.Path]::GetExtension($Package).ToLowerInvariant()
if ($format -notin @('.msi', '.exe')) {
    throw 'Pass one candidate MSI or NSIS setup EXE.'
}
if ($Baseline) {
    $Baseline = (Get-Item -LiteralPath $Baseline).FullName
    if ([IO.Path]::GetExtension($Baseline) -ne $format -or $Baseline -eq $Package) {
        throw 'Pass a distinct baseline package in the same installer format.'
    }
}
if (-not $EvidenceDir) {
    $EvidenceDir = Join-Path $env:RUNNER_TEMP "900crm-windows-$([guid]::NewGuid())"
}
$EvidenceDir = (New-Item -ItemType Directory -Force -Path $EvidenceDir).FullName
$workspacePaths = @($env:APPDATA, $env:LOCALAPPDATA) | ForEach-Object { Join-Path $_ 'com.900labs.crm' } | Select-Object -Unique
$msiexec = Join-Path $env:SystemRoot 'System32/msiexec.exe'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$python = (Get-Command python.exe -CommandType Application | Select-Object -First 1).Source
# Hosted runners start elevated. WebView2 ignores debugging arguments from
# elevated hosts. Run only the UI driver and app as a standard user.
$driver = Join-Path $PSScriptRoot 'windows-desktop.mjs'
$identity = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
$elevated = $identity.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($elevated) {
    $toolFolder = Join-Path $env:RUNNER_TEMP '900crm-gsudo'
    $archive = "$toolFolder.zip"
    Invoke-WebRequest 'https://github.com/gerardog/gsudo/releases/download/v2.6.1/gsudo.portable.zip' -OutFile $archive
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne '21130bf178d7b9891207f00bff56f05b6b363ce9cec7b2d084e45fb12ee51f44') {
        throw 'Unexpected gsudo portable download digest.'
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $toolFolder
    $standardUser = Join-Path $toolFolder 'x64/gsudo.exe'
}
$config = Join-Path $PSScriptRoot '../../apps/desktop/src-tauri/tauri.conf.json'
$candidateVersion = (Get-Content -LiteralPath $config -Raw | ConvertFrom-Json).version
$candidateSchema = & $node (Join-Path $PSScriptRoot 'schema-version.mjs')
if ($LASTEXITCODE -ne 0 -or $candidateSchema -notmatch '^[1-9]\d*$') {
    throw 'Could not read the intended candidate schema from source.'
}

function Invoke-CheckedProcess {
    param([string]$File, [string[]]$Arguments, [string]$Label, [int]$Seconds = 240, [string]$RawArguments)

    $start = [Diagnostics.ProcessStartInfo]::new($File)
    $start.UseShellExecute = $false
    if ($RawArguments) {
        $start.Arguments = $RawArguments
    } else {
        foreach ($argument in $Arguments) {
            $start.ArgumentList.Add($argument)
        }
    }
    $process = [Diagnostics.Process]::Start($start)
    try {
        if (-not $process.WaitForExit($Seconds * 1000)) {
            $process.Kill($true)
            $null = $process.WaitForExit(5000)
            throw "$Label timed out after $Seconds seconds."
        }
        Write-Host "$Label exit code $($process.ExitCode)"
        if ($process.ExitCode -ne 0) {
            throw "$Label failed with exit code $($process.ExitCode)."
        }
    } finally {
        $process.Dispose()
    }
}

function Get-CrmRegistration {
    $roots = @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
        'HKCU:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall',
        'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
    )
    foreach ($root in $roots) {
        if (Test-Path -LiteralPath $root) {
            Get-ChildItem -LiteralPath $root | Where-Object { $_.GetValue('DisplayName') -ceq '900CRM' }
        }
    }
}

function Assert-Unsigned {
    param([string]$Path)

    $hash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
    $signature = Get-AuthenticodeSignature -LiteralPath $Path
    Write-Host "$(Split-Path -Leaf $Path) SHA-256 $hash Authenticode $($signature.Status)"
    if ($signature.Status -ne 'NotSigned' -or $null -ne $signature.SignerCertificate) {
        throw "Expected an unsigned file: $Path"
    }
}

function Install-Crm {
    param([string]$Path, [string]$Phase)

    Assert-Unsigned $Path
    if ($format -eq '.msi') {
        $log = Join-Path $EvidenceDir "$Phase-install-msi.log"
        Invoke-CheckedProcess $msiexec @('/i', $Path, '/qn', '/norestart', '/L*v', $log) "$Phase MSI install"
    } else {
        Invoke-CheckedProcess $Path @('/S') "$Phase NSIS install"
    }
}

function Get-InstalledCrm {
    param([string]$Version, [switch]$VerifyPublisher)

    $entries = @(Get-CrmRegistration)
    if ($entries.Count -ne 1) {
        throw "Expected one 900CRM Apps and Features entry, found $($entries.Count)."
    }
    $entry = $entries[0]
    $name = $entry.GetValue('DisplayName')
    $installedVersion = $entry.GetValue('DisplayVersion')
    $publisher = $entry.GetValue('Publisher')
    $isMsi = $entry.GetValue('WindowsInstaller') -eq 1
    Write-Host "$name $installedVersion publisher '$publisher' from $($entry.Name)"
    if ($installedVersion -cne $Version -or $isMsi -ne ($format -eq '.msi')) {
        throw "Registration must describe $Version in the $format installer format."
    }
    if ($VerifyPublisher -and $publisher -cne '900 Labs') {
        throw "Expected '900 Labs' publisher metadata, got '$publisher'."
    }

    $directory = ([string]$entry.GetValue('InstallLocation')).Trim('"')
    if (-not $directory -and $isMsi) {
        # Windows Installer can omit ARPINSTALLLOCATION for the default directory.
        $directory = Join-Path $env:ProgramFiles '900CRM'
    }
    if (-not [IO.Path]::IsPathFullyQualified($directory)) {
        throw "Invalid registered install directory '$directory'."
    }
    $exe = Get-Item -LiteralPath (Join-Path $directory 'ninehundredcrm.exe')
    Assert-Unsigned $exe.FullName
    $fileVersion = $exe.VersionInfo.ProductVersion
    Write-Host "Installed PE product version '$fileVersion' at $($exe.FullName)"
    if ($fileVersion -notin @($Version, "$Version.0")) {
        throw "Expected installed executable $Version, got '$fileVersion'."
    }
    return $exe.FullName
}

function Invoke-Desktop {
    param([string]$Exe, [string]$Phase)

    $env:CRM_EXE = $Exe
    $env:CRM_EVIDENCE_DIR = $EvidenceDir
    $env:CRM_ACCEPTANCE_PHASE = $Phase
    if ($elevated) {
        Invoke-CheckedProcess $standardUser @('--direct', '--integrity', 'Medium', '--wait', $node, $driver) "$Phase desktop" -Seconds 600
    } else {
        Invoke-CheckedProcess $node @($driver) "$Phase desktop" -Seconds 600
    }
    $running = @(Get-Process -Name 'ninehundredcrm' -ErrorAction SilentlyContinue)
    if ($running.Count) {
        throw "$Phase desktop returned while 900CRM was still running."
    }
}

function Get-WorkspaceProof {
    param([int]$Schema, [string]$Phase)

    $databases = @($workspacePaths | ForEach-Object { Join-Path $_ '900crm.db' } |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf })
    if ($databases.Count -ne 1) {
        throw "Expected one app-created database, found $($databases.Count)."
    }
    $path = $databases[0]
    if ($Phase -in @('encrypted', 'combined')) {
        $file = [IO.File]::OpenRead($path)
        try {
            $header = [byte[]]::new(16)
            if ($file.Read($header, 0, $header.Length) -ne $header.Length -or $file.Length -lt 4096 -or
                [Text.Encoding]::ASCII.GetString($header) -eq "SQLite format 3`0") {
                throw 'Expected an opaque encrypted workspace database.'
            }
        } finally {
            $file.Dispose()
        }
        Write-Host 'Workspace has a non-plaintext database header.'
        return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    }

    $task = ''
    if ($Phase -ne 'baseline') {
        $task = (Get-Content -LiteralPath (Join-Path $EvidenceDir 'windows-candidate-task.txt') -Raw).Trim()
        if (-not $task) {
            throw 'Desktop acceptance did not record its synthetic task title.'
        }
    }
    $probe = @'
import contextlib
import hashlib
import json
import pathlib
import sqlite3
import sys

path, expected, phase, *task_argument = sys.argv[1:]
task = task_argument[0] if task_argument else ''
with contextlib.closing(sqlite3.connect(pathlib.Path(path).as_uri() + '?mode=ro', uri=True)) as db:
    schema = db.execute('PRAGMA user_version').fetchone()[0]
    if schema != int(expected) or db.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
        raise SystemExit(f'Expected healthy SQLite schema {expected}, found {schema}')
    if db.execute('PRAGMA foreign_key_check').fetchone() is not None:
        raise SystemExit('Workspace contains a foreign-key violation')
    proof = {'schema': schema, 'integrity': 'ok', 'foreign_keys': 'ok'}
    if phase in ('baseline', 'upgrade'):
        contacts = db.execute('''SELECT id FROM contacts WHERE first_name = ? AND last_name = ?
            AND deleted_at IS NULL''', ('Synthetic Windows', 'Upgrade Sentinel')).fetchall()
        if len(contacts) != 1:
            raise SystemExit('Expected one synthetic upgrade contact in the database')
        proof['upgrade_contact_id'] = contacts[0][0]
    if task:
        tasks = db.execute('''SELECT id FROM activities WHERE title = ? AND activity_type = 'task'
            AND deleted_at IS NULL''', (task,)).fetchall()
        if len(tasks) != 1:
            raise SystemExit('Expected one synthetic desktop task in the database')
        proof['desktop_task_id'] = tasks[0][0]
    # Compare the complete logical database, including records that are
    # specific to this scenario, across uninstall. No data leaves the job.
    proof['database_sha256'] = hashlib.sha256(db.serialize()).hexdigest()
    print(json.dumps(proof, sort_keys=True))
'@
    $proof = $probe | & $python - $path $Schema $Phase $task
    if ($LASTEXITCODE -ne 0) {
        throw "$Phase SQLite verification failed."
    }
    Write-Host "Workspace proof $proof"
    return $proof
}

function Uninstall-Crm {
    param([string[]]$Executables)

    foreach ($process in @(Get-Process -Name 'ninehundredcrm' -ErrorAction SilentlyContinue)) {
        $process.Kill()
        if (-not $process.WaitForExit(5000)) {
            throw 'The remaining 900CRM process did not stop for uninstall.'
        }
    }
    foreach ($entry in @(Get-CrmRegistration)) {
        if ($entry.GetValue('WindowsInstaller') -eq 1) {
            if ($entry.PSChildName -notmatch '^\{[0-9A-Fa-f-]{36}\}$') {
                throw 'The Windows Installer registration has an invalid product code.'
            }
            $log = Join-Path $EvidenceDir "uninstall-$($entry.PSChildName)-msi.log"
            Invoke-CheckedProcess $msiexec @('/x', $entry.PSChildName, '/qn', '/norestart', '/L*v', $log) 'MSI uninstall'
            $Executables += Join-Path $env:ProgramFiles '900CRM/ninehundredcrm.exe'
        } else {
            $uninstaller = ([string]$entry.GetValue('UninstallString')).Trim('"')
            $directory = Split-Path -Parent $uninstaller
            if (-not [IO.Path]::IsPathFullyQualified($uninstaller) -or
                (Split-Path -Leaf $uninstaller) -ine 'uninstall.exe') {
                throw "Unexpected NSIS uninstaller '$uninstaller'."
            }
            # Run the registered uninstaller from a temporary copy so its exit code is
            # available and it can remove the original. NSIS requires an unquoted, final _?=.
            $copy = Join-Path $env:RUNNER_TEMP "900crm-uninstaller-$([guid]::NewGuid()).exe"
            Copy-Item -LiteralPath $uninstaller -Destination $copy
            try {
                Invoke-CheckedProcess $copy -RawArguments "/S _?=$directory" -Label 'NSIS uninstall'
            } finally {
                Remove-Item -LiteralPath $copy
            }
            if (Test-Path -LiteralPath $uninstaller) {
                throw "Uninstall left the registered uninstaller at $uninstaller."
            }
            $Executables += Join-Path $directory 'ninehundredcrm.exe'
        }
    }
    $remaining = @($Executables | Where-Object { Test-Path -LiteralPath $_ })
    if (@(Get-CrmRegistration).Count -or $remaining.Count) {
        throw "Uninstall left a 900CRM registration or executable. Remaining files: $remaining"
    }
    Write-Host 'Uninstall removed the registration and executable.'
}

Start-Transcript -LiteralPath (Join-Path $EvidenceDir 'installer-lifecycle.log') | Out-Null
try {
    $os = Get-CimInstance Win32_OperatingSystem
    Write-Host "$($os.Caption) $($os.Version), build $($os.BuildNumber), runner image '$env:ImageOS' '$env:ImageVersion'"
    if (@(Get-CrmRegistration).Count -or @(Get-Process -Name 'ninehundredcrm' -ErrorAction SilentlyContinue).Count -or
        @($workspacePaths | Where-Object { Test-Path -LiteralPath $_ }).Count) {
        throw 'Expected a clean runner with no 900CRM registration, process, or application data.'
    }

    $executables = @()
    $failure = $null
    $workspaceProof = $null
    $phase = 'candidate'
    try {
        $previous = $null
        if ($Baseline) {
            Install-Crm $Baseline 'baseline'
            $oldExe = Get-InstalledCrm '0.9.0'
            $executables += $oldExe
            if ($TaggedWorkspace) {
                # Isolate installer replacement and migration from the old UI.
                # Never place the fixture over a live user profile.
                $legacy = Join-Path $env:RUNNER_TEMP '900crm-legacy'
                $profilePath = Join-Path $env:APPDATA 'com.900labs.crm'
                if (Test-Path -LiteralPath $profilePath) { throw 'Upgrade requires an empty CRM profile.' }
                Copy-Item -LiteralPath (Join-Path $legacy 'workspace') -Destination $profilePath -Recurse
                Copy-Item -LiteralPath (Join-Path $legacy 'ids.json') -Destination (Join-Path $EvidenceDir 'windows-upgrade-sentinels.json')
                Write-Host 'Using the tagged schema 10 workspace. This does not test 0.9.0 desktop startup.'
            } else {
                Invoke-Desktop $oldExe 'baseline'
            }
            $previous = Get-WorkspaceProof 10 'baseline' | ConvertFrom-Json
            $phase = 'upgrade'
        } elseif ($Encrypted) {
            $phase = 'encrypted'
        } elseif ($Scenario) {
            $phase = $Scenario
        }

        Install-Crm $Package $phase
        $exe = Get-InstalledCrm $candidateVersion -VerifyPublisher
        $executables += $exe
        Invoke-Desktop $exe $phase
        $workspaceProof = Get-WorkspaceProof $candidateSchema $phase
        if ($previous -and ($workspaceProof | ConvertFrom-Json).upgrade_contact_id -cne $previous.upgrade_contact_id) {
            throw 'Upgrade changed the synthetic baseline contact ID.'
        }
    } catch {
        $failure = $_
    } finally {
        try {
            Uninstall-Crm $executables
            if ($workspaceProof -and (Get-WorkspaceProof $candidateSchema $phase) -cne $workspaceProof) {
                throw 'Workspace proof changed after uninstall.'
            }
        } catch {
            if (-not $failure) { throw }
            Write-Warning "Cleanup also failed: $_"
        }
    }
    if ($failure) { throw $failure }
    $result = @{
        format = $format
        phase = $phase
        version = $candidateVersion
        sha256 = (Get-FileHash -LiteralPath $Package -Algorithm SHA256).Hash
        os = $os.Caption
        build = $os.BuildNumber
        runnerImage = $env:ImageVersion
        webView2 = (Get-Content -LiteralPath (Join-Path $EvidenceDir 'webview-version.txt') -Raw).Trim()
        source = $env:CANDIDATE_SHA
        checks = $env:GITHUB_SHA
        run = $env:GITHUB_RUN_ID
        retained = $true
    }
    if ($Baseline) {
        $result.baselineSha256 = (Get-FileHash -LiteralPath $Baseline -Algorithm SHA256).Hash
        $result.baselineSource = if ($TaggedWorkspace) { 'tag-rebuild-and-core' } else { 'original-installer-and-desktop' }
    }
    $result | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $EvidenceDir 'passed.json')
    Write-Host "Unsigned $format $phase lifecycle passed, including retention after uninstall."
} finally {
    Stop-Transcript | Out-Null
}
