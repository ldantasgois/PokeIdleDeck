using System.Text.Json;

namespace PokeIdleDeck;

public sealed class AccountSettings
{
    public string Name { get; set; } = "";

    /// <summary>A versão da Rotom Sniper que o deck instalou no perfil desta conta (reinstala quando muda).</summary>
    public string? SniperVersion { get; set; }

    /// <summary>O nick do jogador nesta conta (vem do jogo); aparece no lugar de "Conta N".</summary>
    public string? Nick { get; set; }

    /// <summary>Economia travada nesta conta (💤 do cabeçalho), independente da economia geral.</summary>
    public bool Economy { get; set; }

    public bool Muted { get; set; }

    // ---- reposição (Painel). Com o automático ligado, o deck repõe quando cai abaixo do mínimo.

    public bool AutoRestock { get; set; }
    public int PotionMin { get; set; } = 500;
    public int PotionBuy { get; set; } = 1000;
    public int BallMin { get; set; } = 1000;
    public int BallBuy { get; set; } = 2000;

    /// <summary>Revive: só compra o marcado nas automações do jogo (o mais barato, se houver dois).</summary>
    public int ReviveMin { get; set; } = 10;
    public int ReviveBuy { get; set; } = 20;
}

/// <summary>Preferências do deck, gravadas em %LOCALAPPDATA%\PokeIdleDeck\settings.json.</summary>
public sealed class AppSettings
{
    public const int AccountCount = 4;

    public List<AccountSettings> Accounts { get; set; } = new();
    public DeckLayout Layout { get; set; } = DeckLayout.Panel;

    /// <summary>A conta selecionada; nos layouts "Principal + 3" e "Foco", é a que fica grande.</summary>
    public int SelectedAccount { get; set; }

    public bool HuntEnabled { get; set; } = true;

    /// <summary>Pasta da extensão /hunt. Vazio: procura a versão mais nova instalada no Chrome.</summary>
    public string? HuntPath { get; set; }

    /// <summary>
    /// Economia geral (🔋): todas as contas em economia, menos a que o usuário acordou clicando nela;
    /// sair do deck põe todas para dormir de novo.
    /// </summary>
    public bool AutoEconomy { get; set; }

    /// <summary>Na economia, a foto da conta é tirada a cada tantos milissegundos.</summary>
    public int EconomyFrameMs { get; set; } = 2000;

    /// <summary>Limite de quadros por segundo das contas fora da economia (0 = taxa do monitor).</summary>
    public int FpsLimit { get; set; } = 30;

    /// <summary>
    /// Pausa as animações decorativas infinitas da interface do jogo (brilhos, pulsos). Elas rodam na
    /// taxa do monitor e eram o maior consumo de CPU do deck (~31% → ~3% com 4 contas).
    /// </summary>
    public bool PauseAnimations { get; set; } = true;

    /// <summary>
    /// Desliga nas contas a iluminação por horário e a decoração das festas (opções do próprio jogo): a luz é
    /// refeita a cada quadro do entardecer à manhã. Ver <c>deck.visualLeve</c> no DeckScript.
    /// </summary>
    public bool LightVisuals { get; set; } = true;

    /// <summary>
    /// Zoom de cada lugar de cada layout (ver <see cref="ZoomKey"/>). Uma coluna de 860 px a 75% "vira"
    /// 1150 px para o jogo, que então usa o layout de computador em vez do de celular.
    /// </summary>
    public Dictionary<string, double> Zoom { get; set; } = new();

    static readonly Dictionary<string, double> DefaultZoom = new()
    {
        ["Grid"] = 1.0,
        ["Columns"] = 0.75,
        ["ColumnsOptimized"] = 0.75,
        ["Principal.Main"] = 1.0,
        ["Principal.Side"] = 0.6,
        ["Focus.Main"] = 1.0,
        ["Focus.Side"] = 0.35,
        ["Tabs"] = 1.0,
    };

    /// <summary>"Columns", "Principal.Main", "Focus.Side"...: o lugar que uma conta ocupa no layout.</summary>
    public static string ZoomKey(DeckLayout layout, bool main) => layout switch
    {
        DeckLayout.Principal or DeckLayout.Focus => $"{layout}.{(main ? "Main" : "Side")}",
        _ => layout.ToString(),
    };

