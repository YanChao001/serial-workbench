# 仅在一次性 Windows x64 作业中，借助 USB/IP 让系统的 usbser.sys 接管两个虚拟 CDC 端口。
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ARCH -ne 'X64') {
    throw 'USB serial acceptance requires a disposable GitHub-hosted Windows x64 VM.'
}

function Invoke-UsbIpSetup([string]$File) {
    $process = Start-Process -FilePath $File -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-' -WindowStyle Hidden -PassThru
    try {
        if (!$process.WaitForExit(90000)) { throw "Timeout running $File" }
        if ($process.ExitCode -ne 0) { throw "$File returned $($process.ExitCode)" }
    } finally {
        $process.Dispose()
    }
}

function Confirm-ControllerSignatures {
    foreach ($name in 'usbip2_ude', 'usbip2_filter') {
        $package = @(Get-ChildItem -LiteralPath $store -Directory -Filter "$name.inf_*")
        if ($package.Count -ne 1) { throw "Expected one $name driver package" }
        foreach ($file in "$name.sys", "$name.cat") {
            $signature = Get-AuthenticodeSignature -LiteralPath (Join-Path $package[0].FullName $file)
            $subject = $signature.SignerCertificate.Subject
            Write-Host "$file $($signature.Status) $subject"
            if ($signature.Status -ne 'Valid' -or $subject -notmatch 'CN=Microsoft Windows Hardware Compatibility Publisher(,|$)') {
                throw "Invalid Microsoft signature for $file"
            }
        }
    }
}

function Get-ControllerDevices {
    Get-CimInstance -ClassName Win32_PnPEntity -Filter "Service = 'usbip2_ude' OR Service = 'usbip2_filter'" |
        Where-Object Present | Select-Object Name, Service, ConfigManagerErrorCode
}

function Test-UsbSerialPair([string]$Helper) {
    $before = [System.IO.Ports.SerialPort]::GetPortNames()
    $start = [System.Diagnostics.ProcessStartInfo]::new($Helper)
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardInput = $true
    $start.RedirectStandardOutput = $true
    $start.StandardInputEncoding = [System.Text.UTF8Encoding]::new($false)
    $process = [System.Diagnostics.Process]::Start($start)
    try {
        $ready = $process.StandardOutput.ReadLineAsync()
        if (!$ready.Wait(75000) -or !$ready.Result) { throw 'No virtual pair reported by the USB/IP helper' }
        Write-Host "Assigned CDC endpoints $($ready.Result)"
        $pair = $ready.Result | ConvertFrom-Json
        $ports = @($pair.port, $pair.peer)
        if ($ports[0] -eq $ports[1] -or $pair.serials.Count -ne 2) { throw 'Expected two distinct endpoints' }
        $nodes = @(Get-CimInstance -ClassName Win32_PnPEntity -Filter "Service = 'usbser'" | Where-Object Present)
        for ($i = 0; $i -lt 2; $i++) {
            $name = $ports[$i]
            $serial = $pair.serials[$i]
            if ($name -cnotmatch '^COM[1-9][0-9]*$' -or $name -in $before -or $serial -cnotmatch '^SL[0-9A-F]{10}$') {
                throw 'Unexpected or pre-existing endpoint'
            }
            $matching = @($nodes | Where-Object { $_.PNPDeviceID.EndsWith("\$serial") -and $_.ConfigManagerErrorCode -eq 0 })
            if ($matching.Count -ne 1) { throw "Missing healthy usbser device for $serial" }
            $instance = $matching[0].PNPDeviceID
            $key = "HKLM:\SYSTEM\CurrentControlSet\Enum\$instance\Device Parameters"
            if ((Get-ItemPropertyValue -LiteralPath $key -Name PortName) -cne $name) { throw "Wrong owner for $name" }
            Write-Host "$name usbser.sys $instance"
        }
        $env:SWB_COM_PAIR_PORT = $ports[0]
        $env:SWB_COM_PAIR_PEER = $ports[1]
        $test = 'usb_serial_pair_transfers_and_releases_standard_ports'
        $output = cargo test --locked -p serial-workbench-host --test com0com_native $test -- --ignored --exact --nocapture --test-threads=1
        $code = $LASTEXITCODE
        $output | Write-Host
        if ($code -ne 0 -or !($output -match 'test result: ok\. 1 passed; 0 failed;')) { throw "Failed or missing $test" }
    } finally {
        try {
            if (!$process.HasExited) {
                $process.StandardInput.WriteLine('stop')
                $process.StandardInput.Close()
            }
            if (!$process.WaitForExit(30000)) { throw 'USB/IP helper shutdown timed out' }
            if ($process.ExitCode -ne 0) { throw "USB/IP helper returned $($process.ExitCode)" }
        } finally {
            $process.Dispose()
            $env:SWB_COM_PAIR_PORT = $null
            $env:SWB_COM_PAIR_PEER = $null
        }
    }
    $after = [System.IO.Ports.SerialPort]::GetPortNames()
    if ($ports[0] -in $after -or $ports[1] -in $after) { throw 'Pair still registered after detach' }
    Write-Host 'Both temporary USB serial ports removed'
}

$helper = Join-Path $env:RUNNER_TEMP 'loom/debug/examples/swb_pair.exe'
$app = Join-Path $env:ProgramFiles 'USBip'
$store = Join-Path $env:windir 'System32\DriverStore\FileRepository'
if (!(Test-Path -LiteralPath $helper -PathType Leaf)) { throw 'Missing built USB serial helper' }
if ((Test-Path -LiteralPath $app) -or (Get-ChildItem -LiteralPath $store -Directory -Filter 'usbip2_*.inf_*') -or (Get-ControllerDevices)) {
    throw 'Requires a clean USB/IP environment'
}
$installer = Join-Path $env:RUNNER_TEMP 'USBip-0.9.8.1-x64.exe'
$url = 'https://github.com/vadimgrn/usbip-win2/releases/download/v.0.9.8.1/USBip-0.9.8.1-x64.exe'
curl.exe --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 90 --output $installer $url
if ($LASTEXITCODE -ne 0) { throw 'USB/IP download failed' }
$digest = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash
if ($digest -ne '38cad6d4432b52d5bb9409d9ad03b72fdffc4ada4cd3a48fbeca1a2752a8518a') { throw 'Unexpected USB/IP installer' }
Write-Host "USBip 0.9.8.1 x64 SHA-256 $digest"
$uninstaller = Join-Path $app 'unins000.exe'
try {
    Invoke-UsbIpSetup $installer
    if (!(Test-Path -LiteralPath $uninstaller)) { throw 'Missing USB/IP uninstaller' }
    Confirm-ControllerSignatures
    Get-ControllerDevices | Format-Table | Out-Host
    Test-UsbSerialPair $helper
} finally {
    if (Test-Path -LiteralPath $uninstaller) {
        Invoke-UsbIpSetup $uninstaller
        if (Get-ControllerDevices) { throw 'USB/IP controller still present after uninstall' }
        Write-Host 'USB/IP uninstalled and controller absent'
    }
}
