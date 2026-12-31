#Requires -Version 7.2

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (-not $IsWindows -or [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw 'The Windows signed build requires an x64 Windows runner.'
}

$requiredVariables = @(
    'WINDOWS_SIGNING_ENDPOINT',
    'WINDOWS_SIGNING_ACCOUNT',
    'WINDOWS_SIGNING_PROFILE',
    'WINDOWS_PUBLISHER_SUBJECT'
)
foreach ($name in $requiredVariables) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) {
        throw "The signed Windows build requires $name."
    }
}
if ($env:WINDOWS_SIGNING_ENDPOINT -notmatch '\Ahttps://[a-z0-9-]+\.codesigning\.azure\.net/?\z') {
    throw 'WINDOWS_SIGNING_ENDPOINT must be the regional HTTPS Artifact Signing endpoint.'
}
if ($env:VITE_900CRM_SIGNED_UPDATES -cne '1') {
    throw 'The signed Windows build requires VITE_900CRM_SIGNED_UPDATES=1.'
}

$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$desktopDir = Join-Path $repoRoot 'apps/desktop'
$windowsDefaults = Join-Path $desktopDir 'src-tauri/tauri.windows.conf.json'
$signedConfig = Join-Path $desktopDir 'src-tauri/tauri.signed.conf.json'
$tauriCli = Join-Path $repoRoot 'node_modules/@tauri-apps/cli/tauri.js'
$bundleDir = Join-Path $repoRoot 'target/release/bundle'
foreach ($path in @($windowsDefaults, $signedConfig, $tauriCli)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Missing $path. Run this script from a signed release checkout after npm ci."
    }
}
$publisher = (Get-Content -LiteralPath $windowsDefaults -Raw | ConvertFrom-Json).bundle.publisher
if ($publisher -cne '900 Labs') {
    throw 'The Windows package publisher must be 900 Labs.'
}
if ((Test-Path -LiteralPath $bundleDir) -and (Get-ChildItem -LiteralPath $bundleDir -File -Recurse -Force)) {
    throw "The Windows signed build requires an empty bundle output directory: $bundleDir"
}

$sdkBin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
if (-not (Test-Path -LiteralPath $sdkBin -PathType Container)) {
    throw 'The installed Windows SDK is missing.'
}
$minimumSdk = [version]'10.0.26100.0'
$signTool = Get-ChildItem -LiteralPath $sdkBin -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' -and [version]$_.Name -ge $minimumSdk } |
    Sort-Object { [version]$_.Name } -Descending |
    ForEach-Object { Join-Path $_.FullName 'x64/signtool.exe' } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
if (-not $signTool) {
    throw "Windows SDK $minimumSdk or later with x64 SignTool is required."
}

$null = Get-Command az -CommandType Application
$runtimeList = & dotnet --list-runtimes
if ($LASTEXITCODE -ne 0 -or -not ($runtimeList -match '^Microsoft\.NETCore\.App 10\.0\.')) {
    throw 'Microsoft Artifact Signing Client requires the .NET 10 x64 runtime.'
}

$clientVersion = '1.0.151'
$clientSha256 = '35375a4bc4e1102da729fc3d8d9925f774c3baae6b8b7ff6398d948ca9ab0d8a'
$workDir = Join-Path ([System.IO.Path]::GetTempPath()) "900crm-signing-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $workDir | Out-Null
try {
    $package = Join-Path $workDir 'client.nupkg'
    $packageUri = "https://api.nuget.org/v3-flatcontainer/microsoft.artifactsigning.client/$clientVersion/microsoft.artifactsigning.client.$clientVersion.nupkg"
    Invoke-WebRequest -Uri $packageUri -OutFile $package
    if ((Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash -ne $clientSha256) {
        throw "The Microsoft Artifact Signing Client $clientVersion package failed its SHA-256 integrity check."
    }
    $clientDir = Join-Path $workDir 'client'
    [System.IO.Compression.ZipFile]::ExtractToDirectory($package, $clientDir)
    $dlib = Join-Path $clientDir 'bin/x64/Azure.CodeSigning.Dlib.dll'
    if (-not (Test-Path -LiteralPath $dlib -PathType Leaf)) {
        throw "Microsoft Artifact Signing Client $clientVersion is missing the x64 signing library."
    }

    $metadataPath = Join-Path $workDir 'metadata.json'
    @{
        Endpoint               = $env:WINDOWS_SIGNING_ENDPOINT
        CodeSigningAccountName = $env:WINDOWS_SIGNING_ACCOUNT
        CertificateProfileName = $env:WINDOWS_SIGNING_PROFILE
        # Use the Azure CLI session established by azure/login with GitHub OIDC.
        ExcludeCredentials     = @(
            'EnvironmentCredential',
            'ManagedIdentityCredential',
            'WorkloadIdentityCredential',
            'SharedTokenCacheCredential',
            'VisualStudioCredential',
            'VisualStudioCodeCredential',
            'AzurePowerShellCredential',
            'AzureDeveloperCliCredential',
            'InteractiveBrowserCredential'
        )
    } | ConvertTo-Json | Set-Content -LiteralPath $metadataPath -Encoding utf8NoBOM

    $windowsConfig = Join-Path $workDir 'tauri.windows-signing.conf.json'
    @{
        bundle = @{
            # The release workflow signs the verified installers for the updater separately.
            createUpdaterArtifacts = $false
            windows                = @{
                # Tauri signs the patched app before bundling each format and then signs the installer.
                signCommand = @{
                    cmd  = $signTool
                    args = @(
                        'sign', '/v', '/d', '900CRM', '/fd', 'SHA256',
                        '/tr', 'https://timestamp.acs.microsoft.com', '/td', 'SHA256',
                        '/dlib', $dlib, '/dmdf', $metadataPath, '%1'
                    )
                }
            }
        }
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $windowsConfig -Encoding utf8NoBOM

    Push-Location -LiteralPath $desktopDir
    try {
        & node $tauriCli build --ci --bundles 'msi,nsis' --config $signedConfig --config $windowsConfig -- --locked
        if ($LASTEXITCODE -ne 0) {
            throw "The signed Tauri build exited with code $LASTEXITCODE."
        }
    } finally {
        Pop-Location
    }

    # Tauri restores the loose build executable between formats. Verify the final installers here.
    $installers = @{
        msi  = '*.msi'
        nsis = '*.exe'
    }
    foreach ($format in $installers.Keys) {
        $installerDir = Join-Path $bundleDir $format
        if (-not (Test-Path -LiteralPath $installerDir -PathType Container)) {
            throw "The signed Tauri build produced no $format installers."
        }
        $files = @(Get-ChildItem -LiteralPath $installerDir -Filter $installers[$format] -File)
        if ($files.Count -eq 0) {
            throw "The signed Tauri build produced no $format installers."
        }
        foreach ($file in $files) {
            $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
            $certificate = $signature.SignerCertificate
            if ($signature.Status -ne 'Valid' -or $null -eq $certificate -or
                $certificate.Subject -cne $env:WINDOWS_PUBLISHER_SUBJECT -or
                $certificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) -cne $publisher -or
                -not $signature.TimeStamperCertificate) {
                throw "Invalid Authenticode status, publisher or timestamp for $($file.Name) (status: $($signature.Status))."
            }
            & $signTool verify /pa /all /tw $file.FullName
            if ($LASTEXITCODE -ne 0) {
                throw "SignTool verification failed for $($file.Name) (exit $LASTEXITCODE)."
            }
            Write-Host "Verified Authenticode publisher and timestamp for $($file.Name)."
        }
    }
} finally {
    Remove-Item -LiteralPath $workDir -Recurse -Force
}
