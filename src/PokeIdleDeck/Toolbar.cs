using System.Drawing.Drawing2D;

namespace PokeIdleDeck;

/// <summary>Cores da barra (tema escuro, como a barra de status).</summary>
static class BarColors
{
    public static readonly Color Bar = Color.FromArgb(30, 32, 38);
    public static readonly Color Group = Color.FromArgb(42, 45, 53);
    public static readonly Color GroupLabel = Color.FromArgb(139, 143, 153);

    public static readonly Color Button = Color.FromArgb(35, 38, 45);
    public static readonly Color ButtonHover = Color.FromArgb(48, 52, 61);
    public static readonly Color ButtonBorder = Color.FromArgb(58, 62, 72);
    public static readonly Color ButtonText = Color.FromArgb(154, 160, 170);

    public static readonly Color On = Color.FromArgb(23, 61, 51);
    public static readonly Color OnHover = Color.FromArgb(29, 77, 64);
    public static readonly Color OnBorder = Color.FromArgb(47, 143, 111);
    public static readonly Color OnText = Color.FromArgb(159, 225, 203);
    public static readonly Color OnPill = Color.FromArgb(15, 110, 86);
    public static readonly Color OnPillText = Color.FromArgb(225, 245, 238);
    public static readonly Color OffPill = Color.FromArgb(58, 62, 72);
    public static readonly Color OffPillText = Color.FromArgb(199, 202, 209);

    public static readonly Color Selected = Color.FromArgb(38, 48, 74);
    public static readonly Color SelectedBorder = Color.FromArgb(91, 127, 209);
    public static readonly Color SelectedText = Color.FromArgb(181, 212, 244);

    public static readonly Color Badge = Color.FromArgb(226, 75, 74);
}

/// <summary>
/// Botão da barra: ícone desenhado, texto opcional, "pílula" de estado (ON/OFF, versão...) e, se tiver
/// menu, uma setinha que o abre. <see cref="Look"/> diz se está ligado (verde), selecionado (azul) ou neutro.
/// </summary>
sealed class DeckButton : Control
{
    public enum Style { Plain, On, Selected }

    readonly ToolTip _tip;
    Style _look;
    string? _pill;
    bool _badge;
    bool _hover;
    bool _hoverChevron;

    Action<Graphics, RectangleF, Color>? _icon;

    public Action<Graphics, RectangleF, Color>? Icon
    {
        get => _icon;
        set { _icon = value; Relayout(); UpdateTip(); }
    }
    public ContextMenuStrip? Menu { get; init; }

    public Style Look { get => _look; set { _look = value; Invalidate(); } }
    public string? Pill { get => _pill; set { _pill = value; Relayout(); } }
    public bool Badge { get => _badge; set { _badge = value; Invalidate(); } }
    /// <summary>
    /// A dica ao passar o mouse. Desde 23/10/2026 os botões com ícone mostram só o ícone (e o indicador): o nome
    /// vai para o começo da dica ("Reposição: ...") — para lembrar o que cada um faz.
    /// </summary>
    public string Tip { set { _tipText = value; UpdateTip(); } }
    string? _tipText;
    bool ShowText => Text.Length > 0 && _icon is null;
    void UpdateTip()
    {
        string? t = Text.Length > 0 && !ShowText
            ? (string.IsNullOrEmpty(_tipText) ? Text : $"{Text}: {_tipText}")
            : _tipText;
        _tip.SetToolTip(this, t ?? "");
    }

    public DeckButton(ToolTip tip, string text = "")
    {
        _tip = tip;
        Text = text;
        SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer |
                 ControlStyles.UserPaint | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
        // O clique é decidido em OnMouseUp (setinha abre o menu; o resto, Click).
        SetStyle(ControlStyles.StandardClick | ControlStyles.StandardDoubleClick, false);
        BackColor = Color.Transparent;
        Font = new Font("Segoe UI", 9f);
        Cursor = Cursors.Hand;
        Margin = new Padding(0, 0, 4, 0);
        TabStop = false;
    }

