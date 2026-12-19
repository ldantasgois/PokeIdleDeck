<#
.SYNOPSIS
  Mede a RAM e a CPU do PokeIdleDeck por muitas horas, para achar memória acumulando (vazamento).

.DESCRIPTION
  A cada -IntervaloMin minutos, grava uma linha com o total do deck (o processo dele e todos os
  processos do navegador embutido: as contas, o Painel, as extensões) e, num segundo arquivo, uma
  linha por processo, para mostrar QUEM cresceu. Só observa os processos de fora, como o Gerenciador
  de Tarefas; não mexe no deck.

  Feito para aguentar queda de energia:
  - cada linha vai para o disco na hora (uma queda perde no máximo a medição em curso);
  - rodar de novo continua no MESMO arquivo do dia em que a medição começou (-Saida), e a coluna
    "boot" (quando o Windows ligou) mostra se houve reinício no meio;
  - com o deck fechado, anota "deck fechado" e espera ele voltar.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\medir-noite.ps1
  powershell -ExecutionPolicy Bypass -File scripts\medir-noite.ps1 -Horas 20 -IntervaloMin 5
#>
param(
    [double]$Horas = 20,
    [double]$IntervaloMin = 5,
    [string]$Saida = (Join-Path $env:LOCALAPPDATA "PokeIdleDeck\medicao-$(Get-Date -Format 'yyyy-MM-dd').csv")
)
$ErrorActionPreference = 'Continue'
$detalhe = [IO.Path]::ChangeExtension($Saida, $null).TrimEnd('.') + '-processos.csv'
$pastaWebView = Join-Path $env:LOCALAPPDATA 'PokeIdleDeck\WebView2'
$nucleos = [Environment]::ProcessorCount
$boot = (Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToString('yyyy-MM-dd HH:mm:ss')
$cultura = [Globalization.CultureInfo]::InvariantCulture

function Gravar([string]$arquivo, [string]$cabecalho, [string]$linha) {
    if (-not (Test-Path $arquivo)) { [IO.File]::AppendAllText($arquivo, $cabecalho + "`r`n", [Text.Encoding]::UTF8) }
    [IO.File]::AppendAllText($arquivo, $linha + "`r`n", [Text.Encoding]::UTF8)
}
$cabResumo = 'quando;boot;estado;processos;ram_ws_mb;ram_privada_mb;cpu_pct;deck_mb;navegador_mb;gpu_mb;paginas_mb;maior_pagina_mb;maior_pagina_pid;outros_mb'
$cabDetalhe = 'quando;pid;tipo;ws_mb;privada_mb;cpu_pct'

function Tipo($cmd) {
    if ($cmd -match '--type=renderer') { if ($cmd -match '--extension-process') { 'extensao' } else { 'pagina' } }
    elseif ($cmd -match '--type=gpu-process') { 'gpu' }
    elseif ($cmd -match '--type=utility') { 'utilitario' }
    elseif ($cmd -match '--type=crashpad') { 'crashpad' }
    elseif ($cmd -match '--type=') { 'outro' }
    else { 'navegador' }
}

# O aviso de fim: notificação do Windows e uma janela que fica na tela até o OK.
function Avisar-Fim([string]$arquivo) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $icone = New-Object System.Windows.Forms.NotifyIcon
    $icone.Icon = [System.Drawing.SystemIcons]::Information
    $icone.Visible = $true
    $icone.ShowBalloonTip(15000, 'PokeIdleDeck: medição terminada', 'A medição de RAM e CPU acabou.', 'Info')
    [System.Windows.Forms.MessageBox]::Show("A medição de RAM e CPU do PokeIdleDeck terminou.`n`nArquivo: $arquivo",
        'PokeIdleDeck: medição terminada', 'OK', 'Information', 'Button1', 'ServiceNotification') | Out-Null
    $icone.Dispose()
}

