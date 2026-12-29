#!/bin/sh
# 构建到 dist/；写了 pack 就再打成安装包 out/<编号>-<版本>[-<系统>-<架构>].atlasplugin
set -e
cd "$(dirname "$0")"
python3 check.py
nsh check
nsh build --release -o .nsh/out > /dev/null
rm -rf dist && mkdir dist
cp .nsh/out/bundle.js atlas.json dist/
[ ! -d assets ] || cp -R assets dist/
[ ! -d bin ] || cp -R bin dist/
place=
# 自带的本地程序：写在 rust/，文件名要含有工具的名字，不能含有 atlas
if [ -d rust ]; then
  short=$(python3 -c 'import json; print(json.load(open("atlas.json"))["id"].split(".")[1])')
  cpu=$(uname -m | sed 's/arm64/aarch64/')
  case $(uname -s) in Darwin) place=macos-$cpu end= ;; MINGW*|MSYS*) place=windows-$cpu end=.exe ;; *) place=linux-$cpu end= ;; esac
  MACOSX_DEPLOYMENT_TARGET=14.0 cargo build --release --locked --manifest-path rust/Cargo.toml
  mkdir -p "dist/bin/$place"
  cp "${CARGO_TARGET_DIR:-rust/target}/release/$short$end" "dist/bin/$place/"
  # 没有苹果开发者证书也要有临时签名，不然 macOS 不让运行，市场也不收
  [ "$(uname -s)" != Darwin ] || codesign --force --sign - "dist/bin/$place/$short"
fi
if [ "$1" = pack ]; then
  name=$(python3 -c 'import json; m = json.load(open("atlas.json")); print(m["id"] + "-" + m["version"])')${place:+-$place}
  mkdir -p out && rm -f "out/$name.atlasplugin"
  (cd dist && zip -qrX "../out/$name.atlasplugin" .)
  echo "out/$name.atlasplugin"
fi
