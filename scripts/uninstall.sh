#!/usr/bin/env bash
# =============================================================================
# dsh-default-models one-click uninstaller (portable, no hardcoded machine paths)
#
# Usage:
#   bash scripts/uninstall.sh [--profile <name>] [--purge-config]
# =============================================================================
set -euo pipefail

PKG_NAME="dsh-default-models"
DSH_HOME="${DSH_HOME:-${HOME:-${USERPROFILE:-}}/.dsh}"
PROFILE_NAME=""
PURGE_CONFIG=false

say()  { printf '\033[32m[uninstall]\033[0m %s\n' "$*"; }
die()  { printf '\033[31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --profile)
      [ $# -ge 2 ] || die "--profile 需要指定 profile 名称"
      PROFILE_NAME="$2"
      shift
      ;;
    --purge-config)
      PURGE_CONFIG=true
      ;;
    -h|--help)
      echo "用法: bash scripts/uninstall.sh [--profile <name>] [--purge-config]"
      exit 0
      ;;
    *)
      die "未知参数: $1"
      ;;
  esac
  shift
done

if [ -z "$PROFILE_NAME" ]; then
  if [ -d "$DSH_HOME/profiles/desktop" ]; then
    PROFILE_NAME="desktop"
  elif [ -d "$DSH_HOME/profiles/web" ]; then
    PROFILE_NAME="web"
  else
    PROFILE_NAME="desktop"
  fi
fi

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
  )
  local c
  for c in "${candidates[@]}"; do
    if [ -n "$c" ] && [ -x "$c" ]; then
      printf '%s' "$c"
      return
    fi
  done
  die "未找到 dsh CLI。"
}

DSH_BIN="$(detect_dsh_cmd)"
PROFILE_DIR="$DSH_HOME/profiles/$PROFILE_NAME"
TARBALL_PATH="$PROFILE_DIR/.local-plugins/$PKG_NAME.tgz"

say "从 profile '$PROFILE_NAME' 卸载 $PKG_NAME..."
"$DSH_BIN" plugin --profile "$PROFILE_NAME" remove "$PKG_NAME" || true

rm -f "$PROFILE_DIR/.local-plugins/$PKG_NAME.tgz" "$PROFILE_DIR/.local-plugins/$PKG_NAME"-*.tgz
say "已清理本地打包文件"

if [ "$PURGE_CONFIG" = true ]; then
  CFG_PATH="$DSH_HOME/storages/default-models.json"
  if [ -f "$CFG_PATH" ]; then
    rm -f "$CFG_PATH"
    say "已删除配置文件: $CFG_PATH"
  fi
else
  say "已保留配置文件 ($DSH_HOME/storages/default-models.json)，如需一并删除请加 --purge-config"
fi

say "卸载完成，请重启 DeepSeek Harness 生效。"
