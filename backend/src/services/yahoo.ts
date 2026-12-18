/*
 * Yahoo Finance (endpoint público v8/chart, sem chave). Não é uma API oficial: pode mudar sem aviso, por isso entra
 * como fonte configurável, normalmente depois da brapi. Ativos da B3 levam o sufixo .SA; índices (^BVSP) não.
 */
const URL_YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const TIMEOUT_MS = 15_000;
/** Ritmo próprio: uma consulta por vez, com folga entre elas (acima de ~2/s o Yahoo recusa). */
const INTERVALO_MS = 700;
const PAUSA_429_MS = 10 * 60_000;

type Fetch = typeof fetch;

export class ErroYahooGeral extends Error {}

let fila: Promise<unknown> = Promise.resolve();
let ultima = 0;
let pausadoAte = 0;
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const simboloYahoo = (ticker: string) => (ticker.startsWith('^') ? ticker : `${ticker.toUpperCase()}.SA`);
const dataSP = (unix: number) => new Date(unix * 1000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const unix = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00-03:00`) / 1000);

interface RespostaChart {
  chart?: {
    result?: {
      meta?: { regularMarketPrice?: number };
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[] }[] };
    }[] | null;
    error?: { code?: string; description?: string } | null;
  };
}

async function chamar(url: string, fetchFn: Fetch): Promise<RespostaChart> {
  if (Date.now() < pausadoAte) throw new ErroYahooGeral('Yahoo Finance recusou consultas (limite); em pausa por alguns minutos.');
  const vez = fila.then(async () => {
    const espera = ultima + INTERVALO_MS - Date.now();
    if (espera > 0 && fetchFn === fetch) await dormir(espera);
    ultima = Date.now();
    return fetchFn(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  });
  fila = vez.catch(() => undefined);
  const resp = await vez;
  if (resp.status === 429) {
    pausadoAte = Date.now() + PAUSA_429_MS;
    throw new ErroYahooGeral('Yahoo Finance recusou consultas (limite); em pausa por 10 minutos.');
  }
  if (resp.status === 404) throw new Error('ticker não encontrado no Yahoo');
  if (!resp.ok) throw new Error(`Yahoo respondeu HTTP ${resp.status}`);
  const json = (await resp.json()) as RespostaChart;
  if (json.chart?.error) throw new Error(json.chart.error.description ?? 'erro do Yahoo');
  return json;
}

/** Preço atual (com o atraso do Yahoo, ~15 min). */
export async function cotacaoYahoo(ticker: string, fetchFn: Fetch = fetch): Promise<number | null> {
  const json = await chamar(`${URL_YAHOO}${encodeURIComponent(simboloYahoo(ticker))}?range=1d&interval=1d`, fetchFn);
  const p = json.chart?.result?.[0]?.meta?.regularMarketPrice;
  return typeof p === 'number' && p > 0 ? p : null;
}

/** Fechamentos diários de `inicio` a `fim` (inclusive). Sem `inicio`: últimos 3 meses. */
export async function historicoYahoo(ticker: string, inicio: string | null, fim: string, fetchFn: Fetch = fetch): Promise<{ data: string; preco: number }[]> {
  const q = inicio ? `period1=${unix(inicio)}&period2=${unix(fim) + 86_400}` : 'range=3mo';
  const json = await chamar(`${URL_YAHOO}${encodeURIComponent(simboloYahoo(ticker))}?${q}&interval=1d`, fetchFn);
  const r = json.chart?.result?.[0];
  const ts = r?.timestamp ?? [];
  const closes = r?.indicators?.quote?.[0]?.close ?? [];
  const pontos = new Map<string, number>();
  ts.forEach((t, i) => {
    const c = closes[i];
    if (typeof c === 'number' && c > 0) pontos.set(dataSP(t), Math.round(c * 10_000) / 10_000);
  });
  return [...pontos].map(([data, preco]) => ({ data, preco })).filter((p) => (!inicio || p.data >= inicio) && p.data <= fim);
}
