using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace PokeIdleDeck;

sealed class MainForm : Form
{
    // O jogo é idle: ele precisa continuar rodando com a conta escondida, minimizada ou em economia.
    // Sem estes, o Chromium estrangula os timers de páginas ocultas (até 1 por minuto depois de 5 min),
    // e o vigia de conexão do jogo deixaria de rodar com o deck minimizado.
    const string BrowserArguments =
        "--disable-background-timer-throttling --disable-renderer-backgrounding " +
        "--disable-features=IntensiveWakeUpThrottling";

    static readonly Color Dark = Color.FromArgb(20, 20, 24);

    readonly AppSettings _settings = AppSettings.Load();
    readonly List<AccountPane> _panes = new();
    readonly Panel _content = new() { Dock = DockStyle.Fill, BackColor = Dark };
    readonly Panel _bar = new() { Dock = DockStyle.Top, BackColor = BarColors.Bar };
    readonly FlowLayoutPanel _barLeft = new()
    {
        AutoSize = true,
        AutoSizeMode = AutoSizeMode.GrowAndShrink,
        WrapContents = false,
        BackColor = BarColors.Bar,
    };
    readonly FlowLayoutPanel _barRight = new()
    {
        AutoSize = true,
        AutoSizeMode = AutoSizeMode.GrowAndShrink,
        WrapContents = false,
        BackColor = BarColors.Bar,
    };
    readonly ToolTip _tips = new();
    readonly StatusStrip _status = new()
    {
        SizingGrip = true,
        BackColor = Color.FromArgb(44, 47, 56),
        ForeColor = Color.Gainsboro,
        RenderMode = ToolStripRenderMode.ManagerRenderMode,
    };
    readonly Dictionary<DeckLayout, DeckButton> _layoutButtons = new();
    readonly ToolStripStatusLabel _info = new() { Spring = true, TextAlign = ContentAlignment.MiddleLeft };
    readonly ToolStripStatusLabel[] _accountLabels = new ToolStripStatusLabel[AppSettings.AccountCount];
    readonly ToolStripStatusLabel _sharedLabel = new();
    readonly ToolStripStatusLabel _totalLabel = new() { Font = new Font("Segoe UI", 9f, FontStyle.Bold) };
    readonly NotifyIcon _tray = new();
    readonly System.Windows.Forms.Timer _monitorTimer = new() { Interval = 2000 };
    readonly ResourceMonitor _monitor = new();

    DeckButton _btnEconomy = null!;
    DeckButton _btnAnimations = null!;
    DeckButton _btnFps = null!;
    DeckButton _btnSound = null!;
    DeckButton _btnNotify = null!;
    DeckButton _btnRestock = null!;
    bool _watchdogStarted;
    DateTime _lastPanelLog = DateTime.MinValue, _lastAccountsLog = DateTime.MinValue;
    DeckButton _btnHunt = null!;
    DeckButton _btnVote = null!;
    DeckButton _btnSniper = null!;
    DeckButton _btnTwitch = null!;
    TwitchWindow? _twitchWindow;

    CoreWebView2Environment? _env;
    HuntExtension? _hunt;
    VoteWindow? _voteWindow;

    // ---- uma conta numa janela própria ------------------------------------------------------------
    // Para as telas do jogo pedidas pelo Painel (Calcular, Comparar, Abrir conta): o controle da conta sai do
    // deck para uma janela (o WebView2 vai junto, sem recarregar) e volta ao lugar quando ela fecha.
    int? _poppedOut;
    Form? _accountWindow;

    void ShowAccountWindow(int index)
    {
        if (_accountWindow is { IsDisposed: false } w)
        {
            if (_poppedOut == index) { if (w.WindowState == FormWindowState.Minimized) w.WindowState = FormWindowState.Normal; w.Activate(); return; }
            w.Close(); // outra conta: devolve a anterior antes
        }
        var pane = _panes[index];
        var form = new Form
        {
            Text = $"{pane.AccountName} · PokeIdleDeck",
            Icon = Icon,
            StartPosition = FormStartPosition.CenterScreen,
            Size = new Size(Math.Min(1400, Screen.FromControl(this).WorkingArea.Width - 80), Math.Min(1000, Screen.FromControl(this).WorkingArea.Height - 80)),
            BackColor = Dark,
        };
        _poppedOut = index;
        _accountWindow = form;
        _content.Controls.Remove(pane);
        pane.Dock = DockStyle.Fill;
        form.Controls.Add(pane);
        pane.Visible = true;
        pane.Headless = false;
        pane.WindowHidden = false;
        pane.Asleep = false;
        pane.ApplyZoom(_settings.GetZoom(AppSettings.ZoomKey(DeckLayout.Focus, main: true)));
        form.FormClosed += (_, _) =>
        {
            form.Controls.Remove(pane);
            pane.Dock = DockStyle.None;
            _content.Controls.Add(pane);
            _poppedOut = null;
            _accountWindow = null;
            LayoutPanes();
            UpdatePanesWindowHidden();
        };
        form.Show(this);
        ConnectionLog.Write($"{pane.AccountName}: aberta numa janela própria");
    }
    readonly Dictionary<int, CockpitWindow> _cockpits = new();

    /// <summary>O Cockpit da Rotom Sniper da conta (uma janela por conta, no perfil dela).</summary>
    void OpenCockpit(int index)
    {
        var pane = _panes[index];
        if (_env is null) return;
        if (pane.SniperId is not string id)
        {
            MessageBox.Show(this, "A Rotom Sniper não está instalada nesta conta.\n\nInstale a extensão no Chrome (Chrome Web Store) " +
                "e reabra o deck: ele a copia de lá e instala em cada conta.", "Rotom Sniper", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }
        if (_cockpits.TryGetValue(index, out var open) && !open.IsDisposed) { open.BringUp(); return; }
        var win = new CockpitWindow(_env, pane.ProfileName, id, pane.AccountName, Icon);
        win.FormClosed += (_, _) => _cockpits.Remove(index);
        _cockpits[index] = win;
        win.Show();
    }
    readonly PanelView? _panelView;
    /// <summary>Reposição automática: confere as contas com o toggle ligado a cada minuto.</summary>
    readonly System.Windows.Forms.Timer _autoRestockTimer = new() { Interval = 60_000 };
    /// <summary>Como a janela estava antes de entrar no Painel (ele abre em janela, não maximizado).</summary>
    FormWindowState _stateBeforePanel = FormWindowState.Maximized;
    /// <summary>Com a economia geral ligada: a conta que o usuário acordou (as outras dormem).</summary>
    int? _awake;
    bool _sampling;
    bool _closeConfirmed;
    bool _trayTipShown;
    FormWindowState _lastWindowState = FormWindowState.Normal;
    FormWindowState _stateBeforeTray = FormWindowState.Maximized;

    public MainForm()
    {
        Text = "PokeIdleDeck";
        MinimumSize = new Size(800, 560);
        BackColor = Dark;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        KeyPreview = true;
        if (_settings.Layout == DeckLayout.Tabs) _settings.Layout = DeckLayout.Focus; // "Abas" virou "Foco"
        RestoreWindowPlacement();

        for (int i = 0; i < AppSettings.AccountCount; i++)
        {
            var pane = new AccountPane(i, _settings.Accounts[i])
            {
                EconomyFrameMs = _settings.EconomyFrameMs,
                FpsLimit = _settings.FpsLimit,
                PauseAnimations = _settings.PauseAnimations,
                LightVisuals = _settings.LightVisuals,
            };
            int index = i;
            pane.Activated += (_, _) => { Debug($"foco/cabeçalho na Conta {index + 1}"); Wake(index); };
            pane.WakeRequested += (_, _) => { Debug($"clique na foto da Conta {index + 1}"); Wake(index, unlockManual: true); };
            pane.ExpandRequested += (_, _) => MakeMain(index);
            pane.SettingsChanged += (_, _) => { RefreshSound(); _settings.Save(); };
            pane.ZoomChangedByUser += (_, zoom) => OnZoomChangedByUser(pane, zoom);
            pane.VoteRequested += (_, url) => OpenVote(url, anonymous: false);
            pane.CockpitRequested += (_, _) => OpenCockpit(index);
            pane.Captured += (_, c) => OnCaptured(index, c);
            pane.ValeProgress += (_, p) => _panelView?.Post(new { t = "valeProgresso", conta = index, p });
            pane.ShortcutPressed += (_, k) =>
            {
                if (k.Key == "Tab") NextAccount(k.Shift ? -1 : 1);
                else if (int.TryParse(k.Key, out int n)) Wake(n - 1);
            };
            pane.PanelData += (_, data) =>
            {
                var c = pane.ConnectionColor;
                _panelView!.Post(new { t = "conta", i = index, nome = pane.AccountName, cor = $"#{c.R:x2}{c.G:x2}{c.B:x2}", dados = data });
            };
            _panes.Add(pane);
            _content.Controls.Add(pane);
        }
        _content.Resize += (_, _) => LayoutPanes();

        _panelView = new PanelView { Dock = DockStyle.Fill, Visible = false };
        _panelView.Ready += (_, _) => SendPanelSetup();
        _panelView.Message += async (_, msg) => await OnPanelMessageAsync(msg);
        _autoRestockTimer.Tick += async (_, _) => await AutoRestockAsync();
        BuildToolbar();
        BuildStatusBar();
        BuildTray();

        Controls.Add(_content);
        Controls.Add(_panelView);
        Controls.Add(_bar);
        Controls.Add(_status);
        _content.BringToFront();
        _panelView.BringToFront();

        LayoutPanes();
        _monitorTimer.Tick += async (_, _) =>
        {
            RefreshVote();
            RefreshTwitch();
            WatchAccounts();
            WatchAttention();
            await SampleResourcesAsync();
        };
    }

    protected override async void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        try
        {
            // Extensões ligadas: a Rotom Sniper (a extensão oficial do jogo) é instalada no perfil de cada conta.
            var options = new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = BrowserArguments, AreBrowserExtensionsEnabled = true };
            _env = await CoreWebView2Environment.CreateAsync(
                browserExecutableFolder: null,
                userDataFolder: Path.Combine(AppSettings.DataDir, "WebView2"),
                options);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            MessageBox.Show(this,
                "O Microsoft Edge WebView2 Runtime não está instalado.\n\n" +
                "Baixe em https://developer.microsoft.com/microsoft-edge/webview2/ e abra o deck de novo.",
                "PokeIdleDeck", MessageBoxButtons.OK, MessageBoxIcon.Error);
            _closeConfirmed = true;
            Close();
            return;
        }

