# 发布与收录步骤

本文档只包含需要在仓库外执行的步骤。仓库内的包元数据、图标、测试和 CI 已准备好；市场截图按当前计划跳过。

## 1. 最终检查

```bash
npm run check
npm pack --dry-run
```

`prepack` 会在打包前重新生成 `lib/`。确认压缩包包含 `lib/`、`cordis.patch.yml`、`locale/` 和 `icon.svg`，并检查 README 中的行为和配置说明仍与代码一致。

## 2. 公开 GitHub 仓库

1. 将 `paaa2stars/dsh-default-models` 设为 Public。
2. 添加仓库简介，以及 `dsh-plugin`、`deepseek-harness` topics。
3. 推送发布提交和 `v<version>` tag，`.github/workflows/release.yml` 会自动校验版本、跑完 `npm run check`、打包 `dsh-default-models-<version>.tgz` 与 `SHA256SUMS.txt`，并自动创建/更新 GitHub Release 及附件。

## 3. 发布 npm

```bash
npm login
npm publish
```

发布后确认 registry 的 `dist-tags.latest` 指向 `<version>`，并确认 tarball 可以下载。然后在干净 profile 中按明确版本安装：

```bash
dsh plugin --profile <测试-profile> add dsh-default-models@<version>
```

明确版本号可避免 pnpm 对刚发布版本的默认等待期。安装后检查设置页、工作区菜单、定时任务模型和模型默认思考强度。

## 4. 提交 dsh-market 收录

Fork `awesome-dsh-plugin/awesome-dsh-plugin`，将本仓库的 `market/paaa2stars__dsh-default-models.yml` 复制为：

```text
data/plugins/paaa2stars__dsh-default-models.yml
```

提交只包含这一条目文件的 PR，不要手工编辑生成的 README，也不要添加 `npm:` 字段。目录会根据 npm 包的 `repository` 自动关联包与仓库。

规则与入口：

- <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md>
- <https://dshmarket.com/zh/guides/publish-a-plugin/>
