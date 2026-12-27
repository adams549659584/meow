#!/usr/bin/env bash
# 准备 iOS 端内弹幕载荷（danmu_api）。
#
# 来源优先级：
#   1) 本次 workflow 的 danmu-payload 构建产物（client/apps/ios/build/danmu-artifact/*.zip）
#      或显式传入的 DANMU_PAYLOAD_ZIP；
#   2) 最新 Release 的 packages.json 里 danmu-api 条目的 url（文件名随上游正式版本变化，
#      不再写死 1.0.0/1.22.5）；
#   3) 已知可用的旧 Release 资产兜底（仅网络/清单异常时）。
#
# 产物：
#   client/apps/ios/build/danmu-api/           ← 解开的载荷（含 node_modules）
#   client/apps/ios/build/danmu-api/.payload-version   ← 版本标记（App 用来判断要不要重拷）
#
# 用法：
#   bash client/apps/ios/scripts/prepare-danmu-payload.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
BUILD="$ROOT/client/apps/ios/build"
CACHE="$BUILD/cache"
OUT="$BUILD/danmu-api"
ART_DIR="$BUILD/danmu-artifact"
TOOL="$ROOT/server/danmu-payload-tool.mjs"

command -v node >/dev/null 2>&1 || { echo "[danmu] 缺少 node，无法解析/打补丁" >&2; exit 1; }
[ -f "$TOOL" ] || { echo "[danmu] 缺少统一补丁工具 $TOOL" >&2; exit 1; }

mkdir -p "$CACHE"

ZIP=""
if [ -n "${DANMU_PAYLOAD_ZIP:-}" ] && [ -f "${DANMU_PAYLOAD_ZIP}" ]; then
  ZIP="$DANMU_PAYLOAD_ZIP"
elif [ -d "$ART_DIR" ]; then
  ZIP=$(find "$ART_DIR" -maxdepth 1 -type f -name '*danmu*.zip' | head -n 1 || true)
fi

if [ -n "$ZIP" ]; then
  echo "[danmu] 使用本次构建载荷 $ZIP"
else
  MAN="$CACHE/packages.json"
  URL=""
  echo "[danmu] 从最新 Release 的 packages.json 解析 danmu-api 资产"
  if curl -fL --retry 2 --retry-delay 2 -o "$MAN.part" \
      "https://github.com/upchr/meow/releases/latest/download/packages.json"; then
    mv "$MAN.part" "$MAN"
    URL=$(node -e "const fs=require('fs');const j=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));const p=j&&j.packages&&j.packages['danmu-api'];if(!p||!p.url)process.exit(1);process.stdout.write(String(p.url))" "$MAN") || URL=""
  else
    rm -f "$MAN.part"
  fi
  if [ -n "$URL" ]; then
    ZIP="$CACHE/$(basename "$URL")"
    echo "[danmu] 下载 $URL"
    curl -fL --retry 3 --retry-delay 2 -o "$ZIP.part" "$URL"
    mv "$ZIP.part" "$ZIP"
  else
    URL_PINNED="https://github.com/upchr/meow/releases/download/release-v1.6.11/MeowTV_04_win_danmu_api_1.0.0.zip"
    ZIP="$CACHE/MeowTV_04_win_danmu_api_1.0.0.zip"
    echo "[danmu] 清单不可用，回退已知旧资产 $URL_PINNED" >&2
    curl -fL --retry 3 --retry-delay 3 -o "$ZIP.part" "$URL_PINNED"
    mv "$ZIP.part" "$ZIP"
  fi
fi
[ -s "$ZIP" ] || { echo "[danmu] 载荷 zip 为空：$ZIP" >&2; exit 2; }
echo "[danmu] 载荷包 $(du -h "$ZIP" | cut -f1)"

rm -rf "$OUT"
mkdir -p "$OUT"
unzip -q -o "$ZIP" -d "$OUT"

[ -f "$OUT/danmu_api/server.js" ] || { echo "[danmu] 载荷结构不对：缺 danmu_api/server.js" >&2; exit 2; }
[ -d "$OUT/node_modules" ] || { echo "[danmu] 载荷结构不对：缺 node_modules" >&2; exit 2; }

# 统一补丁：DANMU_API_BIND（主服务/代理只绑回环）、DANMU_API_PROXY_PORT（iOS 设 0 关闭）。
# 在线 zip 与内置 zip 现在都由同一个工具构建；这里幂等再跑一遍，兼容旧资产/兜底包。
node "$TOOL" patch "$OUT"

VERSION=$(node -e "const fs=require('fs');try{const m=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));process.stdout.write(String(m.version||''))}catch(e){}" "$OUT/manifest.json")
[ -n "$VERSION" ] || { echo "[danmu] 载荷缺少 manifest.json/version，无法声明版本" >&2; exit 2; }
echo "[danmu] 载荷版本 v$VERSION"

# 版本标记用**载荷内容哈希**，不是版本号。
# ★ 只写版本号时，同一 tag 重建内容变化（补丁/裁剪调整）会被 App 误判为没变而继续跑旧包；
#   drpy 载荷在 1.5.8 踩过同一个坑（见 prepare-drpy-payload.sh 的注释）。
if command -v shasum >/dev/null 2>&1; then
  H=$(shasum -a 256 "$ZIP" | cut -d' ' -f1)
else
  H=$(sha256sum "$ZIP" | cut -d' ' -f1)
fi
echo "danmu-${H:0:16}" > "$OUT/.payload-version"
du -sh "$OUT"
echo "[danmu] ok: $OUT (v$VERSION)"