        LoadHunt(showErrors: false);
        string? script = _settings.HuntEnabled ? _hunt?.Script : null;
        SniperExtension? sniper = null;
        try { sniper = SniperExtension.Prepare(); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Text.Json.JsonException)
        {
            ConnectionLog.Write($"Rotom Sniper: não deu para copiar a extensão do Chrome: {ex.Message}");
        }
        // A Rotom Sniper só na conta escolhida (SniperAccount; a principal por padrão): das outras ela sai.
        await Task.WhenAll(_panes.Select(p => p.InitializeAsync(_env, script, sniper, sniperHere: p.Index == _settings.SniperAccount)).Append(_panelView!.InitializeAsync(_env)));
        // Ao abrir, o WinForms dá foco à primeira conta sozinho; isso não é o usuário escolhendo uma conta.
        _awake = null;
        LayoutPanes(); // reaplica o zoom agora que os WebView2 existem
        _monitorTimer.Start();
        _autoRestockTimer.Start();
    }

    // ------------------------------------------------------------------ layouts

    void SetLayout(DeckLayout layout)
    {
        var previous = _settings.Layout;
        if (previous == layout) return;

        // O Painel é para usar ao lado de outras coisas: ele abre em janela (Win + seta encaixa onde quiser)
        // e, ao sair dele, a janela volta a ficar como estava (normalmente maximizada).
        if (layout == DeckLayout.Panel)
        {
            _stateBeforePanel = WindowState == FormWindowState.Minimized ? _stateBeforeTray : WindowState;
            if (WindowState == FormWindowState.Normal) _settings.WindowBounds = new[] { Left, Top, Width, Height };
            _settings.WindowMaximized = _stateBeforePanel == FormWindowState.Maximized;
            WindowState = FormWindowState.Normal;
            Bounds = PanelBounds();
        }
        else if (previous == DeckLayout.Panel)
        {
            if (WindowState == FormWindowState.Normal) _settings.PanelBounds = new[] { Left, Top, Width, Height };
            if (_settings.WindowBounds is { Length: 4 } b) Bounds = new Rectangle(b[0], b[1], b[2], b[3]);
            WindowState = _settings.WindowMaximized ? FormWindowState.Maximized : FormWindowState.Normal;
        }

        _settings.Layout = layout;
        _settings.Save();
        LayoutPanes();
    }

    /// <summary>Onde o Painel abre: onde estava da última vez, ou metade da tela à esquerda.</summary>
    Rectangle PanelBounds()
    {
        var saved = _settings.PanelBounds is { Length: 4 } b ? new Rectangle(b[0], b[1], b[2], b[3]) : Rectangle.Empty;
        if (saved.Width >= MinimumSize.Width && Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(saved))) return saved;
        var work = Screen.FromControl(this).WorkingArea;
        return new Rectangle(work.X, work.Y, Math.Max(MinimumSize.Width, work.Width / 2), work.Height);
    }

    bool HasMain => _settings.Layout == DeckLayout.Focus;

    /// <summary>Seleciona a conta. Nos layouts com uma conta principal, ela vira a principal.</summary>
    void Select(int index)
    {
        if (_settings.SelectedAccount == index) return;
        _settings.SelectedAccount = index;
        _settings.Save();
        LayoutPanes();
    }

    /// <summary>⤢ no cabeçalho: nos layouts sem principal, passa para o Foco com esta conta grande.</summary>
    void MakeMain(int index)
    {
        _settings.SelectedAccount = index;
        if (!HasMain) SetLayout(DeckLayout.Focus);
        _settings.Save();
        LayoutPanes();
        Wake(index);
    }

    void LayoutPanes()
    {
        var layout = _settings.Layout;
        foreach (var (l, b) in _layoutButtons)
            b.Look = l == layout ? DeckButton.Style.Selected : DeckButton.Style.Plain;

        // Painel: as contas continuam rodando, mas nenhuma aparece; só os cartões de texto.
        bool panel = layout == DeckLayout.Panel;
        if (_panelView is not null && _panelView.Visible != panel)
        {
            _panelView.Visible = panel;
            _content.Visible = !panel;
        }
        foreach (var pane in _panes)
        {
            pane.Headless = panel && pane.Index != _poppedOut;
            pane.SetPanel(panel);
        }
        if (panel)
        {
            UpdateSleep();
            return;
        }

        var area = _content.ClientRectangle;
        int count = _panes.Count;
        int selected = _settings.SelectedAccount;
        var others = Enumerable.Range(0, count).Where(i => i != selected).ToList();

        // Barra lateral do Foco: ~16% da largura, entre 240 e 560 px.
        int sideWidth = Math.Clamp(area.Width * 16 / 100, Math.Min(240, area.Width / 3), 560);

        for (int i = 0; i < count; i++)
        {
            var pane = _panes[i];
            bool main = i == selected;
            pane.Selected = main;
            int slot = others.IndexOf(i);
            if (i == _poppedOut) continue; // está na janela própria (ShowAccountWindow)
            pane.Bounds = layout switch
            {
                DeckLayout.Grid => Cell(area, i % 2, i / 2, 2, 2),
                DeckLayout.Columns or DeckLayout.ColumnsOptimized => Cell(area, i, 0, count, 1),
                _ => main // Focus
                    ? new Rectangle(area.X, area.Y, area.Width - sideWidth, area.Height)
                    : Cell(new Rectangle(area.Right - sideWidth, area.Y, sideWidth, area.Height), 0, slot, 1, others.Count),
            };
            pane.Visible = true;
            pane.OptimizedLayout = layout == DeckLayout.ColumnsOptimized;
            pane.ApplyZoom(_settings.GetZoom(AppSettings.ZoomKey(layout, main)));
        }
        UpdateSleep();
    }

    /// <summary>Uma célula da grade; a última coluna/linha fica com a sobra dos arredondamentos.</summary>
    static Rectangle Cell(Rectangle area, int col, int row, int cols, int rows)
    {
        int x0 = area.Width * col / cols, x1 = area.Width * (col + 1) / cols;
        int y0 = area.Height * row / rows, y1 = area.Height * (row + 1) / rows;
        return new Rectangle(area.X + x0, area.Y + y0, x1 - x0, y1 - y0);
    }

    /// <summary>Ctrl + roda do mouse numa conta: vale para o lugar dela no layout (e para as outras no mesmo lugar).</summary>
    void OnZoomChangedByUser(AccountPane source, double zoom)
    {
        bool main = HasMain && source.Index == _settings.SelectedAccount;
        string key = AppSettings.ZoomKey(_settings.Layout, main);
        _settings.Zoom[key] = Math.Round(zoom, 2);
        _settings.Save();
        foreach (var pane in _panes)
        {
            bool paneMain = HasMain && pane.Index == _settings.SelectedAccount;
            if (pane != source && AppSettings.ZoomKey(_settings.Layout, paneMain) == key) pane.ApplyZoom(zoom);
        }
        _info.Text = $"Zoom de {Math.Round(zoom * 100)}% salvo para este lugar do layout.";
    }

    // ------------------------------------------------------------------ economia automática

    /// <summary>
    /// Quem dorme: com a economia geral (🔋), todas menos a que o usuário acordou; no Foco, as miniaturas
    /// da barra lateral sempre. O 💤 de cada cabeçalho (economia travada) vale à parte, dentro da conta.
    /// </summary>
    void UpdateSleep()
    {
        for (int i = 0; i < _panes.Count; i++)
        {
            bool asleep = i != _poppedOut && ((_settings.AutoEconomy && _awake != i) ||
                          (_settings.Layout == DeckLayout.Focus && i != _settings.SelectedAccount));
            _panes[i].Asleep = asleep;
        }
        Debug($"acordada: {(_awake is int a ? $"Conta {a + 1}" : "nenhuma")}; selecionada: Conta {_settings.SelectedAccount + 1}");
    }

    /// <summary>Diário de diagnóstico da economia, só com POKEIDLEDECK_DEBUG=1.</summary>
    static readonly bool DebugOn = Environment.GetEnvironmentVariable("POKEIDLEDECK_DEBUG") == "1";
    static void Debug(string message)
    {
        if (DebugOn) ConnectionLog.Write("[debug] " + message);
    }

    /// <summary>O usuário quer usar esta conta: seleciona e, com a economia geral ligada, acorda só ela.</summary>
    void Wake(int index, bool unlockManual = false)
    {
        var pane = _panes[index];
        if (unlockManual && pane.ManualEconomy && !(_settings.AutoEconomy || _settings.Layout == DeckLayout.Focus))
            pane.SetEconomy(false); // sem economia geral, clicar na foto destrava (como antes)
        if (_settings.AutoEconomy) _awake = index;
        if (_settings.SelectedAccount != index) Select(index);
        else UpdateSleep();
    }

    /// <summary>Saiu do deck (outro programa em foco): com a economia geral, todas voltam a dormir.</summary>
    protected override void OnDeactivate(EventArgs e)
    {
        base.OnDeactivate(e);
        Debug("deck perdeu o foco");
        if (_settings.AutoEconomy && _awake is not null)
        {
            _awake = null;
            UpdateSleep();
        }
    }

    void SetAutoEconomy(bool on)
    {
        _settings.AutoEconomy = on;
        _settings.Save();
        _awake = on ? null : _awake;
        UpdateSleep();
        RefreshEconomy();
        _info.Text = on
            ? "Economia geral ligada: clique numa conta para usá-la; ao sair do deck, todas voltam à economia."
            : "Economia geral desligada.";
    }

    /// <summary>Ctrl+1 a Ctrl+4: vai para a conta; Ctrl+Tab / Ctrl+Shift+Tab: próxima / anterior.</summary>
    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        int count = _panes.Count;
        if ((keyData & Keys.Control) == Keys.Control && (keyData & Keys.Alt) == 0)
        {
            var key = keyData & Keys.KeyCode;
            if (key is >= Keys.D1 and <= Keys.D4 && (keyData & Keys.Shift) == 0)
            {
                Wake(key - Keys.D1);
                return true;
            }
            if (key == Keys.Tab)
            {
                NextAccount((keyData & Keys.Shift) == Keys.Shift ? -1 : 1);
                return true;
            }
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    void NextAccount(int step)
    {
        int count = _panes.Count;
        Wake(((_settings.SelectedAccount + step) % count + count) % count);
    }

    // ------------------------------------------------------------------ barra de ferramentas

    void BuildToolbar()
    {
        DeckButton LayoutButton(DeckLayout layout, Action<Graphics, RectangleF, Color> icon, string tip)
        {
            var b = new DeckButton(_tips) { Icon = icon, Tip = tip };
            b.Click += (_, _) => SetLayout(layout);
            _layoutButtons[layout] = b;
            return b;
        }

        // Só o Painel e o Foco desde 23/10/2026 (a Grade 2x2 e as 4 colunas saíram: a economia vem de nunca ter as
        // quatro contas desenhando ao mesmo tempo). No Foco, as miniaturas ficam sempre em economia (UpdateSleep).
        var layoutGroup = new ToolGroup("Layout",
            LayoutButton(DeckLayout.Focus, Icons.Focus, "Foco: a conta selecionada grande e as outras em miniatura, em economia " +
                                                       "(Ctrl+1 a Ctrl+4 ou Ctrl+Tab para trocar)"),
            LayoutButton(DeckLayout.Panel, Icons.Panel, "Painel: só os números de cada conta, em texto, numa janela " +
                                                       "(as contas continuam caçando escondidas; gasta quase nada)"));

        // ---- desempenho
        var economyMenu = new ContextMenuStrip();
        foreach (int ms in new[] { 1000, 2000, 5000, 10000 })
        {
            var item = new ToolStripMenuItem($"Uma foto a cada {ms / 1000} s") { Tag = ms, Checked = ms == _settings.EconomyFrameMs };
            item.Click += (_, _) =>
            {
                _settings.EconomyFrameMs = ms;
                _settings.Save();
                _panes.ForEach(p => p.EconomyFrameMs = ms);
                foreach (ToolStripMenuItem i in economyMenu.Items) i.Checked = (int)i.Tag! == ms;
                RefreshEconomy();
            };
            economyMenu.Items.Add(item);
        }
        _btnEconomy = new DeckButton(_tips, "Economia") { Icon = Icons.Battery, Menu = economyMenu };
        _btnEconomy.Click += (_, _) => SetAutoEconomy(!_settings.AutoEconomy);

        var animationsMenu = new ContextMenuStrip();
        var light = new ToolStripMenuItem("Sem iluminação por horário nem decoração de festas (mais leve)") { Checked = _settings.LightVisuals };
        light.Click += (_, _) =>
        {
            light.Checked = _settings.LightVisuals = !_settings.LightVisuals;
            _settings.Save();
            _panes.ForEach(p => p.LightVisuals = _settings.LightVisuals);
        };
        animationsMenu.Items.Add(light);
        _btnAnimations = new DeckButton(_tips, "Animações") { Icon = Icons.Sparkles, Menu = animationsMenu };
        _btnAnimations.Click += (_, _) =>
        {
            _settings.PauseAnimations = !_settings.PauseAnimations;
            _settings.Save();
            _panes.ForEach(p => p.PauseAnimations = _settings.PauseAnimations);
            RefreshAnimations();
        };

        var fpsMenu = new ContextMenuStrip();
        foreach (int fps in new[] { 15, 30, 60, 0 })
        {
            var item = new ToolStripMenuItem(fps > 0 ? $"{fps} FPS" : "Sem limite (taxa do monitor)") { Tag = fps, Checked = fps == _settings.FpsLimit };
            item.Click += (_, _) =>
            {
                _settings.FpsLimit = fps;
                _settings.Save();
                _panes.ForEach(p => p.FpsLimit = fps);
                foreach (ToolStripMenuItem i in fpsMenu.Items) i.Checked = (int)i.Tag! == fps;
                RefreshFps();
            };
            fpsMenu.Items.Add(item);
        }
        _btnFps = new DeckButton(_tips) { Icon = Icons.Gauge, Menu = fpsMenu };
        _btnFps.Click += (_, _) => fpsMenu.Show(_btnFps, new Point(0, _btnFps.Height));

        var performanceGroup = new ToolGroup("Desempenho", _btnEconomy, _btnAnimations, _btnFps);

        // ---- contas
        var reload = new DeckButton(_tips) { Icon = Icons.Refresh, Tip = "Recarregar todas as contas" };
        reload.Click += (_, _) => _panes.ForEach(p => p.Reload());
        _btnSound = new DeckButton(_tips, "Som");
        _btnSound.Click += (_, _) =>
        {
            bool anyOn = _settings.Accounts.Any(a => !a.Muted);
            _panes.ForEach(p => p.SetMuted(anyOn));
            RefreshSound();
        };
        var notifyMenu = new ContextMenuStrip();
        foreach (double min in new[] { 3.0, 3.5, 4.0, 4.5, 5.0, 6.0, 7.0 })
        {
            var item = new ToolStripMenuItem($"Avisar capturas com nota acima de {min:0.0}") { Tag = min, Checked = Math.Abs(min - _settings.NotifyNoteMin) < 0.001 };
            item.Click += (_, _) =>
            {
                _settings.NotifyNoteMin = (double)item.Tag!;
                _settings.Save();
                foreach (ToolStripMenuItem i in notifyMenu.Items) i.Checked = Math.Abs((double)i.Tag! - _settings.NotifyNoteMin) < 0.001;
                RefreshNotify();
            };
            notifyMenu.Items.Add(item);
        }
        _btnNotify = new DeckButton(_tips, "Avisos") { Icon = Icons.Bell, Menu = notifyMenu };
        _btnNotify.Click += (_, _) =>
        {
            _settings.Notifications = !_settings.Notifications;
            _settings.Save();
            RefreshNotify();
        };
        var restockMenu = new ContextMenuStrip();
        restockMenu.Items.Add("Configurar a reposição (mínimo, quanto comprar, reserva de ouro)…", null, (_, _) => EditRestock());
        _btnRestock = new DeckButton(_tips, "Reposição") { Icon = Icons.Cart, Menu = restockMenu };
        _btnRestock.Click += (_, _) =>
        {
            _settings.Restock!.Auto = !_settings.Restock.Auto;
            _settings.Save();
            RefreshRestock();
            ConnectionLog.Write(_settings.Restock.Auto ? "reposição automática ligada (todas as contas)" : "reposição automática desligada");
            for (int k = 0; k < _panes.Count; k++) SendPanelConfig(k);
            if (_settings.Restock.Auto) _ = AutoRestockAsync();
        };
        // Avisos e Votar saíram da barra em 23/10/2026 (não eram usados). As notificações continuam como estão
        // (Notifications, NotifyNoteMin); os botões existem fora da barra só para o código que os atualiza.
        var accountsGroup = new ToolGroup("Contas", reload, _btnSound, _btnRestock);

        // ---- extras: /hunt e votação
        var huntMenu = new ContextMenuStrip();
        huntMenu.Items.Add("Reler a extensão do disco (depois de atualizar no Chrome)", null,
            async (_, _) => { LoadHunt(showErrors: true); await ApplyHuntAsync(); });
        huntMenu.Items.Add("Escolher a pasta da extensão…", null, async (_, _) => await PickHuntFolderAsync());
        huntMenu.Items.Add("Procurar automaticamente no Chrome", null, async (_, _) =>
        {
            _settings.HuntPath = null;
            _settings.Save();
            LoadHunt(showErrors: true);
            await ApplyHuntAsync();
        });
        _btnHunt = new DeckButton(_tips, "/hunt") { Icon = Icons.Target, Menu = huntMenu };
        _btnHunt.Click += async (_, _) =>
        {
            _settings.HuntEnabled = !_settings.HuntEnabled;
            _settings.Save();
            await ApplyHuntAsync();
            RefreshHunt();
        };

        var voteMenu = new ContextMenuStrip();
        voteMenu.Items.Add("Abrir em janela anônima (não guarda o login)", null,
            (_, _) => OpenVote(VoteWindow.GamePage, anonymous: true));
        voteMenu.Items.Add("Marcar que já votei agora", null, (_, _) =>
        {
            _settings.LastVoteOpenedUtc = DateTime.UtcNow;
            _settings.Save();
            RefreshVote();
        });
        _btnVote = new DeckButton(_tips, "Votar") { Icon = Icons.Vote, Menu = voteMenu };
        _btnVote.Click += (_, _) => OpenVote(VoteWindow.GamePage, anonymous: false);
        // Twitch: a live oficial numa janela do deck, para o bônus de XP da conta vinculada à Twitch do usuário.
        var twitchMenu = new ContextMenuStrip();
        twitchMenu.Opening += (_, _) =>
        {
            twitchMenu.Items.Clear();
            twitchMenu.Items.Add(new ToolStripMenuItem("A conta do jogo vinculada à sua Twitch:") { Enabled = false });
            for (int i = 0; i < _panes.Count; i++)
            {
                int idx = i;
                var item = new ToolStripMenuItem(_panes[i].AccountName) { Checked = _settings.TwitchAccount == i };
                item.Click += (_, _) => { _settings.TwitchAccount = idx; _settings.Save(); RefreshTwitch(); };
                twitchMenu.Items.Add(item);
            }
            twitchMenu.Items.Add(new ToolStripSeparator());
            twitchMenu.Items.Add("Voltar a seguir as lives oficiais na janela", null, (_, _) => _twitchWindow?.FollowOfficial());
            if (_twitchWindow is { IsDisposed: false })
                twitchMenu.Items.Add("Fechar a janela da Twitch (sai da live e para de juntar pontos)", null, (_, _) => _twitchWindow?.CloseForReal());
        };
        _btnTwitch = new DeckButton(_tips, "Twitch") { Icon = Icons.Twitch, Menu = twitchMenu };
        _btnTwitch.Click += (_, _) => OpenTwitch();
        // A Rotom Sniper: só numa conta (SniperAccount, a principal por padrão). O clique abre o Cockpit dela; o ▾
        // escolhe a conta — vale na próxima abertura do deck (é quando ela é instalada ou removida das contas).
        var sniperMenu = new ContextMenuStrip();
        sniperMenu.Opening += (_, _) =>
        {
            sniperMenu.Items.Clear();
            sniperMenu.Items.Add(new ToolStripMenuItem("A conta com a Rotom Sniper (vale ao reabrir o deck):") { Enabled = false });
            for (int k = 0; k < _panes.Count; k++)
            {
                int idx = k;
                var item = new ToolStripMenuItem(_panes[k].AccountName) { Checked = _settings.SniperAccount == k };
                item.Click += (_, _) =>
                {
                    if (_settings.SniperAccount == idx) return;
                    _settings.SniperAccount = idx;
                    _settings.Save();
                    RefreshSniper();
                    ConnectionLog.Write($"Rotom Sniper: passa para {_panes[idx].AccountName} na próxima abertura do deck");
                    MessageBox.Show(this, $"A Rotom Sniper passa para {_panes[idx].AccountName} quando o deck for reaberto (ela é instalada na conta escolhida e sai das outras, com as regras delas).",
                        "Rotom Sniper", MessageBoxButtons.OK, MessageBoxIcon.Information);
                };
                sniperMenu.Items.Add(item);
            }
        };
        _btnSniper = new DeckButton(_tips, "Rotom Sniper") { Icon = Icons.Bolt, Menu = sniperMenu };
        _btnSniper.Click += (_, _) => { if (_settings.SniperAccount < _panes.Count) OpenCockpit(_settings.SniperAccount); };
        RefreshSniper();
        var extrasGroup = new ToolGroup("Extras", _btnHunt, _btnTwitch, _btnSniper);

        // ---- bandeja, à direita
        // ▾ do Bandeja: abrir o deck junto com o Windows (um atalho na pasta Inicializar; sem agendador).
        var trayMenu = new ContextMenuStrip();
        var startupItem = new ToolStripMenuItem("Abrir o deck junto com o Windows") { Checked = StartupShortcut.Exists };
        startupItem.Click += (_, _) =>
        {
            try
            {
                if (StartupShortcut.Exists) StartupShortcut.Remove(); else StartupShortcut.Create();
                ConnectionLog.Write(StartupShortcut.Exists ? "o deck vai abrir junto com o Windows" : "o deck não abre mais junto com o Windows");
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Runtime.InteropServices.COMException)
            {
                MessageBox.Show(this, "Não deu para mudar a inicialização com o Windows: " + ex.Message, "PokeIdleDeck",
                    MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            startupItem.Checked = StartupShortcut.Exists;
        };
        trayMenu.Items.Add(startupItem);
        trayMenu.Opening += (_, _) => startupItem.Checked = StartupShortcut.Exists;
        // ▾ do Bandeja: o vigia, que reabre o deck se ele cair (ver Watchdog). Ligado por padrão.
        var watchdogItem = new ToolStripMenuItem("Reabrir o deck sozinho se ele cair (vigia)") { Checked = _settings.Watchdog };
        watchdogItem.Click += (_, _) =>
        {
            _settings.Watchdog = !_settings.Watchdog;
            _settings.Save();
            watchdogItem.Checked = _settings.Watchdog;
            ConnectionLog.Write(_settings.Watchdog ? "vigia ligado: o deck reabre sozinho se cair" : "vigia desligado");
            if (_settings.Watchdog && !_watchdogStarted) { Watchdog.Start(); _watchdogStarted = true; }
        };
        trayMenu.Items.Add(watchdogItem);
        if (_settings.Watchdog) { Watchdog.Start(); _watchdogStarted = true; }
        var tray = new DeckButton(_tips, "Bandeja") { Icon = Icons.Tray, Menu = trayMenu,
            Tip = "Esconde o deck na bandeja do Windows; o jogo continua rodando. ▾: abrir o deck junto com o Windows; reabrir o deck sozinho se ele cair" };
        tray.Click += (_, _) => HideToTray();
        var trayGroup = new ToolGroup(null, tray);

        _barLeft.Controls.AddRange(new Control[] { layoutGroup, performanceGroup, accountsGroup, extrasGroup });
        _barRight.Controls.Add(trayGroup);
        _bar.Controls.Add(_barLeft);
        _bar.Controls.Add(_barRight);
        _bar.Resize += (_, _) => ArrangeBar();
        _barLeft.SizeChanged += (_, _) => ArrangeBar();
        _barRight.SizeChanged += (_, _) => ArrangeBar();

        RefreshEconomy();
        RefreshAnimations();
        RefreshFps();
        RefreshSound();
        RefreshNotify();
        RefreshRestock();
        RefreshHunt();
        RefreshVote();
    }

    void ArrangeBar()
    {
        float s = DeviceDpi / 96f;
        int pad = (int)(8 * s);
        int height = Math.Max(_barLeft.Height, _barRight.Height) + pad * 2;
        if (_bar.Height != height) _bar.Height = height;
        _barLeft.Location = new Point(pad, pad);
        _barRight.Location = new Point(Math.Max(_barLeft.Right + pad, _bar.Width - _barRight.Width - pad + (int)(8 * s)), pad);
    }

    void RefreshEconomy()
    {
        _btnEconomy.Look = _settings.AutoEconomy ? DeckButton.Style.On : DeckButton.Style.Plain;
        _btnEconomy.Pill = _settings.AutoEconomy ? "ON" : "OFF";
        _btnEconomy.Tip = (_settings.AutoEconomy
            ? "Economia geral ligada: só a conta em que você clicou anima; ao sair do deck, todas voltam à economia."
            : "Economia geral desligada. Ligada, todas as contas mostram uma foto de tempos em tempos e só a que você " +
              "clicar anima.") + $"\nFoto a cada {_settings.EconomyFrameMs / 1000} s (setinha para mudar).";
    }

    void RefreshAnimations()
    {
        bool on = !_settings.PauseAnimations;
        _btnAnimations.Look = on ? DeckButton.Style.On : DeckButton.Style.Plain;
        _btnAnimations.Pill = on ? "ON" : "OFF";
        _btnAnimations.Tip = on
            ? "Brilhos e pulsos da interface do jogo: ligados (gastam bastante CPU)."
            : "Brilhos e pulsos da interface do jogo: pausados (economiza muita CPU).";
    }

    void RefreshFps()
    {
        _btnFps.Text = "Limite de FPS";
        _btnFps.Pill = _settings.FpsLimit > 0 ? $"{_settings.FpsLimit} FPS" : "livre"; // o valor fica à vista (o nome vai para a dica)
        _btnFps.Tip = "Quantos quadros por segundo a cena desenha nas contas fora da economia. Sem limite, segue a taxa do monitor.";
    }

    /// <summary>
    /// Guarda o resultado do "Vale a pena?" em <c>DataDir\vale\</c> (um arquivo por análise, os 40 mais novos):
    /// para rever depois e para a análise de quem ajuda a escolher a compra.
    /// </summary>
    static void SaveValeResult(string account, JsonElement result)
    {
        try
        {
            string folder = Path.Combine(AppSettings.DataDir, "vale");
            Directory.CreateDirectory(folder);
            string safe = string.Concat(account.Select(ch => Path.GetInvalidFileNameChars().Contains(ch) ? '_' : ch));
            File.WriteAllText(Path.Combine(folder, $"{DateTime.Now:yyyy-MM-dd_HHmm}_{safe}.json"), result.GetRawText());
            foreach (var old in new DirectoryInfo(folder).GetFiles("*.json").OrderByDescending(f => f.LastWriteTimeUtc).Skip(40)) old.Delete();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            ConnectionLog.Write("Vale a pena?: não deu para guardar o resultado: " + ex.Message);
        }
    }

    void RefreshSniper()
    {
        if (_btnSniper is null) return;
        string conta = _settings.SniperAccount < _panes.Count ? _panes[_settings.SniperAccount].AccountName : $"Conta {_settings.SniperAccount + 1}";
        _btnSniper.Tip = $"abrir o Cockpit (as regras de compra no mercado) em {conta}. ▾: em qual conta ela fica";
    }

    void RefreshRestock()
    {
        if (_btnRestock is null) return;
        var r = _settings.Restock!;
        _btnRestock.Look = r.Auto ? DeckButton.Style.On : DeckButton.Style.Plain;
        _btnRestock.Pill = r.Auto ? "ON" : "OFF";
        _btnRestock.Tip = (r.Auto ? "Reposição automática LIGADA em todas as contas" : "Reposição automática desligada") +
            $": poção abaixo de {r.PotionMin:N0} compra {r.PotionBuy:N0}; bola abaixo de {r.BallMin:N0} compra {r.BallBuy:N0}; " +
            $"revive abaixo de {r.ReviveMin:N0} compra {r.ReviveBuy:N0}; reserva de {_settings.GoldReserve:N0} de ouro. ▾: mudar os valores.";
    }

    /// <summary>Os valores da reposição (para todas as contas), numa janelinha.</summary>
    void EditRestock()
    {
        var r = _settings.Restock!;
        using var dlg = new RestockDialog(r, _settings.GoldReserve) { Icon = Icon };
        if (dlg.ShowDialog(this) != DialogResult.OK) return;
        dlg.Apply(r);
        r.Clamp();
        _settings.GoldReserve = dlg.Reserve;
        _settings.Save();
        RefreshRestock();
        for (int k = 0; k < _panes.Count; k++) SendPanelConfig(k);
        _panelView?.Post(new { t = "reserva", valor = _settings.GoldReserve });
        ConnectionLog.Write($"reposição: poção {r.PotionMin}/{r.PotionBuy}, bola {r.BallMin}/{r.BallBuy}, revive {r.ReviveMin}/{r.ReviveBuy}, reserva {_settings.GoldReserve}");
    }

    void RefreshNotify()
    {
        if (_btnNotify is null) return;
        bool on = _settings.Notifications;
        _btnNotify.Look = on ? DeckButton.Style.On : DeckButton.Style.Plain;
        _btnNotify.Pill = on ? $"≥{_settings.NotifyNoteMin:0.0}" : "OFF";
        _btnNotify.Tip = on
            ? $"Notificações do Windows ligadas: capturas com nota acima de {_settings.NotifyNoteMin:0.0}, shiny, conta caída e reposição pausada (clique para desligar; ▾ muda a nota)"
            : "Notificações do Windows desligadas (clique para ligar)";
        // O ícone da bandeja fica à vista enquanto as notificações estiverem ligadas: é por ele que elas saem.
        if (Visible) _tray.Visible = on;
    }

    /// <summary>Uma notificação do Windows (pelo ícone da bandeja), se estiverem ligadas.</summary>
    void Notify(string title, string text, ToolTipIcon icon = ToolTipIcon.Info)
    {
        ConnectionLog.Write($"[aviso] {title}: {text}");
        if (!_settings.Notifications) return;
        _tray.Visible = true;
        _tray.ShowBalloonTip(8000, title, text, icon);
    }

    /// <summary>Captura numa conta: avisa as de nota acima do corte e as shiny, sempre com o nick da conta.</summary>
    void OnCaptured(int index, JsonElement c)
    {
        string name = _panes[index].AccountName;
        string poke = c.GetProperty("nome").GetString() ?? "?";
        bool shiny = c.GetProperty("shiny").GetBoolean();
        double? note = c.TryGetProperty("nota", out var n) && n.ValueKind == JsonValueKind.Number ? n.GetDouble() : null;
        string Details()
        {
            var parts = new List<string>();
            if (note is double v) parts.Add($"nota {v:0.000}");
            parts.Add($"P{c.GetProperty("potencia").GetInt32()}");
            if (c.TryGetProperty("iv", out var iv) && iv.ValueKind == JsonValueKind.Number) parts.Add($"IV {iv.GetInt32()}");
            if (c.TryGetProperty("qualidade", out var q) && q.ValueKind == JsonValueKind.Number) parts.Add($"Q {q.GetDouble():0.000}");
            return string.Join(" · ", parts);
        }
        if (shiny) Notify($"✨ {name} capturou um shiny!", $"Shiny {poke} (Nv {c.GetProperty("level").GetInt32()}) · {Details()}");
        else if (note is double v && v > _settings.NotifyNoteMin) Notify($"{name} capturou {poke}", Details());
    }

    // ---- conta caída ----------------------------------------------------------------------------
    // O jogo reconecta sozinho nas quedas comuns (rede, servidor reiniciando). Se a conta ficar presa
    // fora do jogo por 5 min, o deck recarrega a página dela UMA vez (seguro: fora do jogo ela não está
    // em boss nem em arena); se 5 min depois ainda não voltou, avisa. Conta aberta em outro lugar
    // (fechamento 4001) não é recarregada — o deck e o outro lugar ficariam se derrubando —, só avisada.
    static readonly TimeSpan ReloadAfter = TimeSpan.FromMinutes(5), GiveUpAfter = TimeSpan.FromMinutes(10);
    readonly HashSet<int> _reloadedDown = new(), _notifiedDown = new();

    void WatchAccounts()
    {
        for (int i = 0; i < _panes.Count; i++)
        {
            var pane = _panes[i];
            if (pane.DownSince is not DateTime since)
            {
                if (_notifiedDown.Remove(i)) ConnectionLog.Write($"{pane.AccountName}: voltou ao jogo");
                _reloadedDown.Remove(i);
                continue;
            }
            var down = DateTime.UtcNow - since;
            if (pane.LastCloseCode is 4001 or 4003)
            {
                if (_notifiedDown.Add(i))
                {
                    string why = pane.LastCloseCode == 4001
                        ? "a conta foi aberta em outro lugar (outro navegador ou aparelho); o deck não reconecta para não derrubar a outra sessão"
                        : "o jogo recusou a conexão desta rede";
                    Notify($"{pane.AccountName} saiu do jogo", why + ".", ToolTipIcon.Warning);
                    if (_panelView is not null) PanelMessage(i, "Fora do jogo: " + why + ".", error: true);
                }
                continue;
            }
            if (down >= ReloadAfter && _reloadedDown.Add(i))
            {
                ConnectionLog.Write($"{pane.AccountName}: fora do jogo há {down.TotalMinutes:0} min; recarregando a página");
                if (_panelView is not null) PanelMessage(i, "Fora do jogo há 5 min: recarreguei a página da conta.");
                pane.Reload();
            }
            else if (down >= GiveUpAfter && _notifiedDown.Add(i))
            {
                Notify($"{pane.AccountName} caiu e não voltou", $"Fora do jogo há {down.TotalMinutes:0} min, mesmo depois de recarregar. Confira a conta.", ToolTipIcon.Warning);
                if (_panelView is not null) PanelMessage(i, "Fora do jogo há 10 min, mesmo depois de recarregar. Confira a conta.", error: true);
            }
        }
    }

    // ---- o que pede a pessoa ---------------------------------------------------------------------
    // A verificação de humano (o jogo suspende as ações da conta até a pessoa responder; o deck só avisa) e o
    // limite de pokémon (desde 17/12/2026: com o Depot cheio, a captura para). Um aviso ao passar de 95% e
    // outro ao encher; volta a avisar depois que baixar.
    readonly HashSet<int> _humanNotified = new();
    readonly Dictionary<(int, bool), int> _capacityLevel = new();

    void WatchAttention()
    {
        for (int i = 0; i < _panes.Count; i++)
        {
            var pane = _panes[i];
            if (!pane.NeedsHuman) _humanNotified.Remove(i);
            else if (_humanNotified.Add(i))
                Notify($"{pane.AccountName}: confirme que você é humano", "O jogo pediu a verificação. Até você responder na janela da conta, as ações dela ficam suspensas.", ToolTipIcon.Warning);

            if (pane.Capacity is not { } c) continue;
            CheckCapacity(i, collection: false, c.Depot, c.MaxDepot, "Depot cheio", "A captura parou. Venda, oferende ou guarde pokémon na Coleção.");
            CheckCapacity(i, collection: true, c.Collection, c.MaxCollection, "Coleção cheia", "Nada novo entra nela, nem compra do Mercado.");
        }
    }

    void CheckCapacity(int i, bool collection, int count, int max, string full, string effect)
    {
        int level = count >= max ? 2 : count * 100L >= max * 95L ? 1 : 0;
        int before = _capacityLevel.GetValueOrDefault((i, collection));
        _capacityLevel[(i, collection)] = level;
        if (level <= before) return;
        string name = _panes[i].AccountName, place = collection ? "Coleção" : "Depot";
        if (level == 2) Notify($"{name}: {full}", $"{count:N0} de {max:N0}. {effect}", ToolTipIcon.Warning);
        else Notify($"{name}: {place} quase no limite", $"{count:N0} de {max:N0} pokémon.", ToolTipIcon.Info);
    }

    // ---- reciclagem ------------------------------------------------------------------------------
    // As páginas do jogo acumulam memória com as horas (as medições de 18–25/10: ~45 MB/h por conta, fora do
    // JavaScript). Passando do limite (RecycleMb, o "deck total" da barra), o deck recarrega UMA conta: a que
    // está aberta há mais tempo, só se ela estiver livre (deck.podeRecarregar: fora de boss, Arena Mística e
    // Safari, sem ler o Mercado) e não for a que a pessoa está usando (a da janela própria, ou a principal do
    // Foco com o deck em primeiro plano). Uma por vez, com 20 min entre elas.
    static readonly TimeSpan RecycleMinAge = TimeSpan.FromHours(2), RecycleGap = TimeSpan.FromMinutes(20), RecycleCheckEvery = TimeSpan.FromMinutes(1);
    DateTime _lastRecycleUtc = DateTime.MinValue, _lastRecycleCheckUtc = DateTime.MinValue;
    (string Name, double BeforeMb, DateTime AtUtc)? _recycleAfter;

    async Task RecycleIfHeavyAsync(double totalMb)
    {
        // O resultado: o total 3 min depois da recarga.
        if (_recycleAfter is { } r && DateTime.UtcNow - r.AtUtc >= TimeSpan.FromMinutes(3))
        {
            _recycleAfter = null;
            ConnectionLog.Write($"[reciclagem] {r.Name}: deck total {r.BeforeMb:0} → {totalMb:0} MB");
        }
        if (_settings.RecycleMb <= 0 || totalMb < _settings.RecycleMb) return;
        var now = DateTime.UtcNow;
        if (now - _lastRecycleUtc < RecycleGap || now - _lastRecycleCheckUtc < RecycleCheckEvery) return;
        _lastRecycleCheckUtc = now;
        bool usingDeck = ActiveForm == this && WindowState != FormWindowState.Minimized;
        var candidates = _panes
            .Where(p => p.IsOnline && p.Index != _poppedOut && !(HasMain && p.Selected && usingDeck) && now - p.LoadedAtUtc >= RecycleMinAge)
            .OrderBy(p => p.LoadedAtUtc);
        foreach (var pane in candidates)
        {
            var ok = await pane.CallAsync("podeRecarregar", new { }, TimeSpan.FromSeconds(5));
            if (ok is not { } x || !x.TryGetProperty("ok", out var v) || v.ValueKind != JsonValueKind.True) continue;
            _lastRecycleUtc = DateTime.UtcNow;
            _recycleAfter = (pane.AccountName, totalMb, _lastRecycleUtc);
            ConnectionLog.Write($"[reciclagem] {pane.AccountName}: deck em {totalMb:0} MB (limite {_settings.RecycleMb} MB), página aberta há {(now - pane.LoadedAtUtc).TotalHours:0.0} h; recarregando");
            pane.Reload();
            return;
        }
    }

    void RefreshSound()
    {
        if (_btnSound is null) return;
        bool on = _settings.Accounts.Any(a => !a.Muted);
        _btnSound.Look = on ? DeckButton.Style.On : DeckButton.Style.Plain;
        _btnSound.Pill = on ? "ON" : "OFF";
        _btnSound.Icon = on ? Icons.Volume : Icons.VolumeOff;
        _btnSound.Tip = on ? "Som ligado em alguma conta (clique para silenciar todas)" : "Todas as contas em silêncio (clique para ligar o som)";
    }

    void RefreshHunt()
    {
        bool found = _hunt is not null;
        bool on = _settings.HuntEnabled && found;
        _btnHunt.Look = on ? DeckButton.Style.On : DeckButton.Style.Plain;
        _btnHunt.Pill = !found ? "não encontrada" : _settings.HuntEnabled ? _hunt!.Version : "OFF";
        _btnHunt.Tip = !found
            ? "A extensão /hunt não foi encontrada no Chrome (setinha: escolher a pasta)."
            : (_settings.HuntEnabled ? "/hunt ligada" : "/hunt desligada") + $" · {_hunt!.Folder}\nA mudança vale quando cada conta for recarregada.";
    }

    void RefreshVote()
    {
        if (_btnVote is null) return;
        var interval = TimeSpan.FromHours(_settings.VoteIntervalHours);
        TimeSpan? left = _settings.LastVoteOpenedUtc is DateTime last ? last + interval - DateTime.UtcNow : null;
        bool ready = left is null || left <= TimeSpan.Zero;
        _btnVote.Badge = ready;
        _btnVote.Pill = ready ? null : $"{(int)left!.Value.TotalHours}h{left.Value.Minutes:00}";
        _btnVote.Tip = ready
            ? "Voto no TopIdle liberado. Abre a página de votação numa janela do deck; o voto é você que faz."
            : $"Próximo voto em {(int)left!.Value.TotalHours} h {left.Value.Minutes:00} min (intervalo de {_settings.VoteIntervalHours:0} h).";
    }

    // ------------------------------------------------------------------ Painel: ações por conta

    /// <summary>A página do Painel carregou: manda as contas e o setup de reposição de cada uma.</summary>
    void SendPanelSetup()
    {
        _panelView!.Post(new { t = "init", contas = _panes.Count, reserva = _settings.GoldReserve });
        for (int i = 0; i < _panes.Count; i++) SendPanelConfig(i);
        // O Painel (re)carregou: as contas mandam tudo de novo (sem isso, as partes pesadas só voltariam no envio
        // completo de cada minuto — ver enviarPainel no DeckScript).
        foreach (var p in _panes) if (p.PanelOn) p.SetPanel(true);
    }

    void SendPanelConfig(int i)
    {
        var a = _settings.Restock!;
        _panelView!.Post(new
        {
            t = "config",
            i,
            cfg = new { autoRestock = a.Auto, pocaoMin = a.PotionMin, pocaoCompra = a.PotionBuy, bolaMin = a.BallMin, bolaCompra = a.BallBuy, reviveMin = a.ReviveMin, reviveCompra = a.ReviveBuy },
        });
    }

    void PanelMessage(int i, string text, bool error = false) => _panelView!.SetMessage(i, text, error);

    async Task OnPanelMessageAsync(JsonElement msg)
    {
        string type = msg.GetProperty("t").GetString() ?? "";
        int i = msg.TryGetProperty("i", out var ie) && ie.ValueKind == JsonValueKind.Number ? ie.GetInt32() : -1;
        if (i >= _panes.Count) return;
        switch (type)
        {
            case "acao" when i >= 0:
                switch (msg.GetProperty("acao").GetString())
                {
                    case "hunt": await ChangeHuntAsync(i, "hunt"); break;
                    case "farm": await ChangeHuntAsync(i, "farm"); break;
                    case "custom": await GoToHuntAsync(i, msg.GetProperty("slug").GetString() ?? ""); break;
                    case "repor": await RestockNowAsync(i); break;
                    case "abrir": if (_settings.Layout == DeckLayout.Panel) ShowAccountWindow(i); else MakeMain(i); break;
                    case "sniper": OpenCockpit(i); break;
                    case "resetSessao": await PressGameButtonAsync(i, "resetSessaoJogo", "Sessão do jogo zerada."); break;
                    case "limparCapturas":
                        if (MessageBox.Show(this, $"Limpar o histórico de capturas de {_panes[i].AccountName}?\n\nÉ o mesmo botão Limpar da aba Capturas do jogo; os pokémon continuam na conta.",
                                "Limpar capturas", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes)
                            await PressGameButtonAsync(i, "limparCapturasJogo", "Histórico de capturas limpo.");
                        break;
                }
                break;

            case "auto" when i >= 0:
                var r = await _panes[i].CallAsync("automacao", new { patch = msg.GetProperty("patch") });
                if (r is not { } res) PanelMessage(i, "A conta não respondeu.", error: true);
                else if (!res.GetProperty("ok").GetBoolean())
                {
                    string why = res.GetProperty("motivo").GetString() ?? "Não mudou.";
                    PanelMessage(i, "Automações: " + why, error: true);
                    ConnectionLog.Write($"[ação] {_panes[i].AccountName}: automação recusada pelo deck ({why}) {msg.GetProperty("patch").GetRawText()}");
                }
                else
                {
                    ConnectionLog.Write($"[ação] {_panes[i].AccountName}: automação do jogo {msg.GetProperty("patch").GetRawText()}");
                }
                break;

            case "menuJogo" when i >= 0:
                // Um botão do menu do jogo (Pokédex, Mapa, Market...): a conta abre numa janela própria e o
                // botão é apertado lá — são telas do jogo.
                ShowAccountWindow(i);
                var mr = await _panes[i].CallAsync("apertarMenu", new { modal = msg.GetProperty("modal").GetString() });
                if (mr is not { } mres || !mres.GetProperty("ok").GetBoolean())
                    PanelMessage(i, "Não deu para abrir no jogo: " + (mr is { } mx && mx.TryGetProperty("motivo", out var mm) ? mm.GetString() : "a conta não respondeu") + ".", error: true);
                break;

            case "pedirHunts" when i >= 0:
                var hunts = await _panes[i].CallAsync("huntsPorRegiao", new { }, TimeSpan.FromSeconds(30));
                if (hunts is { } h && h.GetProperty("ok").GetBoolean())
                    _panelView!.Post(new { t = "hunts", i, regioes = h.GetProperty("regioes"), atual = h.GetProperty("atual") });
                else PanelMessage(i, "Não deu para carregar as hunts (a conta está logada?).", error: true);
                break;

            case "ficha":
                await ShowPokemonCardAsync(i, msg.GetProperty("nick").GetString() ?? "", msg.GetProperty("pid").GetInt64());
                break;

            case "fichaPropria" when i >= 0:
                // A ficha do próprio pokémon em campo (o clique no "Em campo" do Painel), copiada do jogo.
                var fp2 = await _panes[i].CallAsync("fichaPropria", new { }, TimeSpan.FromSeconds(15));
                _panelView!.Post(fp2 is { } r2 && r2.GetProperty("ok").GetBoolean()
                    ? new { t = "ficha", conta = i, ficha = (object)r2.GetProperty("ficha"), oficial = (object)r2.GetProperty("oficial"), erro = (string?)null }
                    : new { t = "ficha", conta = i, ficha = (object)null!, oficial = (object)null!, erro = (string?)("Não deu para abrir a ficha: " +
                        (fp2 is { } r3 && r3.TryGetProperty("motivo", out var m3) ? m3.GetString() : "a conta não respondeu") + ".") });
                break;

            case "valeApena" when i >= 0:
                // "Vale a pena?": os anúncios do Mercado contra o pokémon em campo desta conta (só lê o Mercado).
                var limite = msg.TryGetProperty("limite", out var lm) && lm.ValueKind == JsonValueKind.Object ? lm.Clone() : (JsonElement?)null;
                ConnectionLog.Write($"[ação] {_panes[i].AccountName}: Vale a pena? (lendo o Mercado; limite {(limite is { } lx ? lx.GetRawText() : "nenhum")})");
                var va = await _panes[i].CallAsync("valeApena", new { limite }, TimeSpan.FromMinutes(8));
                if (va is { } vr && vr.TryGetProperty("ok", out var vok) && vok.GetBoolean())
                {
                    ConnectionLog.Write($"[ação] {_panes[i].AccountName}: Vale a pena? {vr.GetProperty("lidos").GetInt32()} anúncios lidos, " +
                        $"{vr.GetProperty("simulados").GetInt32()} simulados em {vr.GetProperty("ms").GetInt32() / 1000} s");
                    SaveValeResult(_panes[i].AccountName, vr);
                }
                else ConnectionLog.Write($"[ação] {_panes[i].AccountName}: Vale a pena? não deu: " +
                    (va is { } vf && vf.TryGetProperty("motivo", out var vm) ? vm.GetString() : "a conta não respondeu"));
                _panelView!.Post(new { t = "vale", conta = i, dados = va is { } vx ? (object)vx : null });
                break;

            case "scout" when i >= 0:
                // Scout: o potencial dos anúncios do Mercado no Nv 1500, PvE e PvP, com os filtros da janela (só lê o Mercado).
                var filtro = msg.TryGetProperty("filtro", out var sf) && sf.ValueKind == JsonValueKind.Object ? sf.Clone() : (JsonElement?)null;
                ConnectionLog.Write($"[ação] {_panes[i].AccountName}: Scout (lendo o Mercado; filtro {(filtro is { } fx ? fx.GetRawText() : "nenhum")})");
                var sc = await _panes[i].CallAsync("scout", new { filtro }, TimeSpan.FromMinutes(8));
                if (sc is { } scr && scr.TryGetProperty("ok", out var sok) && sok.GetBoolean())
                    ConnectionLog.Write($"[ação] {_panes[i].AccountName}: Scout: {scr.GetProperty("lidos").GetInt32()} anúncios lidos, " +
                        $"{scr.GetProperty("candidatos").GetArrayLength()} na lista em {scr.GetProperty("ms").GetInt32() / 1000} s");
                else ConnectionLog.Write($"[ação] {_panes[i].AccountName}: Scout não deu: " +
                    (sc is { } sfl && sfl.TryGetProperty("motivo", out var sm) ? sm.GetString() : "a conta não respondeu"));
                _panelView!.Post(new { t = "scout", conta = i, dados = sc is { } scx ? (object)scx : null });
                break;

            case "valeAbrir" when i >= 0:
                // "Abrir no RMT": a conta numa janela própria, já na folha do anúncio (o Comprar é o do jogo).
                ShowAccountWindow(i);
                var ab = await _panes[i].CallAsync("abrirAnuncio", new { id = msg.GetProperty("id").GetInt64() });
                if (ab is not { } abr || !abr.GetProperty("ok").GetBoolean())
                    PanelMessage(i, "Não deu para abrir o anúncio: " + (ab is { } abx && abx.TryGetProperty("motivo", out var abm) ? abm.GetString() : "a conta não respondeu") + ".", error: true);
                break;

            case "valeFavoritar" when i >= 0:
                long favId = msg.GetProperty("id").GetInt64();
                bool favAtivo = msg.GetProperty("ativo").GetBoolean();
                var fav = await _panes[i].CallAsync("favoritarAnuncio", new { id = favId, ativo = favAtivo });
                bool favOk = fav is { } fr2 && fr2.GetProperty("ok").GetBoolean();
                if (favOk) ConnectionLog.Write($"[ação] {_panes[i].AccountName}: {(favAtivo ? "favoritou" : "desfavoritou")} o anúncio {favId} do RMT");
                _panelView!.Post(new
                {
                    t = "valeFav", conta = i, id = favId, ativo = favAtivo, ok = favOk,
                    motivo = favOk ? null : fav is { } fx2 && fx2.TryGetProperty("motivo", out var fm) ? fm.GetString() : "a conta não respondeu",
                });
                break;

            case "quantoLista" when i >= 0:
                // Os pokémon da conta para o "Quanto vale?" (o em campo primeiro, depois pela nota; com busca).
                var ql = await _panes[i].CallAsync("listaPokemons", new { busca = msg.TryGetProperty("busca", out var qb) ? qb.GetString() : "" });
                _panelView!.Post(new { t = "quantoLista", conta = i, dados = ql is { } qlx ? (object)qlx : null });
                break;

            case "quantoVale" when i >= 0:
                // "Quanto vale?": as vendas de 30 dias e os anúncios de agora da espécie (só lê o Mercado).
                long qpid = msg.GetProperty("pokemonId").GetInt64();
                ConnectionLog.Write($"[ação] {_panes[i].AccountName}: Quanto vale? (pokémon {qpid}; lendo a Tabela de preços)");
                var qv = await _panes[i].CallAsync("quantoVale", new { pokemonId = qpid }, TimeSpan.FromMinutes(3));
                if (qv is { } qvr && qvr.TryGetProperty("ok", out var qok) && qok.GetBoolean())
                {
                    string resumo(string moeda) => qvr.TryGetProperty(moeda, out var m) && m.ValueKind == JsonValueKind.Object && m.TryGetProperty("valor", out var v) && v.ValueKind == JsonValueKind.Number
                        ? $"{moeda} {v.GetDouble():N0} ({m.GetProperty("vendas").GetInt32()} vendas)" : $"{moeda} sem vendas";
                    ConnectionLog.Write($"[ação] {_panes[i].AccountName}: Quanto vale? {qvr.GetProperty("pokemon").GetProperty("nome").GetString()}: {resumo("ouro")}; {resumo("gemas")}");
                }
                _panelView!.Post(new { t = "quanto", conta = i, dados = qv is { } qvx ? (object)qvx : null });
                break;

            case "fichaAnuncio" when i >= 0:
                // A ficha oficial de um anúncio do RMT ("Vale a pena?"), copiada do jogo como a do log.
                var fan = await _panes[i].CallAsync("fichaDoAnuncio", new
                {
                    id = msg.GetProperty("id").GetInt64(),
                    look = msg.TryGetProperty("look", out var lk) && lk.ValueKind is JsonValueKind.Number or JsonValueKind.String ? (object)lk.Clone() : null,
                }, TimeSpan.FromSeconds(20));
                _panelView!.Post(fan is { } fa2 && fa2.GetProperty("ok").GetBoolean()
                    ? new { t = "ficha", conta = i, ficha = (object)fa2.GetProperty("ficha"), oficial = (object)fa2.GetProperty("oficial"), erro = (string?)null }
                    : new { t = "ficha", conta = i, ficha = (object)null!, oficial = (object)null!, erro = (string?)("Não deu para abrir a ficha oficial: " +
                        (fan is { } fa3 && fa3.TryGetProperty("motivo", out var fam) ? fam.GetString() : "a conta não respondeu") + ".") });
                break;

            case "fichaAcao" when i >= 0:
                // Um botão da ficha (Calcular, Comparar...): são telas do jogo. A conta abre numa janela própria
                // (o Painel fica onde está) e o botão é apertado na ficha aberta lá.
                ShowAccountWindow(i);
                // Com `anuncio`: a ficha de um anúncio do RMT ("Vale a pena?"). Sem nick/pid: a do próprio pokémon em campo.
                var fr = msg.TryGetProperty("anuncio", out var fa) && fa.ValueKind == JsonValueKind.Number
                    ? await _panes[i].CallAsync("botaoFichaDoAnuncio", new { id = fa.GetInt64(), botao = msg.GetProperty("botao").GetString() }, TimeSpan.FromSeconds(20))
                    : await _panes[i].CallAsync("abrirFichaNoJogo", new
                    {
                        nick = msg.TryGetProperty("nick", out var fn) && fn.ValueKind == JsonValueKind.String ? fn.GetString() : null,
                        pid = msg.TryGetProperty("pid", out var fp) && fp.ValueKind == JsonValueKind.Number ? fp.GetInt64() : 0,
                        botao = msg.GetProperty("botao").GetString(),
                    });
                if (fr is not { } fres || !fres.GetProperty("ok").GetBoolean())
                    _info.Text = "Não deu para abrir a ficha no jogo: " + (fr is { } x && x.TryGetProperty("motivo", out var mo) ? mo.GetString() : "a conta não respondeu") + ".";
                break;

            case "zerar":
                for (int k = 0; k < _panes.Count; k++) await PressGameButtonAsync(k, "resetSessaoJogo", "Sessão do jogo zerada.");
                _info.Text = "Reset da sessão do jogo em todas as contas.";
                break;

            case "reserva":
                _settings.GoldReserve = Math.Max(0, msg.GetProperty("valor").GetInt64());
                _settings.Save();
                break;
        }
    }

    /// <summary>
    /// A ficha do shiny do log (o link do nome, como no chat do jogo). Pede pela conta que recebeu o
    /// aviso; se ela não estiver conectada, pela primeira que estiver.
    /// </summary>
    async Task ShowPokemonCardAsync(int index, string nick, long pokemonId)
    {
        var pane = index >= 0 && _panes[index].IsOnline ? _panes[index] : _panes.FirstOrDefault(p => p.IsOnline);
        object resposta;
        if (pane is null) resposta = new { t = "ficha", erro = "Nenhuma conta conectada para pedir a ficha." };
        else
        {
            var r = await pane.CallAsync("verPokemon", new { nick, pid = pokemonId }, TimeSpan.FromSeconds(20));
            if (r is not { } res) resposta = new { t = "ficha", erro = "A conta não respondeu." };
            else if (!res.GetProperty("ok").GetBoolean())
                resposta = new { t = "ficha", erro = "Não deu para abrir a ficha: " + (res.GetProperty("motivo").GetString() ?? "erro") + "." };
            else resposta = new
            {
                t = "ficha",
                conta = _panes.IndexOf(pane),
                ficha = res.GetProperty("ficha"),
                // A janela da ficha do próprio jogo, copiada da conta (null: o Painel monta a dele).
                oficial = res.TryGetProperty("oficial", out var o) && o.ValueKind == JsonValueKind.Object ? (object)o : null,
            };
        }
        _panelView!.Post(resposta);
    }

    /// <summary>Aperta um botão do próprio jogo (RESET da Sessão, Limpar das Capturas) na conta.</summary>
    async Task PressGameButtonAsync(int index, string function, string done)
    {
        var r = await _panes[index].CallAsync(function, new { });
        if (r is not { } res) PanelMessage(index, "A conta não respondeu (está logada?).", error: true);
        else if (!res.GetProperty("ok").GetBoolean()) PanelMessage(index, res.GetProperty("motivo").GetString() ?? "O jogo não deixou.", error: true);
        else PanelMessage(index, done);
    }

    // Ritmo humano: no máximo uma troca de hunt por minuto e uma reposição a cada 5 min, por conta.
    static readonly TimeSpan HuntChangeEvery = TimeSpan.FromMinutes(1);
    static readonly TimeSpan RestockEvery = TimeSpan.FromMinutes(5);
    readonly Dictionary<(int, string), DateTime> _lastAction = new();

    /// <summary>Se a ação ainda está no intervalo mínimo, avisa na coluna e devolve false.</summary>
    bool CanAct(int index, string action, TimeSpan every, bool quiet = false)
    {
        if (_lastAction.TryGetValue((index, action), out var last) && DateTime.UtcNow - last < every)
        {
            if (quiet) return false;
            var left = every - (DateTime.UtcNow - last);
            PanelMessage(index,
                $"Espere {(left.TotalSeconds >= 60 ? $"{(int)left.TotalMinutes} min {left.Seconds:00} s" : $"{(int)left.TotalSeconds} s")} " +
                "para repetir (ritmo de uma pessoa jogando).", error: true);
            return false;
        }
        return true;
    }

    object RestockArgs(int i, string mode)
    {
        var a = _settings.Restock!;
        return new { modo = mode, pocaoMin = a.PotionMin, pocaoCompra = a.PotionBuy, bolaMin = a.BallMin, bolaCompra = a.BallBuy, reviveMin = a.ReviveMin, reviveCompra = a.ReviveBuy, reserva = _settings.GoldReserve };
    }

    static long Total(JsonElement compras) =>
        compras.EnumerateArray().Sum(c => c.GetProperty("qty").GetInt64() * c.GetProperty("preco").GetInt64());

    static string Describe(JsonElement compras) =>
        string.Join(", ", compras.EnumerateArray().Select(c => $"{c.GetProperty("qty").GetInt64():N0} {c.GetProperty("nome").GetString()}"));

    /// <summary>
    /// "Repor agora": compra a quantidade definida (poção: a melhor para o pokémon em campo; bola: a
    /// melhor do Market), mostra o plano e só compra depois da confirmação.
    /// </summary>
    async Task RestockNowAsync(int index)
    {
        var pane = _panes[index];
        if (!CanAct(index, "restock", RestockEvery)) return;
        if (!await GameCheckOkAsync(index))
        {
            PanelMessage(index, "Reposição pausada: o jogo mudou algo de que ela depende (veja a barra de status e o conexao.log).", error: true);
            return;
        }
        PanelMessage(index, "Calculando a reposição…");
        var plan = await pane.CallAsync("planoRepor", RestockArgs(index, "agora"));
        if (plan is not { } p) { PanelMessage(index, "A conta não respondeu (está logada e conectada?)", error: true); return; }
        if (!p.GetProperty("ok").GetBoolean()) { PanelMessage(index, p.GetProperty("motivo").GetString() ?? "Não deu para calcular.", error: true); return; }

        var compras = p.GetProperty("compras");
        if (compras.GetArrayLength() == 0)
        {
            PanelMessage(index, "Nada a comprar (quantidade zero ou ouro abaixo da reserva).");
            return;
        }
        var lines = new List<string>();
        if (p.TryGetProperty("pocao", out var po) && po.ValueKind == JsonValueKind.Object && p.TryGetProperty("pokemon", out var pk) && pk.ValueKind == JsonValueKind.Object)
        {
            lines.Add($"Pokémon em campo: {pk.GetProperty("nome").GetString()} ({pk.GetProperty("maxHp").GetDouble():N0} HP máximo).");
            lines.Add($"Melhor poção: {po.GetProperty("nome").GetString()} (cura {po.GetProperty("cura").GetDouble():N0}, aproveita ~{po.GetProperty("aproveita").GetDouble():N0} HP por uso).");
            if (!po.GetProperty("marcada").GetBoolean())
                lines.Add("Atenção: esta poção não está marcada nas Automações do jogo; marque-a para o jogo usá-la.");
        }
        if (p.TryGetProperty("bola", out var bo) && bo.ValueKind == JsonValueKind.Object)
        {
            lines.Add($"Melhor bola do Market: {bo.GetProperty("nome").GetString()}.");
            if (!bo.GetProperty("marcada").GetBoolean())
                lines.Add("Atenção: ela não está marcada nas Automações do jogo; marque-a para o jogo usá-la.");
        }
        if (p.TryGetProperty("revive", out var rv) && rv.ValueKind == JsonValueKind.Object)
        {
            lines.Add($"Melhor revive para este pokémon: {rv.GetProperty("nome").GetString()} (volta com {rv.GetProperty("pct").GetDouble():P0} do HP).");
            if (!rv.GetProperty("marcada").GetBoolean())
                lines.Add("Atenção: ele não está marcado nas Automações do jogo; marque-o para o jogo usá-lo.");
            else if (!rv.GetProperty("primeiro").GetBoolean())
                lines.Add("Atenção: ele não é o 1º na prioridade de revive do jogo; o jogo gasta o outro antes.");
        }
        lines.Add("");
        foreach (var c in compras.EnumerateArray())
        {
            long qty = c.GetProperty("qty").GetInt64(), price = c.GetProperty("preco").GetInt64();
            lines.Add($"• {qty:N0} × {c.GetProperty("nome").GetString()} (tem {c.GetProperty("tem").GetInt64():N0}) = {qty * price:N0} de ouro");
        }
        long total = Total(compras);
        lines.Add("");
        lines.Add($"Total: {total:N0} de ouro (a conta tem {p.GetProperty("ouro").GetDouble():N0}; reserva de {_settings.GoldReserve:N0}).");
        var answer = MessageBox.Show(this, string.Join("\n", lines) + "\n\nComprar agora?", $"Repor estoque · {pane.AccountName}",
            MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
        if (answer != DialogResult.Yes) { PanelMessage(index, "Reposição cancelada."); return; }

        var done = await pane.CallAsync("executarRepor", new { compras });
        if (done is { } d && d.GetProperty("ok").GetBoolean())
        {
            _lastAction[(index, "restock")] = DateTime.UtcNow;
            PanelMessage(index, $"Comprou {Describe(compras)} ({total:N0} de ouro) · {DateTime.Now:HH:mm}");
            ConnectionLog.Write($"[ação] {pane.AccountName}: reposição manual: {Describe(compras)} ({total:N0} de ouro)");
        }
        else
        {
            PanelMessage(index, done is { } e && e.TryGetProperty("motivo", out var m) ? m.GetString() ?? "Falhou." : "A conta não respondeu.", error: true);
        }
    }

    /// <summary>
    /// Reposição automática: para cada conta com o toggle ligado e conectada, se a poção ou a bola cair
    /// abaixo do mínimo, compra a quantidade definida. No máximo uma compra a cada 5 min por conta, e a
    /// reserva de ouro vale sempre. Roda em qualquer layout, não só no Painel.
    /// </summary>
    // ---- verificação depois das atualizações do jogo ----------------------------------------------
    // A conta confere se o que o deck usa ainda existe (DeckScript: verificarJogo). Refeita a cada
    // 30 min e logo que o jogo muda de versão; com uma falha crítica, a reposição desta conta pausa.
    static readonly TimeSpan GameCheckEvery = TimeSpan.FromMinutes(30);
    readonly Dictionary<int, (DateTime when, bool ok, string? version)> _gameChecks = new();

    static bool IsNewerVersion(string version, string? than) =>
        than is null || (Version.TryParse(version, out var v) && Version.TryParse(than, out var t) ? v > t : version != than);

    async Task<bool> GameCheckOkAsync(int index)
    {
        if (_gameChecks.TryGetValue(index, out var last) && DateTime.UtcNow - last.when < GameCheckEvery) return last.ok;
        var r = await _panes[index].CallAsync("verificarJogo", new { }, TimeSpan.FromSeconds(30));
        if (r is not { } res || !res.GetProperty("pronto").GetBoolean()) return last.ok && last.when != default; // sem resposta: fica o último resultado
        bool ok = res.GetProperty("ok").GetBoolean();
        string? version = res.TryGetProperty("versao", out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        string name = _panes[index].AccountName;
        var criticas = res.GetProperty("criticas").EnumerateArray().Select(x => x.GetString()).ToList();
        var avisos = res.GetProperty("avisos").EnumerateArray().Select(x => x.GetString()).ToList();
        bool changed = !_gameChecks.ContainsKey(index) || last.ok != ok;
        _gameChecks[index] = (DateTime.UtcNow, ok, version);

        // Só quando a versão SOBE: logo depois de uma atualização, uma conta ainda pode estar com a página antiga
        // (e outra já com a nova); comparar só "diferente" fazia o aviso ir e voltar entre as duas.
        if (version is not null && IsNewerVersion(version, _settings.LastGameVersion))
        {
            ConnectionLog.Write($"[jogo] versão {_settings.LastGameVersion ?? "?"} → {version}; verificação: {(ok && avisos.Count == 0 ? "tudo certo" : "ver abaixo")}");
            _info.Text = $"O jogo atualizou (v{version}); o deck conferiu: {(ok ? avisos.Count == 0 ? "tudo certo" : $"{avisos.Count} aviso(s), a reposição segue" : "a reposição automática pausou")}.";
            _settings.LastGameVersion = version;
            _settings.Save();
        }
        if (changed || !ok)
        {
            if (criticas.Count > 0) ConnectionLog.Write($"[jogo] {name}: reposição pausada; faltou: {string.Join("; ", criticas)}");
            if (avisos.Count > 0) ConnectionLog.Write($"[jogo] {name}: avisos: {string.Join("; ", avisos)}");
        }
        if (!ok && changed)
        {
            PanelMessage(index, "O jogo mudou algo de que a reposição depende; a reposição automática desta conta está pausada até o deck ser atualizado.", error: true);
            Notify($"{name}: reposição automática pausada", $"O jogo mudou algo de que ela depende ({string.Join("; ", criticas)}).", ToolTipIcon.Warning);
            _info.Text = $"{name}: reposição automática pausada (o jogo mudou: {string.Join("; ", criticas)}).";
        }
        return ok;
    }

    readonly Dictionary<int, string> _restockWarnings = new();

    async Task AutoRestockAsync(int? onlyIndex = null)
    {
        for (int i = 0; i < _panes.Count; i++)
        {
            if (onlyIndex is int only && only != i) continue;
            var pane = _panes[i];
            if (!_settings.Restock!.Auto || !pane.IsOnline || pane.NeedsHuman || !CanAct(i, "restock", RestockEvery, quiet: true)) continue;
            if (!await GameCheckOkAsync(i)) continue; // o jogo mudou algo de que a reposição depende: pausa

            var plan = await pane.CallAsync("planoRepor", RestockArgs(i, "auto"));
            if (plan is not { } p || !p.GetProperty("ok").GetBoolean()) continue;
            var compras = p.GetProperty("compras");
            // A melhor escolha não está marcada no jogo: avisa (uma vez por mudança) em vez de comprar à toa.
            string warn = p.TryGetProperty("avisos", out var av) ? string.Join("; ", av.EnumerateArray().Select(x => x.GetString())) : "";
            if (warn.Length > 0 && _restockWarnings.GetValueOrDefault(i) != warn)
            {
                _restockWarnings[i] = warn;
                PanelMessage(i, "Reposição: " + warn + (warn.Contains("não está marcad") ? ". Marque nas Automações para o deck repor." : "."), error: true);
                ConnectionLog.Write($"[ação] {pane.AccountName}: reposição sem comprar: {warn}");
            }
            else if (warn.Length == 0) _restockWarnings.Remove(i);
            if (compras.GetArrayLength() == 0) continue;

            var done = await pane.CallAsync("executarRepor", new { compras });
            if (done is { } d && d.GetProperty("ok").GetBoolean())
            {
                _lastAction[(i, "restock")] = DateTime.UtcNow;
                long total = Total(compras);
                PanelMessage(i, $"Reposição automática: {Describe(compras)} ({total:N0} de ouro) · {DateTime.Now:HH:mm}");
                ConnectionLog.Write($"[ação] {pane.AccountName}: reposição automática: {Describe(compras)} ({total:N0} de ouro)" +
                                    (p.TryGetProperty("porque", out var pq) && pq.GetString() is { Length: > 0 } why ? $" — {why}" : ""));
            }
        }
    }

    /// <summary>Melhor hunt (o 1º do /hunt por XP/h) ou melhor farm (o 1º por ouro/h), pulando hunts com risco de morrer.</summary>
    async Task ChangeHuntAsync(int index, string kind)
    {
        var pane = _panes[index];
        if (!CanAct(index, "hunt", HuntChangeEvery)) return;
        PanelMessage(index, "Consultando o /hunt e esperando o intervalo entre ondas (até 3 min)…");
        var result = await pane.CallAsync("trocarHunt", new { tipo = kind }, TimeSpan.FromSeconds(200));
        ReportHuntChange(index, result, kind == "farm" ? "ouroH" : "xpH", kind == "farm" ? "melhor farm" : "melhor hunt");
    }

    /// <summary>Custom hunt: vai para a hunt escolhida na lista do Painel (sem ranking), com as mesmas regras.</summary>
    async Task GoToHuntAsync(int index, string slug)
    {
        var pane = _panes[index];
        if (!CanAct(index, "hunt", HuntChangeEvery)) return;
        PanelMessage(index, "Esperando o intervalo entre ondas para ir à hunt escolhida (até 3 min)…");
        var result = await pane.CallAsync("irParaHunt", new { slug }, TimeSpan.FromSeconds(200));
        ReportHuntChange(index, result, null, "custom hunt");
    }

    void ReportHuntChange(int index, JsonElement? result, string? metricKey, string label)
    {
        if (result is not { } r) { PanelMessage(index, "A conta não respondeu (está logada e com o /hunt ligado?)", error: true); return; }
        if (!r.GetProperty("ok").GetBoolean()) { PanelMessage(index, r.GetProperty("motivo").GetString() ?? "Não deu para trocar.", error: true); return; }
        var alvo = r.GetProperty("alvo");
        string name = alvo.GetProperty("nome").GetString() ?? "";
        string metric = metricKey is not null && alvo.TryGetProperty(metricKey, out var mv) && mv.ValueKind == JsonValueKind.Number
            ? $" ({Big(mv.GetDouble())} {(metricKey == "ouroH" ? "ouro/h" : "XP/h")})"
            : "";
        if (r.TryGetProperty("ja", out var ja) && ja.GetBoolean())
        {
            PanelMessage(index, $"Já está em {name}{metric}.");
            return;
        }
        _lastAction[(index, "hunt")] = DateTime.UtcNow;
        double waited = r.TryGetProperty("esperouMs", out var w) ? w.GetDouble() / 1000 : 0;
        _panelView!.SetMessage(index, $"Indo para {name}{metric}" + (waited >= 1 ? $", depois de esperar {waited:0} s o fim da onda." : "."),
            arrivalSlug: alvo.TryGetProperty("slug", out var sl) ? sl.GetString() : null, arrivalName: name);
        ConnectionLog.Write($"[ação] {_panes[index].AccountName}: {label} → {name}{metric}");
    }

    /// <summary>25.511.402 → "25,5 M"; 925.000 → "925 mil".</summary>
    static string Big(double v)
    {
        var br = System.Globalization.CultureInfo.GetCultureInfo("pt-BR");
        double a = Math.Abs(v);
        string sign = v < 0 ? "−" : "";
        if (a >= 1e9) return sign + (a / 1e9).ToString("0.##", br) + " bi";
        if (a >= 1e6) return sign + (a / 1e6).ToString("0.#", br) + " M";
        if (a >= 1e4) return sign + (a / 1e3).ToString("0", br) + " mil";
        return sign + a.ToString("N0", br);
    }

    // ------------------------------------------------------------------ votação

    void OpenTwitch()
    {
        if (_env is null) return;
        if (_twitchWindow is { IsDisposed: false } open) { open.BringUp(); return; } // também a escondida pelo ×
        _twitchWindow = new TwitchWindow(_env, Icon);
        _twitchWindow.FormClosed += (_, _) => { _twitchWindow = null; RefreshTwitch(); };
        _twitchWindow.Show();
        _twitchWindow.Update(TwitchOfMain);
        RefreshTwitch();
    }

    TwitchState? TwitchOfMain => _settings.TwitchAccount >= 0 && _settings.TwitchAccount < _panes.Count ? _panes[_settings.TwitchAccount].Twitch : null;

    /// <summary>O botão Twitch e a janela acompanham o bônus da conta vinculada (chamado a cada 2 s).</summary>
    void RefreshTwitch()
    {
        if (_btnTwitch is null) return;
        var s = TwitchOfMain;
        var live = s?.Best;
        string name = _settings.TwitchAccount < _panes.Count ? _panes[_settings.TwitchAccount].AccountName : "?";
        if (s?.Active == true) { _btnTwitch.Look = DeckButton.Style.On; _btnTwitch.Pill = $"+{s.Pct:0.#}%"; }
        else if (live is not null) { _btnTwitch.Look = DeckButton.Style.Plain; _btnTwitch.Pill = "AO VIVO"; }
        else { _btnTwitch.Look = DeckButton.Style.Plain; _btnTwitch.Pill = "OFF"; }
        _btnTwitch.Badge = live is not null && s?.Active != true;
        _btnTwitch.Tip = s is null ? $"Twitch: esperando o jogo de {name}."
            : !s.Linked ? $"{name} não está vinculada à Twitch (vincule pelo jogo). ▾: escolher a conta."
            : s.Active ? $"Bônus da Twitch valendo em {name}: {s.BonusText}. Clique para abrir a live e juntar mais pontos."
            : live is not null ? $"Live oficial no ar ({live.Nome}): clique para assistir pelo deck (sem som, 160p) e juntar pontos do canal; resgate na live para o bônus cair em {name}."
            : $"Nenhuma live oficial no ar. A janela abre a live sozinha quando uma começar. ▾: conta vinculada ({name}).";
        _twitchWindow?.Update(s);
        // O bônus ligou ou acabou: vai para o diário.
        bool? active = s is { Linked: true } ? s.Active : null;
        if (active is not null && active != _lastTwitchActive)
        {
            if (_lastTwitchActive is not null || active == true)
                ConnectionLog.Write(active == true ? $"[twitch] bônus valendo em {name}: {s!.BonusText}" : $"[twitch] bônus acabou em {name}");
            _lastTwitchActive = active;
        }
    }

    bool? _lastTwitchActive;

    void OpenVote(string url, bool anonymous)
    {
        if (_env is null) return;
        if (_voteWindow is { IsDisposed: false } open && open.Anonymous == anonymous)
        {
            open.Open(url);
        }
        else
        {
            _voteWindow?.Close();
            _voteWindow = new VoteWindow(_env, url, anonymous, Icon);
            _voteWindow.FormClosed += (_, _) => _voteWindow = null;
            _voteWindow.Show();
        }
        _settings.LastVoteOpenedUtc = DateTime.UtcNow;
        _settings.Save();
        RefreshVote();
    }

    // ------------------------------------------------------------------ /hunt

    void LoadHunt(bool showErrors)
    {
        try
        {
            _hunt = HuntExtension.Load(_settings.HuntPath);
        }
        catch (Exception ex) when (ex is HuntNotFoundException or IOException or UnauthorizedAccessException or System.Text.Json.JsonException)
        {
            _hunt = null;
            if (showErrors)
                MessageBox.Show(this, ex.Message, "/hunt", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        RefreshHunt();
    }

    async Task ApplyHuntAsync()
    {
        string? script = _settings.HuntEnabled ? _hunt?.Script : null;
        foreach (var pane in _panes) await pane.SetHuntScriptAsync(script);
        _info.Text = "/hunt: a mudança vale quando cada conta for recarregada (⟳).";
    }

    async Task PickHuntFolderAsync()
    {
        using var dialog = new FolderBrowserDialog
        {
            Description = "Pasta da extensão /hunt (a que tem o manifest.json)",
            UseDescriptionForTitle = true,
        };
        if (dialog.ShowDialog(this) != DialogResult.OK) return;
        _settings.HuntPath = dialog.SelectedPath;
        _settings.Save();
        LoadHunt(showErrors: true);
        await ApplyHuntAsync();
    }

    // ------------------------------------------------------------------ CPU e RAM

    void BuildStatusBar()
    {
        _status.Items.Add(_info);
        for (int i = 0; i < _accountLabels.Length; i++)
        {
            _accountLabels[i] = new ToolStripStatusLabel($"{_panes[i].AccountName}: –")
            {
                BorderSides = ToolStripStatusLabelBorderSides.Left,
                ToolTipText = $"Conta {i + 1}",
            };
            _status.Items.Add(_accountLabels[i]);
        }
        _sharedLabel.BorderSides = ToolStripStatusLabelBorderSides.Left;
        _sharedLabel.ToolTipText = "Processos divididos entre as contas: navegador, GPU, rede e o próprio deck";
        _totalLabel.BorderSides = ToolStripStatusLabelBorderSides.Left;
        _status.Items.Add(_sharedLabel);
        _status.Items.Add(_totalLabel);
    }

    async Task SampleResourcesAsync()
    {
        if (_env is null || _sampling) return;
        _sampling = true;
        try
        {
            var s = await _monitor.SampleAsync(_env, _panes);
            for (int i = 0; i < _accountLabels.Length; i++)
            {
                _accountLabels[i].Text = $"{_panes[i].AccountName}: {s.AccountCpu[i]:0.0}% · JS {s.AccountMb[i]:0} MB";
            }
            _sharedLabel.Text = $"Navegador, GPU e extensões: {s.SharedCpu:0.0}%";
            // O Painel: na barra e, a cada 10 min, no diário (para comparar versões).
            if (_panelView is not null && await _panelView.MetricsAsync() is { } pm)
            {
                _sharedLabel.Text += $" · Painel: JS {pm.HeapMb:0} MB";
                if (DateTime.Now - _lastPanelLog >= TimeSpan.FromMinutes(10))
                {
                    _lastPanelLog = DateTime.Now;
                    ConnectionLog.Write($"[medida] Painel: JS {pm.HeapMb:0.0} MB · {pm.Nodes} elementos · {pm.Documents} documento(s) · deck total {s.TotalMb:0} MB");
                }
            }
            _totalLabel.Text = $"Total: {s.TotalMb:0} MB · {s.TotalCpu:0.0}% CPU";
            // As contas, a cada hora, no diário: a memória do JavaScript e o DOM de cada página, para separar o
            // que cresce no código do jogo do que cresce fora dele (imagens, desenho, GPU).
            if (DateTime.Now - _lastAccountsLog >= TimeSpan.FromHours(1) && s.Pages.Any(p => p is not null))
            {
                _lastAccountsLog = DateTime.Now;
                var partes = _panes.Select((p, i) => s.Pages[i] is { } m
                    ? $"{p.AccountName} JS {m.HeapMb:0}/{m.HeapTotalMb:0} MB, {m.Nodes} nós, {m.Documents} doc, {m.Listeners} ouvintes, aberta há {(DateTime.UtcNow - p.LoadedAtUtc).TotalHours:0.0} h"
                    : $"{p.AccountName} sem resposta");
                ConnectionLog.Write($"[medida] contas: {string.Join(" | ", partes)} · deck total {s.TotalMb:0} MB");
            }
            await RecycleIfHeavyAsync(s.TotalMb);
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            // Ambiente encerrando; a próxima amostra resolve.
        }
        finally
        {
            _sampling = false;
        }
    }

    // ------------------------------------------------------------------ bandeja e fechamento

    void BuildTray()
    {
        _tray.Icon = Icon;
        _tray.Text = "PokeIdleDeck";
        var menu = new ContextMenuStrip();
        menu.Items.Add("Mostrar", null, (_, _) => RestoreFromTray());
        menu.Items.Add("Sair", null, (_, _) => Close());
        _tray.ContextMenuStrip = menu;
        _tray.DoubleClick += (_, _) => RestoreFromTray();
        _tray.BalloonTipClicked += (_, _) => { if (!Visible) RestoreFromTray(); else Activate(); };
        _tray.Visible = _settings.Notifications;
    }

    /// <summary>Só pelo botão "Bandeja": minimizar normal mantém o deck na barra de tarefas.</summary>
    void HideToTray()
    {
        if (WindowState != FormWindowState.Minimized) _stateBeforeTray = WindowState;
        _tray.Visible = true;
        Hide();
        ConnectionLog.Write("deck escondido na bandeja");
        if (!_trayTipShown)
        {
            _trayTipShown = true;
            _tray.ShowBalloonTip(3000, "PokeIdleDeck", "O jogo continua rodando. Clique duas vezes aqui para voltar.", ToolTipIcon.Info);
        }
    }

    void RestoreFromTray()
    {
        Show();
        WindowState = _stateBeforeTray;
        Activate();
        _tray.Visible = _settings.Notifications;
        ConnectionLog.Write("deck restaurado da bandeja");
    }

    /// <summary>Minimizado ou na bandeja: nenhuma conta precisa desenhar (ver <see cref="AccountPane.WindowHidden"/>).</summary>
    void UpdatePanesWindowHidden()
    {
        bool hidden = !Visible || WindowState == FormWindowState.Minimized;
        foreach (var pane in _panes) pane.WindowHidden = hidden && pane.Index != _poppedOut;
    }

    protected override void OnVisibleChanged(EventArgs e)
    {
        base.OnVisibleChanged(e);
        UpdatePanesWindowHidden();
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        UpdatePanesWindowHidden();
        if (WindowState == _lastWindowState) return;
        if (WindowState == FormWindowState.Minimized) ConnectionLog.Write("deck minimizado");
        else if (_lastWindowState == FormWindowState.Minimized) ConnectionLog.Write("deck restaurado");
        if (WindowState != FormWindowState.Minimized) _stateBeforeTray = WindowState;
        _lastWindowState = WindowState;
    }

    void RestoreWindowPlacement()
    {
        StartPosition = FormStartPosition.Manual;
        var saved = _settings.WindowBounds is { Length: 4 } b ? new Rectangle(b[0], b[1], b[2], b[3]) : Rectangle.Empty;
        // Só reaproveita a posição salva se ela ainda cai numa tela (monitor desligado, resolução nova).
        bool visible = saved.Width >= MinimumSize.Width && saved.Height >= MinimumSize.Height &&
                       Screen.AllScreens.Any(s => s.WorkingArea.IntersectsWith(saved));
        if (visible)
        {
            Bounds = saved;
        }
        else
        {
            var work = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1440, 920);
            Bounds = new Rectangle(work.X + work.Width / 10, work.Y + work.Height / 10, work.Width * 8 / 10, work.Height * 8 / 10);
        }
        WindowState = _settings.WindowMaximized ? FormWindowState.Maximized : FormWindowState.Normal;
        if (_settings.Layout == DeckLayout.Panel)
        {
            _stateBeforePanel = WindowState;
            WindowState = FormWindowState.Normal;
            Bounds = PanelBounds();
        }
        _lastWindowState = WindowState;
        _stateBeforeTray = WindowState;
    }

    void SaveWindowPlacement()
    {
        var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        if (_settings.Layout == DeckLayout.Panel)
        {
            // No Painel, guarda só a janela do Painel; a dos outros layouts fica como estava.
            _settings.PanelBounds = new[] { bounds.X, bounds.Y, bounds.Width, bounds.Height };
            return;
        }
        _settings.WindowBounds = new[] { bounds.X, bounds.Y, bounds.Width, bounds.Height };
        _settings.WindowMaximized = WindowState == FormWindowState.Maximized ||
            (WindowState == FormWindowState.Minimized && _stateBeforeTray == FormWindowState.Maximized) ||
            (!Visible && _stateBeforeTray == FormWindowState.Maximized);
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!_closeConfirmed && e.CloseReason == CloseReason.UserClosing)
        {
            if (!Visible) RestoreFromTray();
            var answer = MessageBox.Show(this,
                "Fechar o PokeIdleDeck desconecta todas as contas.\n\n" +
                "Na hunt isso não custa nada: o jogo segura a conta por 90 s e depois a manda ao Centro.\n" +
                "Mas uma conta que estiver num boss, na Arena Mística ou no Safari perde a entrada.\n\n" +
                "Fechar mesmo assim?\n\n" +
                "Dica: minimizado, o jogo continua rodando.",
                "Fechar o PokeIdleDeck", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2);
            if (answer != DialogResult.Yes)
            {
                e.Cancel = true;
                return;
            }
            _closeConfirmed = true;
        }

        _monitorTimer.Stop();
        _voteWindow?.Close();
        SaveWindowPlacement();
        _settings.Save();
        _tray.Visible = false;
        ConnectionLog.Write("deck fechado");
        base.OnFormClosing(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _monitorTimer.Dispose();
            _autoRestockTimer.Dispose();
            _tray.Dispose();
            _tips.Dispose();
        }
        base.Dispose(disposing);
    }
}
