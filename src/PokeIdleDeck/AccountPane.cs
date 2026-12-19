using System.Diagnostics;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace PokeIdleDeck;

/// <summary>
/// Uma conta do jogo: um cabeçalho com os controles e um WebView2 num perfil só dela
/// (cookies, localStorage e IndexedDB separados). Todas as contas dividem o mesmo ambiente,
/// ou seja, o mesmo processo do navegador e o mesmo processo de GPU.
/// </summary>
sealed class AccountPane : UserControl
{
    const string GameUrl = "https://pokeidle.io/";
    const string GameOrigin = "https://pokeidle.io";

    // Medição de anúncio do site (seção 6 dos Termos): o jogo funciona inteiro sem ela.
    static readonly string[] TrackerFilters =
    {
        "*://*.googletagmanager.com/*",
        "*://*.google-analytics.com/*",
        "*://*.googleadservices.com/*",
        "*://*.doubleclick.net/*",
        "*://connect.facebook.net/*",
        "*://*.facebook.com/tr*",
    };

    // Janelas novas desses hosts ficam no deck (login por Discord/Google); o resto vai para o navegador padrão.
    static readonly string[] PopupHosts = { "pokeidle.io", "discord.com", "accounts.google.com" };

    // Sem pacote do servidor por tanto tempo, a conexão provavelmente está zumbi.
    static readonly TimeSpan StaleAfter = TimeSpan.FromSeconds(30);
    // Os relatórios da página chegam a cada 2 s; bem mais que isso indica timers estrangulados.
    static readonly TimeSpan ReportGapWarning = TimeSpan.FromSeconds(6);
    // Intervalo entre quadros com o deck na bandeja ou minimizado (ver ApplyEconomy).
    const int HiddenFrameMs = 5000;

    static readonly Color PaneColor = Color.FromArgb(20, 20, 24);
    static readonly Color HeaderColor = Color.FromArgb(32, 34, 40);
    static readonly Color HeaderSelectedColor = Color.FromArgb(52, 84, 140);

    enum Connection { Unknown, OutOfGame, Online, Stale, Offline }

