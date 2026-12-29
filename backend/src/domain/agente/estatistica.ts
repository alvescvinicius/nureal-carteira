/** Estatísticas determinísticas dos ativos. Sem cotação suficiente, o número é null: nunca zero inventado. */
import { TabelaPrecos } from '../laboratorio';
import { ehPregao } from '../pregao';

const ANO = 252;
const MINIMO_OBSERVACOES = 20;

const media = (l: number[]) => l.reduce((s, x) => s + x, 0) / l.length;
export function desvio(l: number[]): number {
  const m = media(l);
  return Math.sqrt(l.reduce((s, x) => s + (x - m) ** 2, 0) / (l.length - 1));
}

export function correlacao(a: number[], b: number[]): number | null {
  if (a.length !== b.length || a.length < MINIMO_OBSERVACOES) return null;
  const ma = media(a), mb = media(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da > 1e-18 && db > 1e-18 ? num / Math.sqrt(da * db) : null;
}

export function drawdownMaximo(precos: number[]): number {
  let pico = -Infinity, dd = 0;
  for (const p of precos) {
    pico = Math.max(pico, p);
    dd = Math.min(dd, p / pico - 1);
  }
  return dd;
}

export function pregoesDaJanela(inicio: string, fim: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${inicio}T12:00:00Z`); t <= Date.parse(`${fim}T12:00:00Z`); t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (ehPregao(d)) out.push(d);
  }
  return out;
}

export interface Cobertura {
  ticker: string;
  primeira: string | null;
  ultima: string | null;
  pregoes: number;
  comCotacao: number;
  /** Fração dos pregões da janela com fechamento. */
  cobertura: number;
  /** Maior sequência de pregões seguidos sem fechamento. */
  maiorLacuna: number;
}

export function coberturaDe(precos: TabelaPrecos, t: string, inicio: string, fim: string): Cobertura {
  const dias = pregoesDaJanela(inicio, fim);
  let com = 0, seguidos = 0, maior = 0;
  for (const d of dias) {
    if (precos.exato(t, d) !== null) {
      com++;
      seguidos = 0;
    } else maior = Math.max(maior, ++seguidos);
  }
  const pts = precos.pontos(t, inicio, fim);
  return { ticker: t, primeira: pts[0]?.data ?? null, ultima: pts.at(-1)?.data ?? null, pregoes: dias.length, comCotacao: com, cobertura: dias.length ? com / dias.length : 0, maiorLacuna: maior };
}

export interface EstatisticasAtivos {
  inicio: string;
  fim: string;
  ativos: {
    ticker: string; observacoes: number; retorno: number | null; retornoAnual: number | null; volatilidadeAnual: number | null; drawdownMaximo: number | null;
    melhorDia: number | null; piorDia: number | null; cobertura: Cobertura;
  }[];
  /** Correlação dos retornos diários, só nos dias em que os dois ativos têm cotação e cotação anterior comum. */
  correlacoes: { a: string; b: string; observacoes: number; correlacao: number | null }[];
}

export function estatisticasDosAtivos(precos: TabelaPrecos, tickers: string[], inicio: string, fim: string): EstatisticasAtivos {
  const lista = [...new Set(tickers)];
  // Preços na base do fim da janela: um desdobramento não vira queda
  const series = new Map(lista.map((t) => [t, new Map(precos.pontos(t, inicio, fim).map((p) => [p.data, precos.emAjustado(t, p.data, fim)!]))]));
  const ativos = lista.map((t) => {
    const p = [...series.get(t)!.values()];
    const r = p.slice(1).map((x, i) => x / p[i] - 1);
    const retorno = p.length > 1 ? p.at(-1)! / p[0] - 1 : null;
    const basta = r.length >= MINIMO_OBSERVACOES;
    return {
      ticker: t, observacoes: r.length, retorno,
      retornoAnual: basta && retorno !== null ? Math.pow(1 + retorno, ANO / r.length) - 1 : null,
      volatilidadeAnual: basta ? desvio(r) * Math.sqrt(ANO) : null,
      drawdownMaximo: p.length > 1 ? drawdownMaximo(p) : null,
      melhorDia: r.length ? Math.max(...r) : null, piorDia: r.length ? Math.min(...r) : null,
      cobertura: coberturaDe(precos, t, inicio, fim),
    };
  });
  const correlacoes: EstatisticasAtivos['correlacoes'] = [];
  for (let i = 0; i < lista.length; i++) for (let j = i + 1; j < lista.length; j++) {
    const a = series.get(lista[i])!, b = series.get(lista[j])!;
    const comuns = [...a.keys()].filter((d) => b.has(d));
    const ret = (s: Map<string, number>) => comuns.slice(1).map((d, k) => s.get(d)! / s.get(comuns[k])! - 1);
    correlacoes.push({ a: lista[i], b: lista[j], observacoes: Math.max(0, comuns.length - 1), correlacao: correlacao(ret(a), ret(b)) });
  }
  return { inicio, fim, ativos, correlacoes };
}