    protected override void OnTextChanged(EventArgs e) { base.OnTextChanged(e); Relayout(); UpdateTip(); }
    protected override void OnFontChanged(EventArgs e) { base.OnFontChanged(e); Relayout(); }
    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Relayout(); }

    float S => DeviceDpi / 96f;
    int ChevronWidth => Menu is null ? 0 : (int)(16 * S);

    void Relayout()
    {
        float s = S;
        int w = (int)(10 * s);
        if (Icon is not null) w += (int)(17 * s);
        if (ShowText) w += TextRenderer.MeasureText(Text, Font).Width - (int)(4 * s);
        if (_pill is not null) w += (int)(6 * s) + PillWidth();
        if (_badge) w += (int)(10 * s);
        w += (int)(10 * s) + ChevronWidth;
        Size = new Size(w, (int)(30 * s));
        Invalidate();
    }

    int PillWidth() => _pill is null ? 0 : TextRenderer.MeasureText(_pill, SmallFont).Width + (int)(4 * S);

    Font SmallFont => _small ??= new Font("Segoe UI", 7.5f, FontStyle.Bold);
    Font? _small;

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        float s = S;
        var rect = new RectangleF(0.5f, 0.5f, Width - 1.5f, Height - 1.5f);

        var (fill, border, fore) = _look switch
        {
            Style.On => (_hover ? BarColors.OnHover : BarColors.On, BarColors.OnBorder, BarColors.OnText),
            Style.Selected => (BarColors.Selected, BarColors.SelectedBorder, BarColors.SelectedText),
            _ => (_hover ? BarColors.ButtonHover : BarColors.Button, BarColors.ButtonBorder, BarColors.ButtonText),
        };
        using (var path = Rounded(rect, 6 * s))
        {
            using var b = new SolidBrush(fill);
            using var p = new Pen(border);
            g.FillPath(b, path);
            g.DrawPath(p, path);
        }

        float x = 10 * s;
        if (Icon is not null)
        {
            Icon(g, new RectangleF(x, (Height - 17 * s) / 2, 17 * s, 17 * s), fore);
            x += 17 * s;
        }
        if (ShowText)
        {
            var size = TextRenderer.MeasureText(Text, Font);
            TextRenderer.DrawText(g, Text, Font, new Point((int)x - (int)(2 * s), (Height - size.Height) / 2), fore);
            x += size.Width - 4 * s;
        }
        if (_pill is not null)
        {
            x += 6 * s;
            int pw = PillWidth();
            var pr = new RectangleF(x, (Height - 16 * s) / 2, pw, 16 * s);
            using var path = Rounded(pr, 4 * s);
            using var pb = new SolidBrush(_look == Style.On ? BarColors.OnPill : BarColors.OffPill);
            g.FillPath(pb, path);
            TextRenderer.DrawText(g, _pill, SmallFont, Rectangle.Round(pr),
                _look == Style.On ? BarColors.OnPillText : BarColors.OffPillText,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            x += pw;
        }
        if (_badge)
        {
            x += 4 * s;
            using var bb = new SolidBrush(BarColors.Badge);
            g.FillEllipse(bb, x, (Height - 7 * s) / 2, 7 * s, 7 * s);
        }
        if (Menu is not null)
        {
            float cx = Width - ChevronWidth / 2f - 3 * s, cy = Height / 2f;
            if (_hoverChevron)
            {
                using var hb = new SolidBrush(Color.FromArgb(40, 255, 255, 255));
                g.FillRectangle(hb, Width - ChevronWidth - 4 * s, 3 * s, ChevronWidth, Height - 7 * s);
            }
            using var cp = new Pen(fore, 1.4f * s);
            g.DrawLines(cp, new[] { new PointF(cx - 3.5f * s, cy - 1.5f * s), new PointF(cx, cy + 2 * s), new PointF(cx + 3.5f * s, cy - 1.5f * s) });
        }
    }

    bool OnChevron(Point p) => Menu is not null && p.X >= Width - ChevronWidth - 4 * S;

    protected override void OnMouseEnter(EventArgs e) { _hover = true; Invalidate(); base.OnMouseEnter(e); }
    protected override void OnMouseLeave(EventArgs e) { _hover = _hoverChevron = false; Invalidate(); base.OnMouseLeave(e); }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        bool c = OnChevron(e.Location);
        if (c != _hoverChevron) { _hoverChevron = c; Invalidate(); }
        base.OnMouseMove(e);
    }

    /// <summary>Clique na setinha (ou com o botão direito) abre o menu; no resto do botão, é um clique normal.</summary>
    protected override void OnMouseUp(MouseEventArgs e)
    {
        if (Menu is not null && (e.Button == MouseButtons.Right || (e.Button == MouseButtons.Left && OnChevron(e.Location))))
        {
            Menu.Show(this, new Point(0, Height));
            return;
        }
        if (e.Button == MouseButtons.Left && ClientRectangle.Contains(e.Location)) OnClick(EventArgs.Empty);
        base.OnMouseUp(e);
    }

    static GraphicsPath Rounded(RectangleF r, float radius)
    {
        var p = new GraphicsPath();
        float d = radius * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) _small?.Dispose();
        base.Dispose(disposing);
    }
}

