# Run in a fresh PowerShell process on the interactive BugPocketQA desktop.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ([Security.Principal.WindowsIdentity]::GetCurrent().Name -ine 'AMIGO\BugPocketQA' -or
    [Environment]::GetFolderPath('UserProfile') -ine 'C:\Users\BugPocketQA' -or
    $env:USERPROFILE -ine 'C:\Users\BugPocketQA') { throw 'Use the real BugPocketQA account and profile.' }

$candidate = $PSScriptRoot
$release = Split-Path -Parent $candidate
$repo = Split-Path -Parent $release
$runtimeSeed = Join-Path $release 'v1-electron-45-6'
# codex/v1-batch-3 with the EXA-157 overlay and EXA-165 dialog fixes.
$sourceCommit = '7a43f73c394095c3124f41915ea5f0933c171e93'
$run = Join-Path $candidate ('qa-' + [Guid]::NewGuid().ToString('N').Substring(0, 12))
$source = Join-Path $run 'src'
$stageOutput = Join-Path $run 'stage'
$stage = Join-Path $stageOutput 'win-unpacked'
$output = Join-Path $run 'package'
$builder = Join-Path $source 'node_modules\electron-builder\out\cli\cli.js'
$node = 'C:\MyApps\BugPocket-tooling\node-v24.22.1-win-x64\node.exe'
$sdk = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64'
$nativeConfig = 'C:\Users\BugPocketQA\BugPocket-exa66-sqlite13-20261117-cd6d931a\batch-config.json'
$buildEnv = (Get-Content -LiteralPath $nativeConfig -Raw | ConvertFrom-Json).env
$runtimeReceipt = Join-Path $runtimeSeed 'evidence\prepared-inputs.json'
$batch = Get-Content -LiteralPath (Join-Path $candidate 'evidence\batch-inputs.json') -Raw | ConvertFrom-Json
$electronVersion = '45.6.1'
$version = '1.1.1'

function Check-Hash($file, $expected) {
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ine $expected) { throw "Unexpected SHA-256: $file" }
}
function Copy-Checked($from, $to, $expected) {
    Check-Hash $from $expected
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($to)) | Out-Null
    [IO.File]::Copy($from, $to, $true)
    Check-Hash $to $expected
}
function Run-Checked($exe, [string[]]$arguments) {
    & $exe @arguments
    if ($LASTEXITCODE -ne 0) { throw "$exe $arguments exited $LASTEXITCODE" }
}
function Check-AppxIdentity($file) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $package = [IO.Compression.ZipFile]::OpenRead($file)
    try {
        $manifest = New-Object Xml.XmlDocument
        $entry = $package.GetEntry('AppxManifest.xml').Open()
        try { $manifest.Load($entry) } finally { $entry.Dispose() }
        $identity = $manifest.SelectSingleNode("/*[local-name()='Package']/*[local-name()='Identity']")
        $apps = $manifest.SelectNodes("/*[local-name()='Package']/*[local-name()='Applications']/*[local-name()='Application']")
        if (!$identity -or $identity.GetAttribute('Name') -cne 'ExamenQA.BugPocket' -or
            $identity.GetAttribute('Publisher') -cne 'CN=8D9BF560-2073-427E-9DB1-92BB6AB1F379' -or
            $identity.GetAttribute('Version') -cne '1.1.1.0' -or $identity.GetAttribute('ProcessorArchitecture') -cne 'x64' -or
            $apps.Count -ne 1 -or $apps[0].GetAttribute('Id') -cne 'BugPocket') { throw 'Unexpected AppX identity.' }
    } finally { $package.Dispose() }
}

Check-Hash $runtimeReceipt 'f1904168a3383f0491db5ab2ef4d81d6eb36bd59d5801511ed98eec339d26bc7'
$inputs = Get-Content -LiteralPath $runtimeReceipt -Raw | ConvertFrom-Json
if ($batch.commit -cne $sourceCommit) { throw 'Unexpected batch source commit.' }
if ($inputs.appVersion -cne $version -or $inputs.packageVersion -cne "$version.0" -or $inputs.electronVersion -cne $electronVersion) { throw 'Unexpected prepared-input versions.' }
foreach ($tool in $inputs.tools) { Check-Hash $tool.path $tool.sha256 }
Check-Hash (Join-Path $sdk 'makeappx.exe') '3a3c862d1f2297fd1d6b10f63b0be1caf397219b7afb8134fe3d6c2bf3cc4e0e'
foreach ($inputFile in $inputs.nativeInputs) { Check-Hash (Join-Path $runtimeSeed $inputFile.path) $inputFile.sha256 }
New-Item -ItemType Directory -Path $run | Out-Null
Write-Host "QA source commit $sourceCommit, output $run"

