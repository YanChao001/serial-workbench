# 从实际 NSIS 中取出随包材料，仅校验，不启动安装程序。
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$Config,
    [Parameter(Mandatory)][string]$OutputFile
)
$ErrorActionPreference = 'Stop'
$mode = (Get-Content -LiteralPath $Config -Raw | ConvertFrom-Json).bundle.windows.webviewInstallMode
if ($mode.type -ne 'offlineInstaller') { throw 'Expected the WebView2 offline installer configuration' }

$directory = Join-Path ([IO.Path]::GetTempPath()) ("swb-webview-" + [guid]::NewGuid())
$payloadName = 'MicrosoftEdgeWebView2RuntimeInstaller.exe'
$bootstrapper = 'MicrosoftEdgeWebview2Setup.exe'
$extractor = Join-Path $env:ProgramFiles '7-Zip\7z.exe'
& $extractor e -tNSIS -r "-o$directory" $Installer $payloadName $bootstrapper
if ($LASTEXITCODE -ne 0) { throw 'NSIS extraction failed' }
if (Test-Path -LiteralPath (Join-Path $directory $bootstrapper)) { throw 'Unexpected WebView2 bootstrapper' }
$file = Get-Item -LiteralPath (Join-Path $directory $payloadName)
$signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'Microsoft Corporation') {
    throw 'Expected a valid Microsoft signature on the embedded WebView2 installer'
}
[ordered]@{
    source = $env:GITHUB_SHA
    target = $env:RUNTIME_TARGET
    installerSha256 = (Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash
    webviewInstallMode = $mode
    file = $file.Name
    sizeBytes = $file.Length
    version = $file.VersionInfo.ProductVersion
    publisher = $signature.SignerCertificate.Subject
    sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
} | ConvertTo-Json | Set-Content -LiteralPath $OutputFile -Encoding utf8
Get-Content -LiteralPath $OutputFile
