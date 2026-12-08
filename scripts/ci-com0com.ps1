$ErrorActionPreference = 'Stop'

if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'com0com acceptance requires a disposable GitHub-hosted Windows VM.'
}

function Get-DriverDevices {
    Get-CimInstance -ClassName Win32_PnPEntity -Filter "Service = 'com0com' OR Name LIKE '%com0com%'" |
        Where-Object Present |
        Select-Object Name, PNPClass, PNPDeviceID, Service, ConfigManagerErrorCode
}

function Write-DriverDevices([object[]]$Devices) {
    if ($Devices.Count -eq 0) {
        Write-Host 'Present com0com PnP devices: none'
        return
    }
    foreach ($device in $Devices) {
        Write-Host "PnP: $($device.Name) | class=$($device.PNPClass) | instance=$($device.PNPDeviceID) | service=$($device.Service) | problem=$($device.ConfigManagerErrorCode)"
    }
}

function Get-SystemComPorts {
    $key = Get-Item -LiteralPath 'HKLM:\HARDWARE\DEVICEMAP\SERIALCOMM' -ErrorAction SilentlyContinue
    if ($key) {
        foreach ($name in $key.GetValueNames()) { $key.GetValue($name) }
    }
}

function Invoke-CheckedCargoTest([string]$Name) {
    cargo test --locked -p serial-workbench-host --test com0com_native $Name -- --ignored --exact --nocapture --test-threads=1
    if ($LASTEXITCODE -ne 0) { throw "Native test failed: $Name" }
}

function Invoke-FixtureProcess([string]$File, [string[]]$Arguments, [hashtable]$Output = @{}) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -WorkingDirectory (Split-Path -Parent $File) -WindowStyle Hidden -PassThru @Output
    try {
        if (!$process.WaitForExit(60000)) {
            if (!$process.HasExited) { Stop-Process -InputObject $process -ErrorAction SilentlyContinue }
            throw "$(Split-Path -Leaf $File) did not exit within 60 seconds"
        }
        return $process.ExitCode
    } finally {
        $process.Dispose()
    }
}

function Invoke-SetupCommand([string[]]$Arguments) {
    Write-Host "setupc $($Arguments -join ' ')"
    $output = Join-Path $fixture ('setupc-' + [guid]::NewGuid().ToString('N') + '.log')
    $lines = @()
    try {
        $code = Invoke-FixtureProcess $setupc (@('--silent', '--output', ('"{0}"' -f $output)) + $Arguments)
    } finally {
        if (Test-Path -LiteralPath $output) {
            $lines = @(Get-Content -LiteralPath $output)
            $lines | ForEach-Object { Write-Host $_ }
        }
    }
    if ($code -ne 0) { throw "setupc $($Arguments -join ' ') returned $code" }
    return $lines
}

