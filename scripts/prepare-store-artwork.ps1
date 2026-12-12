#Requires -Version 5.1
# QA wrapper for the shared renderer and read-only checks. Use npm run icons for development.
# This is an artwork/XML helper, not a build, package or application launcher.
[CmdletBinding()]
param(
    [ValidateSet('Prepare', 'Check')]
    [string] $Mode = 'Check'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$actualAccount = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$actualProfile = [Environment]::GetFolderPath([Environment+SpecialFolder]::UserProfile)
if ($actualAccount -ine 'AMIGO\BugPocketQA' -or
    $actualProfile -ine 'C:\Users\BugPocketQA' -or
    $env:USERPROFILE -ine 'C:\Users\BugPocketQA') {
    throw 'Artwork conversion/checks require AMIGO\BugPocketQA with C:\Users\BugPocketQA. No conversion was started.'
}

$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
if ($projectRoot -ine 'C:\MyApps\BugPocket-exa66-45-2-1') {
    throw 'Use the existing reviewed worktree; no alternate output root is accepted.'
}
$powerShellPath = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
$node = 'C:\MyApps\BugPocket-tooling\node-v24.22.1-win-x64\node.exe'
$actualEngine = [Diagnostics.Process]::GetCurrentProcess().MainModule.FileName
if (-not [Environment]::Is64BitProcess -or $actualEngine -ine $powerShellPath) {
    throw 'Use the existing 64-bit Windows PowerShell command recorded in the packaging report.'
}
$toolPins = @(
    [pscustomobject]@{ Path = $powerShellPath; SHA256 = 'D8F182560210D43BAAF767D482AD1DC1207372522E91413B9D5E515A875E552D' },
    [pscustomobject]@{ Path = $node; SHA256 = 'D702DAA815EABBFF763C7D3808E235CF031CF2CA70211B56847BC72F51E240E5' }
)
foreach ($toolPin in $toolPins) {
    if ((Get-FileHash -LiteralPath $toolPin.Path -Algorithm SHA256).Hash -ine $toolPin.SHA256) {
        throw 'Existing Windows tool bytes differ from the source-preparation metadata. Inspect the change; do not acquire or substitute tools.'
    }
}

$extensionPath = Join-Path $projectRoot 'build\appx-startup.xml'
$extensionHash = 'E8A275594EEB82EE9F63CB11B21A3AB036C1C3ED8117CB7E30C1C17EAE7B1CF8'
foreach ($fixedPath in @($projectRoot, (Join-Path $projectRoot 'build'), $extensionPath, $PSScriptRoot)) {
    if ((Get-Item -LiteralPath $fixedPath -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw 'Linked/reparse build inputs require review.'
    }
}

if ((Get-FileHash -LiteralPath $extensionPath -Algorithm SHA256).Hash -ine $extensionHash) {
    throw 'The exact reviewed startup fragment changed. Preserve it and review; do not broaden the check silently.'
}

# Parse the extension fragment with its real wrapper namespace; no DTD/network.
$readerSettings = [System.Xml.XmlReaderSettings]::new()
$readerSettings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
$readerSettings.XmlResolver = $null
$fragment = [IO.File]::ReadAllText($extensionPath)
$xmlText = '<Extensions xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10">' + $fragment + '</Extensions>'
$stringReader = [System.IO.StringReader]::new($xmlText)
$xmlReader = [Xml.XmlReader]::Create($stringReader, $readerSettings)
$document = [System.Xml.XmlDocument]::new()
$document.XmlResolver = $null
try { $document.Load($xmlReader) }
finally { $xmlReader.Dispose(); $stringReader.Dispose() }
$namespaces = [System.Xml.XmlNamespaceManager]::new($document.NameTable)
$namespaces.AddNamespace('desktop', 'http://schemas.microsoft.com/appx/manifest/desktop/windows10')
$extensions = $document.SelectNodes('/Extensions/desktop:Extension', $namespaces)
$tasks = $document.SelectNodes('/Extensions/desktop:Extension/desktop:StartupTask', $namespaces)
if ($extensions.Count -ne 1 -or $tasks.Count -ne 1 -or
    $extensions[0].GetAttribute('Category') -cne 'windows.startupTask' -or
    $extensions[0].GetAttribute('Executable') -cne 'app\Bug Pocket.exe' -or
    $extensions[0].GetAttribute('EntryPoint') -cne 'Windows.FullTrustApplication' -or
    $tasks[0].GetAttribute('TaskId') -cne 'BugPocketStartup' -or
    $tasks[0].GetAttribute('Enabled') -cne 'false') {
    throw 'The startup fragment differs from the reviewed declaration. No application/manifest was generated.'
}

if ($Mode -eq 'Prepare') {
    & $node (Join-Path $PSScriptRoot 'generate-icons.cjs')
    if ($LASTEXITCODE -ne 0) { throw 'Icon generation failed.' }
}
& $node (Join-Path $PSScriptRoot 'icon-assets.cjs')
if ($LASTEXITCODE -ne 0) { throw 'Artwork verification failed.' }