    public double GetZoom(string key) =>
        Zoom.TryGetValue(key, out double z) ? z : DefaultZoom.GetValueOrDefault(key, 1.0);

    // ---- Painel (visualizador só de texto)

    /// <summary>Ouro que a reposição nunca gasta (vale para todas as contas).</summary>
    public long GoldReserve { get; set; } = 1_000_000;

    /// <summary>Posição e tamanho da janela no modo Painel (ele abre em janela, não maximizado).</summary>
    public int[]? PanelBounds { get; set; }

    // ---- votação no TopIdle

    /// <summary>Intervalo entre votos no TopIdle (o PokeIdle está no plano Master: 12 h).</summary>
    public double VoteIntervalHours { get; set; } = 12;

    /// <summary>Quando a janela de votação foi aberta pela última vez (UTC).</summary>
    public DateTime? LastVoteOpenedUtc { get; set; }

    /// <summary>
    /// A reposição, UMA para todas as contas (desde 20/10/2026; antes era por conta e os valores de cada conta
    /// ficam só para a migração). Configurada na barra do deck, vale em qualquer layout.
    /// </summary>
    public RestockSettings? Restock { get; set; }

    /// <summary>A conta do jogo vinculada à Twitch do usuário (a janela Twitch segue o bônus dela). 0 = Conta 1.</summary>
    public int TwitchAccount { get; set; }

    /// <summary>Notificações do Windows (capturas boas, shiny, conta caída, reposição pausada).</summary>
    public bool Notifications { get; set; } = true;

    /// <summary>O vigia: reabre o deck se ele cair (ver <see cref="Watchdog"/>). No ▾ do Bandeja.</summary>
    public bool Watchdog { get; set; } = true;

    /// <summary>A conta em que a Rotom Sniper fica instalada (só uma, desde 23/10/2026; padrão: a Conta 1, a principal).</summary>
    public int SniperAccount { get; set; }

    /// <summary>
    /// A reciclagem: com o "deck total" acima disto (MB), o deck recarrega a conta aberta há mais tempo, livre
    /// e fora de boss/Arena/Safari (ver MainForm.RecycleIfHeavyAsync). 0 desliga. Depois de um reinício o deck
    /// fica em ~1,3–1,7 GB; numa noite inteira passava de 2,6 GB.
    /// </summary>
    public int RecycleMb { get; set; } = 2500;

    /// <summary>Avisa as capturas com nota acima disto.</summary>
    public double NotifyNoteMin { get; set; } = 4.0;

    /// <summary>A versão do jogo (o ?v= do app.js) na última verificação, para avisar quando ele atualiza.</summary>
    public string? LastGameVersion { get; set; }

    public bool WindowMaximized { get; set; } = true;

    /// <summary>Posição e tamanho da janela restaurada: [x, y, largura, altura].</summary>
    public int[]? WindowBounds { get; set; }

    /// <summary>
    /// %LOCALAPPDATA%\PokeIdleDeck. A variável POKEIDLEDECK_DATA troca a pasta (testes, ou um segundo
    /// deck com outras contas), e cada pasta tem a sua própria trava de instância única.
    /// </summary>
    public static string DataDir { get; } =
        Environment.GetEnvironmentVariable("POKEIDLEDECK_DATA") is { Length: > 0 } custom
            ? Path.GetFullPath(custom)
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PokeIdleDeck");

    static string FilePath => Path.Combine(DataDir, "settings.json");

