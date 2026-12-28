#!/bin/sh
# 构建到 dist/；写了 pack 就再打成安装包 out/<编号>-<版本>.atlasplugin
set -e
cd "$(dirname "$0")"
nsh check
nsh build --release -o .nsh/out > /dev/null
rm -rf dist && mkdir dist
cp .nsh/out/bundle.js atlas.json dist/
[ ! -d assets ] || cp -R assets dist/
[ ! -d bin ] || cp -R bin dist/
if [ "$1" = pack ]; then
  name=$(python3 -c 'import json; m = json.load(open("atlas.json")); print(m["id"] + "-" + m["version"])')
  mkdir -p out && rm -f "out/$name.atlasplugin"
  (cd dist && zip -qrX "../out/$name.atlasplugin" .)
  echo "out/$name.atlasplugin"
fi
