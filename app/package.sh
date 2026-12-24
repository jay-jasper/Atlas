#!/bin/zsh
# 打包 macOS 应用：app/package.sh [签名身份]。官方工具放进应用包，再签名。
# 不写身份就只做本机签名，只能在这台 Mac 上用；给别人用要 Developer ID，还要公证。
set -e
cd "${0:A:h}"
../tools/build.sh
nsh package App.tsx --target macos --out .nsh/out
APP=.nsh/out/Atlas.app
rm -rf "$APP/Contents/Resources/tools"
for dist in ../tools/*/dist(/); do
  mkdir -p "$APP/Contents/Resources/tools"
  cp -R "$dist" "$APP/Contents/Resources/tools/${dist:h:t}"
done
if [ -n "$1" ]; then
  codesign --force --deep --options runtime --timestamp --sign "$1" "$APP"
else
  codesign --force --deep --sign - "$APP"
fi
codesign --verify --deep --strict "$APP"
echo "$PWD/$APP"
