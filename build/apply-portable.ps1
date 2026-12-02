param([Parameter(Mandatory = $true)][string]$JobPath)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$job = Get-Content -LiteralPath $JobPath -Encoding UTF8 -Raw | ConvertFrom-Json

function Write-SwapLog([string]$Message) {
    Add-Content -LiteralPath $job.logPath -Encoding UTF8 -Value "$(Get-Date -Format o) $Message"
}

function Wait-LumiProcess([int]$ProcessId, [string]$Executable) {
    if ($ProcessId -le 0 -or $ProcessId -eq $PID) { return }
    $running = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if ($null -eq $running) { return }
    if ($Executable -and ![string]::Equals($running.Path, $Executable, [StringComparison]::OrdinalIgnoreCase)) { return }
    Wait-Process -InputObject $running -ErrorAction SilentlyContinue
}

function Move-WithRetry([string]$Source, [string]$Destination, [Diagnostics.Stopwatch]$Clock) {
    $delay = 100
    while ($true) {
        try {
            [IO.File]::Move($Source, $Destination)
            return
        } catch [IO.IOException], [UnauthorizedAccessException] {
            $remaining = 10000 - $Clock.ElapsedMilliseconds
            if ($remaining -le 0) { throw }
            Start-Sleep -Milliseconds ([Math]::Min($delay, $remaining))
            $delay = [Math]::Min($delay * 2, 1000)
        }
    }
}

try {
    Wait-LumiProcess $job.innerPid ''
    Wait-LumiProcess $job.outerPid $job.targetExe
    $clock = [Diagnostics.Stopwatch]::StartNew()
    Move-WithRetry $job.targetExe $job.backupExe $clock
    try {
        Move-WithRetry $job.replacementExe $job.targetExe $clock
    } catch {
        Move-WithRetry $job.backupExe $job.targetExe ([Diagnostics.Stopwatch]::StartNew())
        throw
    }
    try {
        Start-Process -FilePath $job.targetExe -ArgumentList '--updated'
    } catch {
        $clock = [Diagnostics.Stopwatch]::StartNew()
        Move-WithRetry $job.targetExe $job.replacementExe $clock
        Move-WithRetry $job.backupExe $job.targetExe $clock
        throw
    }
    Write-SwapLog 'LumiRead portable executable swapped.'
} catch {
    Write-SwapLog $_.Exception.Message
    Set-Content -LiteralPath ($job.logPath + '.error') -Encoding UTF8 -Value 'failed'
    exit 1
}
