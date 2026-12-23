# Run from the repository root. Set CLAUDE_BIN and AGY_BIN for clients outside PATH.
$ErrorActionPreference = 'Stop'
function Invoke-CheckedPluginCommand {
    param([string]$Executable, [string[]]$Arguments)
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Executable failed ($LASTEXITCODE)" }
}

$claude = if ($env:CLAUDE_BIN) { $env:CLAUDE_BIN } else { (Get-Command claude).Source }
$agy = if ($env:AGY_BIN) { $env:AGY_BIN } else { (Get-Command agy).Source }
$codex = (Get-Command codex).Source
$base = Join-Path (Get-Location) ("dist/plugin-qa-" + [guid]::NewGuid().ToString('N'))
$profileRoot = Join-Path $base 'profile'
$source = Join-Path $base 'source'
$clone = Join-Path $base 'clone'
New-Item -ItemType Directory -Path "$profileRoot/codex","$profileRoot/claude" | Out-Null
# Run in a separate PowerShell process to keep the caller's profile intact.
$env:CODEX_HOME="$profileRoot/codex"
$env:CLAUDE_CONFIG_DIR="$profileRoot/claude"
$env:HOME=$profileRoot
$env:USERPROFILE=$profileRoot
$env:GEMINI_CLI_HOME=$profileRoot
$env:CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC='1'
$env:GIT_CONFIG_NOSYSTEM='1'
$env:GIT_CONFIG_GLOBAL='NUL'
Invoke-CheckedPluginCommand node @('scripts/build-plugins.mjs','http://127.0.0.1:3001/mcp',$source)
Invoke-CheckedPluginCommand git @('init','-q',$source)
Invoke-CheckedPluginCommand git @('-C',$source,'add','.')
Invoke-CheckedPluginCommand git @('-C',$source,'-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','fixture')
Invoke-CheckedPluginCommand git @('clone','-q','--no-local',$source,$clone)
Set-Location $base
Invoke-CheckedPluginCommand $codex @('plugin','marketplace','add',$clone)
Invoke-CheckedPluginCommand $codex @('plugin','add','osmiumvault@osmiumvault-tools')
Invoke-CheckedPluginCommand $codex @('mcp','list')
Invoke-CheckedPluginCommand $claude @('plugin','validate',"$clone/plugins/claude")
Invoke-CheckedPluginCommand $claude @('plugin','marketplace','add',$clone)
Invoke-CheckedPluginCommand $claude @('plugin','install','osmiumvault@osmiumvault-tools')
Invoke-CheckedPluginCommand $agy @('plugin','validate',$clone,'--strict')
Invoke-CheckedPluginCommand $agy @('plugin','install',$clone)
Write-Output "LIVE_PLUGIN_PROFILE=$profileRoot"
