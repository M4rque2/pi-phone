# 宿主机冷启动的第 0 步：把 Node、adb、Git for Windows 和 pi 装齐。已经有的不动，缺的才装。
#
#   powershell -ExecutionPolicy Bypass -File scripts\bootstrap.ps1
#
# Node、adb（Android platform-tools）、Git for Windows 用 winget 装，pi 用 npm 装。
# Git for Windows 是 pi 在 Windows 上要的：它内置的 bash 工具用的是 Git Bash。
# 这个脚本不装 pi-phone 本身，不配置模型，不碰手机。装完之后要做的事在最后打印出来。
$ErrorActionPreference = "Stop"

$NodeMajor = 22
$NodeMinor = 19
# pi 钉版本：安装基线（已验证版本见 scripts/doctor.mjs 和 docs/design.md）。升级基线和 package.json、scripts/doctor.mjs 一起改。
$PiVersion = "1.10.0"

function Test-Command($name) {
  return [bool](Get-Command $name -ErrorAction SilentlyContinue)
}

# winget 装完之后，新的 PATH 只写进了注册表，当前这个窗口要自己重新读一遍
function Update-Path {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

function Install-WithWinget($id) {
  Write-Host "安装 $id ..."
  winget install --id $id --exact --source winget --accept-source-agreements --accept-package-agreements
  if ($LASTEXITCODE -ne 0) { throw "winget install $id 没有成功，退出码 $LASTEXITCODE" }
  Update-Path
}

if (-not (Test-Command winget)) {
  throw "找不到 winget。在 Microsoft Store 里安装「应用安装程序」（App Installer）之后再运行这个脚本。"
}

if (-not (Test-Command node)) { Install-WithWinget "OpenJS.NodeJS.LTS" }
$node = (node --version).TrimStart("v").Split(".")
if ([int]$node[0] -lt $NodeMajor -or ([int]$node[0] -eq $NodeMajor -and [int]$node[1] -lt $NodeMinor)) {
  throw "现有的 Node 是 $(node --version)，需要 $NodeMajor.$NodeMinor 或更高。它不是这个脚本装的，请自己升级之后再运行。"
}

if (-not (Test-Command adb)) { Install-WithWinget "Google.PlatformTools" }

$gitBash = @("$env:ProgramFiles\Git\bin\bash.exe", "${env:ProgramFiles(x86)}\Git\bin\bash.exe") | Where-Object { Test-Path $_ }
if (-not $gitBash -and -not (Test-Command git) -and -not (Test-Command bash)) { Install-WithWinget "Git.Git" }

if (-not (Test-Command pi)) {
  Write-Host "安装 pi ..."
  npm.cmd install -g --ignore-scripts "@earendil-works/pi-coding-agent@$PiVersion"
  if ($LASTEXITCODE -ne 0) { throw "npm install -g @earendil-works/pi-coding-agent@$PiVersion 没有成功，退出码 $LASTEXITCODE" }
  Update-Path
}

Write-Host ""
Write-Host "Node  $(node --version)"
Write-Host "adb   $((adb version)[0])"
Write-Host "pi    $(pi --version)"
Write-Host ""
Write-Host "这一步完成了。新装的命令在新开的终端窗口里才找得到。接下来："
Write-Host "  1. 安装 pi-phone：pi install <package 的来源>"
Write-Host "  2. 在 pi 里配置一个支持图片输入和 tool call 的模型（pi 里用 /login，或按 pi 的文档配置）"
Write-Host "  3. 按 docs/setup.md 的清单准备手机"
Write-Host "  4. 在工作区目录里运行 node <package 目录>\scripts\doctor.mjs 逐层检查"