/// <summary>Um grupo da barra: rótulo pequeno em cima ("Layout", "Desempenho"...) e os botões embaixo.</summary>
sealed class ToolGroup : Panel
{
    readonly FlowLayoutPanel _row = new()
    {
        AutoSize = true,
        AutoSizeMode = AutoSizeMode.GrowAndShrink,
        WrapContents = false,
        BackColor = Color.Transparent,
        Margin = Padding.Empty,
        Padding = Padding.Empty,
    };
    readonly Label _label;

    public ToolGroup(string? title, params Control[] buttons)
    {
        BackColor = BarColors.Group;
        Margin = new Padding(0, 0, 8, 0);
        _label = new Label
        {
            Text = title ?? "",
            ForeColor = BarColors.GroupLabel,
            Font = new Font("Segoe UI", 7.5f),
            AutoSize = true,
            BackColor = Color.Transparent,
        };
        _row.Controls.AddRange(buttons);
        Controls.Add(_label);
        Controls.Add(_row);
        _row.SizeChanged += (_, _) => Arrange();
        // Um botão que muda de largura (a pílula "OFF" → "AO VIVO" → "+15%") só reposiciona a fileira depois:
        // reajusta o grupo quando o layout dela terminar, senão a folga da direita fica com a medida antiga.
        foreach (var b in buttons) b.SizeChanged += (_, _) => { if (IsHandleCreated) BeginInvoke(Arrange); else Arrange(); };
    }

    protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Arrange(); }

    void Arrange()
    {
        float s = DeviceDpi / 96f;
        int pad = (int)(7 * s);
        _label.Location = new Point(pad, (int)(3 * s));
        int top = _label.Text.Length > 0 ? _label.Bottom + (int)(1 * s) : pad;
        _row.Location = new Point(pad, top);
        // A largura medida agora (não a do último layout), para a folga da direita ser igual em todos os grupos.
        var row = _row.GetPreferredSize(Size.Empty);
        if (_row.Size != row) _row.Size = row;
        Size = new Size(row.Width + pad * 2 - (int)(4 * s), top + row.Height + (int)(5 * s));
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
        e.Graphics.Clear(BarColors.Bar);
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        float s = DeviceDpi / 96f, d = 16 * s;
        var r = new RectangleF(0, 0, Width - 1, Height - 1);
        using var path = new GraphicsPath();
        path.AddArc(r.X, r.Y, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        using var b = new SolidBrush(BarColors.Group);
        e.Graphics.FillPath(b, path);
    }
}

/// <summary>Ícones da barra, desenhados em linha (no estilo dos ícones "outline"), em qualquer tamanho.</summary>
static class Icons
{
    static Pen PenFor(Color c, RectangleF r) => new(c, Math.Max(1.2f, r.Width / 11f)) { LineJoin = LineJoin.Round, StartCap = LineCap.Round, EndCap = LineCap.Round };

