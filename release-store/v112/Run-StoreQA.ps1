# Run in a fresh PowerShell process on the interactive BugPocketQA desktop.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ([Security.Principal.WindowsIdentity]::GetCurrent().Name -ine 'AMIGO\BugPocketQA' -or
    [Environment]::GetFolderPath('UserProfile') -ine 'C:\Users\BugPocketQA' -or
    $env:USERPROFILE -ine 'C:\Users\BugPocketQA') { throw 'Use the real BugPocketQA account and profile.' }

$repo = 'C:\MyApps\BugPocket-exa66-45-2-1'
$branch = 'refs/heads/codex/v1.1.2-snip-hide'
$baseline = Join-Path $env:USERPROFILE 'bp112-0e306e177e20\stage\win-unpacked\resources'
$candidate = "$repo\release-store\v1-electron-45-6"
$base = 'D:\Builds\bug-pocket\releases'
$dest = "$base\1.1.2.0"
$previous = "$base\1.1.1.0\Bug-Pocket-Store-1.1.1-x64.appx"
if (Test-Path $dest) { throw "Refusing to overwrite $dest" }
function Find-Python3 {
    # Resolve the launcher's interpreter once for all Python invocations.
    $launcher = Get-Command py.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($launcher) {
        try {
            $exe = & $launcher.Source -3 -c 'import sys; print(sys.executable)' 2>$null
            if ($LASTEXITCODE -eq 0 -and $exe -and (Test-Path -LiteralPath $exe -PathType Leaf)) { return $exe }
        } catch { Write-Verbose "py -3 unavailable: $_" }
    }
    foreach ($cmd in (Get-Command python.exe -CommandType Application -All -ErrorAction SilentlyContinue)) {
        if ($cmd.Source -match '\\WindowsApps\\') { continue }
        try {
            & $cmd.Source -c 'import sys; sys.exit(sys.version_info.major != 3)' 2>$null
            if ($LASTEXITCODE -eq 0) { return $cmd.Source }
        } catch { Write-Verbose "Skipping $($cmd.Source)" }
    }
    throw 'Python 3 required. Install Python 3 with the py launcher or add a working python.exe outside WindowsApps to PATH.'
}
$python = Find-Python3
$env:Path = 'C:\MyApps\BugPocket-tooling\node-v24.22.1-win-x64;' + $env:Path
$release = Split-Path -Parent $candidate
$run = Join-Path $env:USERPROFILE ('bp112-' + [Guid]::NewGuid().ToString('N').Substring(0, 12))
$source = Join-Path $run 'src'
$stageOutput = Join-Path $run 'stage'
$stage = Join-Path $stageOutput 'win-unpacked'
$output = Join-Path $run 'package'
$builder = Join-Path $source 'node_modules\electron-builder\out\cli\cli.js'
$node = 'C:\MyApps\BugPocket-tooling\node-v24.22.1-win-x64\node.exe'
$sdk = 'C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64'
$inputs = Get-Content -LiteralPath (Join-Path $candidate 'evidence\prepared-inputs.json') -Raw | ConvertFrom-Json
$electronVersion = '45.6.1'
$version = '1.1.2'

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
            $identity.GetAttribute('Version') -cne '1.1.2.0' -or $identity.GetAttribute('ProcessorArchitecture') -cne 'x64' -or
            $apps.Count -ne 1 -or $apps[0].GetAttribute('Id') -cne 'BugPocket') { throw 'Unexpected AppX identity.' }
    } finally { $package.Dispose() }
}


