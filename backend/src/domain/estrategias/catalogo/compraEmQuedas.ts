import { listaAtivos, n, reais } from '../textos';
import { qtdPorValor } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/* ---------- Compra em quedas ---------- */

const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: ['WRLD11'] }),
    queda: numero({
      rotulo: 'Queda a partir do topo', sufixo: '%', acimaDe: 0, max: 90, padrao: 3,
      efeito: 'Maior = compra menos vezes, só em quedas fundas. Menor = compra em qualquer recuo.',
      sugestoes: [2, 3, 5, 8, 10, 15],
    }),
    percentualDoCaixa: numero({
      rotulo: 'Fatia do caixa por compra', sufixo: '%', acimaDe: 0, max: 100, padrao: 10,
      efeito: 'Maior = gasta o caixa mais rápido (menos munição para quedas seguintes).',
      sugestoes: [5, 10, 20, 30, 50],
    }),
    caixaMinimo: numero({ rotulo: 'Caixa mínimo preservado', sufixo: 'R$', min: 0, padrao: 0 }),
    aportePorCompra: numero({
      rotulo: 'Aportar dinheiro novo a cada compra', sufixo: 'R$', min: 0, padrao: 0, seAusente: 0, otimizar: false,
      ajuda: '0 = compra com o caixa. Acima de 0: a cada queda aporta esse valor e compra com ele (não mexe no caixa).',
      efeito: 'Maior = compras maiores em cada queda (mais dinheiro novo).',
      sugestoes: [0, 500, 1000, 2000, 5000],
    }),
  },
);
type ParamsQuedas = ParamsDe<typeof PARAMS>;

export const compraEmQuedas: DefinicaoEstrategia<ParamsQuedas> = {
  tipo: 'COMPRA_EM_QUEDAS',
  nome: 'Compra em quedas',
  descricao:
    'Acompanha o topo de cada ativo desde a última compra. Quando o preço cai a "queda" % abaixo do topo, compra com ' +
    'uma fatia do caixa e passa a medir a próxima queda a partir desse preço.',
  ...PARAMS,
  otimizacao: { rotulo: 'Compra em quedas (precisa de caixa)', marcada: false },
  evidencia: {
    nivel: 'FRACA',
    resumo: 'Esperar quedas com dinheiro parado costuma render menos que investir logo: o mercado sobe na maior parte do tempo.',
    fontes: ['Vanguard (2012), "Dollar-cost averaging just means taking risk later"', 'Ben Carlson (2017), "Even God Couldn\'t Beat Dollar-Cost Averaging"'],
  },
  tickers: (p) => p.ativos,
  explicar(p) {
    const topo = 100;
    const c1 = topo * (1 - p.queda / 100);
    const usado5 = 1 - Math.pow(1 - p.percentualDoCaixa / 100, 5);
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: guarda o maior preço desde a última compra (o topo).`,
        p.aportePorCompra > 0
          ? `Quando o preço fica ${n(p.queda)}% abaixo do topo, aporta ${reais(p.aportePorCompra)} de dinheiro novo e compra com ele.`
          : `Quando o preço fica ${n(p.queda)}% abaixo do topo, compra com ${n(p.percentualDoCaixa)}% do caixa disponível${p.caixaMinimo > 0 ? `, preservando sempre ${reais(p.caixaMinimo)} em caixa` : ''}.`,
        'Depois de comprar, a próxima queda é medida a partir do preço dessa compra.',
      ],
      exemplo: [
        `Topo ${reais(topo)} → compra a ${reais(c1)} ou menos; a seguinte a ${reais(c1 * (1 - p.queda / 100))}.`,
        p.aportePorCompra > 0
          ? `Numa queda longa com 5 compras, aporta ${reais(5 * p.aportePorCompra)} no total.`
          : `Com R$ 10.000 em caixa: 1ª compra ${reais(100 * p.percentualDoCaixa)}; depois de 5 compras, ~${n(usado5 * 100, 0)}% do caixa foi usado.`,
      ],
      atencao: [
        p.aportePorCompra > 0
          ? 'Cada compra traz dinheiro novo: o patrimônio cresce com os aportes, que não contam como rentabilidade.'
          : 'Ela só compra: o caixa precisa existir (aporte, vendas ou outra estratégia — ex.: a estratégia "Aportes").',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const ordens: Ordem[] = [];
    let caixa = ctx.caixa;
    for (const t of p.ativos.length ? p.ativos : ctx.tickersEmCarteira()) {
      if (!ctx.temPregao(t)) continue;
      const preco = ctx.preco(t)!;
      const m = ((mem[t] as { topo?: number }) ??= {}) as { topo?: number };
      m.topo = Math.max(m.topo ?? preco, preco);
      if (preco <= m.topo * (1 - p.queda / 100)) {
        const motivo = `Queda de ${((1 - preco / m.topo) * 100).toFixed(1)}% desde ${m.topo.toFixed(2)}`;
        if (p.aportePorCompra > 0) {
          const q = qtdPorValor(p.aportePorCompra, preco);
          if (q > 0) {
            ordens.push({ tipo: 'APORTE', ticker: '', quantidade: 0, valor: p.aportePorCompra, motivo: `${motivo}: aporte para comprar ${t}` });
            ordens.push({ tipo: 'COMPRA', ticker: t, quantidade: q, motivo });
            m.topo = preco;
          }
          continue;
        }
        const valor = Math.min((caixa * p.percentualDoCaixa) / 100, caixa - p.caixaMinimo);
        const q = qtdPorValor(valor, preco);
        if (q > 0) {
          ordens.push({ tipo: 'COMPRA', ticker: t, quantidade: q, motivo });
          caixa -= q * preco;
          m.topo = preco;
        }
      }
    }
    return ordens;
  },
};
