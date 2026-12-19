using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PokeIdleDeck;

/// <summary>Uma live oficial no ar em que os pontos do canal dão bônus, do jeito que o jogo informa (eu.twitch.oficiais).</summary>
sealed record TwitchLive(string Login, string Nome, int Espectadores);

/// <summary>Um bônus da Twitch valendo (XP, captura ou shiny) e quanto tempo resta.</summary>
sealed record TwitchBonus(string Nome, TimeSpan Resta);

/// <summary>O estado do bônus da Twitch de uma conta do jogo (o que o jogo mostra no modal da Twitch).</summary>
sealed record TwitchState(string? Login, bool Linked, double Pct, IReadOnlyList<TwitchBonus> Bonus, IReadOnlyList<TwitchLive> Lives)
{
    public bool Active => Bonus.Count > 0;

    /// <summary>A live com mais espectadores.</summary>
    public TwitchLive? Best => Lives.OrderByDescending(l => l.Espectadores).FirstOrDefault();

    /// <summary>"+15% de XP (42 min) · +15% de shiny (2 h 5 min)"</summary>
    public string BonusText => string.Join(" · ", Bonus.Select(b => $"+{Pct:0.#}% de {b.Nome} ({Left(b.Resta)})"));

    static string Left(TimeSpan t)
    {
        int min = Math.Max(1, (int)Math.Ceiling(t.TotalMinutes));
        return min < 60 ? $"{min} min" : $"{min / 60} h" + (min % 60 > 0 ? $" {min % 60} min" : "");
    }

    public static TwitchState? From(JsonElement e)
    {
        if (e.ValueKind != JsonValueKind.Object) return null;
        return new TwitchState(
            e.TryGetProperty("login", out var lg) ? lg.GetString() : null,
            e.TryGetProperty("vinculado", out var v) && v.ValueKind == JsonValueKind.True,
            e.TryGetProperty("pct", out var p) && p.ValueKind == JsonValueKind.Number ? p.GetDouble() : 0,
            Items(e, "bonus").Select(b => new TwitchBonus(b.GetProperty("nome").GetString() ?? "", TimeSpan.FromMilliseconds(b.GetProperty("restaMs").GetDouble()))).ToList(),
            Items(e, "lives").Select(l => new TwitchLive(l.GetProperty("login").GetString() ?? "", l.GetProperty("nome").GetString() ?? "", l.GetProperty("espectadores").GetInt32())).ToList());
    }

    static IEnumerable<JsonElement> Items(JsonElement e, string name) =>
        e.TryGetProperty(name, out var a) && a.ValueKind == JsonValueKind.Array ? a.EnumerateArray() : Enumerable.Empty<JsonElement>();
}

/// <summary>
/// A live oficial da Twitch numa janela do deck, para juntar os pontos do canal que viram bônus na conta
/// vinculada à Twitch do usuário. Desde 04/11/2026 a Twitch só dá pontos a quem está na página do canal com o
/// vídeo rodando (o chat avulso não ganha nada); o resgate dos pontos é o usuário que faz, na live.
///
/// Uma conta da Twitch só (a do usuário, que entra uma vez; o login fica no perfil "twitch"). A janela abre
/// a live oficial que tem mais espectadores, SEM SOM e em 160p, e troca sozinha quando
/// ela acaba e outra está no ar. Sem live oficial no ar, fica numa página vazia, sem gastar nada.
/// O deck não digita nada na Twitch: o login e o vínculo são do usuário.
/// </summary>
sealed class TwitchWindow : Form
{
    const string Profile = "twitch";
    // A Twitch guarda a qualidade e o mudo do player no armazenamento do site.
    const string PlayerPrefs = """
        (() => {
          if (!/(^|\.)twitch\.tv$/.test(location.hostname)) return;
          try {
            localStorage.setItem('video-quality', JSON.stringify({ default: '160p30' }));
            localStorage.setItem('video-muted', JSON.stringify({ default: true }));
          } catch { /* sem armazenamento */ }
        })();
        """;