if ((& $node -v) -cne 'v24.22.1') { throw 'Wrong Node' }
if ($inputs.electronVersion -cne $electronVersion) { throw 'Wrong Electron cache' }
New-Item -ItemType Directory -Path $run | Out-Null
Write-Host "Working directory $run"
$gitRepo = $repo.Replace('\','/')
$commit = & git.exe -c "safe.directory=$gitRepo" -C $repo log -1 --format=%H --first-parent '--grep=^Release 1[.]1[.]2: trim Store package contents$' $branch
if ($LASTEXITCODE -ne 0 -or !$commit) { throw "Cannot locate the 1.1.2 contents fix on $branch" }
Write-Host "Packaging $commit with $python"
Run-Checked 'git.exe' @('-c',"safe.directory=$gitRepo",'-C',$repo,'archive','--format=zip',"--output=$run\src.zip",$commit)
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory("$run\src.zip",$source)
$env:ELECTRON_CACHE = Join-Path $run 'electron-cache'
$env:ELECTRON_BUILDER_CACHE = Join-Path $run 'builder-cache'
$cacheSeed = Join-Path $candidate 'electron-cache'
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
$env:ELECTRON_DOWNLOAD_CACHE_MODE = '1'
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
$env:ELECTRON_BUILDER_WINDOWS_KITS_PATH = $sdk
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
$env:DO_NOT_TRACK = '1'


Push-Location $source
try {
    $npm = Join-Path (Split-Path $node) 'node_modules\npm\bin\npm-cli.js'
    Run-Checked $node @($npm,'ci','--ignore-scripts','--no-fund','--no-audit')
$app = Get-Content -LiteralPath (Join-Path $source 'package.json') -Raw | ConvertFrom-Json
if ($app.version -cne $version -or $app.devDependencies.electron -cne $electronVersion) { throw 'Unexpected application or Electron pin.' }
$pins = @{ electron=$electronVersion; 'better-sqlite3'='13.2.0'; 'electron-builder'='26.18.1' }
foreach ($name in $pins.Keys) {
    $info = Get-Content -LiteralPath (Join-Path $source "node_modules\$name\package.json") -Raw | ConvertFrom-Json
    if ($info.version -cne $pins[$name]) { throw "Unexpected $name version: $($info.version)" }
}
Copy-Checked (Join-Path $candidate 'native\bridge\bug_pocket_store_startup.node') (Join-Path $source 'native\store-startup\build\Release\bug_pocket_store_startup.node') $inputs.bridgeSha256

    $sqlite = 'node_modules\better-sqlite3\prebuilds\win32-x64.node'
    if (!(Test-Path $sqlite) -or (Test-Path 'node_modules\better-sqlite3\build')) { throw 'Expected clean npm prebuild' }
    $sqliteHash = (Get-FileHash $sqlite).Hash
    $materials = (Get-Content compliance\ffmpeg-distribution-inputs.json -Raw | ConvertFrom-Json).localMaterials.path
    New-Item -ItemType Directory -Path release-store -Force | Out-Null
    Copy-Item -LiteralPath "$repo\$materials" -Destination "$source\$materials" -Recurse
    $generator = 'scripts\prepare-store-ffmpeg-source.py'
    Run-Checked $python @($generator,'--output-dir',"$run\prior-delivery")
    $lockPath = "$source\compliance\ffmpeg-source-delivery.json"
    $utf = New-Object Text.UTF8Encoding($false)
    foreach ($f in @(Get-ChildItem compliance\ffmpeg-source -File) + @(Get-Item $lockPath)) {
        $body = [IO.File]::ReadAllText($f.FullName)
        [IO.File]::WriteAllText($f.FullName,$body.Replace('1.1.1.0','1.1.2.0').Replace('"applicationVersion": "1.1.1"','"applicationVersion": "1.1.2"'),$utf)
    }
    $json = & $python $generator --candidate-lock
    if ($LASTEXITCODE) { throw 'Source lock generation failed' }
    $lock = ($json -join [Environment]::NewLine) | ConvertFrom-Json
    if ($lock.release.packageVersion -ne '1.1.2.0' -or $lock.release.applicationVersion -ne '1.1.2' -or $lock.release.ffmpegDllSha256 -ne '7e700613cfdf5df4a610aa46b45f955efb5212c0813278dfd6d2b2cb79241630') { throw 'Release mismatch' }
    $json | Out-Host
    if ((Read-Host 'Review candidate source receipts and guides. Type REVIEWED to continue') -cne 'REVIEWED') { throw 'Pending review' }
    [IO.File]::WriteAllLines($lockPath,[string[]]$json,$utf)
    Run-Checked $python @($generator)
    Run-Checked $node @($npm,'run','build')
    Run-Checked $node @('--test','scripts/prepare-store-notices.test.cjs','scripts/generate-third-party-notices.test.cjs')
    $filter = @'
const config = require('./electron-builder.store.cjs')
const files = config.files ?? require('./package.json').build.files
if (!Array.isArray(files)) throw Error('Review file selection')
module.exports = { ...config, npmRebuild: false, files: [...files,
  '!**/node_modules/better-sqlite3/{build,src,deps}/**/*',
  '!**/node_modules/better-sqlite3/binding.gyp',
  '!**/node_modules/better-sqlite3/prebuilds/!(win32-x64.node)',
  '!**/*.map', '!**/*.d.ts',
  '!**/node_modules/**/*.{ts,tsbuildinfo,gyp,gypi}',
  '!**/node_modules/**/tsconfig*.json'
] }
'@
    [IO.File]::WriteAllText("$source\qa112.cjs",$filter,$utf)
    $common = @($builder, '--config', 'qa112.cjs', '--x64', '--publish', 'never',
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

    $packages = @(Get-ChildItem $output -File -Filter *.appx)
    if ($packages.Count -ne 1) { throw 'Expected one AppX' }
    $appx = $packages[0].FullName
    Check-AppxIdentity $appx
    Check-Hash $sqlite $sqliteHash
    Run-Checked $python @("$PSScriptRoot\inspect112.py",$appx,$stage,$previous,$run,$baseline)
    if ((Read-Host "Check $run\contents.txt and asar.txt for dev files. Type CLEAN to proceed") -cne 'CLEAN') { throw 'Review pending' }
    $vm = "$run\vm-only"
    New-Item -ItemType Directory -Path $vm | Out-Null
    $test = "$vm\Bug-Pocket-1.1.2-x64-VM.appx"
    $unsignedHash = (Get-FileHash $appx).Hash
    Copy-Checked $appx $test $unsignedHash
    $publisher = 'CN=8D9BF560-2073-427E-9DB1-92BB6AB1F379'
    $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject $publisher -FriendlyName 'Bug Pocket 1.1.2 VM only' -KeyExportPolicy NonExportable -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(14) -HashAlgorithm SHA256
    Export-Certificate -Cert $cert -FilePath "$vm\VM.cer" | Out-Null
    Run-Checked "$sdk\signtool.exe" @('sign','/fd','SHA256','/sha1',$cert.Thumbprint,'/s','My',$test)
    Run-Checked $python @('-c','import sys,zipfile as z; a,b=map(z.ZipFile,sys.argv[1:]); sig=set(b.namelist())-set(a.namelist()); sys.exit(0 if sig=={''AppxSignature.p7x''} and set(a.namelist())<=set(b.namelist()) and all(a.read(n)==b.read(n) for n in a.namelist() if n!=''[Content_Types].xml'') else 1)',$appx,$test)
    if ((Get-AuthenticodeSignature $test).SignerCertificate.Thumbprint -ne $cert.Thumbprint) { throw 'Signer mismatch' }
    Check-AppxIdentity $test
    Check-Hash $appx $unsignedHash
    New-Item -ItemType Directory -Path $dest | Out-Null
    $submit = "$dest\Bug-Pocket-Store-1.1.2-x64.appx"
    Copy-Checked $appx $submit $unsignedHash
    Copy-Checked $test "$dest\vm-only\Bug-Pocket-1.1.2-x64-VM.appx" (Get-FileHash $test).Hash
    Copy-Checked "$vm\VM.cer" "$dest\vm-only\VM.cer" (Get-FileHash "$vm\VM.cer").Hash
    New-Item -ItemType Directory -Path "$dest\evidence" | Out-Null
    Copy-Item "$run\contents.txt","$run\asar.txt","$run\exclusions.txt","$run\AppxManifest.xml",$lockPath,"$source\qa112.cjs" "$dest\evidence"
    Copy-Item "$source\release-store\ffmpeg-source-delivery" "$dest\evidence" -Recurse
    $results = foreach ($file in @(Get-Item $submit) + @(Get-ChildItem "$dest\vm-only" -File)) {
        [PSCustomObject]@{Path=$file.FullName; Bytes=$file.Length; SHA256=(Get-FileHash $file.FullName).Hash}
    }
    $results | ConvertTo-Json | Tee-Object -FilePath "$dest\SHA256.json"
} finally { Pop-Location }
