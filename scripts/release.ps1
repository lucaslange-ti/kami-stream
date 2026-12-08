# Publica uma versao do Kami Stream no GitHub:
#   1. faz commit do que estiver pendente e envia para o GitHub (git push)
#   2. cria a Release vX.Y.Z (versao do package.json) e anexa o instalador,
#      o .blockmap e o latest.yml - e assim que o app instalado se atualiza sozinho.
#
# Uso (na pasta do projeto, depois de "npm run dist"):
#   powershell -ExecutionPolicy Bypass -File scripts\release.ps1 [-MessageFile arquivo.txt]
#
# O token vem do login do GitHub que o proprio Git guarda (Gerenciador de Credenciais).

param([string]$MessageFile = '')

$ErrorActionPreference = 'Stop'
$repo = 'lucaslange-ti/kami-stream'
Set-Location (Split-Path $PSScriptRoot -Parent)

$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$tag = "v$version"
$files = @("dist\KamiStream-Setup-$version.exe", "dist\KamiStream-Setup-$version.exe.blockmap", 'dist\latest.yml')
foreach ($f in $files) { if (-not (Test-Path $f)) { throw "Falta $f - rode 'npm run dist' primeiro." } }
$latest = Get-Content dist\latest.yml -Raw
if ($latest -notmatch "version: $([regex]::Escape($version))") { throw "dist\latest.yml nao e da versao $version - rode 'npm run dist' de novo." }

# ---------- git ----------
if (-not (git config user.name)) { git config user.name 'Lucas Lange' }
if (-not (git config user.email)) { git config user.email 'lucaslange-ti@users.noreply.github.com' }
if (-not (git remote)) { git remote add origin "https://github.com/$repo.git" }

git add -A
git diff --cached --quiet
if ($LASTEXITCODE -ne 0) {
  if ($MessageFile) { git commit -q -F $MessageFile } else { git commit -q -m "Kami Stream $version" }
  if ($LASTEXITCODE -ne 0) { throw 'git commit falhou' }
}
git push -u origin main
if ($LASTEXITCODE -ne 0) { throw 'git push falhou' }

# ---------- token do GitHub (o mesmo login usado no push) ----------
# Escreve direto no stdin do git: o pipe do PowerShell pode prefixar um BOM e o git recusa a entrada.
$psi = New-Object System.Diagnostics.ProcessStartInfo 'git', 'credential fill'
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$proc = [System.Diagnostics.Process]::Start($psi)
$bytes = [System.Text.Encoding]::ASCII.GetBytes("protocol=https`nhost=github.com`n`n")
$proc.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
$proc.StandardInput.BaseStream.Close()
$cred = $proc.StandardOutput.ReadToEnd() -split "`r?`n"
$proc.WaitForExit()
$token = ($cred | Where-Object { $_ -like 'password=*' }) -replace '^password=', ''
if (-not $token) { throw 'Nao achei o login do GitHub no Git.' }
$headers = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'kami-stream-release' }

# ---------- release ----------
$release = $null
try { $release = Invoke-RestMethod -Headers $headers "https://api.github.com/repos/$repo/releases/tags/$tag" } catch { }
if (-not $release) {
  $body = @{ tag_name = $tag; target_commitish = 'main'; name = "Kami Stream $version"; draft = $false; prerelease = $false } | ConvertTo-Json
  $release = Invoke-RestMethod -Method Post -Headers $headers -ContentType 'application/json' -Body $body "https://api.github.com/repos/$repo/releases"
  Write-Host "Release $tag criada."
} else { Write-Host "Release $tag ja existia - atualizando os arquivos." }

foreach ($f in $files) {
  $name = Split-Path $f -Leaf
  $old = $release.assets | Where-Object { $_.name -eq $name }
  if ($old) { Invoke-RestMethod -Method Delete -Headers $headers $old.url | Out-Null }
  Write-Host "Enviando $name ..."
  $url = "https://uploads.github.com/repos/$repo/releases/$($release.id)/assets?name=$([uri]::EscapeDataString($name))"
  Invoke-RestMethod -Method Post -Headers $headers -ContentType 'application/octet-stream' -InFile $f $url | Out-Null
}
Write-Host "Pronto: $($release.html_url)"
