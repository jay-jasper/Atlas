# 市场的四个仓库

内容都在主仓库里写，提交以后用 `market/publish.sh` 同步过去。它只推代码，不打标签、不发布。

| 这里 | 仓库 | 说明 |
|---|---|---|
| `atlas-plugins/` | `jay-jasper/atlas-plugins` | 市场的清单和机器人，总表放在 GitHub Pages。`plugins/`、`state/`、`blocked.json` 以那边为准，不会被盖掉 |
| `template/` | `jay-jasper/atlas-tool-template` | 给作者用的模板，依赖自动换成 GitHub 上的开发包 |
| `../sdk/` | `jay-jasper/atlas-sdk` | 改了 `nsh.json` 的版本，就在那边打同样的标签，例如 `v1.0.0` |
| `../tools/`、`official/` | `jay-jasper/atlas-official-plugins` | 开发包是子模块。在那边推 `v1.0.0` 这样的标签，就构建并发布全部工具 |

官方工具上架：

1. 选好许可证，放进各仓库。机器人不收没有开源许可证的仓库，官方工具也一样。
2. 在 `atlas-official-plugins` 推标签，等 Release 出来。
3. 在 `atlas-plugins` 给每个工具加 `plugins/<编号>.json`，写 `"repo": "jay-jasper/atlas-official-plugins", "path": "tools/<文件夹>"`。

Atlas 读的总表地址写在 `app/src/market.ts` 的 `INDEX`。
