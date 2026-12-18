// PowerShell-скрипт управления мышью Windows.
// Функции не называются Move/Click: move — встроенный алиас Move-Item.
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
  $ok = [GarticMouse]::SetCursorPos([int][Math]::Round($x), [int][Math]::Round($y))
  if (-not $ok) { throw 'Windows не смог переместить курсор' }
  # SetCursorPos уже отправляет WM_MOUSEMOVE. Дополнительный mouse_event
  # с нулевым смещением только добавлял лишние и иногда потерянные события.
}
function MouseDown {
  if (-not $script:isDown) {
    [GarticMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
    $script:isDown = $true
  }
}
function MouseUp {
  if ($script:isDown) {
    [GarticMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    $script:isDown = $false
  }
}
function ClickAt([double]$x, [double]$y) {
  MoveTo $x $y
  Start-Sleep -Milliseconds 35
  MouseDown
  Start-Sleep -Milliseconds 45
  MouseUp
  Start-Sleep -Milliseconds 70
}
function Stopped { return (Test-Path -LiteralPath $StopFile) }
function WaitIfPaused {
  $wasPaused = $false
  while (Test-Path -LiteralPath $PauseFile) {
    if (Stopped) { return }
    if (-not $wasPaused) {
      [Console]::WriteLine('PAUSED')
      $wasPaused = $true
    }
    Start-Sleep -Milliseconds 100
  }
  if ($wasPaused) { [Console]::WriteLine('RESUMED') }
}
function Clamp([double]$v, [double]$lo, [double]$hi) { return [Math]::Max($lo, [Math]::Min($hi, $v)) }

# Обратный отсчёт: время переключиться на окно Gartic Phone в Chrome.
$cd = [int][Math]::Max(0, [double]$payload.countdown)
for ($i = 0; $i -lt $cd * 10; $i++) {
  if (Stopped) { [Console]::WriteLine('STOPPED'); exit 0 }
  WaitIfPaused
  if (Stopped) { [Console]::WriteLine('STOPPED'); exit 0 }
  Start-Sleep -Milliseconds 100
}

if ($payload.mode -eq 'tour') {
  # Тест: курсор обходит все найденные элементы, ничего не нажимая.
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
  if ($c.brushEnabled) { foreach ($bx in @($c.brushXs)) { $pts += ,@($bx, $c.brushY) } }
  foreach ($p in $pts) {
    WaitIfPaused
    if (Stopped) { break }
    MoveTo $p[0] $p[1]
    Start-Sleep -Milliseconds 350
  }
  if (Stopped) { [Console]::WriteLine('STOPPED') } else { [Console]::WriteLine('DONE') }
  exit 0
}

$strokeArray = @($payload.strokes)
$total = $strokeArray.Count
$brushXs = @()
if ($null -ne $c.brushXs) { $brushXs = @($c.brushXs) }
$brushCount = $brushXs.Count
$defaultBrushIndex = 0
if ($null -ne $c.brushIndex) { $defaultBrushIndex = [int]$c.brushIndex }
if ($brushCount -gt 0) {
  $defaultBrushIndex = [Math]::Max(0, [Math]::Min($brushCount - 1, $defaultBrushIndex))
}
$currentBrush = $defaultBrushIndex
[Console]::WriteLine("S $total")
try {
  if ($c.brushEnabled -and $brushCount -gt 0) {
    ClickAt ($brushXs[$defaultBrushIndex]) $c.brushY
  }
  $last = -1
  $n = 0
  $cols = [Math]::Max(1, [int]$c.paletteCols)
  $rows = [Math]::Max(1, [int]$c.paletteRows)
  $colorCount = $cols * $rows
  $stepPx = [Math]::Max(1, [double]$payload.stepPx)
  # Даже fast-режим оставляет 1 мс между events: 0 мс в Chrome часто
  # приводило к пропущенным moves и «рваным» линиям.
  $stepSleep = [Math]::Max(1, [int]$payload.stepSleep)
  $delay = [Math]::Max(0, [int]$payload.delay)
  foreach ($s in $strokeArray) {
    WaitIfPaused
    if (Stopped) { break }
    $color = [int]$s[4]
    if ($color -lt 0 -or $color -ge $colorCount) { throw "Недопустимый номер цвета: $color" }
    $brush = $defaultBrushIndex
    if ($c.brushEnabled -and $brushCount -gt 0 -and $s.Count -ge 6 -and $null -ne $s[5]) {
      $brush = [int]$s[5]
      if ($brush -lt 0 -or $brush -ge $brushCount) { $brush = $defaultBrushIndex }
    }
    if ($c.brushEnabled -and $brushCount -gt 0 -and $brush -ne $currentBrush) {
      ClickAt ($brushXs[$brush]) $c.brushY
      $currentBrush = $brush
    }
    if ($color -ne $last) {
      if ($script:isDown) { MouseUp }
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
    $dist = [Math]::Sqrt(($x2 - $x1) * ($x2 - $x1) + ($y2 - $y1) * ($y2 - $y1))
    if ($dist -lt 0.5) {
      # Совместимость со старыми данными: даже нулевая точка превращается
      # в короткий drag внутри холста, а не в ClickAt на canvas.
      $direction = 1
      if ($x1 -gt ($c.left + $c.width / 2)) { $direction = -1 }
      $x2 = Clamp ($x1 + $direction * [Math]::Max(2, $stepPx)) ($c.left + 1) ($c.left + $c.width - 1)
      $dist = [Math]::Sqrt(($x2 - $x1) * ($x2 - $x1) + ($y2 - $y1) * ($y2 - $y1))
    }
    $shortStroke = $dist -lt ($stepPx * 2)
    MoveTo $x1 $y1
    # Даём браузеру обработать перемещение до нажатия кнопки.
    Start-Sleep -Milliseconds 12
    MouseDown
    if ($shortStroke) { Start-Sleep -Milliseconds 12 }
    # Минимум два движения: один move после MouseDown часто читается игрой
    # как клик, особенно для коротких штрихов.
    $steps = [Math]::Max(2, [Math]::Ceiling($dist / $stepPx))
    $completed = $true
    for ($i = 1; $i -le $steps; $i++) {
      WaitIfPaused
      if (Stopped) { $completed = $false; break }
      $t = $i / $steps
      MoveTo ($x1 + ($x2 - $x1) * $t) ($y1 + ($y2 - $y1) * $t)
      [Threading.Thread]::Sleep($stepSleep)
    }
    if ($shortStroke) {
      # Даем браузеру успеть обработать последний move до отпускания.
      Start-Sleep -Milliseconds 20
    }
    MouseUp
    if (-not $completed) { break }
    $n++
    [Console]::WriteLine("P $n")
    if ($delay -gt 0) {
      $remaining = $delay
      while ($remaining -gt 0) {
        WaitIfPaused
        if (Stopped) { break }
        $slice = [Math]::Min(25, $remaining)
        Start-Sleep -Milliseconds $slice
        $remaining -= $slice
      }
    }
    if (Stopped) { break }
  }
}
finally {
  # Никогда не оставляем кнопку мыши зажатой при ошибке или остановке.
  if ($script:isDown) { MouseUp }
}
if (Stopped) { [Console]::WriteLine('STOPPED') } else { [Console]::WriteLine('DONE') }
`;
