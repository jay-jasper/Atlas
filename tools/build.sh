#!/bin/zsh
# 构建工具：tools/build.sh [文件夹…]，不写就构建全部。结果放进各自的 dist/，Atlas 从那里装。
set -e
cd "${0:A:h}"
[ $# -gt 0 ] || set -- */nsh.json(:h)
for tool in "$@"; do
  ( cd "$tool"
    nsh build --release -o .nsh/out > /dev/null
    rm -rf dist.new && mkdir -p dist.new
    cp .nsh/out/bundle.js atlas.json dist.new/
    [ -d assets ] && cp -R assets dist.new/
    rm -rf dist && mv dist.new dist )
  echo "$tool"
done
