import { qtdPorValor } from '../ordens';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';
import { DefinicaoEstrategia, Ordem } from '../tipos';

const PARAMS = parametros({
  ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: ['WRLD11'] }),
  queda: numero({ rotulo: 'Queda por degrau', sufixo: '%', acimaDe: 0, max: 90, padrao: 5, sugestoes: [2, 3, 5, 8, 10, 15] }),
  percentualCaixa: numero({ rotulo: 'Caixa disponível por compra', sufixo: '%', acimaDe: 0, max: 100, padrao: 20, sugestoes: [5, 10, 20, 30, 50, 100] }),
  reserva: numero({ rotulo: 'Reserva mínima em caixa', sufixo: 'R$', min: 0, padrao: 0, sugestoes: [0, 1000, 5000, 10000] }),
});
type Params = ParamsDe<typeof PARAMS>;

export const compraEscalonada: DefinicaoEstrategia<Params> = {
  tipo: 'COMPRA_ESCALONADA', nome: 'Compra escalonada',
  descricao: 'Compra nas quedas em degraus, usando uma parte do caixa disponível e preservando a reserva definida.',
  ...PARAMS,
  otimizacao: { rotulo: 'Compra escalonada com caixa', marcada: false },
  evidencia: { nivel: 'FRACA', resumo: 'Comprar em quedas depende de haver caixa e de o mercado recuar; manter caixa pode gerar custo de oportunidade.', fontes: ['Vanguard (2012), Dollar-cost averaging just means taking risk later'] },
  tickers: p => p.ativos,
  explicar: p => ({ regras: [`Compra após queda de ${p.queda}% desde o topo ou a última compra.`, `Usa ${p.percentualCaixa}% do caixa disponível, preservando R$ ${p.reserva}.`], exemplo: ['Com R$ 10.000 disponíveis e 20%, usa até R$ 2.000 no primeiro degrau.'], atencao: ['O preço pode não atingir o próximo degrau. A compra depende de caixa e de quantidade inteira.'] }),
  decidir(ctx, p, mem) {
    const ordens: Ordem[] = [];
    let caixa = ctx.caixa;
    for (const ticker of p.ativos.length ? p.ativos : ctx.tickersEmCarteira()) {
      if (!ctx.temPregao(ticker)) continue;
      const preco = ctx.preco(ticker);
      if (preco === null || preco <= 0) continue;
      const estado = ((mem[ticker] as { topo?: number }) ??= {});
      estado.topo = Math.max(estado.topo ?? preco, preco);
      if (preco > estado.topo * (1 - p.queda / 100)) continue;
      const disponivel = Math.max(0, caixa - p.reserva);
      const quantidade = qtdPorValor(disponivel * p.percentualCaixa / 100, preco);
      if (quantidade <= 0) continue;
      ordens.push({ tipo: 'COMPRA', ticker, quantidade, motivo: `Queda de ${p.queda}% desde referência ${estado.topo.toFixed(2)}` });
      caixa -= quantidade * preco;
      estado.topo = preco;
    }
    return ordens;
  },
};
