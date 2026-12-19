<#
.SYNOPSIS
  Compila o deck com o .NET embutido e gera o instalador em instalador\saida.

.DESCRIPTION
  Precisa do .NET 8 SDK e do Inno Setup 6 (https://jrsoftware.org/isinfo.php). Não mexe no deck instalado em dist\.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\gerar-instalador.ps1
#>
$ErrorActionPreference = 'Stop'
$raiz = Split-Path $PSScriptRoot
$projeto = Join-Path $raiz 'src\PokeIdleDeck\PokeIdleDeck.csproj'
$versao = ([xml](Get-Content $projeto -Raw)).SelectSingleNode('//Version').InnerText
$saida = Join-Path $raiz 'instalador\saida'
$app = Join-Path $saida 'app'

$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe") |
    Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 não encontrado.' }

dotnet publish $projeto -c Release -o $app -p:SelfContained=true -p:EnableCompressionInSingleFile=true
if ($LASTEXITCODE -ne 0) { throw 'A compilação falhou.' }
& $iscc /Qp "/DVersao=$versao" "/DOrigem=$app" "/O$saida" (Join-Path $raiz 'instalador\PokeIdleDeck.iss')
if ($LASTEXITCODE -ne 0) { throw 'O instalador falhou.' }

$exe = Join-Path $saida "PokeIdleDeck-$versao-instalador.exe"
'{0}  {1:N1} MB' -f $exe, ((Get-Item $exe).Length / 1MB)
'SHA-256: ' + (Get-FileHash $exe -Algorithm SHA256).Hash
