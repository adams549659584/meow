# 构建 danmu-api 插件（Node 服务 + 内嵌 node 运行时）
#
# 产物（与 build-plugin.ps1 统一到 build/plugins/）：
#   build/plugins/
#   ├── danmu-api/
#   │   ├── manifest.json       ← version 跟随上游正式 tag（deploy/payloads/danmu.json upstreamTag）
#   │   ├── danmu_api/          ← 服务源码（已打绑定地址/代理端口补丁）
#   │   ├── node_modules/       ← 依赖（纯 JS，无原生模块；已裁剪）
#   │   ├── config/             ← 配置模板
#   │   └── package.json
#   └── node/
#       └── node.exe            ← 内嵌运行时（可选，没有就用系统 node）
#
# 裁剪与补丁逻辑统一在 server/danmu-payload-tool.mjs，TV 内置 zip / PC / macOS / iOS
# 共用同一份，避免在线包和内置包再出现补丁不一致（issue #31）。
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File build-plugin-danmu.ps1
#   powershell -ExecutionPolicy Bypass -File build-plugin-danmu.ps1 -SkipNode  # 不内嵌 node

param(
    [switch]$SkipNode
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
# 源码在 research/upstream/（上游参考，浅克隆，不入库；必须检出到 upstreamTag 正式 tag）
$src  = Join-Path $root '..\research\upstream\danmu_api'
$out  = Join-Path $root 'build\plugins\danmu-api'
$nodeOut = Join-Path $root 'build\plugins\node'
$tool = Join-Path $root 'danmu-payload-tool.mjs'

if (-not (Test-Path $src)) {
    throw "找不到 danmu_api 源码：$src`n请先按 deploy/payloads/danmu.json 的 upstreamTag 浅克隆到 research/upstream/danmu_api"
}
if (-not (Test-Path $tool)) {
    throw "找不到统一构建工具：$tool"
}

Write-Host "[1/4] 校验源码 tag 并生成裁剪载荷..." -ForegroundColor Yellow
$nativeCount = (Get-ChildItem (Join-Path $src 'node_modules') -Recurse -Filter '*.node' -ErrorAction SilentlyContinue | Measure-Object).Count
if ($nativeCount -gt 0) {
    Write-Host "  警告：发现 $nativeCount 个原生模块（.node），跨机器可能不兼容" -ForegroundColor DarkYellow
} else {
    Write-Host "  纯 JS 依赖，可安全复制" -ForegroundColor Green
}
& node $tool build $src $out
if ($LASTEXITCODE -ne 0) {
    throw "danmu 载荷构建/裁剪/补丁失败（见上方输出）"
}

Write-Host "[2/4] 补丁与 manifest 已由工具校验..." -ForegroundColor Yellow

Write-Host "[3/4] 内嵌 node 运行时..." -ForegroundColor Yellow
if ($SkipNode) {
    Write-Host "  跳过（-SkipNode），将使用系统 node" -ForegroundColor DarkYellow
} else {
    $nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $nodeExe) {
        Write-Host "  找不到 node，跳过内嵌；用户机器必须有 node 才能启用此插件" -ForegroundColor DarkYellow
    } else {
        New-Item -ItemType Directory -Path $nodeOut -Force | Out-Null
        Copy-Item $nodeExe (Join-Path $nodeOut 'node.exe') -Force
        $nodeMb = [math]::Round((Get-Item (Join-Path $nodeOut 'node.exe')).Length / 1MB, 1)
        Write-Host "  node.exe: ${nodeMb}MB（来自 $nodeExe）" -ForegroundColor Green
    }
}

Write-Host "[4/4] 完成 manifest 写入校验..." -ForegroundColor Yellow
if (-not (Test-Path (Join-Path $out 'manifest.json'))) {
    throw "manifest.json 未生成：$out"
}

Write-Host "`n完成: $out" -ForegroundColor Cyan
Write-Host "提示：此插件默认 enabled=false，需在设置页手动开启。" -ForegroundColor DarkGray