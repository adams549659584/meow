param(
    [string]$Zip = (Join-Path $PSScriptRoot 'app\src\main\assets\node-payload-danmu.zip'),
    [string]$FromDir = '',
    [switch]$VerifyOnly
)

# TV/APK 内置弹幕载荷 zip 的打包/校验脚本。
# 补丁逻辑统一在 server/danmu-payload-tool.mjs（与在线插件、iOS 同一份）；
# 平时刷新内置包：先构建在线插件，再执行
#   ./client/apps/tv/repack-node-payload.ps1 -FromDir server/build/plugins/danmu-api
#
# 重新打包必须逐条写入并把分隔符换成 '/'：.NET Framework 的 CreateFromDirectory
# 在 Windows 会写成反斜杠，Android ZipInputStream 只认 '/'，会把目录结构毁掉。

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$tool = Join-Path $repoRoot 'server\danmu-payload-tool.mjs'
if (-not (Test-Path $tool)) { throw "找不到统一补丁工具：$tool" }

$contract = Get-Content (Join-Path $repoRoot 'deploy\payloads\danmu.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$expectedVersion = ([string]$contract.upstreamTag).TrimStart('v')
if (-not $expectedVersion) { throw 'deploy/payloads/danmu.json 缺 upstreamTag' }

function Invoke-PayloadTool {
    param([string[]]$ToolArgs)
    & node $tool @ToolArgs
    if ($LASTEXITCODE -ne 0) { throw "danmu-payload-tool 失败：$($ToolArgs -join ' ')" }
}

function Write-PayloadZip {
    param([string]$BaseDir, [string]$OutZip)
    if (Test-Path $OutZip) { Remove-Item $OutZip -Force }
    $base = (Resolve-Path $BaseDir).Path.TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
    $archive = [System.IO.Compression.ZipFile]::Open(
        $OutZip, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        Get-ChildItem -LiteralPath $BaseDir -Recurse -Force -File | ForEach-Object {
            $rel = $_.FullName.Substring($base.Length).Replace('\', '/')
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, $_.FullName, $rel,
                [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    }
    finally {
        $archive.Dispose()
    }
    # 自检：条目名必须全是 '/'，且必须带 manifest.json（声明内置版本）
    $check = [System.IO.Compression.ZipFile]::OpenRead($OutZip)
    try {
        $bad = @($check.Entries | Where-Object { $_.FullName.Contains('\') })
        if ($bad.Count -gt 0) { throw "重打后仍有 $($bad.Count) 个条目用反斜杠分隔，Android 解出来会错位" }
        if (-not ($check.Entries | Where-Object { $_.FullName -eq 'manifest.json' })) {
            throw '内置弹幕载荷缺少根目录 manifest.json（需要声明版本）'
        }
    }
    finally {
        $check.Dispose()
    }
    $size = (Get-Item $OutZip).Length
    Write-Host ("载荷已重打: {0} ({1:N1} MB)" -f $OutZip, ($size / 1MB))
}

$tmp = $null
try {
    if ($FromDir) {
        $src = (Resolve-Path -LiteralPath $FromDir).Path
        if ($VerifyOnly) {
            Invoke-PayloadTool @('patch', $src, '--verify', '--expect-version', $expectedVersion)
        } else {
            Invoke-PayloadTool @('patch', $src, '--expect-version', $expectedVersion)
            Write-PayloadZip -BaseDir $src -OutZip $Zip
        }
    } else {
        if (-not (Test-Path -LiteralPath $Zip)) { throw "找不到内置载荷 zip：$Zip" }
        $tmp = Join-Path ([IO.Path]::GetTempPath()) ("meow-danmu-repack-" + [Guid]::NewGuid().ToString('N'))
        [System.IO.Compression.ZipFile]::ExtractToDirectory($Zip, $tmp)
        if ($VerifyOnly) {
            Invoke-PayloadTool @('patch', $tmp, '--verify')
            Write-Host "内置弹幕载荷补丁自检通过：$Zip"
        } else {
            Invoke-PayloadTool @('patch', $tmp)
            Write-PayloadZip -BaseDir $tmp -OutZip $Zip
        }
    }
}
finally {
    if ($tmp -and (Test-Path $tmp)) {
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}