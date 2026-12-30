#!/bin/zsh
# 把已提交的内容同步到四个公开仓库：market/publish.sh [sdk|template|tools|plugins …]，不写就全部。
# 只推代码，不打标签、不发布。
set -e
cd "${0:A:h}/.."
root=$PWD owner=https://github.com/jay-jasper
[ -z "$(git status --porcelain sdk tools market)" ] || { echo "sdk、tools、market 有没提交的改动" >&2; exit 1; }
[ $# -gt 0 ] || set -- sdk template tools plugins
work=$(mktemp -d)

copy() { mkdir -p $2 && git -C $root archive HEAD:$1 ${@:3} | tar -x -C $2; }  # 主仓库的文件夹、放到哪里、只要哪些

for part in "$@"; do
  case $part in
    sdk) repo=atlas-sdk ;;
    template) repo=atlas-tool-template ;;
    tools) repo=atlas-official-plugins ;;
    plugins) repo=atlas-plugins ;;
    *) echo "没有 $part" >&2; exit 1 ;;
  esac
  git clone -q $owner/$repo $work/$repo
  cd $work/$repo
  # 清单仓库里的 plugins/、state/、blocked.json、picks.json 以那边为准，不删也不盖
  [ $part = plugins ] || git rm -rq --ignore-unmatch .
  case $part in
    sdk)
      copy sdk . src example nsh.json README.md  # escape/ 要有主程序才能跑
      ;;
    template)
      copy market/template .
      python3 - <<'P'
import json
app = json.load(open("nsh.json"))
app["dependencies"]["atlas-sdk"] = {"github": "jay-jasper/atlas-sdk", "rev": "main"}  # 按版本取会停在旧标签上
json.dump(app, open("nsh.json", "w"), ensure_ascii=False, indent=2)
P
      rm nsh.lock && nsh update
      ;;
    tools)
      copy market/official .
      copy tools tools
      # 工具里写的是 ../../sdk，所以开发包放在同样的位置
      if git cat-file -e HEAD:.gitmodules 2> /dev/null; then
        # 已经有了：上面删掉的记录拿回来，再跟到最新
        git reset -q HEAD -- .gitmodules sdk && git checkout -q -- .gitmodules
        git submodule update -q --init --remote sdk
      else
        git submodule add -q $owner/atlas-sdk sdk
      fi
      ;;
    plugins)
      [ ! -f blocked.json ] || cp blocked.json $work/blocked.json
      [ ! -f picks.json ] || cp picks.json $work/picks.json
      copy market/atlas-plugins .
      [ ! -f $work/blocked.json ] || mv $work/blocked.json blocked.json
      [ ! -f $work/picks.json ] || mv $work/picks.json picks.json
      ;;
  esac
  git add -A
  if git diff --cached --quiet; then
    echo "$repo：没有变化"
  else
    git commit -qm "chore: sync from Atlas $(git -C $root rev-parse --short HEAD)"
    git push -q origin HEAD:main
    echo "$repo：已推送"
  fi
  cd $root
done