    static RectangleF Inset(RectangleF r, float f) => RectangleF.Inflate(r, -r.Width * f, -r.Height * f);

    public static void Grid(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.1f);
        float h = a.Width / 2 - 1;
        g.DrawRectangle(p, a.X, a.Y, h, h);
        g.DrawRectangle(p, a.X + h + 2, a.Y, h, h);
        g.DrawRectangle(p, a.X, a.Y + h + 2, h, h);
        g.DrawRectangle(p, a.X + h + 2, a.Y + h + 2, h, h);
    }

    public static void Columns(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.1f);
        g.DrawRectangle(p, a.X, a.Y, a.Width, a.Height);
        for (int i = 1; i < 4; i++) g.DrawLine(p, a.X + a.Width * i / 4, a.Y, a.X + a.Width * i / 4, a.Bottom);
    }

    public static void ColumnsOptimized(Graphics g, RectangleF r, Color c)
    {
        Columns(g, r, c);
        Star(g, new PointF(r.Right - r.Width * 0.05f, r.Y + r.Height * 0.08f), r.Width * 0.28f, c, fill: true);
    }

    public static void Principal(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.1f);
        g.DrawRectangle(p, a.X, a.Y, a.Width, a.Height);
        float mid = a.X + a.Width / 2;
        g.DrawLine(p, mid, a.Y, mid, a.Bottom);
        g.DrawLine(p, mid, a.Y + a.Height / 3, a.Right, a.Y + a.Height / 3);
        g.DrawLine(p, mid, a.Y + a.Height * 2 / 3, a.Right, a.Y + a.Height * 2 / 3);
    }

    public static void Focus(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.1f);
        g.DrawRectangle(p, a.X, a.Y, a.Width, a.Height);
        float side = a.Right - a.Width * 0.3f;
        g.DrawLine(p, side, a.Y, side, a.Bottom);
        using var b = new SolidBrush(c);
        for (int i = 0; i < 3; i++)
            g.FillRectangle(b, side + a.Width * 0.08f, a.Y + a.Height * (0.12f + i * 0.29f), a.Width * 0.15f, a.Height * 0.17f);
    }

    /// <summary>Painel: uma "planilha" de linhas de texto.</summary>
    public static void Panel(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.1f);
        g.DrawRectangle(p, a.X, a.Y, a.Width, a.Height);
        for (int i = 1; i <= 3; i++)
        {
            float y = a.Y + a.Height * i / 4;
            g.DrawLine(p, a.X + a.Width * 0.18f, y, a.X + a.Width * (i == 2 ? 0.6f : 0.82f), y);
        }
    }

    public static void Battery(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = new RectangleF(r.X + r.Width * 0.05f, r.Y + r.Height * 0.28f, r.Width * 0.78f, r.Height * 0.44f);
        g.DrawRectangle(p, a.X, a.Y, a.Width, a.Height);
        using var b = new SolidBrush(c);
        g.FillRectangle(b, a.Right + 1, a.Y + a.Height * 0.3f, r.Width * 0.08f, a.Height * 0.4f);
        g.FillRectangle(b, a.X + 3, a.Y + 3, (a.Width - 6) * 0.45f, a.Height - 5);
    }

    public static void Sparkles(Graphics g, RectangleF r, Color c)
    {
        Star(g, new PointF(r.X + r.Width * 0.42f, r.Y + r.Height * 0.55f), r.Width * 0.42f, c, fill: false);
        Star(g, new PointF(r.X + r.Width * 0.82f, r.Y + r.Height * 0.2f), r.Width * 0.22f, c, fill: false);
    }

    static void Star(Graphics g, PointF center, float size, Color c, bool fill)
    {
        float s = size / 2, w = size / 7;
        var pts = new[]
        {
            new PointF(center.X, center.Y - s), new PointF(center.X + w, center.Y - w),
            new PointF(center.X + s, center.Y), new PointF(center.X + w, center.Y + w),
            new PointF(center.X, center.Y + s), new PointF(center.X - w, center.Y + w),
            new PointF(center.X - s, center.Y), new PointF(center.X - w, center.Y - w),
        };
        if (fill)
        {
            using var b = new SolidBrush(c);
            g.FillPolygon(b, pts);
        }
        else
        {
            using var p = new Pen(c, Math.Max(1.2f, size / 9f)) { LineJoin = LineJoin.Round };
            g.DrawPolygon(p, pts);
        }
    }

    public static void Gauge(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.1f);
        g.DrawArc(p, a.X, a.Y + a.Height * 0.1f, a.Width, a.Height, 180, 180);
        var center = new PointF(a.X + a.Width / 2, a.Y + a.Height * 0.6f);
        g.DrawLine(p, center, new PointF(center.X + a.Width * 0.28f, center.Y - a.Height * 0.3f));
        using var b = new SolidBrush(c);
        g.FillEllipse(b, center.X - 2, center.Y - 2, 4, 4);
    }

    public static void Refresh(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.15f);
        g.DrawArc(p, a, -60, 300);
        float cx = a.X + a.Width / 2, cy = a.Y + a.Height / 2, rad = a.Width / 2;
        var end = new PointF(cx + rad * (float)Math.Cos(-60 * Math.PI / 180), cy + rad * (float)Math.Sin(-60 * Math.PI / 180));
        g.DrawLines(p, new[] { new PointF(end.X - a.Width * 0.3f, end.Y), end, new PointF(end.X, end.Y + a.Height * 0.3f) });
    }

    /// <summary>Um carrinho de compras (a reposição).</summary>
    public static void Cart(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        float x = r.X, y = r.Y, w = r.Width, h = r.Height;
        g.DrawLines(p, new[] { new PointF(x + w * 0.08f, y + h * 0.2f), new PointF(x + w * 0.22f, y + h * 0.2f),
            new PointF(x + w * 0.34f, y + h * 0.62f), new PointF(x + w * 0.8f, y + h * 0.62f), new PointF(x + w * 0.9f, y + h * 0.32f),
            new PointF(x + w * 0.27f, y + h * 0.32f) });
        float d = w * 0.12f;
        g.DrawEllipse(p, x + w * 0.36f, y + h * 0.72f, d, d);
        g.DrawEllipse(p, x + w * 0.68f, y + h * 0.72f, d, d);
    }

    /// <summary>Um raio (a Rotom Sniper: o Rotom é elétrico).</summary>
    public static void Bolt(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        p.LineJoin = LineJoin.Round;
        float x = r.X, y = r.Y, w = r.Width, h = r.Height;
        g.DrawPolygon(p, new[] {
            new PointF(x + w * 0.58f, y + h * 0.06f), new PointF(x + w * 0.22f, y + h * 0.56f), new PointF(x + w * 0.48f, y + h * 0.56f),
            new PointF(x + w * 0.40f, y + h * 0.94f), new PointF(x + w * 0.78f, y + h * 0.42f), new PointF(x + w * 0.52f, y + h * 0.42f) });
    }

    /// <summary>O balão da Twitch: um retângulo com o rabicho e dois traços.</summary>
    public static void Twitch(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        float x = r.X + r.Width * 0.18f, y = r.Y + r.Height * 0.14f, w = r.Width * 0.64f, h = r.Height * 0.58f;
        g.DrawPolygon(p, new[]
        {
            new PointF(x, y), new PointF(x + w, y), new PointF(x + w, y + h * 0.75f), new PointF(x + w * 0.75f, y + h),
            new PointF(x + w * 0.45f, y + h), new PointF(x + w * 0.3f, y + h * 1.25f), new PointF(x + w * 0.3f, y + h), new PointF(x, y + h),
        });
        g.DrawLine(p, x + w * 0.42f, y + h * 0.28f, x + w * 0.42f, y + h * 0.58f);
        g.DrawLine(p, x + w * 0.68f, y + h * 0.28f, x + w * 0.68f, y + h * 0.58f);
    }

    public static void Bell(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        float cx = r.X + r.Width / 2, top = r.Y + r.Height * 0.14f, w = r.Width * 0.6f, h = r.Height * 0.56f;
        using var path = new System.Drawing.Drawing2D.GraphicsPath();
        path.AddArc(cx - w * 0.36f, top, w * 0.72f, h * 0.7f, 180, 180);
        path.AddLine(cx + w * 0.36f, top + h * 0.35f, cx + w / 2, top + h);
        path.AddLine(cx + w / 2, top + h, cx - w / 2, top + h);
        path.CloseFigure();
        g.DrawPath(p, path);
        g.DrawArc(p, cx - r.Width * 0.1f, top + h - r.Height * 0.04f, r.Width * 0.2f, r.Height * 0.18f, 0, 180);
    }

    public static void Volume(Graphics g, RectangleF r, Color c) => Speaker(g, r, c, on: true);
    public static void VolumeOff(Graphics g, RectangleF r, Color c) => Speaker(g, r, c, on: false);

    static void Speaker(Graphics g, RectangleF r, Color c, bool on)
    {
        using var p = PenFor(c, r);
        float x = r.X + r.Width * 0.1f, y = r.Y + r.Height / 2, h = r.Height;
        g.DrawPolygon(p, new[]
        {
            new PointF(x, y - h * 0.15f), new PointF(x + r.Width * 0.18f, y - h * 0.15f),
            new PointF(x + r.Width * 0.42f, y - h * 0.35f), new PointF(x + r.Width * 0.42f, y + h * 0.35f),
            new PointF(x + r.Width * 0.18f, y + h * 0.15f), new PointF(x, y + h * 0.15f),
        });
        float sx = x + r.Width * 0.55f;
        if (on)
        {
            g.DrawArc(p, sx - r.Width * 0.15f, y - h * 0.18f, r.Width * 0.3f, h * 0.36f, -60, 120);
            g.DrawArc(p, sx - r.Width * 0.15f, y - h * 0.34f, r.Width * 0.45f, h * 0.68f, -60, 120);
        }
        else
        {
            g.DrawLine(p, sx, y - h * 0.15f, sx + r.Width * 0.3f, y + h * 0.15f);
            g.DrawLine(p, sx, y + h * 0.15f, sx + r.Width * 0.3f, y - h * 0.15f);
        }
    }

    public static void Target(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.12f);
        g.DrawEllipse(p, a);
        g.DrawEllipse(p, Inset(a, 0.3f));
        using var b = new SolidBrush(c);
        float cx = a.X + a.Width / 2, cy = a.Y + a.Height / 2;
        g.FillEllipse(b, cx - 1.5f, cy - 1.5f, 3, 3);
    }

    public static void Vote(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.12f);
        g.DrawRectangle(p, a.X, a.Y + a.Height * 0.1f, a.Width, a.Height * 0.8f);
        g.DrawLines(p, new[]
        {
            new PointF(a.X + a.Width * 0.25f, a.Y + a.Height * 0.5f),
            new PointF(a.X + a.Width * 0.45f, a.Y + a.Height * 0.7f),
            new PointF(a.X + a.Width * 0.78f, a.Y + a.Height * 0.3f),
        });
    }

    public static void Tray(Graphics g, RectangleF r, Color c)
    {
        using var p = PenFor(c, r);
        var a = Inset(r, 0.15f);
        float cx = a.X + a.Width / 2;
        g.DrawLine(p, cx, a.Y, cx, a.Y + a.Height * 0.62f);
        g.DrawLines(p, new[] { new PointF(cx - a.Width * 0.25f, a.Y + a.Height * 0.38f), new PointF(cx, a.Y + a.Height * 0.62f), new PointF(cx + a.Width * 0.25f, a.Y + a.Height * 0.38f) });
        g.DrawLine(p, a.X, a.Bottom, a.Right, a.Bottom);
    }
}
