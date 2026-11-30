param(
    [Parameter(Mandatory=$true)][string]$NdkRoot,
    [ValidateSet('arm64-v8a','x86_64')][string]$Abi = 'arm64-v8a',
    [string]$OutputPath = '',
    [ValidateSet('default','1581-announcement')][string]$Profile = 'default'
)
$ErrorActionPreference = 'Stop'
$target = if ($Abi -eq 'x86_64') { 'x86_64-linux-android26-clang.cmd' } else { 'aarch64-linux-android26-clang.cmd' }
$compiler = Join-Path $NdkRoot "toolchains/llvm/prebuilt/windows-x86_64/bin/$target"
if (-not $OutputPath) {
    $OutputPath = Join-Path $PSScriptRoot $(if ($Profile -eq 'default') { 'bin/popup-probe' } else { 'bin/popup-probe-1581-notice' })
}
New-Item -ItemType Directory -Force (Split-Path -Parent ([IO.Path]::GetFullPath($OutputPath))) | Out-Null
[string[]]$profileFlags = @()
if ($Profile -eq '1581-announcement') { $profileFlags = @('-DPIKMIN_1581_ANNOUNCEMENT') }
& $compiler @profileFlags -O2 -Wall -Wextra -Werror (Join-Path $PSScriptRoot 'popup-probe.c') -o $OutputPath
if ($LASTEXITCODE -ne 0) { throw 'popup-probe build failed' }
