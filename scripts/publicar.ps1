# 1. ./scripts/publicar.ps1 [-Notas "Texto"] gera e assina tudo localmente.
# 2. ./scripts/publicar.ps1 -Rascunho envia os cinco arquivos ja conferidos.
# 3. ./scripts/publicar.ps1 -Publicar confere novamente e publica o mesmo rascunho.
[CmdletBinding(DefaultParameterSetName = 'Local')]
param(
    [Parameter(ParameterSetName = 'Local')][string]$Notas,
    [Parameter(ParameterSetName = 'Draft', Mandatory)][switch]$Rascunho,
    [Parameter(ParameterSetName = 'Publish', Mandatory)][switch]$Publicar
)
$ErrorActionPreference = 'Stop'
$repo = 'GabrielRLemes/fude-releases'
$originalEdition = $env:FUDE_EDITION
$originalNotes = $env:FUDE_NOTES

function Invoke-SigningStep([string]$Step) {
    node scripts/assinar.cjs $Step
    if ($LASTEXITCODE -ne 0) { throw "Falha na assinatura ($Step)." }
}

function Invoke-FudeBuild([string]$Project) {
    npm.cmd --prefix $Project run dist
    if ($LASTEXITCODE -ne 0) { throw "Falha no build de $Project." }
}

function Invoke-GitHubCli {
    gh.exe @args
    if ($LASTEXITCODE -ne 0) { throw 'Falha no GitHub CLI.' }
}

Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    if (!$Rascunho -and !$Publicar) {
        Invoke-SigningStep init
        foreach ($edition in 'full', 'lite') {
            $env:FUDE_EDITION = $edition
            Invoke-FudeBuild engine
        }
        Invoke-SigningStep embedded
        Invoke-FudeBuild launcher
        $env:FUDE_NOTES = $Notas
        Invoke-SigningStep manifest
        Write-Host 'Distribuicao local assinada em release/manifest.json. Nada enviado.'
        return
    }

    # Nunca refazer o build entre o teste local, o rascunho e a publicacao.
    $verified = Invoke-SigningStep check | ConvertFrom-Json
    $tag = $verified.tag
    $files = $verified.files
    if ($files.Count -ne 5) { throw 'Conjunto de arquivos incompleto.' }
    if ($Publicar) {
        Write-Warning "A FULL e a lite serao publicas em $repo. Qualquer pessoa podera extrair o JavaScript do ASAR."
        if ((Read-Host "Digite PUBLICAR $tag para confirmar") -cne "PUBLICAR $tag") { throw 'Cancelado.' }
    }
    if ($Rascunho) {
        $notes = (Get-Content release/manifest.json -Encoding UTF8 -Raw | ConvertFrom-Json).notes
        Invoke-GitHubCli release create $tag @files --repo "github.com/$repo" --draft --title "Fude $tag" "--notes=$notes"
    }
    $id = Invoke-GitHubCli release view $tag --repo "github.com/$repo" --json databaseId --jq .databaseId
    if ($id -notmatch '^[0-9]+$') { throw 'ID de release invalido.' }
    $endpoint = "repos/$repo/releases/$id"
    $remote = Invoke-GitHubCli api --hostname github.com $endpoint | ConvertFrom-Json
    if (!$remote.draft -or $remote.prerelease -or $remote.tag_name -cne $tag -or $remote.assets.Count -ne $files.Count) {
        throw "Rascunho invalido ou incompleto para $tag."
    }
    foreach ($file in $files) {
        $local = Get-Item -LiteralPath $file
        $asset = @($remote.assets | Where-Object { $_.name -ceq $local.Name })
        $digest = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash
        if ($asset.Count -ne 1 -or $asset[0].state -ne 'uploaded' -or
            $asset[0].size -ne $local.Length -or $asset[0].digest -ne "sha256:$digest") {
            throw "Falha na conferencia de $file. Rascunho mantido."
        }
    }
    if ($Publicar) {
        $result = Invoke-GitHubCli api --hostname github.com $endpoint --method PATCH -F draft=false -f make_latest=true | ConvertFrom-Json
        if ($result.draft -or $result.tag_name -cne $tag) { throw "Confira a publicacao de $tag." }
        Write-Host $result.html_url
    } else {
        Write-Host "Rascunho $tag conferido. Nada publicado."
    }
} finally {
    $env:FUDE_EDITION = $originalEdition
    $env:FUDE_NOTES = $originalNotes
    Pop-Location
}
