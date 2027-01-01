# 在 Windows 上给自带程序的工具打包，结果放进 tools/out/。没带程序的两边共用一个包，由 Mac 上的 pack.sh 打。
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
function Run { & $args[0] $args[1..($args.Length - 1)]; if ($LASTEXITCODE) { throw "$args" } }

if (Test-Path out) { Remove-Item -Recurse -Force out }
New-Item -ItemType Directory out | Out-Null
foreach ($rust in Get-Item */rust/Cargo.toml) {
  $tool = $rust.Directory.Parent
  # shared/rust 是公用的，不是工具
  if (-not (Test-Path "$tool/atlas.json")) { continue }
  $manifest = Get-Content -Raw -Encoding utf8 "$tool/atlas.json" | ConvertFrom-Json
  if ($manifest.platforms -and "windows" -notin $manifest.platforms) { continue }
  Push-Location $tool
  Run nsh build --release -o .nsh/out
  Run cargo build --release --locked --manifest-path rust/Cargo.toml
  if (Test-Path dist) { Remove-Item -Recurse -Force dist }
  New-Item -ItemType Directory dist/bin/windows-x86_64 | Out-Null
  Copy-Item .nsh/out/bundle.js, atlas.json dist
  if (Test-Path assets) { Copy-Item -Recurse assets dist }
  # 一个工具可以有好几个程序，都拷
  Select-String -Path rust/Cargo.toml -Pattern '^name = "(.+)"' | ForEach-Object { $_.Matches[0].Groups[1].Value } | Sort-Object -Unique | ForEach-Object { Copy-Item "../target/release/$_.exe" dist/bin/windows-x86_64 }
  # tar 写出来的路径用 /，Atlas 和市场都只认这种
  $name = "../out/$($manifest.id)-$($manifest.version)-windows-x86_64"
  $parts = (Get-ChildItem dist).Name
  Run "$env:SystemRoot/System32/tar.exe" -a -c -f "$name.zip" -C dist @parts
  Move-Item "$name.zip" "$name.atlasplugin"
  Pop-Location
}
Get-ChildItem out -Name