    readonly WebView2 _web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(14, 14, 16) };
    readonly CoreWebView2Environment _env;
    readonly Label _bar = new() { Dock = DockStyle.Top, Height = 26, ForeColor = Color.Gainsboro, BackColor = Color.FromArgb(38, 30, 52),
                                  TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(8, 0, 0, 0) };
    TwitchState? _state;
    string? _channel;     // o canal aberto agora (null: nenhum)
    bool _manual;         // o usuário navegou para outro canal: o deck não troca sozinho
    bool _emptyShown;     // a página "nenhuma live no ar" já está aberta

    public TwitchWindow(CoreWebView2Environment env, Icon? icon)
    {
        _env = env;
        Text = "Twitch · PokeIdleDeck";
        Icon = icon;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1000, 640);
        MinimumSize = new Size(480, 320);
        Controls.Add(_web);
        Controls.Add(_bar);
    }

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        var options = _env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = Profile;
        try
        {
            await _web.EnsureCoreWebView2Async(_env, options);
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            MessageBox.Show(this, "Não deu para abrir a janela da Twitch: " + ex.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            Close();
            return;
        }
        var core = _web.CoreWebView2;
        core.Settings.IsReputationCheckingRequired = false;
        core.IsMuted = true;
        await core.AddScriptToExecuteOnDocumentCreatedAsync(PlayerPrefs);
        core.SourceChanged += (_, _) =>
        {
            // Se o usuário foi para outro canal (ou para o login), o deck para de trocar sozinho.
            string? atual = ChannelOf(core.Source);
            if (atual is not null && _channel is not null && !atual.Equals(_channel, StringComparison.OrdinalIgnoreCase)) _manual = true;
        };
        Apply();
    }

    /// <summary>O estado mais novo do bônus da conta principal (a cada ~2 s, vindo do jogo).</summary>
    public void Update(TwitchState? state)
    {
        _state = state;
        if (_web.CoreWebView2 is not null) Apply();
    }

    void Apply()
    {
        var s = _state;
        var melhor = s?.Best;
        var core = _web.CoreWebView2;
        bool canalNoAr = _channel is not null && s?.Lives.Any(l => l.Login.Equals(_channel, StringComparison.OrdinalIgnoreCase)) == true;
        // Entrando na Twitch (login, verificação): nunca tira o usuário dali.
        bool entrando = Uri.TryCreate(core.Source, UriKind.Absolute, out var u)
            && (u.Host.StartsWith("passport.", StringComparison.OrdinalIgnoreCase) || u.AbsolutePath.StartsWith("/login", StringComparison.OrdinalIgnoreCase));

        if (!_manual && !entrando)
        {
            if (melhor is not null) { if (!canalNoAr) Open(melhor.Login); }
            else if (_channel is not null || !_emptyShown)
            {
                _channel = null;
                _emptyShown = true;
                core.NavigateToString(EmptyPage(s));
            }
        }

        _bar.Text = s is null ? "Esperando o jogo da conta principal…"
            : !s.Linked ? "A conta principal não está vinculada à Twitch (vincule pelo jogo: Twitch → Vincular)."
            : s.Active ? $"Bônus valendo: {s.BonusText} · conta da Twitch: {s.Login}"
            : melhor is not null ? $"Live oficial no ar: {melhor.Nome} · entre na Twitch como {s.Login} nesta janela, junte pontos do canal e resgate o bônus na live."
            : "Nenhuma live oficial no ar agora. Quando uma começar, a janela abre sozinha.";
        _bar.BackColor = s?.Active == true ? Color.FromArgb(46, 110, 60) : Color.FromArgb(38, 30, 52);
        Text = _channel is null ? "Twitch · PokeIdleDeck" : $"Twitch · {_channel} · PokeIdleDeck";
    }

    void Open(string channel)
    {
        _channel = channel;
        _emptyShown = false;
        _web.CoreWebView2.Navigate($"https://www.twitch.tv/{Uri.EscapeDataString(channel)}");
    }

    /// <summary>Volta a seguir as lives oficiais sozinha (depois de o usuário ter navegado por conta própria).</summary>
    public void FollowOfficial()
    {
        _manual = false;
        _channel = null;
        if (_web.CoreWebView2 is not null) Apply();
    }

    static string? ChannelOf(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var u) || !u.Host.EndsWith("twitch.tv", StringComparison.OrdinalIgnoreCase)) return null;
        var partes = u.AbsolutePath.Trim('/').Split('/');
        // O chat só (twitch.tv/popout/<canal>/chat) e a live (twitch.tv/<canal>).
        string first = partes[0].Equals("popout", StringComparison.OrdinalIgnoreCase) && partes.Length > 1 ? partes[1] : partes[0];
        return first.Length == 0 || first is "login" or "directory" or "settings" or "videos" ? null : first;
    }

    static string EmptyPage(TwitchState? s) => $$"""
        <!doctype html><html><body style="background:#0e0e10;color:#ccc;font:14px Segoe UI,sans-serif;display:grid;place-items:center;height:95vh;margin:0">
        <div style="text-align:center;max-width:520px">
        <div style="font-size:20px;color:#bf94ff;margin-bottom:8px">Nenhuma live oficial no ar</div>
        Quando o desenvolvedor ou um streamer oficial abrir a transmissão, esta janela abre a live sozinha
        (sem som, em 160p). Para juntar os pontos do canal, entre na Twitch com a conta vinculada ao jogo{{(s?.Login is { } l ? $" (<b>{System.Net.WebUtility.HtmlEncode(l)}</b>)" : "")}}:
        <a href="https://www.twitch.tv/login" style="color:#bf94ff">entrar na Twitch</a>.
        </div></body></html>
        """;

    public void BringUp()
    {
        if (!Visible) Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    /// <summary>
    /// O × pergunta: esconder a janela (a página segue aberta) ou fechar. Fechar de verdade também é pelo ▾
    /// do botão Twitch (<see cref="CloseForReal"/>) ou ao fechar o deck.
    /// </summary>
    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (e.CloseReason == CloseReason.UserClosing && !_reallyClose)
        {
            // O × pergunta: esconder (segue na live, fora da barra de tarefas) ou fechar de verdade.
            var esconder = new TaskDialogButton("Esconder");
            var fechar = new TaskDialogButton("Fechar");
            var page = new TaskDialogPage
            {
                Caption = "Twitch · PokeIdleDeck",
                Heading = "Esconder ou fechar a janela da Twitch?",
                Text = "Esconder: a janela sai da tela e da barra de tarefas, mas a live continua aberta. " +
                       "O botão Twitch do deck traz ela de volta.\n\nFechar: sai da live, libera a memória e para de juntar pontos. " +
                       "O bônus já resgatado continua até o tempo dele acabar.",
                Icon = TaskDialogIcon.Information,
                Buttons = { esconder, fechar, TaskDialogButton.Cancel },
                DefaultButton = esconder,
            };
            var escolha = TaskDialog.ShowDialog(this, page);
            if (escolha == fechar) { _reallyClose = true; base.OnFormClosing(e); return; }
            e.Cancel = true;
            if (escolha == esconder) Hide();
            return;
        }
        base.OnFormClosing(e);
    }

    bool _reallyClose;

    /// <summary>Fecha de verdade: sai da live (o bônus já resgatado continua até acabar).</summary>
    public void CloseForReal()
    {
        _reallyClose = true;
        Close();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) _web.Dispose();
        base.Dispose(disposing);
    }
}
