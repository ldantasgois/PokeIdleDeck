using System.Reflection;

namespace PokeIdleDeck;

/// <summary>
/// O script do próprio deck (<c>DeckScript.js</c>, embutido no .exe), injetado em toda conta antes do jogo
/// carregar. Não mexe em nada do jogo: observa a conexão e o estado, espaça os quadros no modo economia e,
/// só quando o usuário pede, manda as mesmas mensagens dos botões do jogo.
/// </summary>
static class DeckScript
{
    public static string Source { get; } = Load();

    /// <summary>O ponto do DeckScript.js onde entra o ValeApena.js (o cálculo do "Vale a pena?", que fica num
    /// arquivo à parte para ser testado no Node).</summary>
    const string ValeMarker = "/*@VALE_APENA@*/";
    /// <summary>O ponto onde entra o QuantoVale.js (o "Quanto vale?").</summary>
    const string QuantoMarker = "/*@QUANTO_VALE@*/";
    /// <summary>O ponto onde entra o Scout.js (o potencial dos anúncios no Nv 1500, PvE e PvP).</summary>
    const string ScoutMarker = "/*@SCOUT@*/";

    static string Load()
    {
        string deck = Resource("PokeIdleDeck.DeckScript.js");
        if (!deck.Contains(ValeMarker)) throw new InvalidOperationException("DeckScript.js sem o marcador do ValeApena.js");
        if (!deck.Contains(QuantoMarker)) throw new InvalidOperationException("DeckScript.js sem o marcador do QuantoVale.js");
        if (!deck.Contains(ScoutMarker)) throw new InvalidOperationException("DeckScript.js sem o marcador do Scout.js");
        return deck.Replace(ValeMarker, Resource("PokeIdleDeck.ValeApena.js")).Replace(QuantoMarker, Resource("PokeIdleDeck.QuantoVale.js"))
            .Replace(ScoutMarker, Resource("PokeIdleDeck.Scout.js"));
    }

    static string Resource(string name)
    {
        using var res = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)
                        ?? throw new InvalidOperationException($"{name} não está embutido no executável");
        using var reader = new StreamReader(res);
        return reader.ReadToEnd();
    }
}
