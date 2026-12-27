#!/bin/sh
# 构建 danmu-api 插件（macOS / Linux）。对等 server/build-plugin-danmu.ps1。
#
# 产物：
#   build/plugins/danmu-api/{manifest.json, danmu_api/, node_modules/, config/, package.json}
#   build/plugins/node/node          ← 内嵌运行时（danmu 的 execFallback 找 ../node/node）
#
# 前置：research/upstream/danmu_api 已检出到 deploy/payloads/danmu.json 的 upstreamTag，
# 并执行 `npm install --omit=dev`（纯 JS 依赖）。
# 裁剪、补丁、manifest 版本由 server/danmu-payload-tool.mjs 统一处理。
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SRC="$ROOT/../research/upstream/danmu_api"
OUT="$ROOT/build/plugins/danmu-api"
NODE_OUT="$ROOT/build/plugins/node"
TOOL="$ROOT/danmu-payload-tool.mjs"

[ -f "$SRC/danmu_api/server.js" ] || { echo "缺少 $SRC/danmu_api/server.js" >&2; exit 1; }
[ -d "$SRC/node_modules" ] || { echo "缺少 node_modules，请先在 $SRC 跑 npm install --omit=dev" >&2; exit 1; }
[ -f "$TOOL" ] || { echo "缺少统一构建工具：$TOOL" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "找不到 node，无法构建 danmu 载荷" >&2; exit 1; }

NATIVE=$(find "$SRC/node_modules" -name '*.node' 2>/dev/null | wc -l | tr -d ' ')
[ "$NATIVE" = "0" ] && echo "  纯 JS 依赖" || echo "  警告：$NATIVE 个原生模块（跨机器可能不兼容）"

node "$TOOL" build "$SRC" "$OUT"

# 内嵌 node（优先用 PATH 上的 node；VM/CI 都已装）
mkdir -p "$NODE_OUT"
if [ ! -x "$NODE_OUT/node" ]; then
    NODE_BIN=$(command -v node || true)
    [ -n "$NODE_BIN" ] || { echo "找不到 node，无法内嵌（用户机器需自备 node）" >&2; exit 1; }
    cp "$NODE_BIN" "$NODE_OUT/node"
fi
chmod +x "$NODE_OUT/node"
echo "  node: $(du -m "$NODE_OUT/node" | cut -f1)MB"

[ -f "$OUT/manifest.json" ] || { echo "manifest.json 未生成" >&2; exit 1; }
SIZE=$(du -sm "$OUT" | cut -f1)
echo "完成: $OUT (${SIZE}MB)"