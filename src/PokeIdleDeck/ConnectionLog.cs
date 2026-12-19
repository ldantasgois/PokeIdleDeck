namespace PokeIdleDeck;

/// <summary>
/// Diário da conexão de cada conta em %LOCALAPPDATA%\PokeIdleDeck\conexao.log: quedas, voltas,
/// minimizar/restaurar e atrasos nos relatórios da página (sinal de estrangulamento).
/// </summary>
static class ConnectionLog
{
    const long MaxBytes = 2 * 1024 * 1024;
    static readonly object Gate = new();

    public static string FilePath { get; } = Path.Combine(AppSettings.DataDir, "conexao.log");

    public static void Write(string message)
    {
        lock (Gate)
        {
            try
            {
                Directory.CreateDirectory(AppSettings.DataDir);
                var info = new FileInfo(FilePath);
                if (info.Exists && info.Length > MaxBytes)
                    File.Move(FilePath, FilePath + ".1", overwrite: true);
                File.AppendAllText(FilePath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss}  {message}{Environment.NewLine}");
            }
            catch (IOException)
            {
                // Diário é diagnóstico: nunca derruba o deck.
            }
        }
    }
}
