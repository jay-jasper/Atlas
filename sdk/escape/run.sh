#!/bin/zsh
# 两样检查，都在一个干净的 Atlas 引擎里：没写明的每一项都该被拒绝（sdk/escape），写明了、答应了的每一项都该做得成（sdk/escape/allowed）。
# 再把构建好的官方工具都装一遍。后面写测试文件名就只跑那一个，例如 run.sh allowed
set -e
cd "${0:A:h}"
which=${1:-*}
home=$(mktemp -d)
# 测试里读不到环境变量，所以位置是定死的
put() {
  nsh build --release -o .nsh/out > /dev/null
  mkdir -p $1 && cp .nsh/out/bundle.js atlas.json $1/
}
python3 -c '
import json, re
rows = re.findall(r"^    \(\"([\w.]+)\", \"([\w.]+)\"\),", open("../../app/ext/atlas-native/src/tools/permissions.rs").read(), re.M)
json.dump([name for name, _ in rows], open("calls.json", "w"))'
put /private/tmp/atlas-escape-tool
(cd allowed && nsh check && put /private/tmp/atlas-allowed-tool)
# 能力测试要两个能力程序和一个本机网页
(cd ../../app/work && cargo build --locked) && ../../app/senses/build.sh
web=$(mktemp -d) && echo hello > $web/hello.txt
python3 -m http.server 47613 --bind 127.0.0.1 --directory $web > /dev/null 2>&1 &
server=$!
trap "kill $server" EXIT
export CARGO_HOME=${CARGO_HOME:-$HOME/.cargo} RUSTUP_HOME=${RUSTUP_HOME:-$HOME/.rustup}
cd ../../app
HOME=$home CFFIXED_USER_HOME=$home nsh test --target macos --headless src/escape/${~which}.test.tsx
