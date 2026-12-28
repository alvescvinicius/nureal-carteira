import { listaAtivos, n, reais } from '../textos';
import { qtdPorValor } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/* ---------- Venda escalonada ---------- */

const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: ['WRLD11'] }),
    gatilhoInicial: numero({
      rotulo: 'Primeiro degrau', sufixo: '% sobre o preço médio', acimaDe: 0, max: 500, padrao: 4,
      efeito: 'Maior = espera uma alta maior antes de começar a vender.',
      sugestoes: [2, 4, 6, 10, 15, 20],
    }),
    incremento: numero({
      rotulo: 'Distância entre degraus', sufixo: 'p.p.', acimaDe: 0, max: 500, padrao: 2,
      efeito: 'Maior = degraus mais espaçados, vende menos vezes na mesma alta.',
      sugestoes: [1, 2, 3, 5, 10],
    }),
    percentualVenda: numero({
      rotulo: 'Venda por degrau', sufixo: '% da posição', acimaDe: 0, max: 100, padrao: 25,
      efeito: 'Maior = realiza mais rápido e fica com menos do ativo na alta.',
      sugestoes: [10, 20, 25, 33, 50, 100],
    }),
    reinicio: numero({ rotulo: 'Reiniciar degraus abaixo de', sufixo: '% sobre o preço médio', min: -100, max: 500, padrao: 0 }),
    recompraQueda: numero({
      rotulo: 'Recomprar após queda de', sufixo: '% (0 = não recompra)', min: 0, max: 90, padrao: 0,
      efeito: 'Maior = só recompra em recuos fundos; 0 = o dinheiro das vendas fica em caixa.',
      sugestoes: [0, 3, 5, 8, 10, 15],
    }),
    montarPosicao: numero({
      rotulo: 'Montar posição inicial', sufixo: '% do patrimônio por ativo', min: 0, max: 100, padrao: 0, seAusente: 0,
      ajuda: 'Se o ativo não estiver na carteira no primeiro pregão, compra esse % do patrimônio. 0 = usa a posição existente.',
    }),
  },
);
type ParamsEscalonada = ParamsDe<typeof PARAMS>;

interface MemEscalonada {
  montada?: boolean;
  nivel: number;
  ultimaVenda: number | null;
  caixaVendas: number;
}

