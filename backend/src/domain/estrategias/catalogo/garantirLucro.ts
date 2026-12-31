import { listaAtivos, n, reais } from '../textos';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, opcao, parametros, ParamsDe } from '../parametros';

/* ---------- Garantir o lucro da carteira (gatilho no patrimônio, não em cada ativo) ---------- */

const PARAMS = parametros({
  ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: [] }),
  lucro: numero({
    rotulo: 'Garantir quando o lucro chegar a', sufixo: '% do PL', acimaDe: 0, max: 500, padrao: 10,
    ajuda: 'Lucro ainda não garantido ÷ patrimônio (posições + caixa) sem esse lucro.',
    efeito: 'Maior = vende menos vezes e deixa a alta correr; menor = garante cedo e sai antes de altas longas.',
    sugestoes: [3, 5, 8, 10, 15, 20, 30],
  }),
  parte: numero({
    rotulo: 'Quanto do lucro vender', sufixo: '% do lucro', acimaDe: 0, max: 100, padrao: 100,
    ajuda: '100% = vende o valor do lucro inteiro e deixa investido o que foi aplicado.',
    efeito: 'Maior = mais dinheiro garantido no caixa; menor = mais dinheiro continua na alta.',
    sugestoes: [25, 50, 75, 100],
  }),
  desde: opcao({
    rotulo: 'Contar o lucro desde', padrao: 'PRECO_MEDIO',
    ajuda: 'Pelo preço médio, um lucro que você já tem hoje pode disparar a venda logo no primeiro pregão.',
    opcoes: { PRECO_MEDIO: 'O preço médio (inclui o lucro que já existe)', INICIO: 'O início da estratégia (só o lucro novo)' },
  }),
});
type Params = ParamsDe<typeof PARAMS>;

/** De cada ativo: o custo contábil visto no último pregão e o valor a partir do qual o lucro é contado. */
interface Base { custo: number; valor: number }

export const garantirLucro: DefinicaoEstrategia<Params> = {
  tipo: 'GARANTIR_LUCRO',
  nome: 'Garantir o lucro da carteira',
  descricao:
    'Quando o lucro da carteira chega a X% do patrimônio (PL), vende o valor desse lucro nos ativos que estão ganhando ' +
    'e guarda o dinheiro no caixa. Depois de cada venda a contagem recomeça do zero: só vende de novo com mais X% de lucro.',
  ...PARAMS,
  otimizacao: { rotulo: 'Garantir o lucro da carteira', marcada: true },
  evidencia: {
    nivel: 'CONTRA',
    resumo: 'Reduz a posição durante a alta, o oposto do que os estudos de momento indicam. Protege o que já foi vendido, mas tende a render menos em altas longas.',
    fontes: ['Moskowitz, Ooi e Pedersen (2012), "Time Series Momentum"', 'Odean (1998), "Are Investors Reluctant to Realize Their Losses?"'],
  },
  tickers: (p) => p.ativos,
  explicar(p) {
    const lucro = (100_000 * p.lucro) / 100;
    return {
      regras: [
        `Todo pregão soma o lucro de ${listaAtivos(p.ativos)}, descontando os que estão em prejuízo.`,
        `Quando esse lucro chega a ${n(p.lucro)}% do patrimônio, vende ${n(p.parte)}% dele.`,
        'A venda é dividida entre os ativos que estão ganhando: quem ganhou mais, vende mais. Ativo em prejuízo não é vendido.',
        'O dinheiro fica no caixa, rendendo o % do CDI do cenário, e a contagem do lucro recomeça do zero.',
        p.desde === 'PRECO_MEDIO' ? 'O lucro conta desde o preço médio, então inclui o que você já ganhou.' : 'O lucro conta só a partir do dia em que a estratégia começa.',
      ],
      exemplo: [
        `Patrimônio de ${reais(100_000)} que sobe para ${reais(100_000 + lucro)}: lucro de ${n(p.lucro)}% → vende ~${reais((lucro * p.parte) / 100)} e guarda no caixa.`,
      ],
      atencao: [
        'Não recompra. Se outra estratégia do cenário compra com o mesmo caixa, ela pode reinvestir o lucro garantido: use fatias para separar.',
        'A ordem sai no pregão seguinte ao do gatilho, então o valor garantido pode variar um pouco.',
        'Arredonda para cotas inteiras. Se nenhuma venda chegar ao valor mínimo por operação, espera o lucro crescer.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const bases = ((mem.bases ??= {}) as Record<string, Base>);
    const primeiroDia = !mem.iniciada;
    mem.iniciada = true;
    const lista = p.ativos.length ? p.ativos : ctx.tickersEmCarteira();
    for (const t of Object.keys(bases)) if (!(ctx.quantidade(t) > 0)) delete bases[t];

    const posicoes: { t: string; q: number; preco: number; ganho: number }[] = [];
    let lucro = 0;
    for (const t of lista) {
      const q = ctx.quantidade(t);
      const preco = ctx.preco(t);
      if (!(q > 0) || !preco) continue;
      const custo = q * ctx.precoMedio(t);
      const b = bases[t];
      // Sem custo conhecido não há lucro a contar: vale o preço do dia em que o ativo apareceu
      if (!b) bases[t] = { custo, valor: custo > 0 && !(primeiroDia && p.desde === 'INICIO') ? custo : q * preco };
      else {
        // Venda baixa o custo na proporção das cotas; compra soma o que foi pago; desdobramento não muda o custo
        if (custo < b.custo) b.valor *= custo / b.custo;
        else b.valor += custo - b.custo;
        b.custo = custo;
      }
      const ganho = q * preco - bases[t].valor;
      lucro += ganho;
      posicoes.push({ t, q, preco, ganho });
    }
    const semLucro = ctx.patrimonio - lucro;
    if (!(lucro > 0) || !(semLucro > 0)) return [];
    const pct = (lucro / semLucro) * 100;
    if (pct + 1e-9 < p.lucro) return [];

    // Divide a venda pelos ganhos; quem não chega a uma cota ou ao valor mínimo sai e a parte dele vai para os outros
    const alvo = (lucro * p.parte) / 100;
    const minimo = ctx.valorMinimoOperacao ?? 0;
    let vendem = posicoes.filter((x) => x.ganho > 0 && ctx.temPregao(x.t)).sort((a, b) => b.ganho - a.ganho);
    let ordens: Ordem[] = [];
    while (vendem.length) {
      const total = vendem.reduce((s, x) => s + x.ganho, 0);
      const partes = vendem.map((x) => ({ ...x, quantidade: Math.min(Math.floor(x.q), Math.floor((alvo * x.ganho) / total / x.preco + 1e-9)) }));
      const pequena = partes.map((x) => x.quantidade < 1 || (x.quantidade < x.q && x.quantidade * x.preco < minimo)).lastIndexOf(true);
      if (pequena >= 0) {
        vendem = vendem.filter((_, i) => i !== pequena);
        continue;
      }
      ordens = partes.map((x) => ({
        tipo: 'VENDA', ticker: x.t, quantidade: x.quantidade,
        motivo: `Lucro da carteira em ${n(pct, 1)}% do PL (gatilho ${n(p.lucro)}%): garante ${reais(x.quantidade * x.preco)} em ${x.t}`,
      }));
      break;
    }
    if (ordens.length) for (const x of posicoes) bases[x.t].valor = x.q * x.preco; // a contagem recomeça
    return ordens;
  },
};
