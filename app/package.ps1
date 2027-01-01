# 打包 Windows 应用，要在 Windows 上跑：app/package.ps1。和 package.sh 一样，只带首次启动推荐的三个工具。
# 结果在 app/.nsh/out：Atlas 文件夹、.zip；装了 Inno Setup 6 还有 Atlas-setup.exe。签名见 docs/BUILDING.md。
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
function Run { & $args[0] $args[1..($args.Length - 1)]; if ($LASTEXITCODE) { throw "$args" } }

# tools 文件夹由 nsh.json 的 windows.assets 带进应用
$bundled = Join-Path $PSScriptRoot "tools"
if (Test-Path $bundled) { Remove-Item -Recurse -Force $bundled }
foreach ($tool in "clipboard", "snippets", "windows") {
  $to = Join-Path $bundled $tool
  New-Item -ItemType Directory -Force $to | Out-Null
  Push-Location "../tools/$tool"
  Run nsh build --release -o .nsh/out
  Copy-Item .nsh/out/bundle.js, atlas.json $to
  if (Test-Path assets) { Copy-Item -Recurse assets $to }
  Pop-Location
}
# 替工具问 AI 的小程序（app/ai）、替工具干活的（app/work），和给外面的 AI 传话的（app/mcp）
foreach ($helper in "ai", "work", "mcp") {
  Push-Location $helper
  Run cargo build --release --locked
  Pop-Location
  Copy-Item "$helper/target/release/atlas-$helper.exe" $bundled
}
# 运行模型的程序库要微软的 C++ 运行库，不是每台电脑都有，放在 atlas-work.exe 旁边
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -property installationPath
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
$crt = Get-ChildItem "$vs\VC\Redist\MSVC\*\$arch\Microsoft.VC*.CRT" -Directory | Sort-Object FullName | Select-Object -Last 1
if (-not $crt) { throw "没找到 VC++ 运行库，在 Visual Studio Installer 里装上 C++ 生成工具" }
foreach ($dll in "msvcp140", "msvcp140_1", "vcruntime140", "vcruntime140_1") {
  $from = Join-Path $crt.FullName "$dll.dll"
  if (Test-Path $from) { Copy-Item $from $bundled } elseif ($arch -eq "x64" -or $dll -ne "vcruntime140_1") { throw "缺 $dll.dll" }
}
# 接链接的、右键菜单的、AI 会话的钩子：用户开始用时才抄到他的文件夹里、登记
Copy-Item work/target/release/atlas-links.exe, work/target/release/atlas-menu.exe, work/target/release/atlas-hook.exe $bundled
Run nsh package App.tsx --target windows --out .nsh/out
