# dsh-default-models

面向 **DeepSeek Harness (DSH >= 0.3.0-rc.1)** 的精细化默认模型插件，支持按层级独立配置默认模型与思考强度：

- **固定全局默认模型**：在「设置 → 默认模型」中为全局默认模型选择一个具体模型即可固定它，之后在会话中临时切换模型不会再改写全局默认；选择「跟随最近使用」则恢复 DSH 原生行为。
- **每个工作区的默认模型**：在侧栏工作区的 `…` / 右键菜单（或「设置 → 默认模型」）中指定，新会话与尚未开始对话的空白会话自动套用。
- **定时任务默认模型与单个任务模型**：在「自动化任务」页面顶部设置定时任务默认模型，在任务编辑区为单个任务指定模型（「设置 → 默认模型」中同样可以设置）。
- **模型默认思考强度**：为每个支持思考强度的模型设置默认档位，未单独指定思考强度时自动生效。

## 优先级规则

```text
单个定时任务模型 ＞ 定时任务默认模型 ＞ 工作区默认模型 ＞ 全局默认模型
思考强度：手动选择 ＞ 模型默认思考强度 ＞ 供应商默认
```

- 若某个高优先级配置的模型已被删除或当前不可用，会自动告警并顺延回退至下一层级，不会阻塞会话或定时任务启动。
- 对于已有历史对话的普通会话，不会覆盖该会话已选定的模型；对于复用已有会话的定时任务，仅在配置了单个任务模型或定时任务默认模型时切换。

## 一键安装

无需手工修改 DSH 配置，也不含任何本机绝对路径，克隆后直接运行：

```bash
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

## 卸载

```bash
bash scripts/uninstall.sh
# 若需一并删除配置文件（~/.dsh/storages/default-models.json）
bash scripts/uninstall.sh --purge-config
```

## 开发与测试

零外部依赖，直接使用 Node.js（>= 20）即可构建与测试：

```bash
npm run build
npm test
npm run check
```

## 配置落盘位置

所有规则以原子写入保存在 `$DSH_HOME/storages/default-models.json`（默认 `~/.dsh/storages/default-models.json`）。
