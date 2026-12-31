#!/bin/zsh
# 自检 atlas-senses 里的判断：在一个空的临时文件夹里搭一套假的，真的应用和废纸篓都不碰。没对上的一条条列出来。
set -e
cd "${0:A:h}"
mkdir -p target/check
shared=$(eval echo $(grep -o '\.\./\.\./tools/shared/[^ ]*' build.sh)) # 公用的和 build.sh 用同样几个
swiftc -swift-version 5 -target $(uname -m)-apple-macos14.0 -module-name Check -o target/check/check ${=shared} links/Rules.swift $(ls *.swift | grep -vx main.swift) check/*.swift
place=$(mktemp -d)
trap 'rm -rf "$place"' EXIT
target/check/check "$place"
