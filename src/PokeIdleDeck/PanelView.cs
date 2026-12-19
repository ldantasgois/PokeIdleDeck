using System.Reflection;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PokeIdleDeck;

/// <summary>
/// O Painel: a página <c>Panel.html</c> (embutida no .exe) num WebView2 próprio. As colunas, os
/// interruptores, os dropdowns e as listas são HTML; os dados chegam das contas e as ações voltam por
/// mensagem (ver <see cref="MainForm"/>). A página é servida de uma pasta local num endereço fixo
/// (https://painel.deck/), para lembrar quais seções ficaram abertas.
/// </summary>
sealed class PanelView : Panel
{
    const string PanelHost = "painel.deck";

    readonly WebView2 _web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(20, 21, 26) };
    readonly Queue<string> _pending = new();
    bool _ready;

    /// <summary>Mensagem da página (ações, configurações, pedidos).</summary>
    public event EventHandler<JsonElement>? Message;

    /// <summary>A página terminou de carregar e pede o estado inicial.</summary>
    public event EventHandler? Ready;

    public PanelView()
    {
        BackColor = Color.FromArgb(20, 21, 26);
        Controls.Add(_web);
    }

    public async Task InitializeAsync(CoreWebView2Environment env)
    {
        string folder = Path.Combine(AppSettings.DataDir, "painel");
        Directory.CreateDirectory(folder);
        using (var res = Assembly.GetExecutingAssembly().GetManifestResourceStream("PokeIdleDeck.Panel.html")
                         ?? throw new InvalidOperationException("Panel.html não está embutido no executável"))
        using (var file = File.Create(Path.Combine(folder, "Panel.html")))
            await res.CopyToAsync(file);

        var options = env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = "painel";
        await _web.EnsureCoreWebView2Async(env, options);
        var core = _web.CoreWebView2;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsReputationCheckingRequired = false;
        core.SetVirtualHostNameToFolderMapping(PanelHost, folder, CoreWebView2HostResourceAccessKind.Deny);
        core.WebMessageReceived += (_, e) =>
        {
            if (!e.Source.StartsWith($"https://{PanelHost}/", StringComparison.OrdinalIgnoreCase)) return;
            JsonElement msg;
            try { msg = JsonDocument.Parse(e.WebMessageAsJson).RootElement.Clone(); }
            catch (JsonException) { return; }
            if (msg.TryGetProperty("t", out var t) && t.GetString() == "pronto")
            {
                _ready = true;
                Ready?.Invoke(this, EventArgs.Empty);
                while (_pending.Count > 0) core.PostWebMessageAsJson(_pending.Dequeue());
                return;
            }
            Message?.Invoke(this, msg);
        };
        // Recarregou (F5 na página do Painel): espera o "pronto" de novo.
        core.NavigationStarting += (_, _) => _ready = false;
        core.Navigate($"https://{PanelHost}/Panel.html");
    }

    bool _perfEnabled;
    /// <summary>
    /// O que a página do Painel pesa agora (as ferramentas de desenvolvedor: <c>Performance.getMetrics</c>): a
    /// memória do JavaScript em MB, quantos elementos ela tem e quantos documentos (a ficha oficial abre um).
    /// <c>null</c> se não respondeu.
    /// </summary>
    public async Task<(double HeapMb, int Nodes, int Documents)?> MetricsAsync()
    {
        if (_web.CoreWebView2 is not { } core) return null;
        try
        {
            if (!_perfEnabled) { await core.CallDevToolsProtocolMethodAsync("Performance.enable", "{}"); _perfEnabled = true; }
            using var doc = JsonDocument.Parse(await core.CallDevToolsProtocolMethodAsync("Performance.getMetrics", "{}"));
            double heap = 0, nodes = 0, docs = 0;
            foreach (var m in doc.RootElement.GetProperty("metrics").EnumerateArray())
            {
                switch (m.GetProperty("name").GetString())
                {
                    case "JSHeapUsedSize": heap = m.GetProperty("value").GetDouble() / (1024 * 1024); break;
                    case "Nodes": nodes = m.GetProperty("value").GetDouble(); break;
                    case "Documents": docs = m.GetProperty("value").GetDouble(); break;
                }
            }
            return (heap, (int)nodes, (int)docs);
        }
        catch (Exception ex) when (ex is System.Runtime.InteropServices.COMException or InvalidOperationException or JsonException or KeyNotFoundException)
        {
            _perfEnabled = false;
            return null;
        }
    }

    /// <summary>Manda uma mensagem para a página (guarda até ela ficar pronta).</summary>
    public void Post(object message)
    {
        string json = JsonSerializer.Serialize(message);
        if (_ready && _web.CoreWebView2 is { } core) core.PostWebMessageAsJson(json);
        else if (_pending.Count < 200) _pending.Enqueue(json);
    }

    /// <summary>
    /// Mensagem na coluna da conta. <paramref name="arrivalSlug"/>: a hunt para onde a conta foi mandada;
    /// quando ela chega lá, a página troca a mensagem por "chegou".
    /// </summary>
    public void SetMessage(int index, string text, bool error = false, string? arrivalSlug = null, string? arrivalName = null) =>
        Post(new { t = "msg", i = index, texto = text, erro = error, alvo = arrivalSlug, alvoNome = arrivalName });

    protected override void Dispose(bool disposing)
    {
        if (disposing) _web.Dispose();
        base.Dispose(disposing);
    }
}
