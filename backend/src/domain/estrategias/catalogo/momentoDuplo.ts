import { finsDeMes } from '../calendario';
import { listaAtivos, n, ondeFica, pctTxt, pesoTxt } from '../textos';
import { ordensPesos, primeiroPregaoDoMes } from '../ordens';
import { DefinicaoEstrategia } from '../tipos';
import { ATIVOS, listaDeAtivos, numero, parametros, ParamsDe, seguro, tolerancia } from '../parametros';

/* Momento duplo (Antonacci, 2012/2014) */
const PARAMS = parametros(
  {
    ativos: listaDeAtivos({
      rotulo: 'Ativos que concorrem', padrao: ['BOVA11', 'IVVB11'],
      ajuda: 'O original usa ações dos EUA × ações do resto do mundo. Aqui: Brasil (BOVA11) × EUA em reais (IVVB11); dá para incluir SMAL11, GOLD11...',
      schema: ATIVOS.refine((l) => l.length >= 1 && l.length <= 10, 'De 1 a 10 ativos.'),
    }),
    meses: numero({
      rotulo: 'Medir o rendimento em', sufixo: 'meses', inteiro: true, min: 1, max: 24, padrao: 12,
      ajuda: '12 meses é o do estudo.',
      efeito: 'Menor = troca mais e reage antes; maior = menos trocas.',
      sugestoes: [6, 9, 12],
    }),
    quantos: numero({
      rotulo: 'Ficar com os', sufixo: 'melhores', inteiro: true, min: 1, max: 5, padrao: 1, seAusente: 1,
      efeito: 'Maior = mais diversificado, menos concentrado no vencedor.',
      sugestoes: [1, 2],
    }),
    seguro: seguro(),
    tolerancia: tolerancia(),
  },
  (s) => s.refine((p) => p.quantos <= p.ativos.length, { message: 'Ficar com mais ativos do que a lista tem.', path: ['quantos'] }),
);
type ParamsMomDuplo = ParamsDe<typeof PARAMS>;

export const momentoDuplo: DefinicaoEstrategia<ParamsMomDuplo> = {
  tipo: 'MOMENTO_DUPLO',
  nome: 'Momento duplo (Antonacci)',
  descricao:
    'Gary Antonacci ("Risk Premia Harvesting Through Dual Momentum", 2012; livro "Dual Momentum Investing", 2014): no fim de ' +
    'cada mês fica 100% no ativo que mais subiu nos últimos 12 meses (momento relativo), mas só se ele rendeu mais que a ' +
    'renda fixa no mesmo período (momento absoluto); senão, tudo vai para a renda fixa. Base: momento de série temporal ' +
    '(Moskowitz, Ooi e Pedersen, 2012) e relativo (Jegadeesh e Titman, 1993), testados em mais de um século de dados.',
  ...PARAMS,
  otimizacao: { rotulo: 'Momento duplo (Antonacci)', marcada: true },
  evidencia: {
    nivel: 'FORTE',
    resumo: 'Juntar o momento relativo (o melhor ativo) com o absoluto (só se bater a renda fixa) manteve o retorno das ações com quedas bem menores desde 1974.',
    fontes: ['Antonacci (2012), "Risk Premia Harvesting Through Dual Momentum"', 'Antonacci (2014), "Dual Momentum Investing"', 'Moskowitz, Ooi e Pedersen (2012)'],
  },
  tickers: (p) => [...p.ativos, ...p.seguro],
  aquecimento: (p) => p.meses * 23 + 25,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: mede quanto ${listaAtivos(p.ativos)} renderam nos últimos ${n(p.meses)} meses (até o fim do mês anterior) e quanto o CDI rendeu no mesmo período.`,
        `Fica com ${p.quantos === 1 ? 'o melhor' : `os ${p.quantos} melhores`}, em partes iguais, desde que ${p.quantos === 1 ? 'ele tenha' : 'cada um tenha'} rendido mais que o CDI.`,
        `O que não passar no filtro do CDI fica ${ondeFica(p.seguro)}.`,
      ],
      exemplo: [`BOVA11 +8% e IVVB11 +20% em 12 meses, CDI +11%: fica 100% em IVVB11. Se fosse BOVA11 +8% e IVVB11 +5%: tudo ${ondeFica(p.seguro)}.`],
      atencao: [
        'Concentra: na maior parte do tempo fica num ativo só. Troca poucas vezes por ano.',
        'Nas viradas rápidas (ex.: março de 2020) entra e sai atrasado; o ganho do estudo vem de evitar as quedas longas.',
        'Use ETFs que reinvestem os proventos: a rentabilidade do app é só de preço.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    if (!primeiroPregaoDoMes(ctx, mem, p.ativos)) return [];
    const fins = finsDeMes(ctx.data, p.meses + 1);
    const cdi = ctx.rendimentoCdiEntre(fins[0], fins[fins.length - 1]);
    const notas: { t: string; ret: number }[] = [];
    for (const t of p.ativos) {
      const a = ctx.precoEm(t, fins[0]);
      const b = ctx.precoEm(t, fins[fins.length - 1]);
      if (a && b) notas.push({ t, ret: b / a - 1 });
    }
    if (!notas.length) return [];
    notas.sort((x, y) => y.ret - x.ret);
    const escolhidos = notas.slice(0, p.quantos).filter((x) => x.ret > cdi);
    const alvo = new Map(escolhidos.map((x) => [x.t, 1 / p.quantos]));
    const ret = new Map(notas.map((x) => [x.t, x.ret]));
    return ordensPesos(ctx, p.ativos, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      ret.has(t) ? `${t} ${pctTxt(ret.get(t)!)} em ${p.meses} meses contra ${pctTxt(cdi)} do CDI: peso ${pesoTxt(peso)}` : `Fora do risco: ${t} com ${pesoTxt(peso)}`);
  },
};
