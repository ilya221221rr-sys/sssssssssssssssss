// PowerShell-скрипт управления мышью Windows.
// Важно: функции НЕ называются Move/Click — `move` это встроенный алиас Move-Item,
// он перекрывает пользовательскую функцию и скрипт падал с ошибкой.
module.exports = String.raw`
param([string]$PayloadFile, [string]$PauseFile, [string]$StopFile)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public class GarticMouse {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
}
'@
# Работаем в физических пикселях — так же, как координаты калибровки
[GarticMouse]::SetProcessDPIAware() | Out-Null

$payload = Get-Content -Raw -Encoding UTF8 -LiteralPath $PayloadFile | ConvertFrom-Json
$c = $payload.coords
$script:isDown = $false

function MoveTo([double]$x, [double]$y) {
  [GarticMouse]::SetCursorPos([int][Math]::Round($x), [int][Math]::Round($y)) | Out-Null
  [GarticMouse]::mouse_event(0x0001, 0, 0, 0, [UIntPtr]::Zero)
}
function MouseDown { [GarticMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); $script:isDown = $true }
function MouseUp { [GarticMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero); $script:isDown = $false }
function ClickAt([double]$x, [double]$y) {
  MoveTo $x $y
  Start-Sleep -Milliseconds 60
  MouseDown
  Start-Sleep -Milliseconds 50
  MouseUp
  Start-Sleep -Milliseconds 90
}
function Stopped { return (Test-Path -LiteralPath $StopFile) }
function WaitIfPaused {
  while (Test-Path -LiteralPath $PauseFile) {
    if (Stopped) { return }
    Start-Sleep -Milliseconds 100
  }
}
function Clamp([double]$v, [double]$lo, [double]$hi) { return [Math]::Max($lo, [Math]::Min($hi, $v)) }

# Обратный отсчёт: время переключиться на окно Chrome
$cd = [int]$payload.countdown
for ($i = 0; $i -lt $cd * 10; $i++) {
  if (Stopped) { [Console]::WriteLine('STOPPED'); exit 0 }
  Start-Sleep -Milliseconds 100
}

if ($payload.mode -eq 'tour') {
  # Тест: курсор обходит все найденные элементы, ничего не нажимая
  $pts = @()
  $pts += ,@($c.left, $c.top)
  $pts += ,@(($c.left + $c.width), $c.top)
  $pts += ,@(($c.left + $c.width), ($c.top + $c.height))
  $pts += ,@($c.left, ($c.top + $c.height))
  for ($r = 0; $r -lt [int]$c.paletteRows; $r++) {
    for ($k = 0; $k -lt [int]$c.paletteCols; $k++) {
      $pts += ,@(($c.paletteLeft + $k * $c.paletteDx), ($c.paletteTop + $r * $c.paletteDy))
    }
  }
  if ($c.brushEnabled) { foreach ($bx in $c.brushXs) { $pts += ,@($bx, $c.brushY) } }
  foreach ($p in $pts) {
    if (Stopped) { break }
    MoveTo $p[0] $p[1]
    Start-Sleep -Milliseconds 350
  }
  [Console]::WriteLine('DONE')
  exit 0
}

$total = $payload.strokes.Count
[Console]::WriteLine("S $total")
try {
  if ($c.brushEnabled) { ClickAt $c.brushX $c.brushY }
  $last = -1
  $n = 0
  $cols = [Math]::Max(1, [int]$c.paletteCols)
  $stepPx = [Math]::Max(2, [double]$payload.stepPx)
  $stepSleep = [int]$payload.stepSleep
  $delay = [int]$payload.delay
  foreach ($s in $payload.strokes) {
    WaitIfPaused
    if (Stopped) { break }
    $color = [int]$s[4]
    if ($color -ne $last) {
      $col = $color % $cols
      $row = [Math]::Floor($color / $cols)
      ClickAt ($c.paletteLeft + $col * $c.paletteDx) ($c.paletteTop + $row * $c.paletteDy)
      $last = $color
    }
    $x1 = $c.left + [double]$s[0] * $c.width
    $y1 = $c.top + [double]$s[1] * $c.height
    $x2 = $c.left + [double]$s[2] * $c.width
    $y2 = $c.top + [double]$s[3] * $c.height
    $x1 = Clamp $x1 ($c.left + 1) ($c.left + $c.width - 1)
    $x2 = Clamp $x2 ($c.left + 1) ($c.left + $c.width - 1)
    $y1 = Clamp $y1 ($c.top + 1) ($c.top + $c.height - 1)
    $y2 = Clamp $y2 ($c.top + 1) ($c.top + $c.height - 1)
    MoveTo $x1 $y1
    MouseDown
    $dist = [Math]::Sqrt(($x2 - $x1) * ($x2 - $x1) + ($y2 - $y1) * ($y2 - $y1))
    $steps = [Math]::Max(2, [Math]::Ceiling($dist / $stepPx))
    for ($i = 1; $i -le $steps; $i++) {
      $t = $i / $steps
      MoveTo ($x1 + ($x2 - $x1) * $t) ($y1 + ($y2 - $y1) * $t)
      if ($stepSleep -gt 0) { [Threading.Thread]::Sleep($stepSleep) }
      if (($i % 25) -eq 0 -and (Stopped)) { break }
    }
    MouseUp
    $n++
    [Console]::WriteLine("P $n")
    if ($delay -gt 0) { Start-Sleep -Milliseconds $delay }
  }
}
finally {
  # Никогда не оставляем кнопку мыши зажатой
  if ($script:isDown) { MouseUp }
}
if (Stopped) { [Console]::WriteLine('STOPPED') } else { [Console]::WriteLine('DONE') }
`;
