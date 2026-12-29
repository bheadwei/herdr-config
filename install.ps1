# 把 repo 的設定裝到這台電腦的 herdr。-KeepLayout：只更新 mod，不動現有版面。
param(
  [string]$HerdrHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $HOME '.config\herdr-app' }),
  [switch]$KeepLayout
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path $HerdrHome)) { throw "找不到 $HerdrHome，請先安裝並開啟一次 herdr。" }

foreach ($mod in Get-ChildItem (Join-Path $PSScriptRoot 'mods') -Directory) {
  $to = Join-Path $HerdrHome "mods\$($mod.Name)"
  New-Item -ItemType Directory -Force $to | Out-Null
  Copy-Item (Join-Path $mod.FullName '*') $to -Force
  Write-Host "已安裝 mod：$($mod.Name)"
}

if (-not $KeepLayout) {
  $layout = Join-Path $HerdrHome 'layouts\pair.json'
  if (Test-Path $layout) {
    $backup = "$layout.$(Get-Date -Format yyyyMMdd-HHmmss).bak"
    Copy-Item $layout $backup
    Write-Host "原本的版面備份在：$backup"
  }
  New-Item -ItemType Directory -Force (Split-Path $layout) | Out-Null
  Copy-Item (Join-Path $PSScriptRoot 'layouts\pair.json') $layout -Force
  Write-Host '已安裝版面：pair'
}
Write-Host '完成。用這個指令切換版面：herdr-app do layout.switch --name pair'
