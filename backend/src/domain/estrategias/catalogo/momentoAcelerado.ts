import { finsDeMes } from '../calendario';
import { listaAtivos, n, ondeFica, pesoTxt } from '../textos';
import { ordensPesos, primeiroPregaoDoMes } from '../ordens';
import { DefinicaoEstrategia } from '../tipos';
import { ATIVOS, listaDeAtivos, numero, parametros, ParamsDe, seguro, tolerancia } from '../parametros';

/* Momento acelerado 13612W (Keller e Keuning, "Breadth Momentum and Vigilant Asset Allocation", 2017) */
const PARAMS = parametros(
  {
    ativos: listaDeAtivos({
      rotulo: 'Ativos que concorrem', padrao: ['BOVA11', 'IVVB11', 'GOLD11'],
      ajuda: 'Brasil (BOVA11, SMAL11), exterior (IVVB11, NASD11), ouro (GOLD11)...',
      schema: ATIVOS.refine((l) => l.length >= 1 && l.length <= 10, 'De 1 a 10 ativos.'),
    }),
    quantos: numero({
      rotulo: 'Ficar com os', sufixo: 'melhores', inteiro: true, min: 1, max: 5, padrao: 1, seAusente: 1,
      efeito: 'Maior = mais diversificado, menos concentrado no vencedor.',
      sugestoes: [1, 2, 3],
    }),
    seguro: seguro(),
    tolerancia: tolerancia(),
  },
  (s) => s.refine((p) => p.quantos <= p.ativos.length, { message: 'Ficar com mais ativos do que a lista tem.', path: ['quantos'] }),
);
type ParamsMomAcel = ParamsDe<typeof PARAMS>;

export const momentoAcelerado: DefinicaoEstrategia<ParamsMomAcel> = {
  tipo: 'MOMENTO_ACELERADO',
  nome: 'Momento acelerado (13612W)',
  descricao:
    'Versão rápida do momento duplo: a nota de cada ativo mistura o rendimento de 1, 3, 6 e 12 meses, com mais peso no ' +
    'recente (12×1m + 4×3m + 2×6m + 1×12m). Fica com os melhores, desde que a nota deles bata a mesma nota do CDI; senão, ' +
    'renda fixa. Keller e Keuning ("Breadth Momentum and Vigilant Asset Allocation", 2017) mostram que essa nota reage ' +
    'antes nas viradas que a de 12 meses, com quedas máximas menores nos testes de 1925 a 2015.',
  ...PARAMS,
  otimizacao: { rotulo: 'Momento acelerado (Keller)', marcada: false },
  evidencia: {
    nivel: 'MODERADA',
    resumo: 'A nota que mistura 1, 3, 6 e 12 meses reagiu antes nas viradas e teve quedas menores que o momento de 12 meses em 1925–2015; publicada, mas com menos replicações independentes.',
    fontes: ['Keller e Keuning (2017), "Breadth Momentum and Vigilant Asset Allocation (VAA)", SSRN 3002624', 'Antonacci (2014)'],
  },
  tickers: (p) => [...p.ativos, ...p.seguro],
  aquecimento: () => 12 * 23 + 25,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: nota de cada um de ${listaAtivos(p.ativos)} = 12 × rendimento de 1 mês + 4 × 3 meses + 2 × 6 meses + 1 × 12 meses (até o fim do mês anterior).`,
        `Fica com ${p.quantos === 1 ? 'o de maior nota' : `os ${p.quantos} de maior nota, em partes iguais`}, se a nota bater a mesma conta feita com o CDI.`,
        `O que não passar fica ${ondeFica(p.seguro)}.`,
      ],
      exemplo: ['IVVB11 +2% em 1 mês, +5% em 3, +9% em 6 e +20% em 12: nota 12×2 + 4×5 + 2×9 + 20 = 82.'],
      atencao: ['Troca mais que o momento de 12 meses: veja os custos por operação do cenário.', 'Concentra nos vencedores recentes: numa virada brusca pode trocar no pior momento.'],
    };
  },
  decidir(ctx, p, mem) {
    if (!primeiroPregaoDoMes(ctx, mem, p.ativos)) return [];
    const fins = finsDeMes(ctx.data, 13); // fins[12] = fim do mês anterior; fins[12-k] = k meses antes
    const fim = fins[12];
    const nota = (ret: (k: number) => number | null) => {
      const r = [1, 3, 6, 12].map(ret);
      return r.some((x) => x === null) ? null : 12 * r[0]! + 4 * r[1]! + 2 * r[2]! + r[3]!;
    };
    const notaCdi = nota((k) => ctx.rendimentoCdiEntre(fins[12 - k], fim));
    const notas: { t: string; v: number }[] = [];
    for (const t of p.ativos) {
      const b = ctx.precoEm(t, fim);
      const v = b ? nota((k) => { const a = ctx.precoEm(t, fins[12 - k]); return a ? b / a - 1 : null; }) : null;
      if (v !== null) notas.push({ t, v });
    }
    if (!notas.length) return [];
    notas.sort((x, y) => y.v - x.v);
    const escolhidos = notas.slice(0, p.quantos).filter((x) => x.v > (notaCdi ?? 0));
    const alvo = new Map(escolhidos.map((x) => [x.t, 1 / p.quantos]));
    const nt = new Map(notas.map((x) => [x.t, x.v]));
    const txt = (v: number) => n(v * 100, 1);
    return ordensPesos(ctx, p.ativos, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      nt.has(t) ? `${t} nota ${txt(nt.get(t)!)} contra ${txt(notaCdi ?? 0)} do CDI: peso ${pesoTxt(peso)}` : `Fora do risco: ${t} com ${pesoTxt(peso)}`);
  },
};
