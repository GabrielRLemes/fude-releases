# Verifica se o ambiente da dupla Claude + Codex esta saudavel.
# Uso: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/verificar-dupla.ps1
#      (-ExecutionPolicy Bypass vale so para este processo; necessario se a politica for Restricted)
# Sai com codigo = numero de falhas (0 = tudo ok).

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$script:falhas = 0

function Test-Item2([string]$nome, [bool]$ok, [string]$detalhe = '') {
    if ($ok) { Write-Output ("[OK]    {0} {1}" -f $nome, $detalhe) }
    else { $script:falhas++; Write-Output ("[FALHA] {0} {1}" -f $nome, $detalhe) }
}

function Read-Json([string]$path) {
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    try { return ([IO.File]::ReadAllText($path) | ConvertFrom-Json -ErrorAction Stop) } catch { return $null }
}

# Retorna os comandos de um evento de hook (ex.: PreToolUse) cujo matcher casa com $matcher ('' = qualquer).
function Get-HookCommands($json, [string]$evento, [string]$matcher = '') {
    $cmds = @()
    if ($null -eq $json -or $null -eq $json.hooks) { return $cmds }
    $grupos = $json.hooks.$evento
    foreach ($g in @($grupos)) {
        if ($null -eq $g) { continue }
        if ($matcher -and "$($g.matcher)") {
            # O matcher configurado e uma regex: testa o nome da ferramenta contra ela (ancorada).
            $casa = $false
            try { $casa = $matcher -match ('^(?:' + "$($g.matcher)" + ')$') } catch { $casa = $false }
            if (-not $casa) { continue }
        }
        foreach ($h in @($g.hooks)) { if ($h.type -eq 'command' -and $h.command) { $cmds += "$($h.command)" } }
    }
    return $cmds
}

function Get-HashOrNull([string]$path) {
    try { return (Get-FileHash -LiteralPath $path -ErrorAction Stop).Hash } catch { return $null }
}

# 1. Ferramentas no PATH
foreach ($exe in 'rtk', 'rg', 'codex', 'claude', 'node', 'git') {
    $cmd = Get-Command $exe -ErrorAction SilentlyContinue
    Test-Item2 "PATH: $exe" ($null -ne $cmd) $(if ($cmd) { $cmd.Source } else { 'nao encontrado' })
}

# 2. Hooks configurados (estrutura JSON, evento, matcher e comando)
$claudeSettings = Read-Json "$env:USERPROFILE\.claude\settings.json"
Test-Item2 'Claude: settings.json valido' ($null -ne $claudeSettings)
$c = Get-HookCommands $claudeSettings 'PreToolUse' 'Bash'
Test-Item2 'Claude: hook RTK (PreToolUse/Bash)' ([bool]($c -match 'rtk(\.exe)?"? hook claude'))

$codexHooks = Read-Json "$env:USERPROFILE\.codex\hooks.json"
Test-Item2 'Codex: hooks.json valido' ($null -ne $codexHooks)
$c = Get-HookCommands $codexHooks 'PreToolUse' 'Bash'
Test-Item2 'Codex: hook RTK (PreToolUse/Bash)' ([bool]($c -match 'rtk(\.exe)?"? hook codex'))
$c = Get-HookCommands $codexHooks 'SessionStart'
Test-Item2 'Codex: hook Caveman (SessionStart)' ([bool]($c -match 'caveman'))

# 3. Hooks funcionando de fato
$rtkExe = Get-Command rtk -ErrorAction SilentlyContinue
if ($rtkExe) {
    # `rtk rewrite` e a fonte unica de reescrita usada pelos hooks de Claude e Codex.
    $rw = & $rtkExe.Source rewrite 'git status' 2>$null
    Test-Item2 'RTK: motor de reescrita' ("$rw" -match 'rtk git status')
    $probe = '{"tool_name":"Bash","tool_input":{"command":"git status"}}' | & $rtkExe.Source hook claude 2>$null
    Test-Item2 'RTK: hook claude reescreve comandos' ("$probe" -match 'rtk git status')
}

# O Codex ignora em silencio hooks sem confianca persistida; consulta o status real no app-server.
$status = & node (Join-Path $PSScriptRoot 'codex-hooks-status.mjs') $root 2>$null
if ($LASTEXITCODE -ne 0 -or -not $status) {
    Test-Item2 'Codex: consulta de confianca dos hooks' $false 'app-server nao respondeu'
} else {
    $hooks = @($status | ForEach-Object { try { $_ | ConvertFrom-Json } catch { } })
    foreach ($nome in 'rtk', 'caveman') {
        $h = @($hooks | Where-Object { $_.command -match $nome })
        $ok = ($h.Count -gt 0) -and (@($h | Where-Object { $_.trustStatus -ne 'trusted' -or -not $_.enabled }).Count -eq 0)
        $det = if ($h.Count) { ($h | ForEach-Object { $_.trustStatus }) -join ',' } else { 'nao listado' }
        Test-Item2 "Codex: hook $nome confiavel e ativo" $ok "($det; se 'untrusted'/'modified', abra o Codex e use /hooks)"
    }
}

# 4. Caveman no Claude Code (plugin)
$plugins = Read-Json "$env:USERPROFILE\.claude\plugins\installed_plugins.json"
$temCaveman = ($null -ne $plugins) -and ((ConvertTo-Json $plugins -Depth 6 -Compress) -match 'caveman@caveman')
Test-Item2 'Claude: plugin caveman instalado' $temCaveman

# 5. Recursos do Codex (valor efetivo, ultima coluna de `codex features list`)
$features = @{}
foreach ($linha in (& codex features list 2>$null)) {
    if ($linha -match '^(\S+)\s+.+\s(true|false)\s*$') { $features[$Matches[1]] = $Matches[2] }
}
foreach ($f in 'multi_agent_v2', 'computer_use', 'image_generation', 'hooks') {
    Test-Item2 "Codex: feature $f" ($features[$f] -eq 'true') $(if ($features.ContainsKey($f)) { '' } else { '(nao listada)' })
}

# 6. Skills de disciplina para o Codex
foreach ($s in 'caveman', 'verify-and-stop', 'investigate-first', 'surgical-patch', 'lean-build') {
    Test-Item2 "Codex: skill $s" (Test-Path "$env:USERPROFILE\.agents\skills\$s\SKILL.md")
}

# 7. Arquivos do projeto
foreach ($f in 'AGENTS.md', 'CLAUDE.md', '.caveman.json', '.dupla\decisoes.md') {
    Test-Item2 "Projeto: $f" (Test-Path (Join-Path $root $f))
}
$ha = Get-HashOrNull (Join-Path $root '.claude\skills\dupla\SKILL.md')
$hb = Get-HashOrNull (Join-Path $root '.agents\skills\dupla\SKILL.md')
Test-Item2 'Projeto: skill dupla igual para Claude e Codex' (($null -ne $ha) -and ($null -ne $hb) -and ($ha -eq $hb))

Write-Output ''
if ($script:falhas -eq 0) { Write-Output 'Tudo certo: a dupla esta pronta.' }
else { Write-Output ("{0} falha(s). Veja as linhas [FALHA] acima." -f $script:falhas) }
exit $script:falhas