    static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        Converters = { new System.Text.Json.Serialization.JsonStringEnumConverter() },
    };

    public static AppSettings Load()
    {
        AppSettings s;
        try
        {
            s = File.Exists(FilePath)
                ? JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(FilePath), JsonOptions) ?? new()
                : new();
        }
        catch (Exception)
        {
            // Arquivo corrompido: começa do zero em vez de não abrir.
            s = new();
        }

        while (s.Accounts.Count < AccountCount) s.Accounts.Add(new AccountSettings());
        if (s.Accounts.Count > AccountCount) s.Accounts.RemoveRange(AccountCount, s.Accounts.Count - AccountCount);
        for (int i = 0; i < AccountCount; i++)
        {
            if (string.IsNullOrWhiteSpace(s.Accounts[i].Name)) s.Accounts[i].Name = $"Conta {i + 1}";
        }
        foreach (string key in s.Zoom.Keys.ToList())
        {
            if (s.Zoom[key] is <= 0.2 or > 3) s.Zoom.Remove(key);
        }
        s.SelectedAccount = Math.Clamp(s.SelectedAccount, 0, AccountCount - 1);
        s.EconomyFrameMs = Math.Clamp(s.EconomyFrameMs, 250, 60_000);
        s.FpsLimit = Math.Clamp(s.FpsLimit, 0, 240);
        s.VoteIntervalHours = Math.Clamp(s.VoteIntervalHours, 1, 48);
        if (s.Layout == DeckLayout.Principal) s.Layout = DeckLayout.Grid;
        if (s.Layout == DeckLayout.Tabs) s.Layout = DeckLayout.Focus;
        // O "4 colunas" sem otimizar saiu em 22/10/2026 (o usuário só usa o otimizado): quem estava nele vai para lá.
        if (s.Layout == DeckLayout.Columns) s.Layout = DeckLayout.ColumnsOptimized;
        // Só o Painel e o Foco desde 23/10/2026: quem estava na Grade 2x2 ou nas 4 colunas vai para o Painel.
        if (s.Layout is DeckLayout.Grid or DeckLayout.ColumnsOptimized) s.Layout = DeckLayout.Panel;
        s.GoldReserve = Math.Max(0, s.GoldReserve);
        // Migração: a reposição por conta vira uma só, com os valores da Conta 1 (o usuário usava os mesmos
        // em todas) e ligada se estava ligada em alguma.
        if (s.Restock is null)
        {
            var a0 = s.Accounts[0];
            s.Restock = new RestockSettings
            {
                Auto = s.Accounts.Any(a => a.AutoRestock),
                PotionMin = a0.PotionMin, PotionBuy = a0.PotionBuy, BallMin = a0.BallMin, BallBuy = a0.BallBuy,
                ReviveMin = a0.ReviveMin, ReviveBuy = a0.ReviveBuy,
            };
        }
        s.Restock.Clamp();
        foreach (var a in s.Accounts)
        {
            a.PotionMin = Math.Clamp(a.PotionMin, 0, 100_000);
            a.PotionBuy = Math.Clamp(a.PotionBuy, 0, 10_000);
            a.BallMin = Math.Clamp(a.BallMin, 0, 100_000);
            a.BallBuy = Math.Clamp(a.BallBuy, 0, 10_000);
            a.ReviveMin = Math.Clamp(a.ReviveMin, 0, 10_000);
            a.ReviveBuy = Math.Clamp(a.ReviveBuy, 0, 1_000);
        }
        return s;
    }

    public void Save()
    {
        try
        {
            Directory.CreateDirectory(DataDir);
            File.WriteAllText(FilePath, JsonSerializer.Serialize(this, JsonOptions));
        }
        catch (IOException)
        {
            // Preferência não salva não pode derrubar o deck.
        }
    }
}

/// <summary>
/// Grid: 2x2. Columns: 4 lado a lado, em pé. Focus: uma quase na tela toda, 3 miniaturas numa barra
/// lateral. Panel: só os números do jogo, em texto, numa janela (as contas rodam escondidas).
/// Principal e Tabs saíram; continuam aqui só para ler configurações antigas.
/// </summary>
/// <summary>A reposição (poção, bola, revive) que vale para todas as contas.</summary>
public sealed class RestockSettings
{
    public bool Auto { get; set; }
    public int PotionMin { get; set; } = 500;
    public int PotionBuy { get; set; } = 1000;
    public int BallMin { get; set; } = 1000;
    public int BallBuy { get; set; } = 2000;
    public int ReviveMin { get; set; } = 10;
    public int ReviveBuy { get; set; } = 20;

    public void Clamp()
    {
        PotionMin = Math.Clamp(PotionMin, 0, 100_000);
        PotionBuy = Math.Clamp(PotionBuy, 0, 10_000);
        BallMin = Math.Clamp(BallMin, 0, 100_000);
        BallBuy = Math.Clamp(BallBuy, 0, 10_000);
        ReviveMin = Math.Clamp(ReviveMin, 0, 10_000);
        ReviveBuy = Math.Clamp(ReviveBuy, 0, 1_000);
    }
}

public enum DeckLayout { Grid, Columns, Principal, Focus, Tabs, Panel, ColumnsOptimized }
