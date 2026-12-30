[CmdletBinding()]
param(
    [string]$Executable = (Join-Path $PSScriptRoot '..\..\ResearchDeskApp\ResearchDesk.exe')
)

$ErrorActionPreference = 'Stop'
$application = (Get-Item -LiteralPath $Executable -ErrorAction Stop).FullName
if ([System.IO.Path]::GetFileName($application) -ne 'ResearchDesk.exe') {
    throw 'Select the built ResearchDesk.exe application.'
}
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$file = Join-Path $desktop 'ResearchDesk.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($file)
if ((Test-Path -LiteralPath $file) -and ($shortcut.TargetPath -ne $application -or $shortcut.Arguments)) {
    throw "An unrelated shortcut already exists at $file"
}
$shortcut.TargetPath = $application
$shortcut.WorkingDirectory = [System.IO.Path]::GetDirectoryName($application)
$shortcut.Description = 'ResearchDesk'
$shortcut.IconLocation = "$application,0"
$shortcut.WindowStyle = 1
$shortcut.Save()
$check = $shell.CreateShortcut($file)
if ($check.TargetPath -ne $application -or -not (Test-Path -LiteralPath $file)) {
    throw 'Could not verify the desktop shortcut.'
}
Write-Output $file
