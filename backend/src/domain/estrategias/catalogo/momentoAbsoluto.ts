import { pregoesAntes } from '../calendario';
import { listaAtivos, n, pctTxt, pregoesEmTempo } from '../textos';
import { acompanhados, EstadoSaida, ficarOuSair, viradaDoMes } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/* Momento absoluto / de série temporal (Moskowitz, Ooi e Pedersen, 2012; Antonacci) */
const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: [] }),
    janela: numero({
      rotulo: 'Comparar nos últimos', sufixo: 'pregões', inteiro: true, min: 21, max: 504, padrao: 252,
      ajuda: '252 ≈ 12 meses (o mais estudado), 126 ≈ 6, 63 ≈ 3.',
      efeito: 'Maior = troca menos; menor = reage antes às viradas.',
      sugestoes: [63, 126, 189, 252],
    }),
    margem: numero({
      rotulo: 'Precisa render acima do CDI', sufixo: 'p.p.', min: -20, max: 50, padrao: 0, seAusente: 0,
      efeito: 'Maior = exige mais para ficar no ativo.',
      sugestoes: [0, 2, 5],
    }),
  },
);
type ParamsMomento = ParamsDe<typeof PARAMS>;

export const momentoAbsoluto: DefinicaoEstrategia<ParamsMomento> = {
  tipo: 'MOMENTO_ABSOLUTO',
  nome: 'Momento: fica se rendeu mais que o CDI',
  descricao:
    'Uma vez por mês compara quanto cada ativo rendeu nos últimos N pregões com o CDI do mesmo período ("momento absoluto", ' +
    'Moskowitz, Ooi e Pedersen, 2012). Se rendeu mais, fica; se rendeu menos, vende e espera no CDI; volta quando o ativo voltar a bater o CDI.',
  ...PARAMS,
  vendeForaDaLista: true,
  otimizacao: { rotulo: 'Momento vs. CDI', marcada: true },
  evidencia: {
    nivel: 'FORTE',
    resumo: 'Ativos que renderam mais que a renda fixa nos últimos 12 meses tendem a continuar; resultado visto em 58 mercados e em mais de 100 anos.',
    fontes: ['Moskowitz, Ooi e Pedersen (2012), "Time Series Momentum", Journal of Financial Economics', 'Hurst, Ooi e Pedersen (2017), "A Century of Evidence on Trend-Following Investing"'],
  },
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + 10,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês, para ${listaAtivos(p.ativos)}: mede o rendimento dos últimos ${n(p.janela)} pregões (${pregoesEmTempo(p.janela)}).`,
        `Rendeu menos que o CDI do período${p.margem ? ` + ${n(p.margem)} p.p.` : ''}: vende tudo e fica no CDI.`,
        'Fora do ativo: no mês em que ele voltar a render mais que isso, recompra com o valor da venda.',
      ],
      exemplo: [`Ativo subiu 6% em ${pregoesEmTempo(p.janela)} e o CDI rendeu 11%: sai. Meses depois, subiu 15% contra 11%: volta.`],
      atencao: ['Decide só uma vez por mês: uma queda no meio do mês só é vista na virada.', 'Funciona melhor em tendências longas; em viradas rápidas entra e sai atrasado.'],
    };
  },
  decidir(ctx, p, mem) {
    const estados = ((mem.ativos ??= {}) as Record<string, EstadoSaida>);
    const ordens: Ordem[] = [];
    const caixa = { valor: ctx.caixa };
    for (const t of acompanhados(ctx, p.ativos, estados)) {
      if (!ctx.temPregao(t) || !viradaDoMes(ctx, mem, t)) continue;
      const f = ctx.fechamentos(t, p.janela + 1);
      if (f.length < p.janela + 1) continue;
      const ret = f[f.length - 1] / f[0] - 1;
      const cdi = ctx.rendimentoCdi(pregoesAntes(ctx.data, p.janela));
      const e = (estados[t] ??= {});
      ficarOuSair(ctx, t, e, ret - cdi >= p.margem / 100, `${t} rendeu ${pctTxt(ret)} em ${p.janela} pregões contra ${pctTxt(cdi)} do CDI`, caixa, ordens);
    }
    return ordens;
  },
};
