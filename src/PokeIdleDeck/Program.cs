namespace PokeIdleDeck;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        // O vigia (ver Watchdog): uma cópia sem janela que espera o deck terminar e o reabre se ele cair. Entra
        // antes da trava de instância única, que é do deck, não dele.
        if (args.Length == 2 && args[0] == Watchdog.Argumento && int.TryParse(args[1], out int pid))
        {
            Watchdog.Run(pid);
            return;
        }

        // Uma instância só: a pasta de dados do WebView2 não pode ser aberta por dois processos
        // com opções diferentes, e duas cópias do deck derrubariam as sessões uma da outra.
        string trava = "PokeIdleDeck." + Convert.ToHexString(
            System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(AppSettings.DataDir.ToUpperInvariant())))[..16];
        using var mutex = new Mutex(true, trava, out bool primeira);
        if (!primeira)
        {
            MessageBox.Show("O PokeIdleDeck já está aberto.", "PokeIdleDeck",
                MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }

        // Um erro fatal que o .NET ainda consiga ver vai para o diário antes de o deck cair (a violação de acesso
        // de 22/10 não passa por aqui: o processo morre na hora — o vigia anota o código de saída).
        AppDomain.CurrentDomain.UnhandledException += (_, e) => ConnectionLog.Write("erro fatal: " + e.ExceptionObject);
        Application.ThreadException += (_, e) => ConnectionLog.Write("erro na tela: " + e.Exception);

        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm());
    }
}
