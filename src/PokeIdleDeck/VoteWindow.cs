using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PokeIdleDeck;

/// <summary>
/// A página de votação do TopIdle numa janela do próprio deck, em vez do navegador padrão.
///
/// O voto é sempre do usuário: esta janela só abre a página. Nada é clicado, preenchido nem confirmado
/// por código. O perfil "votacao" é um só (o TopIdle conta um voto por pessoa) e guarda o login entre
/// os votos; a opção anônima abre um perfil InPrivate, que esquece tudo ao fechar.
/// </summary>
sealed class VoteWindow : Form
{
    public const string Host = "topidle.com";
    public const string GamePage = "https://topidle.com/jogo/pokeidle-io-5f9969";

    readonly WebView2 _web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(20, 20, 24) };
    readonly CoreWebView2Environment _env;
    readonly bool _anonymous;
    string _pendingUrl;

    public bool Anonymous => _anonymous;

    public VoteWindow(CoreWebView2Environment env, string url, bool anonymous, Icon? icon)
    {
        _env = env;
        _anonymous = anonymous;
        _pendingUrl = url;
        Text = anonymous ? "Votar no TopIdle (janela anônima)" : "Votar no TopIdle";
        Icon = icon;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1100, 900);
        MinimumSize = new Size(500, 500);
        Controls.Add(_web);
    }

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        var options = _env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = _anonymous ? "votacao_anonima" : "votacao";
        options.IsInPrivateModeEnabled = _anonymous;
        try
        {
            await _web.EnsureCoreWebView2Async(_env, options);
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            MessageBox.Show(this, "Não deu para abrir a janela de votação: " + ex.Message, Text,
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            Close();
            return;
        }
        _web.CoreWebView2.Settings.IsReputationCheckingRequired = false;
        _web.CoreWebView2.DocumentTitleChanged += (_, _) =>
        {
            string title = _web.CoreWebView2.DocumentTitle;
            Text = (_anonymous ? "Votar no TopIdle (janela anônima)" : "Votar no TopIdle") +
                   (string.IsNullOrWhiteSpace(title) ? "" : " · " + title);
        };
        // Login por Google/Discord abre pop-up: fica na janela padrão do WebView2, no mesmo perfil.
        _web.CoreWebView2.Navigate(_pendingUrl);
    }

    /// <summary>Janela já aberta e o jogo pediu de novo: só troca a página e traz para a frente.</summary>
    public void Open(string url)
    {
        _pendingUrl = url;
        if (_web.CoreWebView2 is not null) _web.CoreWebView2.Navigate(url);
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) _web.Dispose();
        base.Dispose(disposing);
    }
}
