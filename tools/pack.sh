#!/bin/zsh
# 把 build.sh 构建好的工具打成安装包，放进 tools/out/。只有带 Mac 程序的分芯片；--native 只打这些。
# Windows 的程序在 Windows 上用 pack.ps1 打。
set -e
cd "${0:A:h}"
arch=${$(uname -m)/arm64/aarch64}
rm -rf out && mkdir out
for dist in */dist(/); do
  name=$(python3 -c 'import json, sys; m = json.load(open(sys.argv[1])); print(m["id"] + "-" + m["version"])' $dist/atlas.json)
  if [ -d $dist/bin/macos-$arch ]; then
    name=$name-macos-$arch
  elif [ "$1" = --native ]; then
    continue
  fi
  (cd $dist && zip -qrX ../../out/$name.atlasplugin .)
done
ls out | wc -l
