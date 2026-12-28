#!/bin/zsh
# 越权检查：把 sdk/escape 装进一个干净的 Atlas 引擎，每一项都该被拒绝。
set -e
cd "${0:A:h}"
nsh build --release -o .nsh/out > /dev/null
home=$(mktemp -d)
# 测试里读不到环境变量，所以位置是定死的
mkdir -p /private/tmp/atlas-escape-tool && cp .nsh/out/bundle.js atlas.json /private/tmp/atlas-escape-tool/
export CARGO_HOME=${CARGO_HOME:-$HOME/.cargo} RUSTUP_HOME=${RUSTUP_HOME:-$HOME/.rustup}
cd ../../app
HOME=$home CFFIXED_USER_HOME=$home nsh test --target macos --headless src/escape/*.test.tsx
