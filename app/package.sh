#!/bin/zsh
# 打包 macOS 应用：app/package.sh [--all] [签名身份]。只带首次启动推荐的三个工具，其他的从市场装，应用才不会越来越大。
# --all 把全部官方工具都放进去，给自己试用；它们在市场里点安装就行，不用联网，也不重新构建。
# 不写身份就只做本机签名，只能在这台 Mac 上用；给别人用要 Developer ID，还要公证。
# 钥匙串里有“Atlas Local Signing”证书就用它签：每次打包都算同一个应用，系统权限不用重给。做法见 docs/BUILDING.md
set -e
cd "${0:A:h}"
bundled=(clipboard snippets windows)
../tools/build.sh $bundled
if [ "$1" = --all ]; then
  shift
  bundled=(../tools/*/dist(N:h:t))
fi
# 没有证书的本机签名每次都变，钥匙串认不出是同一个应用，所以试用包的数据库密钥放文件，见 secrets.rs
if [ -z "$1" ]; then export ATLAS_LOCAL=1; else unset ATLAS_LOCAL; fi
# 替工具问 AI 的小程序，见 app/ai
(cd ai && RUSTFLAGS="--remap-path-prefix $HOME=~" MACOSX_DEPLOYMENT_TARGET=14.0 cargo build --release --locked)
# 替工具读写文件、跑命令的能力程序，见 app/work
(cd work && RUSTFLAGS="--remap-path-prefix $HOME=~" MACOSX_DEPLOYMENT_TARGET=14.0 cargo build --release --locked)
# 让外面的 AI 用上能力的传话程序，见 app/mcp
(cd mcp && RUSTFLAGS="--remap-path-prefix $HOME=~" MACOSX_DEPLOYMENT_TARGET=14.0 cargo build --release --locked)
# 靠苹果自带能力的那些：电池、应用、正在播放，见 app/senses
senses/build.sh
nsh package App.tsx --target macos --out .nsh/out -v > .nsh/package.log 2>&1 || { tail -40 .nsh/package.log >&2; exit 1; }
# 工具用的零件都要在，少了工具就起不来。见 App.tsx 最后
grep -q 'nsh_base::registry()' .nsh/rust-describe/macos-app/main.rs || { echo "nsh/base 没有带全，工具会起不来" >&2; exit 1; }
# 主程序自己不用、工具要用的，写在 nsh.json 的 `features`
for part in websocket sound; do
  if grep -q "leave out .$part" .nsh/package.log; then echo "$part 没有带上，用它的工具会坏" >&2; exit 1; fi
done
APP=.nsh/out/Atlas.app
rm -rf "$APP/Contents/Resources/tools"
mkdir -p "$APP/Contents/Resources/tools"
mkdir -p "$APP/Contents/Helpers"
cp ai/target/release/atlas-ai mcp/target/release/atlas-mcp work/target/release/atlas-work senses/target/release/atlas-{senses,links} "$APP/Contents/Helpers/"
for tool in $bundled; do cp -R "../tools/$tool/dist" "$APP/Contents/Resources/tools/$tool"; done
if [ -n "$1" ]; then
  # 能力程序替 Atlas 开摄像头、麦克风、日历，也要这几项
  codesign --force --deep --options runtime --timestamp --entitlements .nsh/out/Atlas.entitlements --sign "$1" "$APP"
else
  own="Atlas Local Signing"
  security find-certificate -c "$own" > /dev/null 2>&1 || own=-
  codesign --force --deep --sign "$own" "$APP"
fi
codesign --verify --deep --strict "$APP"
# 更新用的压缩包，名字按 NSH 的规矩。公证以后要重新压一次，再跑 nsh update-manifest
version=$(python3 -c 'import json; print(json.load(open("nsh.json"))["version"])')
arch=$(uname -m | sed s/arm64/aarch64/)
tar -czf ".nsh/out/Atlas-$version-macos-$arch.tar.gz" -C .nsh/out Atlas.app
echo "$PWD/$APP"