    readonly AccountSettings _settings;
    readonly WebView2 _web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(20, 20, 24) };
    readonly Panel _header = new() { Dock = DockStyle.Top, Height = 28, BackColor = HeaderColor };
    readonly Label _status = new()
    {
        Dock = DockStyle.Left,
        Width = 22,
        Text = "●",
        ForeColor = Color.Gray,
        TextAlign = ContentAlignment.MiddleCenter,
        Font = new Font("Segoe UI", 10f),
    };
    readonly Label _title = new()
    {
        Dock = DockStyle.Fill,
        ForeColor = Color.White,
        TextAlign = ContentAlignment.MiddleLeft,
        Font = new Font("Segoe UI", 9f, FontStyle.Bold),
        AutoEllipsis = true,
    };
    // Modo economia: a última "foto" do jogo, mostrada no lugar do WebView2 escondido.
    readonly PictureBox _snapshot = new()
    {
        Dock = DockStyle.Fill,
        SizeMode = PictureBoxSizeMode.Zoom,
        BackColor = Color.FromArgb(20, 20, 24),
        Cursor = Cursors.Hand,
        Visible = false,
    };
    readonly System.Windows.Forms.Timer _snapshotTimer = new();
    readonly ToolTip _tips = new();
    readonly Button _btnMute;
    readonly Button _btnEconomy;
    readonly Button _btnSniper;

    bool _capturing;
    string? _huntScriptId;
    bool _asleep;
    bool _windowHidden;

    /// <summary>Nada desta conta aparece na tela: deck minimizado/na bandeja, ou o Painel aberto.</summary>
    bool Hidden => _windowHidden || _headless;
    double _appliedZoom = 1.0;
    bool _selected;
    int _economyFrameMs = 2000;
    int _fpsLimit;
    bool _pauseAnimations = true;
    bool _lightVisuals = true;
    Connection _connection = Connection.Unknown;
    DateTime? _lastReport;

    public int Index { get; }
    /// <summary>
    /// O nome mostrado: o nick do jogo, a menos que o usuário tenha dado outro nome à conta (o padrão
    /// "Conta N" vira o nick assim que a conta entra no jogo).
    /// </summary>
    public string AccountName =>
        !string.IsNullOrWhiteSpace(_settings.Nick) && DefaultName.IsMatch(_settings.Name) ? _settings.Nick! : _settings.Name;

    static readonly System.Text.RegularExpressions.Regex DefaultName = new(@"^Conta \d+$");

    /// <summary>A cor do ● de conexão (verde, amarelo, vermelho, cinza), para o Painel.</summary>
    public Color ConnectionColor => _status.ForeColor;

    /// <summary>Conectada ao jogo e recebendo pacotes (a reposição automática só age assim).</summary>
    public bool IsOnline => _connection == Connection.Online;

    /// <summary>Desde quando a conta está sem jogo (desconectada ou de volta à tela de entrada); null se está no jogo.</summary>
    public DateTime? DownSince { get; private set; }
    /// <summary>A conta já entrou no jogo alguma vez desde que o deck abriu (antes disso, "fora do jogo" é só o login).</summary>
    public bool WasOnline { get; private set; }
    /// <summary>O código do último fechamento da conexão (4001: a conta foi aberta em outro lugar).</summary>
    public int? LastCloseCode { get; private set; }

    /// <summary>O bônus da Twitch desta conta (a cada ~2 s; null se o jogo não informou).</summary>
    public TwitchState? Twitch { get; private set; }

    /// <summary>O jogo está pedindo a verificação de humano: as ações da conta ficam suspensas até a pessoa responder.</summary>
    public bool NeedsHuman { get; private set; }
    /// <summary>Quantos pokémon há no Depot e na Coleção e o limite de cada um (null se o jogo não informou).</summary>
    public (int Depot, int MaxDepot, int Collection, int MaxCollection)? Capacity { get; private set; }

    /// <summary>Uma captura nesta conta (para as notificações).</summary>
    public event EventHandler<JsonElement>? Captured;
    /// <summary>O andamento do "Vale a pena?" (lendo o Mercado, simulando), para o Painel.</summary>
    public event EventHandler<JsonElement>? ValeProgress;
    /// <summary>Economia travada pelo 💤 do cabeçalho.</summary>
    public bool ManualEconomy => _settings.Economy;

    /// <summary>A conta está em economia agora (travada pelo 💤 ou posta para dormir pelo deck).</summary>
    bool InEconomy => _settings.Economy || _asleep;

    /// <summary>O id do quadro principal, para achar o processo renderer desta conta.</summary>
    public uint? MainFrameId => _web.CoreWebView2?.FrameId;

    /// <summary>Quando a página da conta começou a carregar pela última vez (a reciclagem recarrega a mais antiga).</summary>
    public DateTime LoadedAtUtc { get; private set; } = DateTime.UtcNow;

    /// <summary>As métricas da página: o tempo de trabalho acumulado (s), o JavaScript em uso e reservado (MB), e os nós, documentos e ouvintes do DOM.</summary>
    public sealed record PageMetrics(double TaskSeconds, double HeapMb, double HeapTotalMb, int Nodes, int Documents, int Listeners);

    bool _perfEnabled;
    /// <summary>
    /// O que a página da conta pesa agora (as ferramentas de desenvolvedor: <c>Performance.getMetrics</c>):
    /// o tempo de trabalho acumulado dela, a memória do JavaScript e o tamanho do DOM. É o medidor por conta
    /// da barra de status (ver <see cref="ResourceMonitor"/>). <c>null</c> se a página não respondeu.
    /// </summary>
    public async Task<PageMetrics?> PageMetricsAsync()
    {
        if (_web.CoreWebView2 is not { } core) return null;
        try
        {
            if (!_perfEnabled)
            {
                await core.CallDevToolsProtocolMethodAsync("Performance.enable", "{}");
                _perfEnabled = true;
            }
            using var doc = JsonDocument.Parse(await core.CallDevToolsProtocolMethodAsync("Performance.getMetrics", "{}"));
            double? task = null, heap = null;
            double heapTotal = 0, nodes = 0, docs = 0, listeners = 0;
            foreach (var m in doc.RootElement.GetProperty("metrics").EnumerateArray())
            {
                switch (m.GetProperty("name").GetString())
                {
                    case "TaskDuration": task = m.GetProperty("value").GetDouble(); break;
                    case "JSHeapUsedSize": heap = m.GetProperty("value").GetDouble() / (1024 * 1024); break;
                    case "JSHeapTotalSize": heapTotal = m.GetProperty("value").GetDouble() / (1024 * 1024); break;
                    case "Nodes": nodes = m.GetProperty("value").GetDouble(); break;
                    case "Documents": docs = m.GetProperty("value").GetDouble(); break;
                    case "JSEventListeners": listeners = m.GetProperty("value").GetDouble(); break;
                }
            }
            if (task is null || heap is null) { _perfEnabled = false; return null; } // recarregou: liga de novo na próxima
            return new PageMetrics(task.Value, heap.Value, heapTotal, (int)nodes, (int)docs, (int)listeners);
        }
        catch (Exception ex) when (ex is System.Runtime.InteropServices.COMException or InvalidOperationException or JsonException or KeyNotFoundException)
        {
            _perfEnabled = false;
            return null;
        }
    }

    public event EventHandler? Activated;
    /// <summary>Clicou na foto da economia: o usuário quer usar esta conta agora.</summary>
    public event EventHandler? WakeRequested;
    /// <summary>⤢ no cabeçalho: tornar esta a conta principal.</summary>
    public event EventHandler? ExpandRequested;
    public event EventHandler? SettingsChanged;
    /// <summary>O usuário mudou o zoom (Ctrl + roda do mouse); o deck guarda para o lugar desta conta no layout.</summary>
    public event EventHandler<double>? ZoomChangedByUser;
    /// <summary>O jogo pediu para abrir a página de votação do TopIdle.</summary>
    public event EventHandler<string>? VoteRequested;
    /// <summary>Ctrl+1..4 ou Ctrl+Tab apertado com o teclado dentro desta conta (tecla, shift).</summary>
    public event EventHandler<(string Key, bool Shift)>? ShortcutPressed;
    /// <summary>Resumo do jogo para o Painel (a cada 1 s, enquanto o Painel estiver aberto).</summary>
    public event EventHandler<JsonElement>? PanelData;
    /// <summary>O 🎯 do cabeçalho: abrir o Cockpit da Rotom Sniper desta conta.</summary>
    public event EventHandler? CockpitRequested;

    /// <summary>O perfil do WebView2 desta conta (o Cockpit abre no mesmo).</summary>
    public string ProfileName => $"conta{Index + 1}";

    /// <summary>O id da Rotom Sniper instalada nesta conta (null: não instalada).</summary>
    public string? SniperId { get; private set; }

    readonly Dictionary<int, TaskCompletionSource<JsonElement>> _calls = new();
    int _nextCall;
    bool _headless;
    bool _panel;

    /// <summary>
    /// Chama uma função do script do deck dentro da página (planoRepor, executarRepor, trocarHunt...)
    /// e espera a resposta, que vem por mensagem porque as funções são assíncronas.
    /// </summary>
    public async Task<JsonElement?> CallAsync(string function, object args, TimeSpan? timeout = null)
    {
        if (_web.CoreWebView2 is not { } core) return null;
        int id = ++_nextCall;
        var tcs = new TaskCompletionSource<JsonElement>(TaskCreationOptions.RunContinuationsAsynchronously);
        _calls[id] = tcs;
        string json = JsonSerializer.Serialize(args);
        try
        {
            await core.ExecuteScriptAsync($"window.__pokeidleDeck && window.__pokeidleDeck.chamar({id}, {JsonSerializer.Serialize(function)}, {json})");
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            _calls.Remove(id);
            return null;
        }
        var done = await Task.WhenAny(tcs.Task, Task.Delay(timeout ?? TimeSpan.FromSeconds(20)));
        _calls.Remove(id);
        return done == tcs.Task ? tcs.Task.Result : null;
    }

    /// <summary>
    /// Modo Painel: a conta continua rodando, mas sem mostrar nada (nem fotos); só manda os números.
    /// </summary>
    public bool Headless
    {
        get => _headless;
        set
        {
            if (_headless == value) return;
            _headless = value;
            ApplyEconomy();
        }
    }

    /// <summary>O envio do resumo para o Painel está ligado.</summary>
    public bool PanelOn => _panel;

    /// <summary>Liga/desliga o envio do resumo do jogo para o Painel.</summary>
    public void SetPanel(bool on)
    {
        _panel = on;
        _ = RunScriptAsync($"window.__pokeidleDeck && window.__pokeidleDeck.painel({(on ? "true" : "false")})");
    }

    public AccountPane(int index, AccountSettings settings)
    {
        Index = index;
        _settings = settings;
        BackColor = PaneColor;
        Padding = new Padding(1);

        var btnReload = MakeButton("⟳", "Recarregar esta conta", (_, _) => _web.CoreWebView2?.Reload());
        var btnExpand = MakeButton("⤢", "Tornar esta a conta principal", (_, _) => ExpandRequested?.Invoke(this, EventArgs.Empty));
        _btnEconomy = MakeButton("💤", "", (_, _) => SetEconomy(!_settings.Economy));
        _btnMute = MakeButton("🔊", "", (_, _) => SetMuted(!_settings.Muted));
        _btnSniper = MakeButton("🎯", "Rotom Sniper (a extensão oficial de compra no mercado): abrir o Cockpit desta conta",
            (_, _) => CockpitRequested?.Invoke(this, EventArgs.Empty));
        _btnSniper.Visible = false;

        _header.Controls.Add(_title);
        _header.Controls.Add(_status);
        _header.Controls.Add(_btnSniper);
        _header.Controls.Add(_btnMute);
        _header.Controls.Add(_btnEconomy);
        _header.Controls.Add(btnReload);
        _header.Controls.Add(btnExpand);
        _title.BringToFront();

        Controls.Add(_header);
        Controls.Add(_snapshot);
        Controls.Add(_web);
        _web.BringToFront();
        _snapshot.BringToFront();

        _snapshot.Click += (_, _) => WakeRequested?.Invoke(this, EventArgs.Empty);
        _tips.SetToolTip(_snapshot, "Economia: foto do jogo, atualizada de tempos em tempos. Clique para usar esta conta.");
        _snapshotTimer.Tick += async (_, _) => await CaptureSnapshotAsync();

        _title.DoubleClick += (_, _) => Rename();
        _tips.SetToolTip(_title, "Duplo clique para renomear");
        _tips.SetToolTip(_status, "Aguardando o jogo");
        _title.Click += (_, _) => Activated?.Invoke(this, EventArgs.Empty);

        RefreshHeader();
    }

    public async Task InitializeAsync(CoreWebView2Environment env, string? huntScript, SniperExtension? sniper, bool sniperHere = true)
    {
        var options = env.CreateCoreWebView2ControllerOptions();
        options.ProfileName = ProfileName;
        await _web.EnsureCoreWebView2Async(env, options);

        var core = _web.CoreWebView2;
        core.Settings.IsStatusBarEnabled = false;
        // SmartScreen manda cada endereço visitado para a Microsoft conferir.
        core.Settings.IsReputationCheckingRequired = false;
        core.Settings.IsPasswordAutosaveEnabled = false;

        foreach (string filter in TrackerFilters)
            core.AddWebResourceRequestedFilter(filter, CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, e) =>
            e.Response = env.CreateWebResourceResponse(null, 403, "Blocked by PokeIdleDeck", "");

        core.NewWindowRequested += OnNewWindowRequested;
        core.ProcessFailed += OnProcessFailed;
        core.WebMessageReceived += OnWebMessageReceived;
        core.NavigationStarting += (_, _) => { _lastReport = null; LoadedAtUtc = DateTime.UtcNow; };
        core.DOMContentLoaded += (_, _) => ApplyEconomy();
        core.IsMuted = _settings.Muted;

        _web.ZoomFactor = _appliedZoom;
        _web.ZoomFactorChanged += (_, _) =>
        {
            // Também dispara quando o próprio deck aplica o zoom do layout: só repassa o que veio do usuário.
            if (Math.Abs(_web.ZoomFactor - _appliedZoom) < 0.001) return;
            _appliedZoom = _web.ZoomFactor;
            ZoomChangedByUser?.Invoke(this, _appliedZoom);
        };
        // Só conta como "o usuário escolheu esta conta" se veio de um clique: o Windows também devolve o
        // foco sozinho (ao abrir o deck, ao voltar de outra janela), e isso acordaria a conta errada.
        _web.GotFocus += (_, _) =>
        {
            if (Control.MouseButtons != MouseButtons.None) Activated?.Invoke(this, EventArgs.Empty);
        };

        // O do deck primeiro; o /hunt, depois, observa o mesmo WebSocket por cima dele.
        await core.AddScriptToExecuteOnDocumentCreatedAsync(DeckScript.Source);
        await SetHuntScriptAsync(huntScript);
        // A Rotom Sniper entra no perfil antes de a página abrir (o content script dela é de document_start) — só na
        // conta escolhida (a principal, desde 23/10/2026); das outras ela sai, com as regras e o histórico dela ali.
        if (!sniperHere)
        {
            try
            {
                if (await SniperExtension.RemoveAsync(core.Profile)) ConnectionLog.Write($"{AccountName}: Rotom Sniper removida desta conta (fica só na conta escolhida)");
                if (_settings.SniperVersion is not null) { _settings.SniperVersion = null; SettingsChanged?.Invoke(this, EventArgs.Empty); }
            }
            catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException or ArgumentException or IOException)
            {
                ConnectionLog.Write($"{AccountName}: não deu para tirar a Rotom Sniper: {ex.Message}");
            }
        }
        else if (sniper is not null)
        {
            try
            {
                var (id, version) = await sniper.InstallAsync(core.Profile, _settings.SniperVersion);
                SniperId = id;
                if (_settings.SniperVersion != version)
                {
                    _settings.SniperVersion = version;
                    ConnectionLog.Write($"{AccountName}: Rotom Sniper {version} instalada nesta conta");
                    SettingsChanged?.Invoke(this, EventArgs.Empty);
                }
            }
            catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException or ArgumentException or IOException)
            {
                ConnectionLog.Write($"{AccountName}: não deu para instalar a Rotom Sniper: {ex.Message}");
            }
        }
        core.Navigate(GameUrl);
    }

    /// <summary>
    /// Troca o script do /hunt. Vale a partir do próximo carregamento da página: recarregar
    /// sozinho poderia derrubar o jogador de um boss, da Arena Mística ou do Safari.
    /// </summary>
    public async Task SetHuntScriptAsync(string? script)
    {
        var core = _web.CoreWebView2;
        if (core is null) return;
        if (_huntScriptId is not null)
        {
            core.RemoveScriptToExecuteOnDocumentCreated(_huntScriptId);
            _huntScriptId = null;
        }
        if (script is not null)
            _huntScriptId = await core.AddScriptToExecuteOnDocumentCreatedAsync(script);
    }

    public void Reload() => _web.CoreWebView2?.Reload();

    public bool Selected
    {
        get => _selected;
        set
        {
            if (_selected == value) return;
            _selected = value;
            RefreshHeader();
        }
    }

    /// <summary>
    /// O deck pôs esta conta para dormir (economia geral, ou miniatura da barra lateral no layout Foco).
    /// Diferente do 💤 do cabeçalho, que é uma escolha do usuário e fica salva.
    /// </summary>
    public bool Asleep
    {
        get => _asleep;
        set
        {
            if (_asleep == value) return;
            _asleep = value;
            ApplyEconomy();
            RefreshHeader();
        }
    }

    /// <summary>Zoom definido pelo layout para o lugar que esta conta ocupa.</summary>
    public void ApplyZoom(double zoom)
    {
        if (Math.Abs(zoom - _appliedZoom) < 0.001) return;
        _appliedZoom = zoom;
        if (_web.CoreWebView2 is not null) _web.ZoomFactor = zoom;
    }

    /// <summary>
    /// O deck está minimizado ou na bandeja. O WebView2 não percebe isso sozinho (a página continua
    /// "visible" e desenhando na taxa do monitor), então a conta é escondida explicitamente e a cena
    /// passa a um quadro a cada <see cref="HiddenFrameMs"/>, sem as animações decorativas. O jogo
    /// continua rodando: os timers de páginas ocultas não são estrangulados (ver MainForm).
    /// </summary>
    public bool WindowHidden
    {
        get => _windowHidden;
        set
        {
            if (_windowHidden == value) return;
            _windowHidden = value;
            ApplyEconomy();
        }
    }

    public int EconomyFrameMs
    {
        get => _economyFrameMs;
        set
        {
            _economyFrameMs = value;
            if (InEconomy) ApplyEconomy();
        }
    }

    /// <summary>Layout "4 colunas otimizado": Automações à esquerda e o chat embaixo da cena (só visual).</summary>
    public bool OptimizedLayout
    {
        get => _optimizedLayout;
        set
        {
            if (_optimizedLayout == value) return;
            _optimizedLayout = value;
            ApplyEconomy();
        }
    }
    bool _optimizedLayout;

    /// <summary>Pausa as animações decorativas (infinitas) da interface do jogo.</summary>
    public bool PauseAnimations
    {
        get => _pauseAnimations;
        set
        {
            _pauseAnimations = value;
            ApplyEconomy();
        }
    }

    /// <summary>Sem a iluminação por horário nem a decoração das festas do jogo.</summary>
    public bool LightVisuals
    {
        get => _lightVisuals;
        set
        {
            _lightVisuals = value;
            ApplyEconomy();
        }
    }

    /// <summary>Limite de quadros por segundo fora da economia (0 = o do monitor).</summary>
    public int FpsLimit
    {
        get => _fpsLimit;
        set
        {
            _fpsLimit = value;
            if (!InEconomy) ApplyEconomy();
        }
    }

    public void SetMuted(bool muted)
    {
        _settings.Muted = muted;
        if (_web.CoreWebView2 is not null) _web.CoreWebView2.IsMuted = muted;
        RefreshHeader();
        SettingsChanged?.Invoke(this, EventArgs.Empty);
    }

    public void SetEconomy(bool economy)
    {
        _settings.Economy = economy;
        ApplyEconomy();
        RefreshHeader();
        SettingsChanged?.Invoke(this, EventArgs.Empty);
    }

    /// <summary>
    /// Fora da economia: no máximo <see cref="FpsLimit"/> quadros por segundo (ver <see cref="DeckScript"/>).
    /// Na economia: o WebView2 fica escondido (não desenha nada: nem a cena, nem as animações CSS e
    /// vídeos da interface) e o deck mostra uma foto dele, tirada a cada <see cref="EconomyFrameMs"/>.
    /// </summary>
    void ApplyEconomy()
    {
        var core = _web.CoreWebView2;
        if (core is null) return;
        core.MemoryUsageTargetLevel = InEconomy || Hidden
            ? CoreWebView2MemoryUsageTargetLevel.Low
            : CoreWebView2MemoryUsageTargetLevel.Normal;
        // Na bandeja ou minimizado, a página continua "visible" para o WebView2 e desenharia no ritmo
        // normal: um quadro a cada HiddenFrameMs e as animações decorativas paradas (o jogo não depende disso).
        int ms = Hidden ? HiddenFrameMs : _fpsLimit > 0 ? 1000 / _fpsLimit : 0;
        string pause = _pauseAnimations || Hidden ? "true" : "false";
        string panel = _panel ? "true" : "false";
        string optimized = _optimizedLayout ? "true" : "false";
        string light = _lightVisuals ? "true" : "false";
        _ = RunScriptAsync($"window.__pokeidleDeck && (window.__pokeidleDeck.ritmo({ms}), window.__pokeidleDeck.pausarAnimacoes({pause}), " +
                           $"window.__pokeidleDeck.painel({panel}), window.__pokeidleDeck.layoutOtimizado({optimized}), window.__pokeidleDeck.visualLeve({light}))");

        if (Hidden)
        {
            _web.Visible = false;
        }
        else if (InEconomy)
        {
            // Volta com a foto antiga (se houver) e uma nova sai no próximo tique.
            if (_snapshot.Image is null) _web.Visible = true;
            _snapshotTimer.Interval = _economyFrameMs;
            if (!_snapshotTimer.Enabled)
            {
                _snapshotTimer.Start();
                _ = CaptureSnapshotAsync();
            }
        }
        else
        {
            _snapshotTimer.Stop();
            _web.Visible = true;
            _snapshot.Visible = false;
            var old = _snapshot.Image;
            _snapshot.Image = null;
            old?.Dispose();
        }
    }

    /// <summary>
    /// Mostra o WebView2 por um instante (por baixo da foto anterior, então nada pisca), espera um
    /// quadro novo, fotografa e esconde de novo.
    /// </summary>
    async Task CaptureSnapshotAsync()
    {
        var form = FindForm();
        if (_capturing || !InEconomy || _web.CoreWebView2 is not { } core) return;
        // Ninguém está vendo: não precisa de foto nova (minimizado ou na bandeja).
        if (Hidden || form is null || !form.Visible || form.WindowState == FormWindowState.Minimized) return;

        _capturing = true;
        try
        {
            _web.Visible = true;
            await Task.Delay(150); // a cena volta a desenhar e alcança o estado atual
            if (!InEconomy) return;

            using var stream = new MemoryStream();
            await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Jpeg, stream);
            stream.Position = 0;
            using var decoded = Image.FromStream(stream);
            var old = _snapshot.Image;
            _snapshot.Image = new Bitmap(decoded); // cópia: Image.FromStream prende o stream
            old?.Dispose();
            _snapshot.Visible = true;
            _snapshot.BringToFront();
        }
        catch (Exception ex) when (ex is InvalidOperationException or ArgumentException or System.Runtime.InteropServices.COMException)
        {
            // Página trocando ou conta fechando: a próxima foto resolve.
        }
        finally
        {
            if ((InEconomy && _snapshot.Visible) || Hidden) _web.Visible = false;
            _capturing = false;
        }
    }

    async Task RunScriptAsync(string script)
    {
        try
        {
            if (_web.CoreWebView2 is { } core) await core.ExecuteScriptAsync(script);
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            // Página trocando ou conta fechando: o DOMContentLoaded seguinte reaplica.
        }
    }

    void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(GameOrigin + "/", StringComparison.OrdinalIgnoreCase)) return;

        int readyState;
        long silentMs;
        bool hidden;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var r = doc.RootElement;
            string? type = r.GetProperty("t").GetString();
            if (type == "deck.painel")
            {
                PanelData?.Invoke(this, r.GetProperty("dados").Clone());
                return;
            }
            if (type == "deck.resposta")
            {
                int id = r.GetProperty("id").GetInt32();
                if (_calls.Remove(id, out var call)) call.TrySetResult(r.GetProperty("resultado").Clone());
                return;
            }
            if (type == "deck.atalho")
            {
                ShortcutPressed?.Invoke(this, (r.GetProperty("tecla").GetString() ?? "", r.GetProperty("shift").GetBoolean()));
                return;
            }
            if (type == "deck.captura")
            {
                Captured?.Invoke(this, r.Clone());
                return;
            }
            if (type == "deck.vale")
            {
                ValeProgress?.Invoke(this, r.Clone());
                return;
            }
            if (type != "deck.conexao") return;
            LastCloseCode = r.TryGetProperty("fechamento", out var fc) && fc.ValueKind == JsonValueKind.Number ? fc.GetInt32() : null;
            Twitch = r.TryGetProperty("twitch", out var tw) ? TwitchState.From(tw) : null;
            bool human = r.TryGetProperty("desafio", out var ds) && ds.ValueKind == JsonValueKind.True;
            if (human != NeedsHuman) { NeedsHuman = human; RefreshHeader(); }
            Capacity = r.TryGetProperty("lotacao", out var lo) && lo.ValueKind == JsonValueKind.Object
                ? (lo.GetProperty("depot").GetInt32(), lo.GetProperty("maxDepot").GetInt32(), lo.GetProperty("colecao").GetInt32(), lo.GetProperty("maxColecao").GetInt32())
                : null;
            readyState = r.GetProperty("estado").GetInt32();
            silentMs = r.GetProperty("semMsgMs").GetInt64();
            hidden = r.GetProperty("oculta").GetBoolean();
            if (r.TryGetProperty("nick", out var nk) && nk.GetString() is { Length: > 0 } nick && nick != _settings.Nick)
            {
                _settings.Nick = nick;
                RefreshHeader();
                SettingsChanged?.Invoke(this, EventArgs.Empty);
            }
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException or FormatException)
        {
            return;
        }

        var now = DateTime.UtcNow;
        if (_lastReport is DateTime previous && now - previous > ReportGapWarning)
            ConnectionLog.Write($"{AccountName}: relatórios da página atrasaram {(now - previous).TotalSeconds:0} s (página oculta: {Sim(hidden)})");
        _lastReport = now;

        var state = readyState switch
        {
            -1 => Connection.OutOfGame,
            1 => silentMs > StaleAfter.TotalMilliseconds ? Connection.Stale : Connection.Online,
            _ => Connection.Offline,
        };
        if (state == Connection.Online) { DownSince = null; WasOnline = true; }
        else if (state is Connection.Offline or Connection.OutOfGame && WasOnline) DownSince ??= now;
        if (state != _connection)
        {
            if (_connection != Connection.Unknown || state != Connection.OutOfGame)
                ConnectionLog.Write($"{AccountName}: {Describe(_connection)} → {Describe(state)} (página oculta: {Sim(hidden)})");
            _connection = state;
        }

        _status.ForeColor = state switch
        {
            Connection.Online => Color.LimeGreen,
            Connection.Stale => Color.Gold,
            Connection.Offline => Color.OrangeRed,
            _ => Color.Gray,
        };
        string detail = state is Connection.Online or Connection.Stale
            ? $" · último pacote há {silentMs / 1000} s"
            : "";
        string text = Describe(state) + detail;
        if (_tips.GetToolTip(_status) != text) _tips.SetToolTip(_status, text);

        // Borda de alerta: uma conta que caiu chama atenção mesmo pequena (miniatura da barra lateral).
        var border = state switch
        {
            Connection.Offline => Color.OrangeRed,
            Connection.Stale => Color.Gold,
            _ when NeedsHuman => Color.Magenta,
            _ => PaneColor,
        };
        if (BackColor != border)
        {
            BackColor = border;
            Padding = new Padding(border == PaneColor ? 1 : 3);
        }
    }

    static string Describe(Connection c) => c switch
    {
        Connection.Online => "Conectado",
        Connection.Stale => "Conectado, mas sem resposta do servidor",
        Connection.Offline => "Desconectado",
        Connection.OutOfGame => "Fora do jogo (tela de entrada)",
        _ => "Aguardando o jogo",
    };

    static string Sim(bool b) => b ? "sim" : "não";

    void RefreshHeader()
    {
        string state = _settings.Economy ? "  · economia travada" : _asleep ? "  · economia" : "";
        _title.Text = AccountName + (NeedsHuman ? "  · ⚠ responda à verificação de humano" : "") + state;
        _header.BackColor = _selected ? HeaderSelectedColor : HeaderColor;
        _btnMute.Text = _settings.Muted ? "🔇" : "🔊";
        _tips.SetToolTip(_btnMute, _settings.Muted ? "Ativar o som" : "Silenciar");
        _btnEconomy.Text = _settings.Economy ? "☀" : "💤";
        _tips.SetToolTip(_btnEconomy, _settings.Economy
            ? "Destravar a economia desta conta"
            : "Travar esta conta em economia (foto de tempos em tempos), mesmo com a economia geral desligada");
    }

    void Rename()
    {
        string? name = Prompt.Show(FindForm(), "Renomear conta", "Nome desta conta (\"Conta N\" mostra o nick do jogo):", AccountName);
        if (string.IsNullOrWhiteSpace(name)) return;
        _settings.Name = name.Trim();
        RefreshHeader();
        SettingsChanged?.Invoke(this, EventArgs.Empty);
    }

    void OnNewWindowRequested(object? sender, CoreWebView2NewWindowRequestedEventArgs e)
    {
        if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out var uri)) return;

        // Votação: em vez do navegador padrão (perfil principal do Chrome), a janela de voto do deck.
        if (uri.Host.Equals(VoteWindow.Host, StringComparison.OrdinalIgnoreCase) ||
            uri.Host.EndsWith("." + VoteWindow.Host, StringComparison.OrdinalIgnoreCase))
        {
            e.Handled = true;
            VoteRequested?.Invoke(this, uri.AbsoluteUri);
            return;
        }

        bool staysInDeck = PopupHosts.Any(h => uri.Host == h || uri.Host.EndsWith("." + h, StringComparison.OrdinalIgnoreCase));
        if (staysInDeck) return; // janela padrão do WebView2, no mesmo perfil desta conta

        e.Handled = true;
        if (uri.Scheme is "http" or "https")
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
    }

    void OnProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        // O renderer desta conta caiu (falta de memória, travou): a página já está fora do ar,
        // então recarregar não custa nada ao jogador.
        if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
        {
            ConnectionLog.Write($"{AccountName}: o processo da página caiu; recarregando");
            _web.CoreWebView2?.Reload();
        }
    }

    Button MakeButton(string text, string tip, EventHandler onClick)
    {
        var b = new Button
        {
            Text = text,
            Dock = DockStyle.Right,
            Width = 30,
            FlatStyle = FlatStyle.Flat,
            ForeColor = Color.White,
            TabStop = false,
            Font = new Font("Segoe UI Emoji", 9f),
            Cursor = Cursors.Hand,
        };
        b.FlatAppearance.BorderSize = 0;
        b.FlatAppearance.MouseOverBackColor = Color.FromArgb(70, 74, 84);
        b.Click += onClick;
        if (tip.Length > 0) _tips.SetToolTip(b, tip);
        return b;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _snapshotTimer.Dispose();
            _snapshot.Image?.Dispose();
            _web.Dispose();
            _tips.Dispose();
        }
        base.Dispose(disposing);
    }
}
