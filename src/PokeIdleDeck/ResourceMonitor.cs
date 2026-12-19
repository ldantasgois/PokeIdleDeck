using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Web.WebView2.Core;

namespace PokeIdleDeck;

/// <summary>
/// CPU e RAM do deck, e o que cada conta pesa.
///
/// O total é de todos os processos do navegador embutido mais o próprio deck, pela lista SIMPLES de
/// processos (<c>GetProcessInfos</c>). A RAM é o "conjunto de trabalho privado", a mesma coluna "Memória"
/// do Gerenciador de Tarefas.
///
/// Por conta, os números vêm da própria página (o <c>Performance.getMetrics</c> das ferramentas de
/// desenvolvedor): a CPU é o tempo de trabalho da página, e a memória, a do JavaScript dela. Antes a conta
/// era achada pelos quadros de cada processo (<c>GetProcessExtendedInfosAsync</c> → <c>AssociatedFrameInfos</c>),
/// mas essa lista do WebView2 lê memória já liberada quando um processo some no meio da leitura — e com a
/// Rotom Sniper processos de extensão nascem e morrem a toda hora. Em 22/10/2026, às 00:19, isso derrubou o
/// deck com uma violação de acesso, que o .NET não deixa capturar. A lista simples não lê os quadros.
/// </summary>
sealed class ResourceMonitor
{
    /// <summary><c>AccountMb</c>: a memória JavaScript de cada conta; <c>Pages</c>: as métricas inteiras de cada página (null: não respondeu); <c>SharedCpu</c>: o resto (navegador, GPU, extensões, deck).</summary>
    public sealed record Sample(double[] AccountMb, double[] AccountCpu, AccountPane.PageMetrics?[] Pages, double SharedCpu, double TotalMb, double TotalCpu);

    readonly Dictionary<int, (TimeSpan cpu, long ticks)> _last = new();
    readonly Dictionary<int, (double task, long ticks)> _lastPage = new();

    public async Task<Sample> SampleAsync(CoreWebView2Environment env, IReadOnlyList<AccountPane> panes)
    {
        // O total: todos os processos (a lista simples) e o deck.
        double totalMb = 0, totalCpu = 0;
        var seen = new HashSet<int>();
        void Add(int pid)
        {
            if (!seen.Add(pid) || !Measure(pid, out double mb, out double cpu)) return;
            totalMb += mb;
            totalCpu += cpu;
        }
        foreach (var info in env.GetProcessInfos()) Add(info.ProcessId);
        Add(Environment.ProcessId);
        foreach (int pid in _last.Keys.Where(p => !seen.Contains(p)).ToList()) _last.Remove(pid);

        // Por conta: as métricas da página.
        var accountMb = new double[panes.Count];
        var accountCpu = new double[panes.Count];
        var pages = new AccountPane.PageMetrics?[panes.Count];
        for (int i = 0; i < panes.Count; i++)
        {
            if (await panes[i].PageMetricsAsync() is not { } m) { _lastPage.Remove(i); continue; }
            accountMb[i] = m.HeapMb;
            pages[i] = m;
            long now = Stopwatch.GetTimestamp();
            if (_lastPage.TryGetValue(i, out var prev))
            {
                double elapsed = (now - prev.ticks) / (double)Stopwatch.Frequency;
                if (elapsed > 0 && m.TaskSeconds >= prev.task)
                    accountCpu[i] = (m.TaskSeconds - prev.task) / (elapsed * Environment.ProcessorCount) * 100;
            }
            _lastPage[i] = (m.TaskSeconds, now);
        }
        return new Sample(accountMb, accountCpu, pages, Math.Max(0, totalCpu - accountCpu.Sum()), totalMb, totalCpu);
    }

    bool Measure(int pid, out double mb, out double cpuPercent)
    {
        mb = 0;
        cpuPercent = 0;
        try
        {
            using var p = Process.GetProcessById(pid);
            mb = PrivateWorkingSet(p) / (1024.0 * 1024.0);

            TimeSpan cpu = p.TotalProcessorTime;
            long now = Stopwatch.GetTimestamp();
            if (_last.TryGetValue(pid, out var prev))
            {
                double elapsed = (now - prev.ticks) / (double)Stopwatch.Frequency;
                if (elapsed > 0)
                    cpuPercent = (cpu - prev.cpu).TotalSeconds / (elapsed * Environment.ProcessorCount) * 100;
            }
            _last[pid] = (cpu, now);
            return true;
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            return false; // o processo terminou entre a lista e a medição
        }
    }

    static long PrivateWorkingSet(Process p)
    {
        var counters = new ProcessMemoryCountersEx2 { cb = (uint)Marshal.SizeOf<ProcessMemoryCountersEx2>() };
        if (GetProcessMemoryInfo(p.Handle, ref counters, counters.cb))
            return (long)counters.PrivateWorkingSetSize;
        return p.WorkingSet64;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessMemoryCountersEx2
    {
        public uint cb;
        public uint PageFaultCount;
        public UIntPtr PeakWorkingSetSize;
        public UIntPtr WorkingSetSize;
        public UIntPtr QuotaPeakPagedPoolUsage;
        public UIntPtr QuotaPagedPoolUsage;
        public UIntPtr QuotaPeakNonPagedPoolUsage;
        public UIntPtr QuotaNonPagedPoolUsage;
        public UIntPtr PagefileUsage;
        public UIntPtr PeakPagefileUsage;
        public UIntPtr PrivateUsage;
        public UIntPtr PrivateWorkingSetSize;
        public ulong SharedCommitUsage;
    }

    [DllImport("psapi.dll", SetLastError = true)]
    static extern bool GetProcessMemoryInfo(IntPtr process, ref ProcessMemoryCountersEx2 counters, uint size);
}
