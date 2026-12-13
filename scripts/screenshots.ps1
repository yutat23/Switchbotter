# README 用のスクリーンショットを撮影する（Windows 専用）
#
# デモモード（ブラウザでダミーデータ表示）の画面をヘッドレスの Edge / Chrome で撮影し、
# 角丸＋影＋グラデーション背景の枠を合成して docs/screenshots/<言語>/ に保存する。
#
# 使い方:
#   npm run screenshots
#   pwsh -File scripts/screenshots.ps1 [-SkipBuild] [-Port 4173]
#
# 本番ビルドを作り、vite preview で配信してから撮影し、終わったらサーバーを止める。

param(
  [switch]$SkipBuild,
  [int]$Port = 4173
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$repo = Split-Path -Parent $PSScriptRoot
$work = Join-Path ([System.IO.Path]::GetTempPath()) 'switchbotter-screenshots'
$scale = 2
$base = "http://localhost:$Port/"

# ---------- ブラウザを探す ----------

$browser = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $browser) { throw 'Microsoft Edge または Google Chrome が見つかりません' }

# ---------- 枠の合成 ----------

function New-RoundRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

# 撮影した画像の左上 w×h を枠に収めて保存する
function Save-Framed([string]$raw, [int]$w, [int]$h, [bool]$dark, [string]$out) {
  $src = [System.Drawing.Image]::FromFile($raw)
  $W = $w * $scale; $H = $h * $scale; $pad = 40 * $scale; $r = 12 * $scale
  $bmp = New-Object System.Drawing.Bitmap ($W + $pad * 2), ($H + $pad * 2)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.InterpolationMode = 'HighQualityBicubic'

  # 背景のグラデーション
  $c1 = if ($dark) { [System.Drawing.Color]::FromArgb(27, 36, 51) } else { [System.Drawing.Color]::FromArgb(223, 233, 247) }
  $c2 = if ($dark) { [System.Drawing.Color]::FromArgb(38, 29, 51) } else { [System.Drawing.Color]::FromArgb(233, 227, 243) }
  $rect = New-Object System.Drawing.Rectangle 0, 0, $bmp.Width, $bmp.Height
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, $c1, $c2, 45
  $g.FillRectangle($bg, $rect)

  # 影（少しずつ広げた半透明の角丸を重ねる）
  $alpha = if ($dark) { 6 } else { 3 }
  $shadow = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb($alpha, 0, 0, 0))
  for ($i = 24; $i -ge 1; $i--) {
    $s = $i * $scale
    $g.FillPath($shadow, (New-RoundRect ($pad - $s / 2) ($pad - $s / 2 + 8 * $scale) ($W + $s) ($H + $s) ($r + $s / 2)))
  }

  # 画面本体を角丸で切り抜いて描画し、細い枠線を引く
  $clip = New-RoundRect $pad $pad $W $H $r
  $g.SetClip($clip)
  $g.DrawImage($src, (New-Object System.Drawing.Rectangle $pad, $pad, $W, $H), (New-Object System.Drawing.Rectangle 0, 0, $W, $H), 'Pixel')
  $g.ResetClip()
  $border = if ($dark) { [System.Drawing.Color]::FromArgb(60, 255, 255, 255) } else { [System.Drawing.Color]::FromArgb(50, 0, 0, 0) }
  $g.DrawPath((New-Object System.Drawing.Pen $border, 1), $clip)

  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose(); $src.Dispose()
}

# ---------- 撮影する画面 ----------
# ?shot     : 撮影用の表示（エアコン運転中・パネルを実寸に固定）
# ?wc=...   : ウィンドウボタンのスタイル
# #settings : 設定を開いた状態 / #tray : クイックパネル
# vw はブラウザの幅。ヘッドレスでは狭いウィンドウを作れないため、パネルは広めに撮って切り出す。
# メイン画面を先に撮ること（お気に入りなどのデモ用初期データがそこで入る）。
$shots = @(
  @{ n = 'main';      q = '?shot&wc=original';          w = 1100; h = 720; vw = 1100; dark = $false },
  @{ n = 'main-dark'; q = '?shot&wc=original';          w = 1100; h = 720; vw = 1100; dark = $true },
  @{ n = 'main-list'; q = '?shot&wc=original&list';     w = 1100; h = 840; vw = 1100; dark = $false },
  @{ n = 'settings';  q = '?shot&wc=original#settings'; w = 1100; h = 820; vw = 1100; dark = $false },
  @{ n = 'panel';     q = '?shot#tray';                 w = 340;  h = 520; vw = 600;  dark = $false }
)

# ---------- ビルドとプレビューサーバー ----------

Push-Location $repo
$server = $null
try {
  if (-not $SkipBuild) {
    Write-Output 'ビルドしています…'
    npm run build | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'ビルドに失敗しました' }
  }

  $server = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', "npx vite preview --port $Port --strictPort" -WindowStyle Hidden -PassThru
  $up = $false
  for ($i = 0; $i -lt 60 -and -not $up; $i++) {
    try { Invoke-WebRequest $base -UseBasicParsing -TimeoutSec 2 | Out-Null; $up = $true } catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $up) { throw "プレビューサーバーが起動しませんでした（ポート $Port）" }

  New-Item -ItemType Directory -Force $work | Out-Null
  foreach ($lang in @('en', 'ja')) {
    $outDir = Join-Path $repo "docs\screenshots\$lang"
    New-Item -ItemType Directory -Force $outDir | Out-Null
    # 言語ごとに新しいプロファイルで撮る（localStorage を持ち越さない）
    $userData = Join-Path $work "profile-$lang"
    Remove-Item -Recurse -Force $userData -ErrorAction SilentlyContinue

    foreach ($s in $shots) {
      $raw = Join-Path $work "raw-$lang-$($s.n).png"
      Remove-Item $raw -ErrorAction SilentlyContinue
      $a = @('--headless=new', '--disable-gpu', '--hide-scrollbars', "--user-data-dir=$userData",
        "--lang=$lang", "--accept-lang=$lang", "--force-device-scale-factor=$scale",
        "--window-size=$($s.vw),$($s.h)", '--virtual-time-budget=10000', "--screenshot=$raw")
      if ($s.dark) { $a += '--blink-settings=preferredColorScheme=0' }
      $a += "$base$($s.q)"
      Start-Process -FilePath $browser -ArgumentList $a -Wait -WindowStyle Hidden
      if (-not (Test-Path $raw)) { throw "撮影に失敗しました: $lang/$($s.n)" }

      Save-Framed $raw $s.w $s.h $s.dark (Join-Path $outDir "$($s.n).png")
      Write-Output "docs/screenshots/$lang/$($s.n).png"
    }
  }
}
finally {
  # プレビューサーバーを子プロセスごと止める
  if ($server -and -not $server.HasExited) { taskkill /PID $server.Id /T /F | Out-Null }
  Pop-Location
}
