# dsh-default-models

面向 **DeepSeek Harness (DSH >= 0.3.0-rc.1)** 的精细化默认模型插件，支持按层级独立配置默认模型与推理强度：

- **固定全局默认模型**：在独立设置页「设置 → 默认模型」锁定全局默认模型，平时在会话内临时切换模型不再覆盖全局默认。
- **每个工作区的默认模型**：在左侧栏工作区 `...` / 右键菜单（及「设置 → 默认模型」总览）中直接指定，新会话与尚未开始对话的空白会话自动套用。
- **定时任务（自动化任务）默认模型与单任务覆写**：在「自动化任务」页面顶部设置定时任务全局默认，在单个任务编辑区直接指定专属运行模型（同时在「设置 → 默认模型」保留完整官方 Slot 兜底入口）。

## 优先级规则

```text
单条定时任务专属模型 ＞ 定时任务默认模型 ＞ 工作区默认模型 ＞ 固定全局默认模型
```

- 若某个高优先级配置的模型已被删除或当前不可用，会自动告警并顺延回退至下一层级，不会阻塞会话或定时任务启动。
- 对于已有历史对话的普通会话，不会覆盖该会话已选定的模型；对于复用已有会话的定时任务，仅在配置了定时任务专属模型或定时任务默认模型时切换。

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
