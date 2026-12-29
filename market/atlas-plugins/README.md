# atlas-plugins

Atlas 应用市场的清单。工具的源码、构建和发布都由作者自己管，这里只登记它在哪个仓库。

## 提交一个工具

1. 用 [模板](https://github.com/jay-jasper/atlas-tool-template) 建仓库，公开，带开源许可证。
2. 推一个 `v1.0.0` 这样的标签，模板里的 Actions 会构建 `.atlasplugin` 并放进 Release。
3. 在这里加一个文件 `plugins/<编号>.json`，开 PR：

```json
{ "id": "alice.screen-translate", "repo": "alice/atlas-screen-translate" }
```

`atlas.json` 里的 `summary` 至少要用一种语言写一句话介绍，长的写在 `about`，两样都能写多种语言，应用市场里直接给用户看。

`atlas.json` 不在仓库最外层时加 `"path": "文件夹"`。编号的前半必须是仓库主人。

检查通过后由官方合并。以后发新版不用再来，机器人每小时查一次。多要权限、新增本地程序、仓库换了主人时，机器人会开 PR 等官方决定。

检查不通过，会在这里开 issue 说明原因，市场里保留旧版本。

**已收录表示登记过、能撤下，不等于检查过每一行代码。**

## 封禁

`blocked.json` 是一个列表，每条可以写 `id`、`version`、`repo`、`sha256`，写了的都要对上，再加一句 `reason`。

`picks.json` 也是一个列表，第一组是“常用工具”，后面几组按要做的事搭。每组写 `title`、`note`（中英文）、`symbol`（系统符号的名字）和 `tools`（工具编号）。空着时 Atlas 用自带的几组。

## 文件

| 位置 | 内容 |
|---|---|
| `plugins/` | 收录的工具，手写 |
| `state/` | 每个工具最近 5 个版本，机器人写 |
| `blocked.json` | 封禁列表 |
| `picks.json` | 应用市场首页推荐的几组工具 |
| `bot.py` | 检查和生成总表，只用 Python 自带的库 |
| `check/` | 隔离加载一次，看能不能启动 |
