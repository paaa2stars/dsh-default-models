# 安全说明

## 支持版本

当前仅对最新的 `0.5.x` 版本提供安全修复。请先升级到最新版本，再确认问题是否仍然存在。

## 报告漏洞

请通过 [GitHub 私密安全报告](https://github.com/paaa2stars/dsh-default-models/security/advisories/new) 提交漏洞细节，不要在公开 Issue 中披露尚未修复的安全问题。

报告中请包含受影响的版本、DSH 版本、操作系统、最小复现步骤和实际影响。请先删除日志中的账号标识、会话内容和其他个人信息，不要附上真实凭据。

## 数据边界

- 插件只保存默认模型、工作区、定时任务和思考强度规则，不读取或保存 API Key、Token、Cookie。
- 规则以原子写入保存在 `$DSH_HOME/storages/default-models.json`，文件权限为仅当前用户可读写。
- 插件通过 DSH 内置服务读取模型、工作区和定时任务状态，不连接额外的第三方网络服务。
- 浏览器的 HTTP 请求仅访问当前 DSH 页面同源的插件 API。

配置和卸载行为见 [README](README.md#数据与卸载)。
