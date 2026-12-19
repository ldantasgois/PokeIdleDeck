namespace PokeIdleDeck;

/// <summary>
/// "Abrir o deck junto com o Windows": um atalho para o .exe na pasta Inicializar do usuário
/// (%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup). É o que o Windows abre ao entrar na conta,
/// pelo Explorer — sem tarefa agendada e sem mexer no registro. Tirar o atalho desliga.
/// </summary>
static class StartupShortcut
{
    static string ShortcutPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.Startup), "PokeIdleDeck.lnk");

    public static bool Exists => File.Exists(ShortcutPath);

    public static void Create()
    {
        // O WScript.Shell (do próprio Windows) grava o .lnk; evita escrever o formato binário à mão.
        var shellType = Type.GetTypeFromProgID("WScript.Shell")
            ?? throw new InvalidOperationException("WScript.Shell não está disponível neste Windows");
        dynamic shell = Activator.CreateInstance(shellType)!;
        try
        {
            dynamic link = shell.CreateShortcut(ShortcutPath);
            link.TargetPath = Application.ExecutablePath;
            link.WorkingDirectory = Path.GetDirectoryName(Application.ExecutablePath);
            link.Description = "PokeIdleDeck: as 4 contas do PokeIdle";
            link.IconLocation = Application.ExecutablePath + ",0";
            link.Save();
        }
        finally
        {
            System.Runtime.InteropServices.Marshal.FinalReleaseComObject(shell);
        }
    }

    public static void Remove()
    {
        if (File.Exists(ShortcutPath)) File.Delete(ShortcutPath);
    }
}
