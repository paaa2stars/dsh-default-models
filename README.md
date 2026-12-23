# dsh-default-models

English | [简体中文](README.zh-CN.md)

Fine-grained default model routing for **DeepSeek Harness (DSH >= 0.3.0-rc.1)**. Configure default models and default reasoning effort independently at each layer, with full English and Simplified Chinese UI that automatically follows your DeepSeek Harness language.

- Releases: [GitHub Releases](https://github.com/paaa2stars/dsh-default-models/releases)
- License: [MIT](LICENSE)
- Issues: [GitHub Issues](https://github.com/paaa2stars/dsh-default-models/issues)

## Preview

**Settings → Default models**

![Settings → Default models](assets/preview-settings-en.png)

**Workspace context menu (`Default model › Model › Reasoning effort`)**

![Workspace cascading default model menu](assets/preview-menu-en.png)

## Features

- **Pinned global default model**: Pick a specific model under **Settings → Default models** to pin it as the global default so temporary model switches inside a session will not overwrite it. Select **Follow recently used** to restore native DSH behavior.
- **Per-workspace default model**: Open a workspace's `…` / right-click menu in the sidebar and cascade through **Default model › Model › Reasoning effort**, or choose **Open in Settings…** to jump straight to that workspace's row under **Settings → Default models**. Applied automatically to new sessions and blank sessions that have not started yet.
- **Schedule default & per-task models**: Set a default model for all scheduled tasks in the header of the **Automations** page, and override the **Run model** for any individual task right in the task editor — both on the **Automations** page and in the right-sidebar task tab (all rules are also editable under **Settings → Default models**).
- **Per-model default reasoning effort**: Choose a default reasoning effort for each model that supports it; applied automatically whenever reasoning effort is not explicitly chosen.

## Priority rules

```text
Per-task schedule model > Schedule default model > Workspace default model > Global default model
Reasoning effort: Manual pick > Per-model default reasoning effort > Provider default
```

- If a model configured at a higher priority has been removed or is currently unavailable, the plugin logs a warning and falls back to the next tier instead of blocking a session or scheduled task.
- Each session belongs to one workspace: the workspace owning its directory, or the closest registered workspace above it. Only that workspace's own rule applies — an uncustomized workspace follows the global default rather than inheriting an ancestor workspace's rule.
- Existing regular conversations keep their selected model. For scheduled tasks reusing an existing session, the model switches only when a per-task or schedule default rule is configured.
- Blank sessions with no sent messages keep following default model changes even after being closed and reopened or after DeepSeek Harness restarts; if you manually pick a model in a blank session, your choice is preserved. Scheduled tasks delivered to a session that has never run also pick up the current default model.

## Installation

### From GitHub (recommended)

Install directly with the DSH CLI:

```bash
dsh plugin --profile desktop add github:paaa2stars/dsh-default-models
```

Replace `desktop` if you use another profile. Restart DeepSeek Harness after installation, then configure it under **Settings → Default models**.

### From source

No manual DSH config edits or hardcoded local paths are needed — clone the repository and run:

```bash
git clone https://github.com/paaa2stars/dsh-default-models.git
cd dsh-default-models
bash scripts/install.sh
```

Optional flags:

```bash
# Target a specific profile (auto-detected by default: desktop first, then web)
bash scripts/install.sh --profile desktop

# Preview actions without writing files
bash scripts/install.sh --dry-run
```

Restart DeepSeek Harness after installation for changes to take effect.

## Data & uninstall

### Local reads and writes

- All rules are persisted atomically to `$DSH_HOME/storages/default-models.json` (default: `~/.dsh/storages/default-models.json`) with owner-only file permissions. The same file tracks which default model was applied to each blank session (session ID and model) solely to distinguish plugin-applied defaults from manual picks; entries are deleted once a session starts and capped at 500.
- The plugin reads model catalogs, workspaces, and scheduled tasks through built-in DSH services and does not read other local files.
- The plugin never reads or stores API keys, tokens, or cookies.

### Network access

The plugin makes no third-party network connections and sends no telemetry or remote logs. UI HTTP requests only talk to the same-origin plugin API served by the current DSH instance.

### Uninstall

```bash
dsh plugin --profile desktop remove dsh-default-models
```

If you installed from source, you can also use the bundled script:

```bash
bash scripts/uninstall.sh
# Also remove the config file (~/.dsh/storages/default-models.json)
bash scripts/uninstall.sh --purge-config
```

A normal uninstall preserves `$DSH_HOME/storages/default-models.json` so your rules continue working if you reinstall later. Disabling the plugin stops default model routing and removes its UI while keeping saved rules intact.

## Development & testing

Zero external dependencies — build and test directly with Node.js (>= 20):

```bash
npm run build
npm test
npm run check
npm run previews
npm pack --dry-run
```

`npm run check` rebuilds `lib/`, runs syntax checks, and executes the full unit test suite. `npm run previews` renders synthetic, privacy-free EN/ZH preview images into `assets/` directly from `src/client/` using headless Chrome. `prepack` automatically runs the build before `npm pack` and `npm publish` so `lib/` always matches the source.

## Documentation

- [Changelog (ZH)](CHANGELOG.md)
- [Security](SECURITY.md)
- [Publishing & market listing guide (ZH)](docs/PUBLISHING.md)