# Export the pinned commit, including its lockfile, separately from the offline dependencies.
$archive = Join-Path $run 'source.tar'
$git = Join-Path $env:ProgramFiles 'Git\cmd\git.exe'
$repoForGit = $repo.Replace('\', '/')
Run-Checked $git @('-c', "safe.directory=$repoForGit", '-c', 'tar.umask=0002', '-c', 'core.autocrlf=false',
    '-C', $repo, 'archive', '--format=tar', "--output=$archive", $sourceCommit)
Check-Hash $archive $batch.sourceArchiveSha256
New-Item -ItemType Directory -Path $source | Out-Null
Run-Checked (Join-Path $env:SystemRoot 'System32\tar.exe') @('-xf', $archive, '-C', $source)

$seedSource = Join-Path $runtimeSeed 'source'
$lockHash = ($inputs.sourceFiles | Where-Object path -ceq 'package-lock.json').sha256
Check-Hash (Join-Path $seedSource 'package-lock.json') $lockHash
Check-Hash (Join-Path $source 'package-lock.json') $lockHash
& robocopy.exe (Join-Path $seedSource 'node_modules') (Join-Path $source 'node_modules') /E /XJ /R:1 /W:1 /NFL /NDL /NJH /NJS /NP
if ($LASTEXITCODE -ge 8) { throw "Could not copy the prepared dependencies (robocopy $LASTEXITCODE)." }
$app = Get-Content -LiteralPath (Join-Path $source 'package.json') -Raw | ConvertFrom-Json
if ($app.version -cne $version -or $app.devDependencies.electron -cne $electronVersion) { throw 'Unexpected application or Electron pin.' }
$pins = @{ electron=$electronVersion; 'better-sqlite3'='13.2.0'; 'electron-builder'='26.18.1' }
foreach ($name in $pins.Keys) {
    $info = Get-Content -LiteralPath (Join-Path $source "node_modules\$name\package.json") -Raw | ConvertFrom-Json
    if ($info.version -cne $pins[$name]) { throw "Unexpected $name version: $($info.version)" }
}
Copy-Checked (Join-Path $runtimeSeed 'native\bridge\bug_pocket_store_startup.node') (Join-Path $source 'native\store-startup\build\Release\bug_pocket_store_startup.node') $inputs.bridgeSha256
Copy-Checked (Join-Path $runtimeSeed 'native\sqlite\build\Release\better_sqlite3.node') (Join-Path $source 'node_modules\better-sqlite3\build\Release\better_sqlite3.node') $inputs.sqliteSha256

$delivery = "ffmpeg-source-delivery\bug-pocket-$version.0-win-x64-electron-$electronVersion-ffmpeg-source"
$lock = Get-Content -LiteralPath (Join-Path $source 'compliance\ffmpeg-source-delivery.json') -Raw | ConvertFrom-Json
if ($lock.release.electronVersion -cne $electronVersion -or $lock.release.packageVersion -cne "$version.0") { throw 'Unexpected FFmpeg source lock.' }
foreach ($entry in $lock.files.PSObject.Properties) {
    Copy-Checked (Join-Path "$release\$delivery" $entry.Name) (Join-Path "$source\release-store\$delivery" $entry.Name) $entry.Value.sha256
}

$env:ELECTRON_CACHE = Join-Path $run 'electron-cache'
$env:ELECTRON_BUILDER_CACHE = Join-Path $run 'builder-cache'
$cacheSeed = Join-Path $runtimeSeed 'electron-cache'
$zipDirectory = Join-Path $env:ELECTRON_CACHE $inputs.releaseCacheKey
$electronZip = Join-Path $zipDirectory "electron-v$electronVersion-win32-x64.zip"
$ffmpegZip = Join-Path $zipDirectory "ffmpeg-v$electronVersion-win32-x64.zip"
$checksums = Join-Path $env:ELECTRON_CACHE "SHASUMS256.txt-$electronVersion"
Copy-Checked (Join-Path $cacheSeed "SHASUMS256.txt-$electronVersion") $checksums $inputs.checksumsSha256
$sumLines = Get-Content -LiteralPath $checksums
foreach ($archive in @($electronZip, $ffmpegZip)) {
    $name = Split-Path -Leaf $archive
    $matchesForFile = @($sumLines | Where-Object { $_ -cmatch ('^[a-f0-9]{64}\s+\*?' + [Regex]::Escape($name) + '$') })
    if ($matchesForFile.Count -ne 1) { throw "Expected one official checksum for $name" }
    Copy-Checked (Join-Path "$cacheSeed\$($inputs.releaseCacheKey)" $name) $archive ($matchesForFile[0].Substring(0,64))
}

foreach ($key in @('PATH','GYP_MSVS_VERSION','npm_package_config_node_gyp_python','npm_package_config_node_gyp_force_build')) {
    [Environment]::SetEnvironmentVariable($key, $buildEnv.$key, 'Process')
}
$env:PATH = (Split-Path -Parent $node) + ';' + $env:PATH
$env:npm_package_config_node_gyp_nodedir = Join-Path $runtimeSeed 'headers'
foreach ($key in @('CSC_LINK','WIN_CSC_LINK','CSC_KEY_PASSWORD','WIN_CSC_KEY_PASSWORD','NODE_OPTIONS','NODE_PATH','ELECTRON_RUN_AS_NODE')) {
    [Environment]::SetEnvironmentVariable($key, $null, 'Process')
}
$env:TEMP = Join-Path $run 'scratch'
$env:TMP = $env:TEMP
$env:NOTICE_TEST_TMPDIR = $env:TEMP
$env:npm_config_cache = Join-Path $run 'npm-cache'
$env:npm_config_prefix = Join-Path $run 'npm-prefix'
$env:npm_config_userconfig = Join-Path $run 'user.npmrc'
$env:npm_config_globalconfig = Join-Path $run 'global.npmrc'
foreach ($dir in @($env:TEMP,$env:npm_config_cache,$env:npm_config_prefix,$env:ELECTRON_BUILDER_CACHE)) { New-Item -ItemType Directory -Path $dir | Out-Null }
foreach ($file in @($env:npm_config_userconfig,$env:npm_config_globalconfig)) { New-Item -ItemType File -Path $file | Out-Null }
$env:npm_config_offline = 'true'
$env:ELECTRON_DOWNLOAD_CACHE_MODE = '1'
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
$env:ELECTRON_BUILDER_WINDOWS_KITS_PATH = $sdk
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
$env:DO_NOT_TRACK = '1'

Push-Location -LiteralPath $source
try {
    # Rebuild from this source and check every packaged build input against the reference build.
    $npm = Join-Path (Split-Path -Parent $node) 'node_modules\npm\bin\npm-cli.js'
    Run-Checked $node @($npm, 'run', 'build')
    if (@(Get-ChildItem -LiteralPath (Join-Path $source 'out') -File -Recurse).Count -ne $batch.outputFiles.Count) {
        throw 'Unexpected number of application build outputs.'
    }
    foreach ($file in $batch.outputFiles) { Check-Hash (Join-Path $source $file.path) $file.sha256 }
    Run-Checked $node @('--test', 'scripts/prepare-store-notices.test.cjs', 'scripts/generate-third-party-notices.test.cjs')
    $common = @($builder, '--config', 'electron-builder.store.cjs', '--x64', '--publish', 'never',
        "-c.electronDist=$electronZip", "-c.electronDownload.cache=$env:ELECTRON_CACHE")
    Run-Checked $node ($common + @('--win','--dir',"-c.directories.output=$stageOutput"))
    $ffBinary = @(Get-ChildItem -LiteralPath $env:ELECTRON_BUILDER_CACHE -Filter 'ffmpeg.dll' -File -Recurse)
    if ($ffBinary.Count -ne 1) { throw 'Expected one alternate FFmpeg DLL in the private builder cache.' }
    Check-Hash $ffBinary[0].FullName $lock.release.ffmpegDllSha256
    Check-Hash (Join-Path $stage 'ffmpeg.dll') $lock.release.ffmpegDllSha256
    if (@(Get-ChildItem -LiteralPath $stage -File -Recurse -Filter 'd3dcompiler_47.dll').Count) { throw 'Excluded DLL in unpacked app.' }
    Run-Checked $node @('scripts/prepare-store-notices.cjs', '--verify-staged', $stage)
    $env:BUG_POCKET_SMOKE_EXE = Join-Path $stage 'Bug Pocket.exe'
    Run-Checked $node @('scripts/smoke-test.cjs')
    Run-Checked $node ($common + @('--win','appx','--prepackaged',$stage,"-c.directories.output=$output"))
    $appx = Join-Path $output 'Bug-Pocket-Store-1.1.1-x64.appx'
    Check-AppxIdentity $appx
    Run-Checked $buildEnv.npm_package_config_node_gyp_python @('scripts/verify-store-payload.py', $appx)
    Write-Host "AppX: $appx"
} finally {
    Pop-Location
}
