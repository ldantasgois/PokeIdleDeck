using System.ComponentModel;
using System.Diagnostics;

namespace PokeIdleDeck;

/// <summary>
/// O vigia: reabre o deck se ele CAIR.
///
/// Ao abrir, o deck lança uma segunda cópia de si mesmo com <c>--vigia &lt;pid&gt;</c> — sem janela, antes da
/// trava de instância única (ver <see cref="Program"/>). Ela só espera o deck terminar:
/// · fechamento normal (o usuário, uma instalação, o desligamento do Windows): código de saída 0 ou "deck
///   fechado" no fim do conexao.log — o vigia termina junto;
/// · queda (código de saída diferente de 0, sem o "deck fechado"): anota no vigia.log o código (0xC0000005 =
///   acesso a memória protegida, como o travamento de 22/10) e reabre o deck, que lança um vigia novo.
/// No máximo <see cref="MaxReaberturas"/> reaberturas em <see cref="JanelaReaberturas"/>, para não virar um
/// ciclo. Desligar no ▾ do Bandeja vale na hora: o vigia confere a configuração antes de reabrir.
/// </summary>
static class Watchdog
{
    public const string Argumento = "--vigia";
    const int MaxReaberturas = 5;
    static readonly TimeSpan JanelaReaberturas = TimeSpan.FromHours(6);
    static string LogPath => Path.Combine(AppSettings.DataDir, "vigia.log");

    static void Anotar(string texto)
    {
        try
        {
            Directory.CreateDirectory(AppSettings.DataDir);
            File.AppendAllText(LogPath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {texto}{Environment.NewLine}");
        }
        catch (IOException) { /* diagnóstico: nunca atrapalha */ }
    }

    /// <summary>Lança o vigia deste deck (chamado ao abrir, com o vigia ligado).</summary>
    public static void Start()
    {
        try
        {
            Process.Start(new ProcessStartInfo(Environment.ProcessPath!, $"{Argumento} {Environment.ProcessId}")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                WorkingDirectory = AppContext.BaseDirectory,
            });
        }
        catch (Exception ex) when (ex is Win32Exception or InvalidOperationException)
        {
            ConnectionLog.Write("vigia: não deu para ligar: " + ex.Message);
        }
    }

    /// <summary>O processo vigia: espera o deck <paramref name="pid"/> terminar e reabre se ele caiu.</summary>
    public static void Run(int pid)
    {
        Process deck;
        DateTime inicio;
        try
        {
            deck = Process.GetProcessById(pid);
            _ = deck.Handle; // segura o processo: o código de saída só fica legível com a alça aberta antes
            inicio = deck.StartTime;
        }
        catch (Exception ex) when (ex is ArgumentException or InvalidOperationException or Win32Exception)
        {
            return; // o deck já não existe
        }
        deck.WaitForExit();
        int codigo;
        try { codigo = deck.ExitCode; } catch (InvalidOperationException) { codigo = -1; }

        Thread.Sleep(5000); // no desligamento do Windows, o vigia some antes de chegar aqui
        string ultima = UltimaLinha(ConnectionLog.FilePath);
        // "deck fechado" só vale se for DESTA sessão (o diário pode terminar assim desde outro dia).
        bool fechouNormal = ultima.TrimEnd().EndsWith("deck fechado", StringComparison.Ordinal)
            && ultima.Length >= 19 && DateTime.TryParse(ultima[..19], out var quando) && quando >= inicio.AddSeconds(-1);
        if (codigo == 0 || fechouNormal) return;
        if (!AppSettings.Load().Watchdog) { Anotar($"deck caiu (código 0x{codigo:X8}), mas o vigia está desligado: não reabre"); return; }
        int recentes = ReaberturasRecentes();
        if (recentes >= MaxReaberturas)
        {
            Anotar($"deck caiu (código 0x{codigo:X8}) de novo: já foram {recentes} reaberturas nas últimas {JanelaReaberturas.TotalHours:0} h, não reabre mais");
            return;
        }
        Anotar($"deck caiu (código 0x{codigo:X8}{Explicar(codigo)}); última linha do diário: {ultima}");
        try
        {
            Process.Start(new ProcessStartInfo(Environment.ProcessPath!) { UseShellExecute = true, WorkingDirectory = AppContext.BaseDirectory });
            Anotar($"reaberto ({recentes + 1}/{MaxReaberturas} em {JanelaReaberturas.TotalHours:0} h)");
            ConnectionLog.Write($"vigia: o deck caiu (código 0x{codigo:X8}) e foi reaberto");
        }
        catch (Exception ex) when (ex is Win32Exception or InvalidOperationException)
        {
            Anotar("não deu para reabrir: " + ex.Message);
        }
    }

    static string Explicar(int codigo) => unchecked((uint)codigo) switch
    {
        0xC0000005 => ": acesso a memória protegida",
        0xE0434352 => ": erro do .NET sem tratamento",
        0xC0000409 => ": falha rápida (estouro de pilha ou erro grave)",
        0xC000001D => ": instrução inválida",
        _ => "",
    };


    static int ReaberturasRecentes()
    {
        try
        {
            if (!File.Exists(LogPath)) return 0;
            var desde = DateTime.Now - JanelaReaberturas;
            return File.ReadLines(LogPath)
                .Where(l => l.Contains("  reaberto (", StringComparison.Ordinal))
                .Count(l => l.Length >= 19 && DateTime.TryParse(l[..19], out var quando) && quando >= desde);
        }
        catch (IOException) { return 0; }
    }

    static string UltimaLinha(string arquivo)
    {
        try { return File.Exists(arquivo) ? File.ReadLines(arquivo).LastOrDefault() ?? "" : ""; }
        catch (IOException) { return ""; }
    }
}
