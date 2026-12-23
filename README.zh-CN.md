# dsh-default-models

[English](README.md) | 简体中文

面向 **DeepSeek Harness（DSH >= 0.3.0-rc.1）** 的精细化默认模型插件，按层级独立配置默认模型与思考强度；界面提供中英文版本，自动跟随 DeepSeek Harness 当前语言。

- 版本发布：[GitHub Releases](https://github.com/paaa2stars/dsh-default-models/releases)
- 许可证：[MIT](LICENSE)
- 问题反馈：[GitHub Issues](https://github.com/paaa2stars/dsh-default-models/issues)

## 界面预览

**设置 → 默认模型**

![设置 → 默认模型](assets/preview-settings-zh.png)

**工作区菜单（默认模型 › 模型 › 思考强度）**

![工作区级联默认模型菜单](assets/preview-menu-zh.png)

## 功能

- **固定全局默认模型**：在「设置 → 默认模型」中为全局默认模型选择一个具体模型即可固定它，之后在会话中临时切换模型不会再改写全局默认；选择「跟随最近使用」则恢复 DSH 原生行为。
- **每个工作区的默认模型**：在侧栏工作区的 `…` / 右键菜单里逐级选择「默认模型 › 模型 › 思考强度」，或用其中的「在设置中打开…」跳到「设置 → 默认模型」里该工作区的那一行。新会话与尚未开始对话的空白会话自动套用。
- **定时任务默认模型与单个任务模型**：在「自动化任务」页面顶部设置定时任务默认模型，在任务编辑区为单个任务指定模型——无论是「自动化任务」页面的编辑区，还是右侧栏的任务页签（「设置 → 默认模型」中同样可以设置）。
- **模型默认思考强度**：为每个支持思考强度的模型设置默认档位，未单独指定思考强度时自动生效。

## 优先级规则

```text
单个定时任务模型 ＞ 定时任务默认模型 ＞ 工作区默认模型 ＞ 全局默认模型
思考强度：手动选择 ＞ 模型默认思考强度 ＞ 供应商默认
```

- 若某个高优先级配置的模型已被删除或当前不可用，会自动告警并顺延回退至下一层级，不会阻塞会话或定时任务启动。
- 每个会话只归属一个工作区：目录对应的工作区，没有则取最近的上级工作区。只套用该工作区自己的默认模型，未自定义的工作区跟随全局默认，不会继承上级工作区的默认模型。
- 对于已有历史对话的普通会话，不会覆盖该会话已选定的模型；对于复用已有会话的定时任务，仅在配置了单个任务模型或定时任务默认模型时切换。
- 尚未开始对话的空白会话一直跟随默认模型的变化，关掉后重新打开或重启 DeepSeek Harness 后也一样；在其中手动选过模型的会话保持你选的模型。定时任务投递到一个从未运行过的会话时，同样套用当前的默认模型。

## 安装

### 从 GitHub 安装（推荐）

直接使用 DSH CLI 安装：

```bash
dsh plugin --profile desktop add github:paaa2stars/dsh-default-models
```

如果使用其他 profile，将 `desktop` 替换为对应名称。安装完成后重启 DeepSeek Harness，在「设置 → 默认模型」中配置。

### 从源码安装

无需手工修改 DSH 配置，也不含任何本机绝对路径，克隆后直接运行：

```bash
git clone https://github.com/paaa2stars/dsh-default-models.git
cd dsh-default-models
bash scripts/install.sh
```

可选参数：

```bash
# 指定目标 profile（默认自动探测：优先 desktop，其次 web）
bash scripts/install.sh --profile desktop

# 仅预览操作不写入
bash scripts/install.sh --dry-run
```

安装完成后重启 DeepSeek Harness 即可生效。

## 数据与卸载

### 本地读取与写入

- 所有规则以原子写入保存在 `$DSH_HOME/storages/default-models.json`（默认 `~/.dsh/storages/default-models.json`），文件权限为仅当前用户可读写。同一文件还记有每个尚未开始对话的会话套用的是哪条默认模型（会话 ID 与模型），只用来把它和手动选择的模型区分开；会话开始对话后即删除，至多保留 500 条。
- 插件通过 DSH 内置服务读取模型目录、工作区和定时任务状态，不读取其他文件。
- 插件不读取也不保存 API Key、Token 或 Cookie。

### 网络访问

插件不连接任何第三方网络服务，也没有分析统计或远程日志上报。界面的 HTTP 请求仅访问当前 DSH 页面同源的插件 API。

### 卸载

```bash
dsh plugin --profile desktop remove dsh-default-models
```

源码安装也可以使用仓库脚本：

```bash
bash scripts/uninstall.sh
# 若需一并删除配置文件（~/.dsh/storages/default-models.json）
bash scripts/uninstall.sh --purge-config
```

普通卸载保留 `$DSH_HOME/storages/default-models.json`，重新安装后规则继续生效。停用插件会停止默认模型路由并移除界面，但保留已保存的规则。

## 开发与测试

零外部依赖，直接使用 Node.js（>= 20）即可构建与测试：

```bash
npm run build
npm test
npm run check
npm run previews
npm pack --dry-run
```

`npm run check` 会重新生成 `lib/`，执行语法检查和全部单元测试。`npm run previews` 会使用 headless Chrome 直接基于 `src/client/` 和虚拟示例数据重新生成 `assets/` 下的中英文预览图（不含任何本机隐私信息）。`prepack` 会在 `npm pack` 和 `npm publish` 前自动构建，保证发布包中的 `lib/` 与源码一致。

## 文档

- [更新日志](CHANGELOG.md)
- [安全说明](SECURITY.md)
- [发布与收录步骤](docs/PUBLISHING.md)