if (@(Get-DriverDevices).Count -gt 0 -or (Test-Path -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\com0com')) {
    throw 'The runner must start without a pre-existing com0com driver.'
}

$os = Get-CimInstance -ClassName Win32_OperatingSystem
Write-Host "Windows: $($os.Caption) $($os.Version)"
try { Write-Host "Secure Boot: $(Confirm-SecureBootUEFI -ErrorAction Stop)" }
catch { Write-Host "Secure Boot query: $($_.Exception.Message)" }

$fixture = Join-Path $env:RUNNER_TEMP ('com0com-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixture | Out-Null
$archive = Join-Path $fixture 'com0com-signed.zip'
$package = 'https://downloads.sourceforge.net/project/com0com/com0com/3.0.0.0/com0com-3.0.0.0-i386-and-x64-signed.zip'
curl.exe --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 90 --output $archive $package
if ($LASTEXITCODE -ne 0) { throw 'Could not download the pinned upstream driver archive' }
$digest = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
if ($digest -ne '6e5d4359865277430d4ae88c73fb7e648a0ed8e81aea5002478179cfcb0bb0e1') {
    throw 'Unexpected upstream driver archive digest'
}
Write-Host "Driver archive SHA-256: $digest"
Expand-Archive -LiteralPath $archive -DestinationPath (Join-Path $fixture 'package')
$installer = Join-Path $fixture 'package/Setup_com0com_v3.0.0.0_W7_x64_signed.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $installer
Write-Host "Installer signature: $($signature.Status) $($signature.SignerCertificate.Subject)"
if ($signature.Status -ne 'Valid') { throw 'Windows did not verify the upstream installer signature' }

$install = Join-Path $fixture 'installed'
$setupc = Join-Path $install 'setupc.exe'
$uninstaller = Join-Path $install 'uninstall.exe'
$env:CNC_INSTALL_START_MENU_SHORTCUTS = 'NO'
$env:CNC_INSTALL_CNCA0_CNCB0_PORTS = 'NO'
$env:CNC_INSTALL_COMX_COMX_PORTS = 'NO'
$env:CNC_INSTALL_SKIP_SETUP_PREINSTALL = 'YES'
$env:CNC_UNINSTALL_SKIP_SETUP_UNINSTALL = 'YES'
$installedSuccessfully = $false
$driverRegistrationStarted = $false
try {
    Write-Host 'Deploying the signed installer files without registering devices'
    $code = Invoke-FixtureProcess $installer @('/S', "/D=$install")
    Write-Host "Installer exit: $code"
    if ($code -ne 0 -or !(Test-Path -LiteralPath $setupc)) { throw 'The installer did not deploy the fixture files' }
    $baseline = @(Get-SystemComPorts)
    try {
        $driverRegistrationStarted = $true
        Write-Host 'Staging the com0com INF packages with Windows PnPUtil'
        $pnputil = Join-Path $env:windir 'System32/pnputil.exe'
        $stagingLog = Join-Path $fixture 'pnputil.log'
        try {
            $code = Invoke-FixtureProcess $pnputil @('/add-driver', ('"{0}"' -f (Join-Path $install '*.inf'))) @{
                RedirectStandardOutput = $stagingLog
            }
        } finally {
            if (Test-Path -LiteralPath $stagingLog) { Get-Content -LiteralPath $stagingLog | ForEach-Object { Write-Host $_ } }
        }
        Write-Host "PnPUtil add-driver exit: $code"
        if ($code -ne 0) { throw 'Windows did not stage all com0com driver packages' }
        Invoke-SetupCommand @('--wait', '30', 'install', '0', 'PortName=COM#', 'PortName=COM#') | Out-Null
    } finally {
        Write-DriverDevices @(Get-DriverDevices)
    }
    $pair = @{}
    $until = [DateTime]::UtcNow.AddSeconds(15)
    do {
        $pair.Clear()
        $inventory = @(Invoke-SetupCommand @('list'))
        foreach ($entry in $inventory) {
            if ($entry -match '^\s*CNC([AB])0\b.*\bRealPortName=(COM[1-9][0-9]*)\b') {
                $pair[$Matches[1]] = $Matches[2]
            }
        }
        if ($pair.Count -eq 2) { break }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $until)

    $devices = @(Get-DriverDevices)
    Write-DriverDevices $devices
    if ($devices.Count -eq 0 -or @($devices | Where-Object ConfigManagerErrorCode -ne 0).Count -gt 0) {
        throw 'Windows did not start all com0com PnP devices under the runner policy'
    }
    $present = @(Get-SystemComPorts)
    if ($pair.Count -ne 2 -or $pair.A -eq $pair.B -or $present -notcontains $pair.A -or $present -notcontains $pair.B -or $baseline -contains $pair.A -or $baseline -contains $pair.B) {
        throw 'The requested pair did not publish two new Windows COM ports'
    }
    $env:SWB_COM0COM_PORT = $pair.A
    $env:SWB_COM0COM_PEER = $pair.B
    Invoke-CheckedCargoTest 'com0com_transfers_and_releases_standard_ports'
    Invoke-SetupCommand @('--wait', '30', 'remove', '0') | Out-Null
    $present = @(Get-SystemComPorts)
    if ($present -contains $pair.A -or $present -contains $pair.B) { throw 'Removed COM names are still present' }
    Invoke-CheckedCargoTest 'removed_com0com_pair_is_absent'
    $installedSuccessfully = $true
} finally {
    try {
        if ($driverRegistrationStarted) { Invoke-SetupCommand @('uninstall') | Out-Null }
    } catch {
        if ($installedSuccessfully) { throw }
        Write-Warning "Driver cleanup after the preceding failure: $_"
    } finally {
        if (Test-Path -LiteralPath $uninstaller) {
            Write-Host 'Removing the installer files'
            try {
                $cleanupExe = Join-Path $fixture 'remove.exe'
                Copy-Item -LiteralPath $uninstaller -Destination $cleanupExe
                $cleanup = Invoke-FixtureProcess $cleanupExe @('/S', "_?=$install")
                Write-Host "Uninstaller exit: $cleanup"
                if ($cleanup -ne 0 -or (Test-Path -LiteralPath $setupc)) { throw 'The installer files could not be removed' }
            } catch {
                if ($installedSuccessfully) { throw }
                Write-Warning "File cleanup after the preceding failure: $_"
            }
        }
        $remaining = @(Get-DriverDevices)
        Write-DriverDevices $remaining
        if ($remaining.Count -gt 0) {
            if ($installedSuccessfully) { throw 'Windows driver cleanup incomplete' }
            Write-Warning 'Windows driver cleanup incomplete after the preceding failure'
        }
    }
}
