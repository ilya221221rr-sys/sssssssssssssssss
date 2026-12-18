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
    # Обычный штрих имеет два точки. Контурный путь — все его точки:
    # одна непрерывная линия вместо многих коротких кликов и round-cap.
    $normalizedPoints = @()
    if ($s.Count -ge 7 -and $null -ne $s[6]) {
      foreach ($point in $s[6]) { $normalizedPoints += ,@([double]($point[0]), [double]($point[1])) }
    } else {
      $normalizedPoints += ,@([double]$s[0], [double]$s[1])
      $normalizedPoints += ,@([double]$s[2], [double]$s[3])
    }
    $physicalPoints = @()
    foreach ($point in $normalizedPoints) {
      $px = Clamp ($c.left + [double]($point[0]) * $c.width) ($c.left + 1) ($c.left + $c.width - 1)
      $py = Clamp ($c.top + [double]($point[1]) * $c.height) ($c.top + 1) ($c.top + $c.height - 1)
      $physicalPoints += ,@($px, $py)
    }
    $dist = 0.0
    for ($j = 1; $j -lt $physicalPoints.Count; $j++) {
      $a = $physicalPoints[$j - 1]
      $b = $physicalPoints[$j]
      $dist += [Math]::Sqrt(($b[0] - $a[0]) * ($b[0] - $a[0]) + ($b[1] - $a[1]) * ($b[1] - $a[1]))
    }
    if ($dist -lt 0.5 -and $physicalPoints.Count -ge 2) {
      # Совместимость со старыми данными: даже нулевая точка превращается
      # в короткий drag внутри холста, а не в ClickAt на canvas.
      $firstPoint = $physicalPoints[0]
      $lastIndex = $physicalPoints.Count - 1
      $lastPoint = $physicalPoints[$lastIndex]
      $direction = 1
      if ($firstPoint[0] -gt ($c.left + $c.width / 2)) { $direction = -1 }
      $lastPoint[0] = Clamp ($firstPoint[0] + $direction * [Math]::Max(2, $stepPx)) ($c.left + 1) ($c.left + $c.width - 1)
      $physicalPoints[$lastIndex] = $lastPoint
      $dist = [Math]::Sqrt(($lastPoint[0] - $firstPoint[0]) * ($lastPoint[0] - $firstPoint[0]) + ($lastPoint[1] - $firstPoint[1]) * ($lastPoint[1] - $firstPoint[1]))
    }
    $shortStroke = $dist -lt ($stepPx * 2)
    $firstPoint = $physicalPoints[0]
    MoveTo ($firstPoint[0]) ($firstPoint[1])
    # Даём браузеру обработать перемещение до нажатия кнопки.
    Start-Sleep -Milliseconds 12
    MouseDown
    if ($shortStroke) { Start-Sleep -Milliseconds 12 }
    $completed = $true
    for ($j = 1; $j -lt $physicalPoints.Count; $j++) {
      $from = $physicalPoints[$j - 1]
      $to = $physicalPoints[$j]
      $segmentDist = [Math]::Sqrt(($to[0] - $from[0]) * ($to[0] - $from[0]) + ($to[1] - $from[1]) * ($to[1] - $from[1]))
      if ($segmentDist -lt 0.01) { continue }
      # Минимум два движения: один move после MouseDown часто читается игрой
      # как клик, особенно для коротких штрихов.
      $steps = [Math]::Max(2, [Math]::Ceiling($segmentDist / $stepPx))
      for ($i = 1; $i -le $steps; $i++) {
        WaitIfPaused
        if (Stopped) { $completed = $false; break }
        $t = $i / $steps
        MoveTo ($from[0] + ($to[0] - $from[0]) * $t) ($from[1] + ($to[1] - $from[1]) * $t)
        [Threading.Thread]::Sleep($stepSleep)
      }
      if (-not $completed) { break }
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
