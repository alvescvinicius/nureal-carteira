import { descreverAlocacao, n, ondeFica, pctTxt, pesoTxt, reais } from '../textos';
import { fechamentosMensais, mediaDe, ordensPesos, primeiroPregaoDoMes } from '../ordens';
import { DefinicaoEstrategia } from '../tipos';
import { alocacao, numero, parametros, ParamsDe, seguro, tolerancia } from '../parametros';

/* Tendência de 10 meses (Faber, 2007/2013) */
const PARAMS = parametros(
  {
    alocacao: alocacao({
      rotulo: 'Ativos e pesos',
      ajuda: 'Peso de cada ativo quando está em tendência de alta. Use ativos diferentes entre si (Brasil, exterior, ouro, IPCA+).',
      padrao: [{ticker: 'BOVA11', percentual: 34}, {ticker: 'IVVB11', percentual: 33}, {ticker: 'GOLD11', percentual: 33}],
    }),
    meses: numero({
      rotulo: 'Média de', sufixo: 'meses', inteiro: true, min: 3, max: 24, padrao: 10,
      ajuda: '10 meses é a regra do estudo (≈ média de 200 dias).',
      efeito: 'Maior = troca menos de lado; menor = reage antes, com mais idas e vindas.',
      sugestoes: [6, 8, 10, 12],
    }),
    seguro: seguro(),
    tolerancia: tolerancia(),
  },
);
type ParamsTendMeses = ParamsDe<typeof PARAMS>;

export const tendenciaMeses: DefinicaoEstrategia<ParamsTendMeses> = {
  tipo: 'TENDENCIA_MESES',
  nome: 'Alocação com tendência de 10 meses (Faber)',
  descricao:
    'Alocação tática de Mebane Faber ("A Quantitative Approach to Tactical Asset Allocation", 2007, revisto em 2013): no fim ' +
    'de cada mês, cada ativo fica com o seu peso se o fechamento do mês estiver acima da média dos últimos 10 fechamentos ' +
    'mensais; abaixo, o peso dele vai para a renda fixa. Nos estudos (1900–2012, vários países e classes), o retorno ficou ' +
    'parecido com o de manter, com cerca de metade da volatilidade e quedas máximas bem menores (2008: ~-10% contra ~-45%).',
  ...PARAMS,
  otimizacao: { rotulo: 'Tendência de 10 meses (Faber)', marcada: true },
  evidencia: {
    nivel: 'FORTE',
    resumo: 'Mesmo retorno de manter, com cerca de metade da volatilidade e quedas máximas muito menores, em 1900–2012 e em várias classes de ativos.',
    fontes: ['Faber (2007, revisto 2013), "A Quantitative Approach to Tactical Asset Allocation", Journal of Wealth Management', 'Hurst, Ooi e Pedersen (2017)'],
  },
  tickers: (p) => [...p.alocacao.map((a) => a.ticker), ...p.seguro],
  aquecimento: (p) => p.meses * 23 + 25,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês, para ${descreverAlocacao(p.alocacao)}: compara o fechamento do mês anterior com a média dos últimos ${n(p.meses)} fechamentos mensais.`,
        'Acima da média: o ativo fica com o peso dele. Abaixo: o peso vai para fora do risco.',
        `Fora do risco o dinheiro fica ${ondeFica(p.seguro)}.`,
        `Só compra ou vende o que estiver mais de ${n(p.tolerancia)} p.p. longe do alvo. As ordens executam no pregão seguinte.`,
      ],
      exemplo: [`Com R$ 100.000 e ${p.alocacao[0]?.ticker ?? 'um ativo'} abaixo da média: ${reais(1000 * (p.alocacao[0]?.percentual ?? 0))} vão para fora do risco; o resto segue nos outros ativos que estão acima.`],
      atencao: [
        'Em mercado de lado perde um pouco com entradas e saídas atrasadas; o ganho aparece nas quedas longas (2008, 2015, 2020).',
        `Precisa de ${n(p.meses)} meses de histórico antes do início para decidir desde o primeiro mês.`,
        'Use ETFs que reinvestem os proventos (BOVA11, IVVB11, SMAL11): a rentabilidade do app é só de preço.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const lista = p.alocacao.map((a) => a.ticker);
    if (!primeiroPregaoDoMes(ctx, mem, lista)) return [];
    const alvo = new Map<string, number>();
    const notas = new Map<string, string>();
    for (const a of p.alocacao) {
      const f = fechamentosMensais(ctx, a.ticker, p.meses);
      if (!f) {
        notas.set(a.ticker, 'sem histórico para a média');
        continue;
      }
      const media = mediaDe(f);
      const ultimo = f[f.length - 1];
      const acima = ultimo > media;
      notas.set(a.ticker, `fechou o mês ${acima ? 'acima' : 'abaixo'} da média de ${p.meses} meses (${pctTxt(ultimo / media - 1)})`);
      if (acima) alvo.set(a.ticker, a.percentual / 100);
    }
    return ordensPesos(ctx, lista, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      notas.has(t) ? `${t} ${notas.get(t)}: peso ${pesoTxt(peso)}` : `Fora do risco: ${t} com ${pesoTxt(peso)}`);
  },
};