$fim = (Get-Date).AddHours($Horas)
Write-Host "Medindo até $($fim.ToString('dd/MM HH:mm')), a cada $IntervaloMin min. Resumo: $Saida"
Gravar $Saida $cabResumo ("{0};{1};inicio da medicao;;;;;;;;;;;" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $boot)

while ((Get-Date) -lt $fim) {
    $agora = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    # O deck, e não o vigia (outra cópia do PokeIdleDeck.exe, com --vigia na linha de comando, desde 23/10/2026).
    $idVigias = @(Get-CimInstance Win32_Process -Filter "Name='PokeIdleDeck.exe'" | Where-Object { $_.CommandLine -match '--vigia' } | ForEach-Object ProcessId)
    $deck = Get-Process PokeIdleDeck -ErrorAction SilentlyContinue | Where-Object { $idVigias -notcontains $_.Id } | Select-Object -First 1
    if (-not $deck) {
        Gravar $Saida $cabResumo "$agora;$boot;deck fechado;;;;;;;;;;;"
        Start-Sleep -Seconds ([int]($IntervaloMin * 60))
        continue
    }
    # Os processos do navegador embutido do deck: os que usam a pasta de dados dele.
    $web = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains($pastaWebView) }
    $itens = @([pscustomobject]@{ Pid = $deck.Id; Tipo = 'deck' }) +
        @($web | ForEach-Object { [pscustomobject]@{ Pid = [int]$_.ProcessId; Tipo = (Tipo $_.CommandLine) } })

    # CPU: o tempo de processador gasto em 3 s, dividido pelos núcleos.
    $antes = @{}
    foreach ($i in $itens) { $p = Get-Process -Id $i.Pid -ErrorAction SilentlyContinue; if ($p) { $antes[$i.Pid] = $p.TotalProcessorTime.TotalMilliseconds } }
    Start-Sleep -Seconds 3
    $linhas = foreach ($i in $itens) {
        $p = Get-Process -Id $i.Pid -ErrorAction SilentlyContinue
        if (-not $p -or -not $antes.ContainsKey($i.Pid)) { continue }
        $cpu = ($p.TotalProcessorTime.TotalMilliseconds - $antes[$i.Pid]) / 3000 / $nucleos * 100
        [pscustomobject]@{ Pid = $i.Pid; Tipo = $i.Tipo; Ws = $p.WorkingSet64 / 1MB; Priv = $p.PrivateMemorySize64 / 1MB; Cpu = $cpu }
    }
    foreach ($l in $linhas) {
        Gravar $detalhe $cabDetalhe ([string]::Format($cultura, '{0};{1};{2};{3:0};{4:0};{5:0.00}', $agora, $l.Pid, $l.Tipo, $l.Ws, $l.Priv, $l.Cpu))
    }
    $soma = { param($tipos) ($linhas | Where-Object { $tipos -contains $_.Tipo } | Measure-Object Ws -Sum).Sum }
    $paginas = $linhas | Where-Object { $_.Tipo -in 'pagina', 'extensao' }
    $maior = $paginas | Sort-Object Ws -Descending | Select-Object -First 1
    Gravar $Saida $cabResumo ([string]::Format($cultura, '{0};{1};ok;{2};{3:0};{4:0};{5:0.0};{6:0};{7:0};{8:0};{9:0};{10:0};{11};{12:0}',
        $agora, $boot, @($linhas).Count,
        ($linhas | Measure-Object Ws -Sum).Sum, ($linhas | Measure-Object Priv -Sum).Sum, ($linhas | Measure-Object Cpu -Sum).Sum,
        (& $soma @('deck')), (& $soma @('navegador')), (& $soma @('gpu')), ($paginas | Measure-Object Ws -Sum).Sum,
        $maior.Ws, $maior.Pid, (& $soma @('utilitario', 'crashpad', 'outro'))))
    Start-Sleep -Seconds ([int]($IntervaloMin * 60) - 3)
}
Gravar $Saida $cabResumo ("{0};{1};fim da medicao;;;;;;;;;;;" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $boot)
Write-Host 'Medição terminada.'
Avisar-Fim $Saida
