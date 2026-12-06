# hotkey-helper.ps1 -- hotkey helper for memory-core.
#
# Two modes:
#   toggle (default): RegisterHotKey + message loop, prints "PRESS" on every hit
#   ptt            : polls GetAsyncKeyState, prints "DOWN" / "UP" (push-to-talk)
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File hotkey-helper.ps1 -Key V -Mods 1 -Action dictation -OwnerPid 123
#   powershell -NoProfile -ExecutionPolicy Bypass -File hotkey-helper.ps1 -Mode ptt -Key C -Mods 1 -OwnerPid 123
param(
  [Parameter(Mandatory = $true)][string]$Key,
  [int]$Mods = 1,
  [int]$Vk = 0,
  [string]$Action = 'none',
  [int]$OwnerPid = 0,
  [string]$Mode = 'toggle'
)

$ErrorActionPreference = 'Stop'

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class HKHelper {
  [DllImport("user32.dll", SetLastError=true)] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
  [DllImport("user32.dll")] public static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint min, uint max);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x; public int y; }
  [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
}
"@

function Invoke-Action {
  param([string]$Name)
  if ($Name -eq 'dictation') {
    [HKHelper]::keybd_event(0x5B, 0, 1, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 50
    [HKHelper]::keybd_event(0x48, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 50
    [HKHelper]::keybd_event(0x48, 0, 2, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 30
    [HKHelper]::keybd_event(0x5B, 0, 3, [UIntPtr]::Zero)
  }
}

$code = 0
if ($Vk -gt 0) {
  $code = $Vk
} elseif ($Key.Length -eq 1) {
  $code = [int][char]([string]$Key).ToUpper()
} else {
  if ($Key -match '^F(\d{1,2})$') {
    $n = [int]$Matches[1]
    if ($n -ge 1 -and $n -le 24) { $code = 0x70 + ($n - 1) }
  }
}
if ($code -eq 0) { Write-Output "BADKEY"; exit 2 }

function Test-Mods {
  param([int]$want)
  if (($want -band 2) -and -not ([HKHelper]::GetAsyncKeyState(0x11) -band 0x8000)) { return $false } # Ctrl
  if (($want -band 1) -and -not ([HKHelper]::GetAsyncKeyState(0x12) -band 0x8000)) { return $false } # Alt
  if (($want -band 4) -and -not ([HKHelper]::GetAsyncKeyState(0x10) -band 0x8000)) { return $false } # Shift
  if (($want -band 8) -and -not (([HKHelper]::GetAsyncKeyState(0x5B) -band 0x8000) -or ([HKHelper]::GetAsyncKeyState(0x5C) -band 0x8000))) { return $false } # Win
  return $true
}

if ($Mode -eq 'ptt') {
  Write-Output "READY"
  [Console]::Out.Flush()
  $down = $false
  while ($true) {
    $pressed = ([HKHelper]::GetAsyncKeyState($code) -band 0x8000) -ne 0
    $modsOk = Test-Mods -want $Mods
    $active = $pressed -and $modsOk
    if ($active -and -not $down) {
      $down = $true
      Write-Output "DOWN"
      [Console]::Out.Flush()
    } elseif (-not $active -and $down) {
      $down = $false
      Write-Output "UP"
      [Console]::Out.Flush()
    }
    Start-Sleep -Milliseconds 25
  }
}

if (-not [HKHelper]::RegisterHotKey([IntPtr]::Zero, 1, [uint32]$Mods, [uint32]$code)) {
  Write-Output "REGFAIL"
  exit 3
}

Write-Output "READY"
[Console]::Out.Flush()

$msg = New-Object HKHelper+MSG
while ($true) {
  $ret = [HKHelper]::GetMessage([ref]$msg, [IntPtr]::Zero, 0, 0)
  if ($ret -eq 0 -or $ret -eq -1) { break }
  if ($msg.message -eq 0x0312) {
    Write-Output "PRESS"
    [Console]::Out.Flush()
    if ($Action -ne 'none') { Invoke-Action -Name $Action }
  }
}
[void][HKHelper]::UnregisterHotKey([IntPtr]::Zero, 1)
