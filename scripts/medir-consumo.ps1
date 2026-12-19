<#
.SYNOPSIS
  Mede RAM e CPU médios do PokeIdleDeck, do Chrome ou do IdleDeck, para comparar.

.DESCRIPTION
  Soma o processo principal e todos os processos filhos (renderers, GPU, rede...).
  A RAM é o "conjunto de trabalho privado", a mesma coluna "Memória" do Gerenciador de Tarefas.
  A CPU é a porcentagem do processador inteiro (todos os núcleos = 100%).

.EXAMPLE
  .\medir-consumo.ps1                       # mede o PokeIdleDeck por 60 s
  .\medir-consumo.ps1 -Alvo chrome          # mede o Chrome
  .\medir-consumo.ps1 -Alvo IdleDeck -Segundos 120
#>
param(
    [string]$Alvo = 'PokeIdleDeck',
    [int]$Segundos = 60,
    [int]$Intervalo = 2,
    # Mede só esta instância (e os filhos), quando há mais de uma aberta.
    [int]$ProcessId = 0
)

function Get-Arvore([string]$nome) {
    $todos = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name
    $raizes = if ($ProcessId) { @($ProcessId) } else { $todos | Where-Object { $_.Name -eq "$nome.exe" } | ForEach-Object ProcessId }
    $ids = [System.Collections.Generic.HashSet[int]]::new()
    $fila = [System.Collections.Generic.Queue[int]]::new()
    foreach ($r in $raizes) { [void]$ids.Add($r); $fila.Enqueue($r) }
    while ($fila.Count) {
        $pai = $fila.Dequeue()
        foreach ($f in $todos | Where-Object { $_.ParentProcessId -eq $pai }) {
            if ($ids.Add([int]$f.ProcessId)) { $fila.Enqueue([int]$f.ProcessId) }
        }
    }
    $ids
}

function Get-RamPrivadaMB([int[]]$ids) {
    # "Working Set - Private" por PID, via contadores de desempenho (independe do idioma pelo WMI).
    $total = 0
    $perf = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Property IDProcess, WorkingSetPrivate
    foreach ($p in $perf) { if ($ids -contains [int]$p.IDProcess) { $total += [double]$p.WorkingSetPrivate } }
    $total / 1MB
}

function Get-CpuTotal([int[]]$ids) {
    $t = [TimeSpan]::Zero
    foreach ($id in $ids) {
        try { $t += (Get-Process -Id $id -ErrorAction Stop).TotalProcessorTime } catch { }
    }
    $t
}

$ids = Get-Arvore $Alvo
if (-not $ids.Count) { Write-Error "Nenhum processo '$Alvo.exe' rodando."; exit 1 }

Write-Host "Medindo '$Alvo' ($($ids.Count) processos) por $Segundos s..."
$nucleos = [Environment]::ProcessorCount
$amostrasRam = @(); $amostrasCpu = @()
$cpuAnterior = Get-CpuTotal $ids
$relogio = [Diagnostics.Stopwatch]::StartNew(); $tAnterior = 0

while ($relogio.Elapsed.TotalSeconds -lt $Segundos) {
    Start-Sleep -Seconds $Intervalo
    $ids = Get-Arvore $Alvo
    $agora = $relogio.Elapsed.TotalSeconds
    $cpu = Get-CpuTotal $ids
    $pct = [Math]::Max(0, ($cpu - $cpuAnterior).TotalSeconds / (($agora - $tAnterior) * $nucleos) * 100)
    $ram = Get-RamPrivadaMB $ids
    $amostrasRam += $ram; $amostrasCpu += $pct
    $cpuAnterior = $cpu; $tAnterior = $agora
    Write-Host ("  {0,5:0}s  RAM {1,7:0} MB  CPU {2,5:0.0}%" -f $agora, $ram, $pct)
}

$m = $amostrasRam | Measure-Object -Average -Maximum
$c = $amostrasCpu | Measure-Object -Average -Maximum
Write-Host ""
Write-Host ("{0}: RAM média {1:0} MB (pico {2:0}) · CPU média {3:0.0}% (pico {4:0.0})" -f $Alvo, $m.Average, $m.Maximum, $c.Average, $c.Maximum)
