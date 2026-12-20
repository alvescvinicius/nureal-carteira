import { listaAtivos, n, ondeFica, pctTxt, pesoTxt } from '../textos';
import { fechamentosMensais, mediaDe, ordensPesos, primeiroPregaoDoMes } from '../ordens';
import { DefinicaoEstrategia } from '../tipos';
import { ATIVOS, listaDeAtivos, numero, parametros, ParamsDe, seguro, tolerancia } from '../parametros';

/* Paridade de risco com filtro de tendência (Qian, 2005; Asness, Frazzini e Pedersen, 2012; Faber, 2007) */
const PARAMS = parametros(
  {
    ativos: listaDeAtivos({
      rotulo: 'Ativos', padrao: ['BOVA11', 'IVVB11', 'GOLD11'],
      ajuda: 'Use ativos diferentes entre si: Brasil, exterior, ouro, IPCA+ (IMAB11).',
      schema: ATIVOS.refine((l) => l.length >= 2 && l.length <= 10, 'De 2 a 10 ativos.'),
    }),
    janela: numero({
      rotulo: 'Medir a oscilação em', sufixo: 'pregões', inteiro: true, min: 21, max: 252, padrao: 63,
      ajuda: '63 ≈ 3 meses.',
      efeito: 'Menor = pesos mudam mais rápido; maior = pesos mais estáveis.',
      sugestoes: [21, 63, 126, 252],
    }),
    filtroMeses: numero({
      rotulo: 'Filtro de tendência', sufixo: 'meses (0 = sem filtro)', inteiro: true, min: 0, max: 24, padrao: 10, seAusente: 10,
      ajuda: 'O ativo abaixo da média dos últimos N fechamentos mensais fica de fora.',
      efeito: 'Com filtro: perde menos nas quedas longas, com algumas entradas atrasadas.',
      sugestoes: [0, 6, 10, 12],
    }),
    seguro: seguro(),
    tolerancia: tolerancia(),
  },
);
type ParamsParidade = ParamsDe<typeof PARAMS>;
/** Volatilidade anualizada dos retornos diários de uma série de fechamentos (null com menos de 20 retornos). */
function volatilidadeSerie(f: number[]): number | null {
  if (f.length < 21) return null;
  const r = f.slice(1).map((x, i) => x / f[i] - 1);
  const m = mediaDe(r);
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252);
}
export const paridadeRisco: DefinicaoEstrategia<ParamsParidade> = {
  tipo: 'PARIDADE_RISCO',
  nome: 'Paridade de risco com tendência',
  descricao:
    'Divide o dinheiro para que cada ativo contribua com o mesmo risco: quem oscila menos recebe mais (peso proporcional a ' +
    '1 ÷ volatilidade). Base: paridade de risco (Qian, 2005; Asness, Frazzini e Pedersen, "Leverage Aversion and Risk ' +
    'Parity", 2012), que nos estudos rende parecido com a carteira de pesos iguais com bem menos oscilação. Opcionalmente, ' +
    'como na regra de Faber (2007), o ativo abaixo da média de N meses fica de fora e o peso dele vai para a renda fixa.',
  ...PARAMS,
  otimizacao: { rotulo: 'Paridade de risco', marcada: false },
  evidencia: {
    nivel: 'MODERADA',
    resumo: 'Pesar pelo inverso do risco deu retorno parecido com pesos iguais e bem menos oscilação em décadas de dados; o filtro de tendência reduz as quedas longas.',
    fontes: ['Qian (2005), "Risk Parity Portfolios"', 'Asness, Frazzini e Pedersen (2012), "Leverage Aversion and Risk Parity", Financial Analysts Journal', 'Faber (2007)'],
  },
  tickers: (p) => [...p.ativos, ...p.seguro],
  aquecimento: (p) => Math.max(p.janela + 10, p.filtroMeses * 23 + 25),
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: mede a oscilação anualizada de ${listaAtivos(p.ativos)} nos últimos ${n(p.janela)} pregões.`,
        'Peso de cada ativo = (1 ÷ oscilação dele) ÷ soma de (1 ÷ oscilação) de todos: quem oscila menos recebe mais.',
        p.filtroMeses
          ? `Ativo com o fechamento do mês abaixo da média dos últimos ${n(p.filtroMeses)} meses fica de fora; o peso dele vai ${ondeFica(p.seguro)}.`
          : 'Sem filtro de tendência: todos ficam sempre com o peso de risco.',
        `Só ajusta o que se afastar mais de ${n(p.tolerancia)} p.p. As ordens executam no pregão seguinte.`,
      ],
      exemplo: ['BOVA11 oscilando 24% ao ano e IVVB11 12%: IVVB11 recebe o dobro do peso de BOVA11 (≈ 67% contra 33%).'],
      atencao: ['Favorece os ativos calmos: num ano de alta forte da bolsa brasileira, fica atrás de quem está só em BOVA11.', 'Use ETFs que reinvestem os proventos: a rentabilidade do app é só de preço.'],
    };
  },
  decidir(ctx, p, mem) {
    if (!primeiroPregaoDoMes(ctx, mem, p.ativos)) return [];
    const inv = new Map<string, number>();
    const notas = new Map<string, string>();
    for (const t of p.ativos) {
      const vol = volatilidadeSerie(ctx.fechamentos(t, p.janela + 1));
      if (!vol || !(vol > 0)) continue;
      inv.set(t, 1 / vol);
      notas.set(t, `oscila ${pctTxt(vol).replace('+', '')} ao ano`);
    }
    if (!inv.size) return [];
    const soma = [...inv.values()].reduce((s, x) => s + x, 0);
    const alvo = new Map<string, number>();
    for (const [t, x] of inv) {
      if (p.filtroMeses) {
        const f = fechamentosMensais(ctx, t, p.filtroMeses);
        if (!f || f[f.length - 1] <= mediaDe(f)) {
          notas.set(t, `${notas.get(t)}, ${f ? 'abaixo' : 'sem histórico para'} a média de ${p.filtroMeses} meses`);
          continue;
        }
      }
      alvo.set(t, x / soma);
    }
    return ordensPesos(ctx, p.ativos, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      notas.has(t) ? `${t} ${notas.get(t)}: peso ${pesoTxt(peso)}` : `Fora do risco: ${t} com ${pesoTxt(peso)}`);
  },
};
