param(
    [Parameter(Mandatory)][string] $Executable,
    [ValidateRange(1, 35)][int] $TimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'
$executableName = [IO.Path]::GetFileName($Executable)
$names = @($executableName)
# Only the production installer upgrades the old executable in the same install directories.
if ($executableName -eq 'Tangram Studio.exe') { $names += 'Tugou.exe' }
$targetPaths = @()
foreach ($name in $names) {
    $targetPaths += [IO.Path]::GetFullPath([IO.Path]::Combine([IO.Path]::GetDirectoryName($Executable), $name))
}
foreach ($directory in @($env:TANGRAM_SETUP_PREVIOUS_DIR, $env:TANGRAM_SETUP_USER_DIR)) {
    if ($directory) {
        foreach ($name in $names) {
            $targetPaths += [IO.Path]::GetFullPath([IO.Path]::Combine($directory, $name))
        }
    }
}

function Get-InstalledProcesses {
    $filter = ($names | ForEach-Object { "Name='" + $_.Replace("'", "''") + "'" }) -join ' OR '
    Get-CimInstance -ClassName Win32_Process -Filter $filter | Where-Object {
        $_.ExecutablePath -in $targetPaths -or -not $_.ExecutablePath
    }
}

function Test-BackgroundProcess($entry) {
    $command = $entry.CommandLine
    $command -match '(?:^|\s)--type=(?:renderer|gpu-process|utility|crashpad-handler)(?:\s|$)' -or
    ($command -match '[\\/]app\.asar[\\/]core[\\/]mcp\.cjs(?=["\s]|$)' -and
     $command -match '(?:^|\s)--session(?:\s|$)')
}

try {
    $sessionId = (Get-Process -Id $PID).SessionId
    $requested = @{}
    $headlessSince = @{}
    $clock = [Diagnostics.Stopwatch]::StartNew()
    do {
        $running = @(Get-InstalledProcesses)
        if (-not $running.Count) { exit 0 }

        # Handle each installation separately and let its app save before touching its helpers.
        foreach ($path in $targetPaths | Select-Object -Unique) {
            $matching = @($running | Where-Object ExecutablePath -EQ $path)
            $windows = @($matching | Where-Object { -not (Test-BackgroundProcess $_) })
            $candidates = if ($windows.Count) { $windows } else { $matching }
            foreach ($entry in $candidates) {
                if ($entry.SessionId -ne $sessionId) { continue }
                $process = Get-Process -Id $entry.ProcessId -ErrorAction SilentlyContinue
                if (-not $process -or $process.Path -ine $path -or $process.HasExited) { continue }
                if ($windows.Count) {
                    $identity = "$($process.Id):$($process.StartTime.Ticks)"
                    if ($process.MainWindowHandle -ne [IntPtr]::Zero) {
                        $headlessSince.Remove($identity)
                        if (-not $requested.ContainsKey($identity) -and $process.CloseMainWindow()) {
                            $requested[$identity] = $true
                        }
                    } else {
                        if (-not $headlessSince.ContainsKey($identity)) {
                            $headlessSince[$identity] = $clock.Elapsed.TotalSeconds
                        } elseif (($clock.Elapsed.TotalSeconds - $headlessSince[$identity]) -ge 4) {
                            $current = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$($process.Id)"
                            if ($current -and $current.ExecutablePath -ieq $path -and
                                $current.CreationDate -eq $entry.CreationDate -and $process.MainWindowHandle -eq [IntPtr]::Zero) {
                                try { $process.Kill() } catch [InvalidOperationException] {
                                    if (-not $process.HasExited) { throw }
                                }
                            }
                        }
                    }
                } elseif ($process.MainWindowHandle -eq [IntPtr]::Zero) {
                    # Revalidate the role before stopping a PID returned by the earlier snapshot.
                    $current = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$($process.Id)"
                    if ($current -and $current.ExecutablePath -ieq $path -and
                        $current.CreationDate -eq $entry.CreationDate -and (Test-BackgroundProcess $current)) {
                        try { $process.Kill() } catch [InvalidOperationException] {
                            if (-not $process.HasExited) { throw }
                        }
                    }
                }
            }
        }
        Start-Sleep -Milliseconds 250
    } while ($clock.Elapsed.TotalSeconds -lt $TimeoutSeconds)
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
}
exit 2
