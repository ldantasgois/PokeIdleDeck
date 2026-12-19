<#
.SYNOPSIS
  Confere, sem login, se o que o PokeIdleDeck usa ainda existe no site do jogo.

.DESCRIPTION
  O jogo atualiza quase todo dia (por volta das 12h). Este script baixa as partes públicas do site
  (a página, o app.js, os módulos e o catálogo de itens) e procura os nomes de que o deck depende:
  as mensagens de compra/troca de hunt/automações, os painéis movidos pelo layout otimizado, a
  janela da ficha, os botões da Sessão e das Capturas, os módulos públicos e os campos dos itens.

  O deck também confere sozinho, por dentro da conta logada, e pausa a reposição automática se
  faltar algo dela (ver verificarJogo no DeckScript). Este script é para rodar à mão, a qualquer hora.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\verificar-jogo.ps1
#>
$ErrorActionPreference = 'Stop'
$site = 'https://pokeidle.io'
$falhas = 0

function Baixar([string]$caminho) {
    (Invoke-WebRequest -UseBasicParsing "$site/$caminho" -TimeoutSec 30).Content
}

function Conferir([string]$grupo, [string]$oQue, [bool]$ok) {
    if ($ok) { Write-Host ("  OK     {0}: {1}" -f $grupo, $oQue) -ForegroundColor Green }
    else { Write-Host ("  FALTA  {0}: {1}" -f $grupo, $oQue) -ForegroundColor Red; $script:falhas++ }
}

Write-Host "Verificando $site ..."

# ---- a página: os painéis e botões que o deck procura
$pagina = Baixar 'app'
foreach ($id in 'p-auto', 'p-chat', 'ficha', 'ficha-fechar', 'ficha-titulo', 'cena-sessao', 'cena-capturas',
                'tr-gold', 'tr-diamantes', 'tr-gemas') {
    Conferir 'página' "#$id" ($pagina -match "id=""$id""")
}
Conferir 'página' 'colunas .col.esq / .col.centro' (($pagina -match 'class="col esq"') -and ($pagina -match 'class="col centro"'))
$versao = [regex]::Match($pagina, 'app\.js\?v=([\w.]+)').Groups[1].Value
Conferir 'página' "versão do app.js ($versao)" ($versao -ne '')

# ---- o app.js: as mensagens e os nomes usados pelo deck
$app = Baixar "app.js?v=$versao"
foreach ($nome in "'shop.buy'", "'hunt.select'", "'auto.set'", "'chat.verPokemon'", "'ranking.ficha'", "'shiny.captura'",
                  'shinyCaptura', "'sessao-hunt'", "'capturas-hist'", 'sessao-reset', 'capturas-reset', 'fi-nota-num',
                  'centroLivreEm', 'bonusXp', 'autoBallSemParar', 'potionIds', 'reviveIds', 'hpLimiar',
                  # "Vale a pena?", "Quanto vale?", a ficha e o "Abrir no RMT" dos anúncios, a pausa da Rotom Sniper
                  "'market.listar'", "'market.especies'", 'market.historicoGlobal', "'market.anuncio'", "'market.favoritar'",
                  'mercadoFavoritos', 'm-anuncio-link', 'desafio-humano', 'pokemonTravado', 'anunciadosDepot', 'cm-ficha', 'cm-folha', '#modal-fechar', "'#chat-msgs'", 'dataset.modal') {
    Conferir 'app.js' $nome ($app.Contains($nome))
}

# ---- os módulos públicos e o que o deck importa deles
$modulos = [ordered]@{
    'shared/estado-delta.mjs' = @('criarMescladorDeEstado')
    'sessao-hunt.mjs'         = @('sanearSessao', 'porHora', 'custosDaSessao', 'achadosVisiveis', 'lugarDaHunt', 'DROPS_SESSAO')
    'sprites.mjs'             = @('carregarOutfit', 'quadrosDe')
    # A opção "sem iluminação nem festas" e a força do Scout
    'festas.mjs'              = @('aplicarFesta')
    'preferencias.mjs'        = @('luzHorarioLigada', 'festasDesligadas')
    'shared/ginasios.mjs'     = @('poderNoNivel', 'nivelNoGinasio', 'statsNoNivel', 'melhorGolpeDoGinasio')
    'shared/nota-pokemon.mjs' = @('notaDePokemon', 'faixaDaNota', 'percentilQualidade', 'MERCADO_POKEMON_MIN',
                                  'motivoNaoAnunciavel', 'notaMercadoDoPokemon', 'multDeNascenca', 'EXPO_QUALIDADE', 'multPotencia')
    # "Vale a pena?" e "Quanto vale?"
    'shared/pokemon-nivel-treinador.mjs' = @('FOLGA_NIVEL_POKEMON')
    'shared/reduzir-nivel.mjs'           = @('pisoReducaoNivel')
    'shared/evolucoes-cruzadas.mjs'      = @('aplicarEvolucoesEntreGeracoes', 'corrigirNiveisDeEvolucao')
    'shared/evolucoes-ramificadas.mjs'   = @('destinosDeEvolucao', 'alinharNivelPadraoRamificado', 'tipoDaPedraDeEvolucao')
    'shared/boost-atrasados.mjs'         = @('xpTotalDoNivel')
    'shared/mistico.mjs'                 = @('ehLendarioOuMitico')
    'shared/skins.mjs'                   = @('skinVestida')
    'shared/xp-share-held.mjs'           = @('ehXpShareHeldItem')
}
foreach ($m in $modulos.Keys) {
    try { $fonte = Baixar $m } catch { $fonte = '' }
    foreach ($exp in $modulos[$m]) {
        Conferir $m $exp ($fonte -match "export\s+(async\s+)?(function|const|let|class)\s+$exp\b")
    }
}

# ---- o catálogo de itens: o que a reposição calcula
$itens = (Baixar 'assets/items.json' | ConvertFrom-Json).items
Conferir 'items.json' 'poções com healAmount e npcPrice' ([bool]($itens | Where-Object { $_.category -eq 'heal' -and $_.healAmount -gt 0 -and $_.npcPrice -gt 0 }))
Conferir 'items.json' 'revives com revivePct e npcPrice' ([bool]($itens | Where-Object { $_.category -eq 'revive' -and $_.revivePct -gt 0 -and $_.npcPrice -gt 0 }))

Write-Host ''
if ($falhas -eq 0) {
    Write-Host "Tudo certo com a versão $versao do jogo." -ForegroundColor Green
    exit 0
}
Write-Host "$falhas item(ns) faltando na versão $versao do jogo: o deck pode precisar de ajuste." -ForegroundColor Yellow
exit 1
