# Rosin's Slay the Spire bridge for Windows: nothing to install (Windows PowerShell 5.1 or PowerShell 7).
# CommunicationMod (a Slay the Spire mod on the Steam Workshop) starts this and talks to it over stdin and stdout: it
# writes the game's state as one line of JSON each time the game is ready, and reads back one command a line. This
# passes each state to the laptop's gate (with the spire pass, not the laptop key) and writes back the command the gate
# answers. It opens, reads and changes nothing else. The gate decides; this only carries the messages.
#
# In CommunicationMod's config.properties (%LOCALAPPDATA%\ModTheSpire\CommunicationMod\config.properties):
#   command=powershell -NoProfile -ExecutionPolicy Bypass -File C:/Rosin/rosin-spire.ps1 -Gate https://<the gate> -Pass <spire pass>
# Rosin's ⋯ → Stream → Rosin's Slay the Spire → "Copy the bridge line" gives this line ready to paste.
param([string]$Gate = $env:ROSIN_GATE, [string]$Pass = $env:ROSIN_SPIRE_PASS)
$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
function Say($t) { [Console]::Error.WriteLine("[rosin-spire] $t") }   # CommunicationMod keeps stderr in its log
if (-not $Gate -or -not $Pass -or $Gate -notmatch '^https?://\S+$') { Say 'needs -Gate <url> and -Pass <spire pass>'; exit 2 }
$Gate = $Gate.TrimEnd('/')
$utf8 = New-Object System.Text.UTF8Encoding($false)
$out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8); $out.AutoFlush = $true
$in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$out.WriteLine('ready')

$latest = $null; $againAt = [DateTime]::MaxValue; $quiet = 0
$task = $in.ReadLineAsync()
while ($true) {
  if ($task.IsCompleted) {
    $line = $task.Result
    if ($null -eq $line) { exit 0 }                                        # the game closed
    $task = $in.ReadLineAsync()
    $line = $line.Trim()
    if ($line.StartsWith('{')) { $latest = $line; $againAt = [DateTime]::Now }
    continue
  }
  if ($null -ne $latest -and [DateTime]::Now -ge $againAt) {
    $line = $latest; $againAt = [DateTime]::MaxValue
    $r = $null
    try {
      $body = $utf8.GetBytes('{"msg":' + $line + '}')
      $r = Invoke-RestMethod -Method Post -Uri "$Gate/api/spire/step" -Headers @{ 'X-Spire-Pass' = $Pass } -ContentType 'application/json' -Body $body -TimeoutSec 90 -UseBasicParsing
      $quiet = 0
    } catch {
      $code = 0; try { $code = [int]$_.Exception.Response.StatusCode } catch {}
      if ($quiet++ % 12 -eq 0) { Say ("the gate didn't answer: " + $_.Exception.Message) }
      $againAt = [DateTime]::Now.AddMilliseconds($(if ($code -eq 401) { 30000 } else { 5000 }))
      continue
    }
    if ($task.IsCompleted) { $againAt = [DateTime]::Now; continue }       # a newer state came in meanwhile: that one counts
    $cmd = if ($r -and $r.cmd) { [string]$r.cmd } else { '' }
    if ($cmd -cmatch '^[a-z]+( [A-Za-z0-9_-]+){0,3}$') { $latest = $null; $out.WriteLine($cmd); continue }
    if ($r -and $r.again) { $againAt = [DateTime]::Now.AddMilliseconds([Math]::Max(500, [Math]::Min(60000, [int]$r.again))) }
    continue
  }
  [void]$task.Wait(250)
}
