import { descreverAlocacao, n, reais } from '../textos';
import { ordensRebalancear } from '../ordens';
import { DefinicaoEstrategia } from '../tipos';
import { alocacao, parametros, ParamsDe } from '../parametros';

/* ---------- Buy and Hold ---------- */

const PARAMS = parametros(
  {
    alocacao: alocacao({
      rotulo: 'Alocação',
      ajuda: 'Percentual do patrimônio em cada ativo.',
      padrao: [{ticker: 'BOVA11', percentual: 50}, {ticker: 'WRLD11', percentual: 50}],
    }),
  },
);
type ParamsBH = ParamsDe<typeof PARAMS>;

export const buyAndHold: DefinicaoEstrategia<ParamsBH> = {
  tipo: 'BUY_AND_HOLD',
  nome: 'Buy and Hold',
  descricao: 'Monta a alocação uma vez e mantém as posições. O que não for alocado fica em caixa.',
  ...PARAMS,
  evidencia: {
    nivel: 'FORTE',
    resumo: 'Manter uma carteira diversificada é a referência difícil de bater: a maioria dos gestores ativos perde para o índice em 10 anos.',
    fontes: ['S&P SPIVA Latin America Scorecard (anual)', 'Fama e French (2010), "Luck versus Skill in the Cross-Section of Mutual Fund Returns"'],
  },
  tickers: (p) => p.alocacao.map((a) => a.ticker),
  explicar(p) {
    const soma = p.alocacao.reduce((s, a) => s + a.percentual, 0);
    return {
      regras: [
        `No primeiro pregão em que todos tiverem cotação, compra para ficar com ${descreverAlocacao(p.alocacao)} do patrimônio.`,
        'Depois disso não faz mais nada: só mantém, deixando os pesos variarem com os preços.',
        ...(soma < 99.99 ? [`Os ${n(100 - soma)}% restantes ficam em caixa rendendo o % do CDI do cenário.`] : []),
      ],
      exemplo: [`Com R$ 100.000: ${p.alocacao.map((a) => `${reais(1000 * a.percentual)} em ${a.ticker}`).join(', ')}.`],
      atencao: ['Ativos que já estiverem na carteira e não estiverem na lista são mantidos como estão.'],
    };
  },
  decidir(ctx, p, mem) {
    if (mem.montada) return [];
    if (p.alocacao.some((a) => !ctx.preco(a.ticker))) return []; // espera todos terem cotação
    mem.montada = true;
    // Ativos fora da alocação (ex.: carteira clonada) são mantidos; só ajusta os da alocação.
    const naAlocacao = new Set(p.alocacao.map((a) => a.ticker));
    return ordensRebalancear(ctx, p.alocacao, 'Montagem inicial da carteira').filter((o) => naAlocacao.has(o.ticker));
  },
};
