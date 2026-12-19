namespace PokeIdleDeck;

/// <summary>Os valores da reposição (para todas as contas): mínimo e quanto comprar de cada item, e a reserva de ouro.</summary>
sealed class RestockDialog : Form
{
    readonly NumericUpDown _potionMin = Num(100_000, 100), _potionBuy = Num(10_000, 100);
    readonly NumericUpDown _ballMin = Num(100_000, 100), _ballBuy = Num(10_000, 100);
    readonly NumericUpDown _reviveMin = Num(10_000, 5), _reviveBuy = Num(1_000, 5);
    readonly NumericUpDown _reserve = Num(10_000_000_000, 100_000);

    public long Reserve => (long)_reserve.Value;

    public RestockDialog(RestockSettings r, long reserve)
    {
        Text = "Reposição (todas as contas)";
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = MinimizeBox = false;
        StartPosition = FormStartPosition.CenterParent;
        AutoSize = true;
        AutoSizeMode = AutoSizeMode.GrowAndShrink;
        Padding = new Padding(12);

        _potionMin.Value = r.PotionMin; _potionBuy.Value = r.PotionBuy;
        _ballMin.Value = r.BallMin; _ballBuy.Value = r.BallBuy;
        _reviveMin.Value = r.ReviveMin; _reviveBuy.Value = r.ReviveBuy;
        _reserve.Value = Math.Clamp(reserve, 0, 10_000_000_000);

        var t = new TableLayoutPanel { ColumnCount = 3, AutoSize = true, Dock = DockStyle.Fill };
        t.Controls.Add(new Label(), 0, 0);
        t.Controls.Add(Head("Repor abaixo de"), 1, 0);
        t.Controls.Add(Head("Comprar"), 2, 0);
        AddRow(t, 1, "Poção (a melhor para o pokémon em campo)", _potionMin, _potionBuy);
        AddRow(t, 2, "Bola (a melhor do Market)", _ballMin, _ballBuy);
        AddRow(t, 3, "Revive (o melhor para o pokémon em campo)", _reviveMin, _reviveBuy);
        t.Controls.Add(new Label { Text = "Reserva de ouro (nunca é gasta)", AutoSize = true, Anchor = AnchorStyles.Left, Margin = new Padding(0, 12, 8, 0) }, 0, 4);
        t.Controls.Add(_reserve, 1, 4);
        _reserve.Margin = new Padding(3, 12, 3, 3);
        t.SetColumnSpan(_reserve, 2);

        var note = new Label
        {
            Text = "Vale para todas as contas, em qualquer layout. Só compra o que está marcado nas Automações do jogo,\n" +
                   "no máximo uma vez a cada 5 minutos por conta.",
            AutoSize = true, ForeColor = SystemColors.GrayText, Margin = new Padding(0, 10, 0, 0),
        };
        t.Controls.Add(note, 0, 5);
        t.SetColumnSpan(note, 3);

        var ok = new Button { Text = "Salvar", DialogResult = DialogResult.OK, AutoSize = true };
        var cancel = new Button { Text = "Cancelar", DialogResult = DialogResult.Cancel, AutoSize = true };
        var buttons = new FlowLayoutPanel { FlowDirection = FlowDirection.RightToLeft, AutoSize = true, Dock = DockStyle.Fill, Margin = new Padding(0, 10, 0, 0) };
        buttons.Controls.Add(cancel);
        buttons.Controls.Add(ok);
        t.Controls.Add(buttons, 0, 6);
        t.SetColumnSpan(buttons, 3);
        AcceptButton = ok;
        CancelButton = cancel;
        Controls.Add(t);
    }

    public void Apply(RestockSettings r)
    {
        r.PotionMin = (int)_potionMin.Value; r.PotionBuy = (int)_potionBuy.Value;
        r.BallMin = (int)_ballMin.Value; r.BallBuy = (int)_ballBuy.Value;
        r.ReviveMin = (int)_reviveMin.Value; r.ReviveBuy = (int)_reviveBuy.Value;
    }

    static NumericUpDown Num(decimal max, decimal step) =>
        new() { Maximum = max, Increment = step, ThousandsSeparator = true, Width = 120 };

    static Label Head(string text) => new() { Text = text, AutoSize = true, Font = new Font(SystemFonts.MessageBoxFont!, FontStyle.Bold) };

    static void AddRow(TableLayoutPanel t, int row, string name, NumericUpDown min, NumericUpDown buy)
    {
        t.Controls.Add(new Label { Text = name, AutoSize = true, Anchor = AnchorStyles.Left, Margin = new Padding(0, 6, 8, 0) }, 0, row);
        t.Controls.Add(min, 1, row);
        t.Controls.Add(buy, 2, row);
    }
}
