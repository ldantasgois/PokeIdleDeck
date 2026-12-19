<#
.SYNOPSIS
  Reabre o PokeIdleDeck se ele CAIR (até a hora -Ate), e anota o porquê.

.DESCRIPTION
  A cada -IntervaloS segundos confere se o deck está aberto. Fechado por duas conferências seguidas,
  olha o fim do conexao.log: se a última linha é "deck fechado", foi um fechamento normal (pelo usuário,
  por uma instalação) e o vigia NÃO reabre. Senão foi uma queda: anota no vigia.log o erro que o Windows
  registrou para o PokeIdleDeck (Visualizador de Eventos, Aplicativo, ids 1000/1026) e reabre pelo atalho
  do menu Iniciar — o mesmo que o usuário usa. No máximo -MaxReaberturas vezes, para não ficar num ciclo.

  Não rodar de dentro de um app da Microsoft Store (o que ele abre morre com as atualizações dele); usar, por
  exemplo, o Agendador ou o Win32_Process.Create.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\vigia-deck.ps1 -Ate "2026-10-23 09:00"
#>
param(
    [Parameter(Mandatory)] [datetime]$Ate,
    [int]$IntervaloS = 60,
    [int]$MaxReaberturas = 5
)
$ErrorActionPreference = 'Continue'
$pasta = Join-Path $env:LOCALAPPDATA 'PokeIdleDeck'
$log = Join-Path $pasta 'vigia.log'
$diario = Join-Path $pasta 'conexao.log'
$atalho = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\PokeIdleDeck.lnk'

function Anotar([string]$texto) {
    [IO.File]::AppendAllText($log, ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $texto) + "`r`n", [Text.Encoding]::UTF8)
}
function UltimaLinhaDoDiario {
    try { (Get-Content $diario -Tail 1 -Encoding UTF8) } catch { '' }
}

Anotar "vigia ligado até $($Ate.ToString('yyyy-MM-dd HH:mm')) (confere a cada $IntervaloS s; reabre no máximo $MaxReaberturas vezes)"
$fora = 0
$reaberturas = 0
while ((Get-Date) -lt $Ate) {
    if (Get-Process PokeIdleDeck -ErrorAction SilentlyContinue) {
        $fora = 0
    } else {
        $fora++
        if ($fora -ge 2) {
            $ultima = UltimaLinhaDoDiario
            if ($ultima -match 'deck fechado\s*$') {
                if ($fora -eq 2) { Anotar 'deck fechado normalmente (última linha do diário: "deck fechado"): não reabre' }
            } elseif ($reaberturas -ge $MaxReaberturas) {
                if ($fora -eq 2) { Anotar "deck caiu de novo, mas já foram $reaberturas reaberturas: não reabre mais" }
            } else {
                Anotar "deck caiu (última linha do diário: $ultima)"
                $ev = Get-WinEvent -FilterHashtable @{ LogName = 'Application'; Id = 1000, 1026; StartTime = (Get-Date).AddMinutes(-15) } -ErrorAction SilentlyContinue |
                      Where-Object { $_.Message -match 'PokeIdleDeck' } | Select-Object -First 2
                foreach ($e in $ev) {
                    $linhas = ($e.Message -split "`r?`n" | Where-Object { $_.Trim() } | Select-Object -First 8) -join ' | '
                    Anotar "  Windows ($($e.TimeCreated.ToString('HH:mm:ss')), evento $($e.Id)): $linhas"
                }
                if (-not $ev) { Anotar '  o Windows não registrou erro do PokeIdleDeck (fechado de fora? falta de memória?)' }
                Start-Process $atalho
                $reaberturas++
                Anotar "  reaberto ($reaberturas/$MaxReaberturas)"
                $fora = 0
                Start-Sleep 120 # o deck sobe e as contas conectam
                continue
            }
        }
    }
    Start-Sleep $IntervaloS
}
Anotar "vigia desligado (fim do horário; $reaberturas reabertura(s))"
