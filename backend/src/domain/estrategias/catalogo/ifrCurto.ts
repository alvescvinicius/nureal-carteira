import { pregoesEntre } from '../calendario';
import { listaAtivos, n } from '../textos';
import { acompanhados, mediaDe, qtdPorValor } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/* IFR curto / reversão de curto prazo (Connors e Alvarez, IFR de 2 períodos) */
const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: [] }),
    periodo: numero({
      rotulo: 'IFR de', sufixo: 'pregões', inteiro: true, min: 2, max: 14, padrao: 2,
      efeito: 'Menor = mais sinais e mais rápidos.',
      sugestoes: [2, 3, 4],
    }),
    entrada: numero({
      rotulo: 'Comprar quando o IFR ficar abaixo de', min: 1, max: 50, padrao: 10,
      efeito: 'Menor = só em quedas bem exageradas (menos operações).',
      sugestoes: [5, 10, 15, 25],
    }),
    saida: numero({
      rotulo: 'Vender quando o IFR passar de', min: 50, max: 99, padrao: 70,
      efeito: 'Maior = espera mais a recuperação.',
      sugestoes: [50, 65, 80],
    }),
    filtroMedia: numero({
      rotulo: 'Só comprar acima da média de', sufixo: 'pregões (0 = sem filtro)', inteiro: true, min: 0, max: 300, padrao: 200, seAusente: 200,
      efeito: 'Evita comprar quedas de ativos em tendência de baixa.',
      sugestoes: [0, 200],
    }),
    percentualDoCaixa: numero({
      rotulo: 'Comprar com', sufixo: '% do caixa', acimaDe: 0, max: 100, padrao: 25,
      sugestoes: [10, 25, 50],
    }),
    maxDias: numero({
      rotulo: 'Vender no máximo depois de', sufixo: 'pregões', inteiro: true, min: 1, max: 60, padrao: 10, seAusente: 10,
      sugestoes: [5, 10, 20],
    }),
  },
);
type ParamsIfr = ParamsDe<typeof PARAMS>;
/** IFR (índice de força relativa) com médias simples dos ganhos e perdas dos últimos `periodo` fechamentos. */
export function ifr(f: number[]): number | null {
  if (f.length < 2) return null;
  let ganho = 0, perda = 0;
  for (let i = 1; i < f.length; i++) {
    const d = f[i] - f[i - 1];
    if (d > 0) ganho += d;
    else perda -= d;
  }
  if (ganho + perda === 0) return 50;
  return (100 * ganho) / (ganho + perda);
}
export const ifrCurto: DefinicaoEstrategia<ParamsIfr> = {
  tipo: 'IFR_CURTO',
  nome: 'IFR curto: compra o exagero de queda',
  descricao:
    'Reversão de curto prazo (Connors e Alvarez, "IFR de 2 períodos"): quando o IFR de poucos dias fica muito baixo (queda exagerada) ' +
    'e o ativo ainda está acima da média longa, compra uma parte com o caixa; vende essa parte quando o IFR volta a subir ou depois de um prazo máximo.',
  ...PARAMS,
  vendeForaDaLista: true,
  otimizacao: { rotulo: 'IFR curto (precisa de caixa)', marcada: false },
  evidencia: {
    nivel: 'FRACA',
    resumo: 'Baseado em testes de praticantes; os ganhos diminuíram depois de publicados e o custo das muitas operações pesa.',
    fontes: ['Connors e Alvarez (2008), "Short Term Trading Strategies That Work"'],
  },
  tickers: (p) => p.ativos,
  aquecimento: (p) => Math.max(p.filtroMedia, p.periodo + 1) + 10,
  explicar(p) {
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: calcula o IFR dos últimos ${n(p.periodo)} pregões (0 = só caiu, 100 = só subiu).`,
        `IFR abaixo de ${n(p.entrada)}${p.filtroMedia ? ` e preço acima da média de ${n(p.filtroMedia)} pregões` : ''}: compra com ${n(p.percentualDoCaixa)}% do caixa.`,
        `Vende o que comprou quando o IFR passar de ${n(p.saida)} ou depois de ${n(p.maxDias)} pregões, o que vier primeiro.`,
      ],
      exemplo: ['Ativo em alta que cai 3 dias seguidos: IFR(2) perto de 5 → compra; dois dias de alta depois, IFR acima de 70 → vende.'],
      atencao: ['Precisa de caixa para comprar (aporte, vendas ou outra estratégia).', 'Muitas operações curtas: o custo por operação pesa no resultado.'],
    };
  },
  decidir(ctx, p, mem) {
    const lotes = ((mem.lotes ??= {}) as Record<string, { q: number; desde: string }>);
    const ordens: Ordem[] = [];
    let caixa = ctx.caixa;
    for (const t of acompanhados(ctx, p.ativos, lotes)) {
      if (!ctx.temPregao(t)) continue;
      const f = ctx.fechamentos(t, Math.max(p.periodo + 1, p.filtroMedia));
      const x = ifr(f.slice(-(p.periodo + 1)));
      if (x === null) continue;
      const preco = ctx.preco(t)!;
      const lote = lotes[t];
      if (lote) {
        if (x > p.saida || pregoesEntre(lote.desde, ctx.data) >= p.maxDias) {
          const quantidade = Math.min(lote.q, ctx.quantidade(t));
          if (quantidade > 0) ordens.push({ tipo: 'VENDA', ticker: t, quantidade, motivo: `${t}: IFR(${p.periodo}) ${n(x, 0)}${x > p.saida ? ` acima de ${n(p.saida)}` : `, prazo de ${p.maxDias} pregões`}: vende o que comprou` });
          delete lotes[t];
        }
        continue;
      }
      if (x >= p.entrada) continue;
      if (p.filtroMedia && (f.length < p.filtroMedia || preco < mediaDe(f.slice(-p.filtroMedia)))) continue;
      const quantidade = qtdPorValor((caixa * p.percentualDoCaixa) / 100, preco);
      if (quantidade < 1) continue;
      ordens.push({ tipo: 'COMPRA', ticker: t, quantidade, motivo: `${t}: IFR(${p.periodo}) ${n(x, 0)} abaixo de ${n(p.entrada)}: queda exagerada` });
      lotes[t] = { q: quantidade, desde: ctx.data };
      caixa -= quantidade * preco;
    }
    return ordens;
  },
};
