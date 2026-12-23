#!/usr/bin/env bash
# =============================================================================
# dsh-default-models one-click installer (portable, no hardcoded machine paths)
#
# Usage:
#   bash scripts/install.sh [--profile <name>] [--dry-run] [-h|--help]
#
# Environment overrides (all optional):
#   DSH_HOME   DSH data directory (default: "$HOME/.dsh")
#   DSH_CMD    Path to `dsh` CLI executable (auto-detected if omitted)
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PKG_NAME="dsh-default-models"

DSH_HOME="${DSH_HOME:-${HOME:-${USERPROFILE:-}}/.dsh}"
PROFILE_NAME=""
DRY_RUN=false

usage() {
  cat <<'EOF'
dsh-default-models 一键安装脚本

用法:
  bash scripts/install.sh [--profile <name>] [--dry-run]

选项:
  --profile <name>  目标 DSH profile 名称（默认自动探测：优先 desktop，其次 web）
  --dry-run         仅打印将执行的命令，不写入任何文件
  -h, --help        显示帮助

可选环境变量:
  DSH_HOME          DSH 数据目录（默认 ~/.dsh）
  DSH_CMD           dsh 可执行文件路径（默认自动探测 PATH 与常见安装位置）
EOF
}

say()  { printf '\033[32m[install]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[warn]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --profile)
      [ $# -ge 2 ] || die "--profile 需要指定 profile 名称（例如 desktop 或 web）"
      PROFILE_NAME="$2"
      shift
      ;;
    --dry-run)
      DRY_RUN=true
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "未知参数: $1（使用 --help 查看用法）"
      ;;
  esac
  shift
done

detect_profile() {
  if [ -n "$PROFILE_NAME" ]; then
    printf '%s' "$PROFILE_NAME"
    return
  fi
  if [ -d "$DSH_HOME/profiles/desktop" ]; then
    printf 'desktop'
  elif [ -d "$DSH_HOME/profiles/web" ]; then
    printf 'web'
  else
    printf 'desktop'
  fi
}

detect_dsh_cmd() {
  if [ -n "${DSH_CMD:-}" ]; then
    printf '%s' "$DSH_CMD"
    return
  fi
  if command -v dsh >/dev/null 2>&1; then
    command -v dsh
    return
  fi
  local candidates=(
    "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
    "${HOME:-}/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
    "${LOCALAPPDATA:-}/Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh"
  )
  local c
  for c in "${candidates[@]}"; do
    if [ -n "$c" ] && [ -x "$c" ]; then
      printf '%s' "$c"
      return
    fi
  done
  die "未找到 dsh CLI。请将 dsh 加入 PATH，或通过环境变量 DSH_CMD 指定其路径。"
}

detect_node_cmd() {
  if command -v node >/dev/null 2>&1; then
    command -v node
    return
  fi
  local candidates=(
    "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/bin/node"
    "${HOME:-}/Applications/DeepSeek Harness.app/Contents/Resources/runtime/bin/node"
  )
  local c
  for c in "${candidates[@]}"; do
    if [ -n "$c" ] && [ -x "$c" ]; then
      printf '%s' "$c"
      return
    fi
  done
  die "未找到 node 可执行文件。"
}

PROFILE_NAME="$(detect_profile)"
DSH_BIN="$(detect_dsh_cmd)"
NODE_BIN="$(detect_node_cmd)"
PROFILE_DIR="$DSH_HOME/profiles/$PROFILE_NAME"
LOCAL_PLUGINS_REL=".local-plugins"
LOCAL_PLUGINS_DIR="$PROFILE_DIR/$LOCAL_PLUGINS_REL"

say "仓库目录: $REPO_DIR"
say "DSH CLI : $DSH_BIN"
say "Profile : $PROFILE_NAME ($PROFILE_DIR)"

if [ "$DRY_RUN" = true ]; then
  say "[dry-run] 1. $NODE_BIN \"$REPO_DIR/scripts/build.mjs\""
  say "[dry-run] 2. 打包为 \"$LOCAL_PLUGINS_DIR/$PKG_NAME-<hash>.tgz\""
  say "[dry-run] 3. \"$DSH_BIN\" plugin --profile \"$PROFILE_NAME\" add --offline \"file:$LOCAL_PLUGINS_REL/$PKG_NAME-<hash>.tgz\""
  exit 0
fi

# Step 1: Build lib/index.js & lib/client.js
say "构建插件产物..."
"$NODE_BIN" "$REPO_DIR/scripts/build.mjs"
"$NODE_BIN" --check "$REPO_DIR/lib/index.js"
"$NODE_BIN" --check "$REPO_DIR/lib/client.js"

# Step 2: Pack clean content-hashed tarball into profile-local directory.
# Content-hashed filename guarantees pnpm always unpacks fresh changes (never reuses stale cache)
# while keeping profile package.json completely path-portable (relative file: path).
mkdir -p "$LOCAL_PLUGINS_DIR"
TMP_STAGE="$(mktemp -d)"
trap 'rm -rf "$TMP_STAGE"' EXIT

say "打包插件压缩包..."
STAGED_TGZ=""
if command -v npm >/dev/null 2>&1; then
  PACKED_NAME="$(cd "$REPO_DIR" && npm pack --silent --pack-destination "$TMP_STAGE" | tail -n 1)"
  [ -f "$TMP_STAGE/$PACKED_NAME" ] || die "npm pack 未生成预期的 .tgz 文件"
  STAGED_TGZ="$TMP_STAGE/$PACKED_NAME"
else
  mkdir -p "$TMP_STAGE/package"
  cp -R "$REPO_DIR/package.json" "$REPO_DIR/cordis.patch.yml" "$REPO_DIR/lib" "$REPO_DIR/src" "$TMP_STAGE/package/"
  cp -R "$REPO_DIR/locale" "$REPO_DIR/icon.svg" "$TMP_STAGE/package/"
  [ -f "$REPO_DIR/README.md" ] && cp "$REPO_DIR/README.md" "$TMP_STAGE/package/"
  [ -f "$REPO_DIR/README.zh-CN.md" ] && cp "$REPO_DIR/README.zh-CN.md" "$TMP_STAGE/package/"
  [ -f "$REPO_DIR/LICENSE" ] && cp "$REPO_DIR/LICENSE" "$TMP_STAGE/package/"
  STAGED_TGZ="$TMP_STAGE/$PKG_NAME.tgz"
  tar -czf "$STAGED_TGZ" -C "$TMP_STAGE" package
fi

CONTENT_HASH="$("$NODE_BIN" -e '
const fs = require("fs");
const crypto = require("crypto");
const h = crypto.createHash("sha256");
for (const p of process.argv.slice(1)) h.update(fs.readFileSync(p));
process.stdout.write(h.digest("hex").slice(0, 8));
' "$REPO_DIR/package.json" "$REPO_DIR/lib/index.js" "$REPO_DIR/lib/client.js")"

TARBALL_REL="$LOCAL_PLUGINS_REL/$PKG_NAME-$CONTENT_HASH.tgz"
TARBALL_PATH="$PROFILE_DIR/$TARBALL_REL"

# Remove previous tarballs of this plugin so stale files do not accumulate
rm -f "$LOCAL_PLUGINS_DIR/$PKG_NAME.tgz" "$LOCAL_PLUGINS_DIR/$PKG_NAME"-*.tgz
mv -f "$STAGED_TGZ" "$TARBALL_PATH"

# Step 3: Install via official `dsh plugin` CLI using a relative file: spec
# Prefer --offline first since this plugin has zero external dependencies and avoids
# transient network failures on unrelated remote plugins in the profile.
say "通过 dsh plugin 安装并自动挂载 bundle ($TARBALL_REL)..."
if ! "$DSH_BIN" plugin --profile "$PROFILE_NAME" add --offline "file:$TARBALL_REL" 2>/dev/null; then
  "$DSH_BIN" plugin --profile "$PROFILE_NAME" add --prefer-offline "file:$TARBALL_REL"
fi

say "安装完成！"
say "请重启 DeepSeek Harness（或重启对应的 dsh 进程）使插件生效。"
say "生效后可在以下位置配置："
say "  • 全局固定默认 & 总览：设置 → 默认模型"
say "  • 单个工作区默认：左侧栏工作区「…」/ 右键菜单 → 默认模型"
say "  • 定时任务默认 & 单任务覆写：「自动化任务」页头 & 任务编辑区（含右侧栏任务页签）"
