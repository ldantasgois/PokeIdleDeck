using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PokeIdleDeck;

/// <summary>
/// A "Rotom Sniper - Assistente PokéIdle", a extensão OFICIAL do jogo para comprar no mercado de forma
/// automatizada (anúncio da equipe no Discord, 18/09/2026: 5 "slots" sem VIP, 15 com VIP).
///
/// Ao contrário do /hunt, ela usa as APIs de extensão (service worker, chrome.storage, mensagens entre a
/// página e o "Cockpit"), então vai instalada de verdade, pelo suporte a extensões do WebView2, no perfil
/// de cada conta: cada uma fica com as próprias regras, slots e armazenamento, como 4 Chromes separados.
/// Os arquivos vêm da cópia que o usuário instalou no Chrome; o deck copia a versão para a pasta dele
/// (o Chrome apaga a pasta antiga quando atualiza) e reinstala nas contas quando a versão muda.
/// O código dela nunca entra neste repositório.
/// </summary>
public sealed class SniperExtension
{
    public const string ExtensionId = "olccbpdjdkbfgondiiaicmlifhbcggmk";

    public required string Folder { get; init; }
    public required string Version { get; init; }

    /// <summary>A versão mais nova instalada no Chrome, copiada para a pasta do deck; null se não houver.</summary>
    public static SniperExtension? Prepare()
    {
        string? source = HuntExtension.FindInChrome(ExtensionId);
        if (source is null) return null;
        using var manifest = JsonDocument.Parse(File.ReadAllText(Path.Combine(source, "manifest.json")));
        string version = manifest.RootElement.TryGetProperty("version", out var v) ? v.GetString() ?? "0" : "0";

        string target = Path.Combine(AppSettings.DataDir, "extensoes", "rotom-sniper", version);
        if (!File.Exists(Path.Combine(target, "manifest.json")))
        {
            string temp = target + ".tmp";
            if (Directory.Exists(temp)) Directory.Delete(temp, recursive: true);
            CopyFolder(source, temp);
            if (Directory.Exists(target)) Directory.Delete(target, recursive: true);
            Directory.Move(temp, target);
        }
        return new SniperExtension { Folder = target, Version = version };
    }

    static void CopyFolder(string from, string to)
    {
        Directory.CreateDirectory(to);
        foreach (string file in Directory.EnumerateFiles(from))
            File.Copy(file, Path.Combine(to, Path.GetFileName(file)));
        foreach (string dir in Directory.EnumerateDirectories(from))
        {
            // _metadata: as assinaturas da Chrome Web Store; fora dela não servem para nada.
            if (Path.GetFileName(dir) == "_metadata") continue;
            CopyFolder(dir, Path.Combine(to, Path.GetFileName(dir)));
        }
    }

    /// <summary>
    /// Instala (ou atualiza) a extensão no perfil da conta. <paramref name="installedVersion"/> é a versão
    /// que o deck instalou da última vez nesse perfil. Devolve o id e a versão agora instalada.
    /// </summary>
    public async Task<(string Id, string Version)> InstallAsync(CoreWebView2Profile profile, string? installedVersion)
    {
        var current = (await profile.GetBrowserExtensionsAsync()).FirstOrDefault(x => x.Id == ExtensionId);
        if (current is not null && installedVersion == Version)
        {
            if (!current.IsEnabled) await current.EnableAsync(true);
            return (current.Id, Version);
        }
        if (current is not null) await current.RemoveAsync();
        var added = await profile.AddBrowserExtensionAsync(Folder);
        return (added.Id, Version);
    }

    /// <summary>
    /// Tira a extensão do perfil (desde 23/10/2026 ela fica só na conta escolhida — a principal). Remover apaga
    /// as regras e o histórico dela nesse perfil. Devolve se havia algo para tirar.
    /// </summary>
    public static async Task<bool> RemoveAsync(CoreWebView2Profile profile)
    {
        var current = (await profile.GetBrowserExtensionsAsync()).FirstOrDefault(x => x.Id == ExtensionId);
        if (current is null) return false;
        await current.RemoveAsync();
        return true;
    }
}

/// <summary>
/// O "Cockpit" da Rotom Sniper de uma conta (a tela das regras de compra), numa janela do deck no
/// MESMO perfil da conta — é o que liga a janela ao armazenamento e à página daquela conta. No Chrome,
/// o ícone da extensão abre essa mesma página numa janela própria.
/// </summary>
sealed class CockpitWindow : Form
{
    readonly WebView2 _web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(20, 20, 24) };
    readonly CoreWebView2Environment _env;
    readonly string _profile, _url;

    public CockpitWindow(CoreWebView2Environment env, string profileName, string extensionId, string accountName, Icon? icon)
    {
        _env = env;
        _profile = profileName;
        _url = $"chrome-extension://{extensionId}/cockpit.html";
        Text = $"Rotom Sniper · {accountName}";
        Icon = icon;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1160, 800);
        MinimumSize = new Size(600, 450);
        Controls.Add(_web);
    }

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        var options = _env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = _profile;
        try
        {
            await _web.EnsureCoreWebView2Async(_env, options);
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            MessageBox.Show(this, "Não deu para abrir o Cockpit da Rotom Sniper: " + ex.Message, Text,
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            Close();
            return;
        }
        _web.CoreWebView2.Settings.IsReputationCheckingRequired = false;
        _web.CoreWebView2.Navigate(_url);
    }

    public void BringUp()
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) _web.Dispose();
        base.Dispose(disposing);
    }
}
