using System.Text;
using System.Text.Json;

namespace PokeIdleDeck;

/// <summary>
/// A extensão "/hunt for PokeIdle", lida da cópia que o usuário instalou no Chrome.
///
/// Ela é só content scripts no mundo MAIN em <c>document_start</c>, sem nenhuma API <c>chrome.*</c>.
/// Então, em vez do suporte a extensões do WebView2, os mesmos arquivos são injetados com
/// <c>AddScriptToExecuteOnDocumentCreatedAsync</c>, que roda no mesmo mundo e no mesmo momento.
/// Os arquivos são lidos a cada abertura do deck, então uma atualização da extensão no Chrome
/// passa a valer aqui sem copiar nada, e o código dela nunca entra neste repositório.
/// </summary>
public sealed class HuntExtension
{
    public const string ExtensionId = "mhnplloljgchpfpcpbhmcokmnefodjnh";
    const string GameOrigin = "https://pokeidle.io";

    public required string Folder { get; init; }
    public required string Version { get; init; }

    /// <summary>Script único, pronto para <c>AddScriptToExecuteOnDocumentCreatedAsync</c>.</summary>
    public required string Script { get; init; }

    public static HuntExtension Load(string? customFolder)
    {
        string folder = string.IsNullOrWhiteSpace(customFolder)
            ? FindInChrome(ExtensionId) ?? throw new HuntNotFoundException(
                "A extensão /hunt não foi encontrada no Chrome. Instale-a pela Chrome Web Store " +
                "ou escolha a pasta dela manualmente.")
            : customFolder;

        string manifestPath = Path.Combine(folder, "manifest.json");
        if (!File.Exists(manifestPath))
            throw new HuntNotFoundException($"Não há manifest.json em \"{folder}\".");

        using var manifest = JsonDocument.Parse(File.ReadAllText(manifestPath));
        var root = manifest.RootElement;
        string version = root.TryGetProperty("version", out var v) ? v.GetString() ?? "?" : "?";

        var css = new StringBuilder();
        var js = new StringBuilder();
        js.Append("/* /hunt for PokeIdle ").Append(version).Append(", injetado pelo PokeIdleDeck */\n");

        if (root.TryGetProperty("content_scripts", out var scripts))
        {
            foreach (var entry in scripts.EnumerateArray())
            {
                foreach (string file in Strings(entry, "css"))
                    css.Append(ReadExtensionFile(folder, file)).Append('\n');

                foreach (string file in Strings(entry, "js"))
                {
                    // Mesmo filtro do manifest (https://pokeidle.io/*, só o quadro principal). Cada
                    // arquivo fica no próprio try: um erro num deles não impede os outros, como no Chrome.
                    js.Append("if (location.origin === '").Append(GameOrigin)
                      .Append("' && window.top === window) { try {\n")
                      .Append(ReadExtensionFile(folder, file))
                      .Append("\n} catch (err) { console.error('[PokeIdleDeck] /hunt ")
                      .Append(file).Append("', err); } }\n");
                }
            }
        }

        if (css.Length > 0)
        {
            // Em document_start ainda pode não haver <head>; o <html> já existe.
            js.Append("if (location.origin === '").Append(GameOrigin).Append("' && window.top === window) {\n")
              .Append("  const css = ").Append(JsonSerializer.Serialize(css.ToString())).Append(";\n")
              .Append("  const add = () => { const s = document.createElement('style'); s.dataset.pokeidledeck = 'hunt';")
              .Append(" s.textContent = css; (document.head || document.documentElement).appendChild(s); };\n")
              .Append("  if (document.documentElement) add(); else document.addEventListener('DOMContentLoaded', add, { once: true });\n")
              .Append("}\n");
        }

        return new HuntExtension { Folder = folder, Version = version, Script = js.ToString() };
    }

    /// <summary>A pasta da versão mais nova de uma extensão entre todos os perfis do Chrome.</summary>
    internal static string? FindInChrome(string extensionId)
    {
        string userData = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Google", "Chrome", "User Data");
        if (!Directory.Exists(userData)) return null;

        return Directory.EnumerateDirectories(userData)
            .Select(profile => Path.Combine(profile, "Extensions", extensionId))
            .Where(Directory.Exists)
            .SelectMany(Directory.EnumerateDirectories)
            .Where(dir => File.Exists(Path.Combine(dir, "manifest.json")))
            .Select(dir => (dir, version: ParseVersion(Path.GetFileName(dir))))
            .OrderByDescending(x => x.version)
            .Select(x => x.dir)
            .FirstOrDefault();
    }

    /// <summary>"1.0.3_0" → 1.0.3.0</summary>
    static Version ParseVersion(string folderName)
    {
        string[] parts = folderName.Split('_');
        string text = parts[0] + (parts.Length > 1 ? "." + parts[1] : "");
        return System.Version.TryParse(text, out var ver) ? ver : new Version(0, 0);
    }

    static IEnumerable<string> Strings(JsonElement entry, string property) =>
        entry.TryGetProperty(property, out var arr) && arr.ValueKind == JsonValueKind.Array
            ? arr.EnumerateArray().Select(e => e.GetString()).OfType<string>()
            : Enumerable.Empty<string>();

    static string ReadExtensionFile(string folder, string relative)
    {
        string full = Path.GetFullPath(Path.Combine(folder, relative));
        // O manifest não escolhe arquivos fora da pasta da extensão.
        if (!full.StartsWith(Path.GetFullPath(folder), StringComparison.OrdinalIgnoreCase))
            throw new HuntNotFoundException($"Caminho inválido no manifest: {relative}");
        return File.ReadAllText(full);
    }
}

public sealed class HuntNotFoundException(string message) : Exception(message);
