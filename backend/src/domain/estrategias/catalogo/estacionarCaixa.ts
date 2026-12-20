import { pregoesAntes } from '../calendario';
import { n, pctTxt, pregoesEmTempo, reais } from '../textos';
import { qtdPorValor, viradaDoMes } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { ATIVOS, ATIVOS_OU_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/* ---------- Estacionar o caixa: renda fixa negociada em bolsa no lugar do CDI do cenário ---------- */

const PARAMS = parametros(
  {
    ativo: listaDeAtivos({
      rotulo: 'Onde estacionar', padrao: ['LFTS11'],
      ajuda: 'Um ETF de renda fixa de liquidez diária. Ex.: LFTS11 (Tesouro Selic), LFTB11, B5P211.',
      schema: ATIVOS.refine((l) => l.length === 1, 'Informe um ativo só.'),
    }),
    aposta: listaDeAtivos({
      rotulo: 'Aposta de prazo (opcional)', padrao: [], seAusente: [],
      ajuda: 'Ex.: FIXA11 (prefixado) ou IMAB11 (IPCA+). Ganham quando os juros caem. Vazio = sem aposta.',
      schema: ATIVOS_OU_TODOS.refine((l) => l.length <= 1, 'No máximo um ativo de aposta.'),
    }),
    janela: numero({
      rotulo: 'Aposta: comparar nos últimos', sufixo: 'pregões', inteiro: true, min: 21, max: 504, padrao: 63, seAusente: 63,
      ajuda: 'Só com aposta. 63 ≈ 3 meses, 126 ≈ 6.',
      efeito: 'Maior = troca menos entre a aposta e o ativo principal.',
      sugestoes: [21, 63, 126, 252],
    }),
    margem: numero({
      rotulo: 'Aposta: precisa render acima do CDI', sufixo: 'p.p.', min: -20, max: 50, padrao: 0, seAusente: 0,
      efeito: 'Maior = exige mais da aposta para ficar nela.',
      sugestoes: [0, 1, 2],
    }),
    reservaPct: numero({
      rotulo: 'Reserva sempre em caixa', sufixo: '% do patrimônio', min: 0, max: 100, padrao: 2, seAusente: 2,
      efeito: 'Maior = mais dinheiro no CDI do cenário, menos vendas do ETF para as compras.',
      sugestoes: [0, 2, 5, 10],
    }),
    minimo: numero({
      rotulo: 'Estacionar a partir de', sufixo: 'R$', min: 0, padrao: 500, seAusente: 500,
      ajuda: 'Sobras menores ficam no caixa (evita operações pequenas).',
      sugestoes: [100, 500, 2000],
    }),
  },
  (s) => s.refine((p) => p.aposta[0] !== p.ativo[0], { message: 'A aposta precisa ser outro ativo.', path: ['aposta'] }),
);
type ParamsEstacionar = ParamsDe<typeof PARAMS>;

export const estacionarCaixa: DefinicaoEstrategia<ParamsEstacionar> = {
  tipo: 'ESTACIONAR_CAIXA',
  nome: 'Estacionar o caixa em renda fixa da bolsa',
  descricao:
    'Põe o caixa que sobra num ETF de renda fixa (ex.: LFTS11, que segue o Tesouro Selic) em vez de deixá-lo rendendo o % do CDI ' +
    'do cenário. Quando outra estratégia do cenário vai comprar e falta caixa, vende o necessário do ETF no mesmo pregão. ' +
    'Opcional: uma aposta de prazo (ex.: FIXA11, prefixado, ou IMAB11, IPCA+) usada enquanto ela rende mais que o CDI.',
  ...PARAMS,
  tickers: (p) => [...p.ativo, ...p.aposta],
  aquecimento: (p) => (p.aposta.length ? p.janela + 10 : 0),
  estacionamento: (p) => [...p.ativo, ...p.aposta],
  explicar(p) {
    const [a] = p.ativo;
    const ap = p.aposta[0];
    return {
      regras: [
        `Todo pregão, o caixa acima de ${n(p.reservaPct)}% do patrimônio (se passar de ${reais(p.minimo)}) compra ${ap ? `${a} ou ${ap}` : a}.`,
        'Quando outra estratégia do cenário vai comprar e falta caixa, vende o necessário no mesmo pregão, pelo fechamento, e a compra acontece.',
        'As outras estratégias enxergam o valor estacionado como caixa: "% do caixa" e alocações continuam funcionando como antes.',
        ...(ap
          ? [`No primeiro pregão de cada mês compara quanto ${ap} rendeu nos últimos ${n(p.janela)} pregões (${pregoesEmTempo(p.janela)}) com o CDI${p.margem ? ` + ${n(p.margem)} p.p.` : ''}: se rendeu mais, o dinheiro estacionado vai para ${ap}; se rendeu menos, volta para ${a}.`]
          : []),
      ],
      exemplo: [
        `Patrimônio de R$ 100.000 com R$ 30.000 em caixa: ficam ${reais(1000 * p.reservaPct)} no caixa e o resto compra ${a}. ` +
          'Se a "Compra em quedas" decidir comprar R$ 5.000, o motor vende R$ 5.000 do ETF no mesmo pregão.',
      ],
      atencao: [
        'Cada compra e venda do ETF paga o custo por operação do cenário: com custo alto e muitas compras pequenas, pode render menos que o CDI.',
        'A rentabilidade é só de preço: use ETFs que reinvestem (LFTS11, FIXA11, IMAB11, B5P211). FIIs de papel pagam rendimento e sairiam prejudicados.',
        'Aposta de prazo tem risco: prefixado e IPCA+ caem quando os juros sobem.',
        'Os resultados são antes do IR, como nas outras estratégias.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const [principal] = p.ativo;
    const aposta = p.aposta[0];
    const ordens: Ordem[] = [];
    let destino = (mem.destino as string | undefined) ?? principal;
    let motivoDestino = (mem.motivoDestino as string | undefined) ?? 'caixa acima da reserva';
    if (!aposta) destino = principal;
    else if (ctx.temPregao(aposta) && viradaDoMes(ctx, mem, aposta)) {
      const f = ctx.fechamentos(aposta, p.janela + 1);
      if (f.length >= p.janela + 1) {
        const ret = f[f.length - 1] / f[0] - 1;
        const cdi = ctx.rendimentoCdi(pregoesAntes(ctx.data, p.janela));
        destino = ret - cdi >= p.margem / 100 ? aposta : principal;
        motivoDestino = `${aposta} rendeu ${pctTxt(ret)} em ${p.janela} pregões contra ${pctTxt(cdi)} do CDI`;
      }
    }
    mem.destino = destino;
    mem.motivoDestino = motivoDestino;
    const precoDestino = ctx.preco(destino);
    if (!precoDestino) return ordens;
    // troca o que estiver no outro ativo de estacionamento
    let troca = 0;
    for (const t of [principal, aposta].filter((x): x is string => !!x && x !== destino)) {
      const q = ctx.quantidade(t);
      const preco = ctx.preco(t);
      if (q > 0 && preco && ctx.temPregao(t)) {
        ordens.push({ tipo: 'VENDA', ticker: t, quantidade: q, motivo: `Troca para ${destino}: ${motivoDestino}` });
        troca += q * preco;
      }
    }
    const sobra = ctx.caixa + troca - (ctx.patrimonio * p.reservaPct) / 100;
    if (sobra >= Math.max(p.minimo, precoDestino)) {
      const q = qtdPorValor(sobra, precoDestino);
      if (q > 0) ordens.push({ tipo: 'COMPRA', ticker: destino, quantidade: q, motivo: troca > 0 ? `Troca para ${destino}: ${motivoDestino}` : `Estaciona o caixa acima de ${n(p.reservaPct)}% em ${destino}` });
    }
    return ordens;
  },
};
