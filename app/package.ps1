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
# 替工具问 AI 的小程序（app/ai）和替工具干活的（app/work）
foreach ($helper in "ai", "work") {
  Push-Location $helper
  Run cargo build --release --locked
  Pop-Location
  Copy-Item "$helper/target/release/atlas-$helper.exe" $bundled
}
# 接链接的小程序，用户开始分流时才抄到他的文件夹里登记
Copy-Item work/target/release/atlas-links.exe, work/target/release/atlas-menu.exe $bundled
Run nsh package App.tsx --target windows --out .nsh/out
