#!/bin/zsh
# 试 line.ts 里的状态行脚本：像 Claude Code 那样叫它，看记下什么、显示什么。全在临时文件夹里。
set -e
cd "${0:A:h}"
place=$(mktemp -d); trap 'rm -rf "$place"' EXIT
sed -n '/^export const SCRIPT = String.raw`/,/^`;$/p' line.ts | sed -e '1s/.*String.raw`//' -e '$d' > $place/line.sh
fail() { print -u2 "没过：$1"; exit 1; }
# 记数字在后台做，等它写完
show() { print -rn -- "$1" | /bin/sh $place/line.sh ${2:+"$2"}; local code=$?; sleep 0.4; return $code; }
limits() { [ -f $place/claude-limits ] && awk '{ print $1, $2 + 0, $3 }' $place/claude-limits | paste -sd, - || true; }
said() { print -r -- "{\"session_id\":\"不该留下\",\"cost\":{\"total_cost_usd\":9.87},\"rate_limits\":{$1}}"; }
five() { print -r -- "\"five_hour\":{\"used_percentage\":$1,\"resets_at\":$2}"; }
is() { [ "$1" = "$2" ] || fail "$3：$1"; }

is "$(show "$(said "$(five 23.5 2000000000),\"seven_day\":{\"used_percentage\":41,\"resets_at\":2000500000}")")" "" "没有原来的命令就什么都不显示"
is "$(limits)" "300 23.5 2000000000,10080 41 2000500000" "两段都记下"
grep -q '[^0-9. ]' $place/claude-limits && fail "只能有数字"
is "$(ls $place | wc -l | tr -d ' ')" 2 "没留下别的文件"
rm $place/claude-limits
show "$(said "$(five 50 2000000000)")"
# 闲着的会话拿着旧数；缺了一样、整段没有、读不懂，都不丢原来的
for input in "$(said "$(five 30 2000000000)")" "$(said "$(five 99 1999980000)")" "$(said "")" "{}" "坏的"; do
  show "$input"; is "$(limits)" "300 50 2000000000" "旧数不能盖掉新的"
done
show "$(said "$(five 60 2000000000)")"; is "$(limits)" "300 60 2000000000" "涨了就换"
show "$(said "$(five 2 2000018000)")"; is "$(limits)" "300 2 2000018000" "重置了从头算"
print "300 80 2000018000 $(( $(date +%s) - 1900 ))" > $place/claude-limits
show "$(said "$(five 40 2000018000)")"; is "$(limits)" "300 40 2000018000" "半小时没人更新，变小了也信"
is "$(show "$(said "$(five 1 2000000000)")" 'printf "%s|" a; /usr/bin/plutil -extract session_id raw -o - -')" "a|不该留下" "原来的状态行照样显示"
code=0; show "{}" "exit 3" || code=$?
is $code 3 "原来的出错，还是那个错"
echo 好
