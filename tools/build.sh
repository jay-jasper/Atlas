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
    # 自带的本地程序：native/ 里的 Swift，和 shared/native/ 一起编译，文件名就是工具文件夹名。
    # 一个工具要好几个程序时，别的放 native/<名>/，各有自己的 main.swift 和 flags，文件名是那个文件夹名
    if [ -d native ] && [ $(uname -s) = Darwin ]; then
      place=dist.new/bin/macos-${$(uname -m)/arm64/aarch64}
      mkdir -p $place
      for main in native/main.swift(N) native/*/main.swift(N); do
        from=${main:h} name=${${from#native}#/}
        name=${name:-${PWD:t}}
        # 源文件没改过就用上次编译的
        old=$PWD/dist/bin/${place#dist.new/bin/}/$name
        flags=(${=$(cat $from/flags 2> /dev/null || true)})
        sources=($from/*(.) ../shared/native/*.swift ${(M)flags:#*.swift})
        if [ -x $old ] && [ -z "$(find $sources -newer $old)" ]; then
          cp -p $old $place/
        else
          swiftc -O -swift-version 5 -target $(uname -m)-apple-macos14.0 -module-name Tool $flags -o $place/$name ../shared/native/*.swift $from/*.swift
          strip -x $place/$name && codesign -f -s - $place/$name 2> /dev/null
        fi
      done
    fi
    # 用 Rust 写的：两边共用，见 Cargo.toml。同名的两样都有时，Mac 用上面的 Swift
    if [ -d rust ] && ! [ -f native/main.swift -a $(uname -s) = Darwin ]; then
      system=$(uname -s)
      case $system in
        Darwin) place=dist.new/bin/macos-${$(uname -m)/arm64/aarch64} end= ;;
        *) place=dist.new/bin/windows-x86_64 end=.exe ;;
      esac
      mkdir -p $place
      MACOSX_DEPLOYMENT_TARGET=14.0 cargo build -q --release --locked --manifest-path rust/Cargo.toml
      # 一个工具可以有好几个程序，都拷
      for name in $(sed -n 's/^name = "\(.*\)"/\1/p' rust/Cargo.toml | sort -u); do cp ../target/release/$name$end $place/; done
      [ $system != Darwin ] || codesign -f -s - $place/${PWD:t} 2> /dev/null
    fi
    rm -rf dist && mv dist.new dist )
  echo "$tool"
done
