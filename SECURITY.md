# Security Policy / 安全说明

## Supported Versions / 支持版本

Security fixes are provided for the latest release. Please upgrade to the latest release before confirming whether an issue persists.

当前仅对最新发布版本提供安全修复。请先升级到最新版本，再确认问题是否仍然存在。

## Reporting a Vulnerability / 报告漏洞

Please report security vulnerabilities through [GitHub Private Vulnerability Reporting](https://github.com/paaa2stars/dsh-default-models/security/advisories/new). Do not disclose unpatched security issues in public issues.

请通过 [GitHub 私密安全报告](https://github.com/paaa2stars/dsh-default-models/security/advisories/new) 提交漏洞细节，不要在公开 Issue 中披露尚未修复的安全问题。

Please include the affected plugin version, DeepSeek Harness version, OS, minimal reproduction steps, and impact. Redact account identifiers, conversation contents, credentials, and any other personal data before attaching logs.

报告中请包含受影响的插件版本、DSH 版本、操作系统、最小复现步骤和实际影响。请先删除日志中的账号标识、会话内容和其他个人信息，不要附上真实凭据。

## Data Boundaries / 数据边界

- The plugin only stores default model, workspace, schedule, and reasoning-effort rules, plus which default model was applied to each blank session (session ID and model). It never reads or stores API keys, tokens, or cookies.
- Rules are persisted atomically to `$DSH_HOME/storages/default-models.json` with owner-only permissions.
- The plugin reads model catalogs, workspaces, and schedules via built-in DSH services and makes no third-party network connections.
- Browser HTTP requests only target the same-origin plugin API served by the current DSH instance.

See [README.md](README.md#data--uninstall) / [README.zh-CN.md](README.zh-CN.md#数据与卸载) for storage and uninstall details.