export const vendaEscalonada: DefinicaoEstrategia<ParamsEscalonada> = {
  tipo: 'VENDA_ESCALONADA',
  nome: 'Venda escalonada',
  descricao:
    'Vende uma fração da posição a cada degrau de alta sobre o preço médio (ex.: +4%, +6%, +8%…). Um degrau por pregão. ' +
    'Os degraus voltam ao início quando a alta cai abaixo do nível de reinício. Opcional: recompra com o dinheiro das ' +
    'vendas quando o preço recua a partir da última venda.',
  ...PARAMS,
  vendeForaDaLista: true,
  otimizacao: { rotulo: 'Venda escalonada (com recompra)', marcada: false },
  evidencia: {
    nivel: 'CONTRA',
    resumo: 'Vender o que subiu e segurar o que caiu é o "efeito disposição": os ativos vendidos com lucro continuam rendendo mais que os mantidos (momento).',
    fontes: ['Shefrin e Statman (1985), "The Disposition to Sell Winners Too Early"', 'Odean (1998), "Are Investors Reluctant to Realize Their Losses?"'],
  },
  tickers: (p) => p.ativos,
  explicar(p) {
    const degraus = [0, 1, 2, 3].map((k) => p.gatilhoInicial + k * p.incremento);
    const resta4 = Math.pow(1 - p.percentualVenda / 100, 4);
    return {
      regras: [
        ...(p.montarPosicao > 0 ? [`Se ${listaAtivos(p.ativos)} não estiver na carteira no início, compra ${n(p.montarPosicao)}% do patrimônio em cada um.`] : []),
        `Para ${listaAtivos(p.ativos)}: quando o preço passar de +${n(p.gatilhoInicial)}% sobre o preço médio, vende ${n(p.percentualVenda)}% da posição.`,
        `Próximos degraus a cada +${n(p.incremento)} p.p.: ${degraus.map((d) => `+${n(d)}%`).join(', ')}… (no máximo um por pregão).`,
        `Se a alta voltar para abaixo de ${n(p.reinicio)}% sobre o preço médio, os degraus recomeçam do primeiro.`,
        p.recompraQueda > 0
          ? `Recompra: quando o preço cair ${n(p.recompraQueda)}% abaixo da última venda, recompra com o dinheiro das vendas.`
          : 'Não recompra: o dinheiro das vendas fica em caixa rendendo o CDI.',
      ],
      exemplo: [
        `Preço médio ${reais(100)} → vende a ${degraus.map((d) => reais(100 + d)).join(', ')}…`,
        `Depois de 4 degraus sobra ~${n(resta4 * 100, 0)}% da posição.`,
      ],
      atencao: ['Os degraus usam o preço médio do cenário (que pode divergir da carteira real após operações simuladas). A quantidade é arredondada para baixo; ordens parciais menores que o mínimo não avançam o degrau.'],
    };
  },
  decidir(ctx, p, mem) {
    const ordens: Ordem[] = [];
    // Lista vazia: os ativos da carteira e os que ela vendeu e ainda pode recomprar
    const lista = p.ativos.length
      ? p.ativos
      : [...new Set([...ctx.tickersEmCarteira(), ...Object.keys(mem).filter((t) => ((mem[t] as MemEscalonada)?.caixaVendas ?? 0) > 0)])];
    for (const t of lista) {
      if (!ctx.temPregao(t)) continue;
      const preco = ctx.preco(t)!;
      const m = ((mem[t] as MemEscalonada) ??= { nivel: 0, ultimaVenda: null, caixaVendas: 0 }) as MemEscalonada;
      const qtd = Math.floor(ctx.quantidade(t));
      const pm = ctx.precoMedio(t);
      if (!m.montada) {
        m.montada = true;
        const q = qtd <= 0 && p.montarPosicao > 0 ? qtdPorValor((ctx.patrimonio * p.montarPosicao) / 100, preco) : 0;
        if (q > 0) {
          ordens.push({ tipo: 'COMPRA', ticker: t, quantidade: q, motivo: `Posição inicial (${p.montarPosicao}% do patrimônio)` });
          continue;
        }
      }

      if (p.recompraQueda > 0 && m.ultimaVenda && m.caixaVendas > 0 && preco <= m.ultimaVenda * (1 - p.recompraQueda / 100)) {
        const q = qtdPorValor(Math.min(m.caixaVendas, ctx.caixa), preco);
        if (q > 0 && q * preco >= (ctx.valorMinimoOperacao ?? 0)) {
          ordens.push({ tipo: 'COMPRA', ticker: t, quantidade: q, motivo: `Recompra: ${p.recompraQueda}% abaixo da última venda (${m.ultimaVenda.toFixed(2)})` });
          m.caixaVendas = 0;
          m.ultimaVenda = null;
          m.nivel = 0;
          continue;
        }
      }
      if (qtd <= 0 || pm <= 0) continue;
      const alta = (preco / pm - 1) * 100;
      if (alta < p.reinicio) m.nivel = 0;
      const gatilho = p.gatilhoInicial + m.nivel * p.incremento;
      if (alta >= gatilho) {
        const q = Math.floor((qtd * p.percentualVenda) / 100);
        if (q <= 0 || (q < qtd && q * preco < (ctx.valorMinimoOperacao ?? 0))) continue;
        ordens.push({ tipo: 'VENDA', ticker: t, quantidade: Math.min(q, qtd), motivo: `Degrau ${m.nivel + 1}: alta de ${alta.toFixed(1)}% (gatilho ${gatilho}%)` });
        m.nivel++;
        m.ultimaVenda = preco;
        m.caixaVendas += Math.min(q, qtd) * preco;
      }
    }
    return ordens;
  },
};
