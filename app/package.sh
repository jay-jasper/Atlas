#!/bin/zsh
# 打包 macOS 应用：app/package.sh [签名身份]。只带首次启动推荐的三个工具，其他的从市场装，应用才不会越来越大。
# 不写身份就只做本机签名，只能在这台 Mac 上用；给别人用要 Developer ID，还要公证。
set -e
cd "${0:A:h}"
bundled=(clipboard snippets windows)
../tools/build.sh $bundled
nsh package App.tsx --target macos --out .nsh/out
APP=.nsh/out/Atlas.app
rm -rf "$APP/Contents/Resources/tools"
mkdir -p "$APP/Contents/Resources/tools"
for tool in $bundled; do cp -R "../tools/$tool/dist" "$APP/Contents/Resources/tools/$tool"; done
if [ -n "$1" ]; then
  codesign --force --deep --options runtime --timestamp --sign "$1" "$APP"
else
  codesign --force --deep --sign - "$APP"
fi
codesign --verify --deep --strict "$APP"
# 更新用的压缩包，名字按 NSH 的规矩。公证以后要重新压一次，再跑 nsh update-manifest
version=$(python3 -c 'import json; print(json.load(open("nsh.json"))["version"])')
arch=$(uname -m | sed s/arm64/aarch64/)
tar -czf ".nsh/out/Atlas-$version-macos-$arch.tar.gz" -C .nsh/out Atlas.app
echo "$PWD/$APP"
