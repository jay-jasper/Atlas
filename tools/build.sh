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
    [ -d bin ] && cp -R bin dist.new/
    # 自带的本地程序：native/ 里的 Swift，和 shared/native/ 一起编译，文件名就是文件夹名
    if [ -d native ] && [ $(uname -s) = Darwin ]; then
      place=dist.new/bin/macos-${$(uname -m)/arm64/aarch64}
      mkdir -p $place
      # 源文件没改过就用上次编译的
      old=$PWD/dist/bin/${place#dist.new/bin/}/${PWD:t}
      sources=(native/* ../shared/native/*.swift ${(M)$(cat native/flags 2> /dev/null || true):#*.swift})
      if [ -x $old ] && [ -z "$(find $sources -newer $old)" ]; then
        cp -p $old $place/
      else
      swiftc -O -swift-version 5 -target $(uname -m)-apple-macos14.0 -module-name Tool $([ -f native/flags ] && cat native/flags) -o $place/${PWD:t} ../shared/native/*.swift native/*.swift
      strip -x $place/${PWD:t} && codesign -f -s - $place/${PWD:t} 2> /dev/null
      fi
    fi
    # 用 Rust 写的：两边共用，见 Cargo.toml。两样都有的，Mac 用上面的 Swift
    if [ -d rust ] && ! [ -d native -a $(uname -s) = Darwin ]; then
      system=$(uname -s)
      case $system in
        Darwin) place=dist.new/bin/macos-${$(uname -m)/arm64/aarch64} end= ;;
        *) place=dist.new/bin/windows-x86_64 end=.exe ;;
      esac
      mkdir -p $place
      MACOSX_DEPLOYMENT_TARGET=14.0 cargo build -q --release --locked --manifest-path rust/Cargo.toml
      cp ../target/release/${PWD:t}$end $place/
      [ $system != Darwin ] || codesign -f -s - $place/${PWD:t} 2> /dev/null
    fi
    rm -rf dist && mv dist.new dist )
  echo "$tool"
done
