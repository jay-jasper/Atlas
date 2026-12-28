# Atlas 工具模板

1. 点 **Use this template** 建自己的仓库，加一个开源许可证。
2. 改 `atlas.json`：`id` 写成 `你的用户名.工具名`，全小写。权限只写用得到的，每项写清楚拿来做什么。
3. 改 `App.tsx`。
4. 本地试：`./build.sh`，然后在 Atlas 设置里打开开发者模式，选 `dist` 文件夹。改完再运行一次，Atlas 会自动重新加载。
5. 发布：把 `atlas.json` 的版本改大，推一个同样的标签，例如 `v1.0.1`。Actions 会构建安装包、附上构建证明、放进 Release。
6. 想进市场，到 [atlas-plugins](https://github.com/jay-jasper/atlas-plugins) 开 PR。

工具在自己的引擎里运行，读不到文件和别的工具的数据，只能连清单里写明的网站，只能调用 `atlas-sdk` 里的函数。
