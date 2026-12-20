import { pregoesAntes, pregoesEntre } from '../calendario';
import { listaAtivos, n, pregoesEmTempo, reais } from '../textos';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, opcao, parametros, ParamsDe } from '../parametros';

/* ---------- Realizar o que passar do CDI ---------- */

const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: [] }),
    janela: numero({
      rotulo: 'Comparar nos últimos', sufixo: 'pregões', inteiro: true, min: 5, max: 756, padrao: 63,
      ajuda: '21 ≈ 1 mês, 63 ≈ 3 meses, 126 ≈ 6 meses, 252 ≈ 1 ano.',
      efeito: 'Maior = olha um prazo mais longo (realiza menos, deixa a tendência correr).',
      sugestoes: [21, 42, 63, 126, 252],
    }),
    margem: numero({
      rotulo: 'Só realizar se passar do CDI em', sufixo: 'p.p.', min: 0, max: 100, padrao: 1,
      ajuda: 'Evita vender por diferenças pequenas.',
      efeito: 'Maior = só realiza ganhos bem acima do CDI.',
      sugestoes: [0, 1, 2, 3, 5, 10],
    }),
    carencia: numero({
      rotulo: 'Intervalo mínimo entre realizações', sufixo: 'pregões', inteiro: true, min: 1, max: 504, padrao: 21,
      efeito: 'Maior = menos vendas do mesmo ativo.',
      sugestoes: [5, 10, 21, 42, 63],
    }),
    valorMinimo: numero({
      rotulo: 'Venda mínima', sufixo: 'R$', min: 0, padrao: 200,
      ajuda: 'Excedente menor que isso fica para depois.',
    }),
    somenteComLucro: opcao({
      rotulo: 'Abaixo do preço médio', padrao: 'SIM', seAusente: 'SIM',
      opcoes: { SIM: 'Não realiza (só vende com lucro)', NAO: 'Realiza mesmo assim' },
    }),
  },
);
type ParamsCdi = ParamsDe<typeof PARAMS>;

export const realizarAcimaCdi: DefinicaoEstrategia<ParamsCdi> = {
  tipo: 'REALIZAR_ACIMA_CDI',
  nome: 'Realizar o que passar do CDI',
  descricao:
    'Para cada ativo: se nos últimos N pregões ele rendeu mais que o CDI (mais a margem), vende só o excedente — o ' +
    'quanto a posição cresceu além do que teria crescido no CDI — e o dinheiro vai para o caixa, que rende o % do CDI ' +
    'do cenário (100% = um RDB 100% do CDI, sem IR). Abaixo do CDI não faz nada. Depois de realizar, o ativo é ' +
    'comparado com o CDI a partir daquele dia e só realiza de novo depois da carência.',
  ...PARAMS,
  vendeForaDaLista: true,
  otimizacao: { rotulo: 'Realizar o que passar do CDI', marcada: false },
  evidencia: {
    nivel: 'CONTRA',
    resumo: 'Tira dinheiro do ativo justamente quando ele está em tendência de alta, o oposto do que os estudos de momento indicam.',
    fontes: ['Moskowitz, Ooi e Pedersen (2012), "Time Series Momentum"', 'Odean (1998)'],
  },
  tickers: (p) => p.ativos,
  explicar(p) {
    const cdiEx = 3;
    const ativoEx = Math.max(cdiEx + p.margem + 5, 8);
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: compara quanto cada ativo rendeu nos últimos ${n(p.janela)} pregões (${pregoesEmTempo(p.janela)}) com o CDI do mesmo período.`,
        `Se passou do CDI em mais de ${n(p.margem)} p.p., vende só o excedente; o dinheiro fica no caixa rendendo o CDI.`,
        `Depois de realizar, espera ${n(p.carencia)} pregões (${pregoesEmTempo(p.carencia)}) para realizar de novo o mesmo ativo.`,
        p.somenteComLucro !== 'NAO' ? 'Não vende ativo abaixo do preço médio.' : 'Vende mesmo abaixo do preço médio.',
        ...(p.valorMinimo > 0 ? [`Excedentes menores que ${reais(p.valorMinimo)} ficam para depois.`] : []),
      ],
      exemplo: [
        `${reais(10000)} num ativo que subiu ${n(ativoEx)}% enquanto o CDI rendeu ${n(cdiEx)}%: a posição vale ${reais(10000 * (1 + ativoEx / 100))}; no CDI valeria ${reais(10000 * (1 + cdiEx / 100))} → vende ~${reais(10000 * (ativoEx - cdiEx) / 100)}.`,
      ],
      atencao: ['Só vende: em alta forte e longa ela vai tirando dinheiro do ativo que está subindo.'],
    };
  },
  decidir(ctx, p, mem) {
    const ultima = ((mem.ultima ??= {}) as Record<string, string>);
    const desde = ((mem.desde ??= {}) as Record<string, string>);
    const ordens: Ordem[] = [];
    const lista = p.ativos.length ? p.ativos : ctx.tickersEmCarteira();
    for (const t of lista) {
      const q = ctx.quantidade(t);
      if (!(q > 0)) {
        delete desde[t];
        continue;
      }
      desde[t] ??= ctx.data; // primeiro dia em que a estratégia viu o ativo na carteira
      if (!ctx.temPregao(t)) continue;
      if (ultima[t] && pregoesEntre(ultima[t], ctx.data) < p.carencia) continue;

      // Início da comparação: N pregões atrás, mas não antes de o ativo estar na carteira nem antes da última realização
      let inicio = pregoesAntes(ctx.data, p.janela);
      for (const x of [desde[t], ultima[t]]) if (x && x > inicio) inicio = x;
      if (inicio >= ctx.data) continue;
      const p0 = ctx.precoEm(t, inicio);
      const p1 = ctx.preco(t);
      if (!p0 || !p1) continue;
      if (p.somenteComLucro !== 'NAO' && p1 <= ctx.precoMedio(t)) continue;
      const ativo = p1 / p0 - 1;
      const cdi = ctx.rendimentoCdi(inicio);
      if (ativo - cdi <= p.margem / 100) continue;

      // Excedente: valor de hoje menos o que a posição valeria se tivesse rendido o CDI no período
      const excedente = q * p1 - q * p0 * (1 + cdi);
      const quantidade = Math.min(Math.floor(excedente / p1), Math.floor(q));
      if (quantidade < 1 || quantidade * p1 < p.valorMinimo) continue;
      const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')}%`;
      ordens.push({
        tipo: 'VENDA', ticker: t, quantidade,
        motivo: `${t} ${pct(ativo)} vs CDI ${pct(cdi)} desde ${inicio.split('-').reverse().join('/')}: realiza o excedente (~R$ ${(quantidade * p1).toFixed(2).replace('.', ',')}) para o caixa a % do CDI`,
      });
      ultima[t] = ctx.data;
    }
    return ordens;
  },
};
