import { descreverAlocacao, n, ondeFica, pctTxt, pesoTxt } from '../textos';
import { mediaDe, ordensPesos, primeiroPregaoDoMes } from '../ordens';
import { DefinicaoEstrategia } from '../tipos';
import { alocacao, numero, parametros, ParamsDe, seguro, tolerancia } from '../parametros';

/* Volatilidade-alvo da carteira (Moreira e Muir, 2017; Harvey et al., 2018) */
const PARAMS = parametros(
  {
    alocacao: alocacao({
      rotulo: 'Alocação de referência',
      ajuda: 'Os pesos quando a oscilação está no alvo ou abaixo.',
      padrao: [{ticker: 'BOVA11', percentual: 50}, {ticker: 'IVVB11', percentual: 50}],
    }),
    alvo: numero({
      rotulo: 'Volatilidade-alvo', sufixo: '% ao ano', acimaDe: 0, max: 60, padrao: 12,
      ajuda: 'Ibovespa oscila ~22% ao ano; 50% Brasil + 50% EUA em reais, ~13%.',
      efeito: 'Maior = fica mais tempo com a alocação cheia; menor = reduz com mais facilidade.',
      sugestoes: [8, 10, 12, 15, 20],
    }),
    janela: numero({
      rotulo: 'Medir a oscilação em', sufixo: 'pregões', inteiro: true, min: 21, max: 252, padrao: 63,
      ajuda: '21 ≈ 1 mês, 63 ≈ 3 meses.',
      efeito: 'Menor = reage antes; maior = régua mais estável, menos trocas.',
      sugestoes: [21, 42, 63, 126],
    }),
    maximo: numero({
      rotulo: 'Exposição máxima', sufixo: '% da alocação', acimaDe: 0, max: 100, padrao: 100, seAusente: 100,
      ajuda: 'Sem alavancagem: 100% é a alocação cheia.',
    }),
    seguro: seguro(),
    tolerancia: tolerancia(),
  },
);
type ParamsVolCarteira = ParamsDe<typeof PARAMS>;
/** Volatilidade anualizada da carteira com os pesos `w` nos últimos `janela` retornos diários (null sem dados). */
export function volatilidadeCarteira(series: number[][], w: number[], janela: number): number | null {
  const L = Math.min(...series.map((f) => f.length)) - 1;
  if (!(L >= Math.min(20, janela))) return null;
  const k = Math.min(L, janela);
  const r: number[] = [];
  for (let j = 0; j < k; j++) {
    let x = 0;
    series.forEach((f, i) => {
      const a = f[f.length - 1 - k + j];
      const b = f[f.length - k + j];
      x += w[i] * (b / a - 1);
    });
    r.push(x);
  }
  const m = mediaDe(r);
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(252);
}
export const volCarteira: DefinicaoEstrategia<ParamsVolCarteira> = {
  tipo: 'VOL_ALVO_CARTEIRA',
  nome: 'Carteira com volatilidade-alvo',
  descricao:
    'Mantém uma alocação, mas ajusta o tamanho dela todo mês para a oscilação da carteira ficar perto de um alvo: quando o ' +
    'mercado fica nervoso, reduz e guarda na renda fixa; quando acalma, volta. Moreira e Muir ("Volatility-Managed ' +
    'Portfolios", Journal of Finance, 2017) e Harvey et al. ("The Impact of Volatility Targeting", 2018) mostram que, em ações, ' +
    'isso melhora o retorno por unidade de risco e reduz as piores quedas, porque a oscilação alta tende a continuar e vem junto com quedas.',
  ...PARAMS,
  otimizacao: { rotulo: 'Carteira com volatilidade-alvo', marcada: true },
  evidencia: {
    nivel: 'FORTE',
    resumo: 'Em ações e carteiras com ações, mirar uma volatilidade constante reduz as piores quedas e melhora o retorno por risco.',
    fontes: ['Harvey et al. (2018), "The Impact of Volatility Targeting", Journal of Portfolio Management', 'Moreira e Muir (2017), Journal of Finance'],
  },
  tickers: (p) => [...p.alocacao.map((a) => a.ticker), ...p.seguro],
  aquecimento: (p) => p.janela + 10,
  explicar(p) {
    return {
      regras: [
        `No primeiro pregão de cada mês: mede a oscilação anualizada de ${descreverAlocacao(p.alocacao)} nos últimos ${n(p.janela)} pregões.`,
        `Exposição = ${n(p.alvo)}% ÷ oscilação, no máximo ${n(p.maximo)}%: cada ativo fica com o peso dele × a exposição.`,
        `O que sobra fica ${ondeFica(p.seguro)}. Só ajusta o que se afastar mais de ${n(p.tolerancia)} p.p.`,
      ],
      exemplo: [`Oscilação de ${n(p.alvo * 2)}% ao ano: fica com metade da alocação. Oscilação de ${n(p.alvo)}% ou menos: alocação cheia.`],
      atencao: ['Reduz as piores quedas, mas numa recuperação em V volta atrasado.', 'Não alavanca: abaixo do alvo, fica só com a alocação cheia.'],
    };
  },
  decidir(ctx, p, mem) {
    const lista = p.alocacao.map((a) => a.ticker);
    if (!primeiroPregaoDoMes(ctx, mem, lista)) return [];
    const series = lista.map((t) => ctx.fechamentos(t, p.janela + 1));
    const soma = p.alocacao.reduce((s, a) => s + a.percentual, 0);
    const vol = volatilidadeCarteira(series, p.alocacao.map((a) => a.percentual / soma), p.janela);
    if (vol === null) return [];
    const exp = Math.min(p.maximo / 100, vol > 0 ? p.alvo / 100 / vol : 1);
    const alvo = new Map(p.alocacao.map((a) => [a.ticker, (a.percentual / 100) * exp]));
    return ordensPesos(ctx, lista, alvo, p.seguro[0], p.tolerancia, (t, peso) =>
      `Oscilação da carteira ${pctTxt(vol)} ao ano → exposição ${n(exp * 100, 0)}%: ${t} com ${pesoTxt(peso)}`);
  },
};
