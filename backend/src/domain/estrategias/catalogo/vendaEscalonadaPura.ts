import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';
import { DefinicaoEstrategia, Ordem } from '../tipos';

const PARAMS = parametros({
  ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: ['WRLD11'] }),
  gatilhoInicial: numero({ rotulo: 'Primeiro degrau', sufixo: '% sobre preço médio', acimaDe: 0, max: 500, padrao: 4, sugestoes: [2, 4, 6, 10, 15, 20] }),
  incremento: numero({ rotulo: 'Distância entre degraus', sufixo: 'p.p.', acimaDe: 0, max: 500, padrao: 2, sugestoes: [1, 2, 3, 5, 10] }),
  percentualVenda: numero({ rotulo: 'Venda por degrau', sufixo: '% da posição', acimaDe: 0, max: 100, padrao: 20, sugestoes: [5, 10, 20, 25, 33, 50, 100] }),
  reinicio: numero({ rotulo: 'Reiniciar abaixo de', sufixo: '% sobre preço médio', min: -100, max: 500, padrao: 0, sugestoes: [-5, 0, 2, 5] }),
});
type Params = ParamsDe<typeof PARAMS>;

export const vendaEscalonadaPura: DefinicaoEstrategia<Params> = {
  tipo: 'VENDA_ESCALONADA_PURA', nome: 'Venda escalonada · somente venda',
  descricao: 'Realiza uma fração da posição em degraus de alta sobre o preço médio; o dinheiro segue para o caixa.',
  ...PARAMS,
  otimizacao: { rotulo: 'Venda escalonada (somente venda)', marcada: false },
  evidencia: { nivel: 'CONTRA', resumo: 'Realizar ganhos cedo pode interromper tendências; o resultado depende de custos, impostos e do comportamento do ativo.', fontes: ['Odean (1998), Are Investors Reluctant to Realize Their Losses?'] },
  tickers: p => p.ativos,
  explicar: p => ({ regras: [`Primeira venda com alta de ${p.gatilhoInicial}% sobre o preço médio; demais degraus a cada ${p.incremento} p.p.`, `Vende ${p.percentualVenda}% da posição por degrau, no máximo uma vez por pregão.`, `Reinicia quando a alta cai abaixo de ${p.reinicio}%.`], exemplo: ['Uma posição de 100 cotas com venda de 20% gera uma ordem inicial de 20 cotas.'], atencao: ['Arredondamento para baixo; se o percentual for menor que uma cota ou a venda parcial ficar abaixo do mínimo, não há ordem nem avanço do degrau.', 'Não recompra automaticamente.'] }),
  decidir(ctx, p, mem) {
    const ordens: Ordem[] = [];
    for (const ticker of p.ativos.length ? p.ativos : ctx.tickersEmCarteira()) {
      if (!ctx.temPregao(ticker)) continue;
      const preco = ctx.preco(ticker), medio = ctx.precoMedio(ticker), qtd = Math.floor(ctx.quantidade(ticker));
      if (preco === null || preco <= 0 || medio <= 0 || qtd <= 0) continue;
      const estado = ((mem[ticker] as { nivel?: number }) ??= {});
      const alta = (preco / medio - 1) * 100;
      if (alta < p.reinicio) estado.nivel = 0;
      const nivel = estado.nivel ?? 0;
      const gatilho = p.gatilhoInicial + nivel * p.incremento;
      if (alta + 1e-10 < gatilho) continue;
      const quantidade = Math.floor(qtd * p.percentualVenda / 100);
      if (quantidade <= 0 || (quantidade < qtd && quantidade * preco < (ctx.valorMinimoOperacao ?? 0))) continue;
      ordens.push({ tipo: 'VENDA', ticker, quantidade, motivo: `Degrau ${nivel + 1}: alta de ${alta.toFixed(1)}% (gatilho ${gatilho}%)` });
      estado.nivel = nivel + 1;
    }
    return ordens;
  },
};
