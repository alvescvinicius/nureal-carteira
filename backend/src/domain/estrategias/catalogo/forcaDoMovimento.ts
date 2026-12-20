import { pregoesEntre } from '../calendario';
import { listaAtivos, n } from '../textos';
import { qtdPorValor } from '../ordens';
import { DefinicaoEstrategia, Ordem } from '../tipos';
import { AJUDA_TODOS, listaDeAtivos, numero, parametros, ParamsDe } from '../parametros';

/* ---------- Força do movimento ---------- */

export interface MedidaForca {
  /** Variação no período: -0,062 = caiu 6,2%. */
  variacao: number;
  /** Variação média por pregão. */
  velocidade: number;
  /** Quantas vezes o movimento foi maior que o normal do ativo (negativo = queda). */
  forca: number;
}

const MIN_RETORNOS_FORCA = 10;

/**
 * Variação dos últimos `janela` pregões e a força dela: variação ÷ (desvio padrão dos retornos diários × √janela).
 * O desvio vem dos `base` pregões ANTERIORES ao movimento; se o próprio movimento entrasse na régua, ele a esticaria
 * e pareceria mais fraco do que foi. Sem histórico suficiente (ou com preço parado), não mede.
 */
export function medirForca(fechamentos: number[], janela: number, base: number): MedidaForca | null {
  const i0 = fechamentos.length - 1 - janela;
  if (i0 < MIN_RETORNOS_FORCA) return null;
  const retornos: number[] = [];
  for (let i = Math.max(1, i0 - base + 1); i <= i0; i++) retornos.push(fechamentos[i] / fechamentos[i - 1] - 1);
  if (retornos.length < MIN_RETORNOS_FORCA) return null;
  const media = retornos.reduce((s, r) => s + r, 0) / retornos.length;
  const desvio = Math.sqrt(retornos.reduce((s, r) => s + (r - media) ** 2, 0) / (retornos.length - 1));
  if (!(desvio > 1e-5)) return null;
  const variacao = fechamentos[fechamentos.length - 1] / fechamentos[i0] - 1;
  return { variacao, velocidade: variacao / janela, forca: variacao / (desvio * Math.sqrt(janela)) };
}

const PARAMS = parametros(
  {
    ativos: listaDeAtivos({ rotulo: 'Ativos', ajuda: AJUDA_TODOS, padrao: [] }),
    janela: numero({
      rotulo: 'Medir o movimento em', sufixo: 'pregões', inteiro: true, min: 1, max: 126, padrao: 5,
      ajuda: '5 ≈ 1 semana, 21 ≈ 1 mês.',
      efeito: 'Menor = pega movimentos rápidos; maior = movimentos que se formam aos poucos.',
      sugestoes: [3, 5, 10, 21],
    }),
    variacao: numero({
      rotulo: 'Queda ou alta mínima', sufixo: '%', min: 0, max: 90, padrao: 3,
      efeito: 'Maior = só age em movimentos grandes.',
      sugestoes: [2, 3, 5, 8],
    }),
    forca: numero({
      rotulo: 'Força mínima', sufixo: 'x o normal', acimaDe: 0, max: 10, padrao: 2, passo: 0.1,
      ajuda: '1 = movimento comum para o ativo; 2 = forte; 3 = raro.',
      efeito: 'Maior = menos operações, só em movimentos fora do comum.',
      sugestoes: [1, 1.5, 2, 2.5, 3],
    }),
    base: numero({
      rotulo: 'Oscilação normal medida em', sufixo: 'pregões antes do movimento', inteiro: true, min: 10, max: 252, padrao: 20, otimizar: false,
      efeito: 'Maior = régua mais estável; menor = se adapta mais rápido ao momento do ativo.',
      sugestoes: [20, 40, 60],
    }),
    percentualDoCaixa: numero({
      rotulo: 'Na queda forte, comprar com', sufixo: '% do caixa', min: 0, max: 100, padrao: 25,
      ajuda: '0 = não compra.',
      efeito: 'Maior = gasta o caixa mais rápido.',
      sugestoes: [10, 25, 50],
    }),
    percentualVenda: numero({
      rotulo: 'Na alta forte, vender', sufixo: '% da posição', min: 0, max: 100, padrao: 25,
      ajuda: '0 = não vende.',
      efeito: 'Maior = realiza mais e fica com menos do ativo na alta.',
      sugestoes: [10, 25, 50],
    }),
    intervalo: numero({
      rotulo: 'Intervalo mínimo entre operações', sufixo: 'pregões', inteiro: true, min: 1, max: 252, padrao: 5, otimizar: false,
      ajuda: 'Por ativo. Evita agir várias vezes no mesmo movimento.',
      sugestoes: [3, 5, 10, 21],
    }),
  },
  (s) => s.refine((p) => p.percentualDoCaixa > 0 || p.percentualVenda > 0, { message: 'Informe quanto comprar na queda e/ou quanto vender na alta.', path: ['percentualDoCaixa'] }),
);
type ParamsForca = ParamsDe<typeof PARAMS>;

export const forcaDoMovimento: DefinicaoEstrategia<ParamsForca> = {
  tipo: 'FORCA_MOVIMENTO',
  nome: 'Força da queda e da alta',
  descricao:
    'Mede a variação do ativo em N pregões e a força dela: quantas vezes o movimento foi maior que a oscilação normal ' +
    'daquele ativo. Compra quando a queda é grande E forte; realiza parte quando a alta é grande E forte.',
  ...PARAMS,
  vendeForaDaLista: true,
  otimizacao: { rotulo: 'Força da queda e da alta', marcada: true },
  evidencia: {
    nivel: 'FRACA',
    resumo: 'Reversão de curto prazo existe em ações individuais, mas é pequena e quase toda consumida pelos custos; em ETFs de índice é fraca.',
    fontes: ['Lehmann (1990), "Fads, Martingales, and Market Efficiency"', 'Avramov, Chordia e Goyal (2006), "Liquidity and Autocorrelations in Individual Stock Returns"'],
  },
  tickers: (p) => p.ativos,
  aquecimento: (p) => p.janela + p.base + 5, // folga para feriados
  explicar(p) {
    const raiz = Math.sqrt(p.janela);
    const normal = raiz; // ativo que oscila 1% por dia
    const preciso = Math.max(p.variacao, p.forca * normal);
    const pregoes = `${n(p.janela)} ${p.janela === 1 ? 'pregão' : 'pregões'}`;
    return {
      regras: [
        `Para ${listaAtivos(p.ativos)}: mede quanto o preço variou em ${pregoes}.`,
        `Mede a força: essa variação dividida pela oscilação normal do ativo em ${pregoes} (calculada nos ${n(p.base)} pregões antes do movimento). Negativa na queda, positiva na alta.`,
        p.percentualDoCaixa > 0
          ? `Caiu ${n(p.variacao)}% ou mais E a força foi -${n(p.forca)} ou menor: compra com ${n(p.percentualDoCaixa)}% do caixa.`
          : 'Quedas fortes: não compra.',
        p.percentualVenda > 0
          ? `Subiu ${n(p.variacao)}% ou mais E a força foi +${n(p.forca)} ou maior: vende ${n(p.percentualVenda)}% da posição.`
          : 'Altas fortes: não vende.',
        `Depois de operar, espera ${n(p.intervalo)} ${p.intervalo === 1 ? 'pregão' : 'pregões'} para operar de novo o mesmo ativo.`,
      ],
      exemplo: [
        `Ativo que oscila 1% por dia: o normal em ${pregoes} é ~${n(normal, 1)}%. Só age a partir de ${n(preciso, 1)}% de queda ou alta.`,
        `Ativo que oscila 2% por dia: o normal é ~${n(2 * normal, 1)}%. Só age a partir de ${n(Math.max(p.variacao, 2 * p.forca * normal), 1)}%: a mesma queda vale menos num ativo mais agitado.`,
      ],
      atencao: [
        ...(p.percentualDoCaixa > 0 ? ['Para comprar precisa haver caixa (aporte, vendas ou outra estratégia).'] : []),
        'Queda forte não quer dizer fundo: o preço pode continuar caindo depois da compra.',
        'A força usa só os fechamentos; o volume negociado não entra na conta.',
      ],
    };
  },
  decidir(ctx, p, mem) {
    const ultima = ((mem.ultima ??= {}) as Record<string, string>);
    const ordens: Ordem[] = [];
    let caixa = ctx.caixa;
    for (const t of p.ativos.length ? p.ativos : ctx.tickersEmCarteira()) {
      if (!ctx.temPregao(t)) continue;
      if (ultima[t] && pregoesEntre(ultima[t], ctx.data) < p.intervalo) continue;
      const m = medirForca(ctx.fechamentos(t, p.janela + p.base + 1), p.janela, p.base);
      if (!m || Math.abs(m.variacao) * 100 < p.variacao || Math.abs(m.forca) < p.forca) continue;
      const preco = ctx.preco(t)!;
      const queda = m.variacao < 0;
      const medida =
        `${t}: ${queda ? 'queda' : 'alta'} de ${n(Math.abs(m.variacao) * 100, 1)}% em ${p.janela} ${p.janela === 1 ? 'pregão' : 'pregões'} ` +
        `(${n(Math.abs(m.velocidade) * 100, 1)}% por pregão), força ${queda ? '-' : '+'}${n(Math.abs(m.forca), 1)}`;
      if (queda) {
        const quantidade = qtdPorValor((caixa * p.percentualDoCaixa) / 100, preco);
        if (quantidade < 1) continue;
        ordens.push({ tipo: 'COMPRA', ticker: t, quantidade, motivo: medida });
        caixa -= quantidade * preco;
      } else {
        const q = ctx.quantidade(t);
        const quantidade = p.percentualVenda >= 100 ? q : Math.floor((q * p.percentualVenda) / 100);
        if (!(quantidade > 0)) continue;
        ordens.push({ tipo: 'VENDA', ticker: t, quantidade, motivo: medida });
      }
      ultima[t] = ctx.data;
    }
    return ordens;
  },
};
