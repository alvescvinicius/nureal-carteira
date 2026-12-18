/*
 * bolsai (api.usebolsai.com): cotação de ações e FIIs da B3. Plano gratuito com 200 consultas por dia (chave sem
 * cartão); o histórico de preços faz parte do plano Pro. A chave vai no cabeçalho X-API-Key.
 */
const BASE = 'https://api.usebolsai.com/api/v1';
const TIMEOUT_MS = 15_000;
const PAUSA_MS = 30 * 60_000;

type Fetch = typeof fetch;

export class ErroBolsaiGeral extends Error {}

let pausadoAte = 0;
let motivoPausa = '';

async function chamar(caminho: string, chave: string, fetchFn: Fetch): Promise<unknown> {
  if (Date.now() < pausadoAte) throw new ErroBolsaiGeral(motivoPausa);
  const resp = await fetchFn(`${BASE}${caminho}`, {
    headers: { 'X-API-Key': chave, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (resp.status === 401) throw new ErroBolsaiGeral('Chave da bolsai inválida.');
  if (resp.status === 402 || resp.status === 403) throw new Error('o plano da bolsai não inclui este dado');
  if (resp.status === 429) {
    pausadoAte = Date.now() + PAUSA_MS;
    motivoPausa = 'Limite diário da bolsai atingido; em pausa por 30 minutos.';
    throw new ErroBolsaiGeral(motivoPausa);
  }
  if (resp.status === 404) throw new Error('ticker não encontrado na bolsai');
  if (!resp.ok) throw new Error(`bolsai respondeu HTTP ${resp.status}`);
  return resp.json();
}

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

/** Preço atual: aceita os nomes de campo mais comuns da resposta (a documentação pública não fixa o formato). */
export async function cotacaoBolsai(ticker: string, chave: string, fetchFn: Fetch = fetch): Promise<number | null> {
  const j = (await chamar(`/stocks/${encodeURIComponent(ticker.toUpperCase())}`, chave, fetchFn)) as Record<string, unknown>;
  const alvo = (j.quote ?? j.data ?? j) as Record<string, unknown>;
  for (const campo of ['price', 'close', 'last_price', 'regular_market_price', 'regularMarketPrice', 'last']) {
    const p = num(alvo[campo]);
    if (Number.isFinite(p) && p > 0) return p;
  }
  return null;
}

/** Fechamentos diários (sem ajuste, como os da B3) de `inicio` a `fim`. */
export async function historicoBolsai(ticker: string, inicio: string | null, fim: string, chave: string, fetchFn: Fetch = fetch) {
  const de = inicio ?? new Date(Date.parse(fim) - 92 * 86_400_000).toISOString().slice(0, 10);
  const j = (await chamar(`/stocks/${encodeURIComponent(ticker.toUpperCase())}/history?start=${de}&end=${fim}&limit=5000`, chave, fetchFn)) as {
    prices?: { trade_date?: string; close?: number | string; adjusted_close?: number | string }[];
  };
  return (j.prices ?? [])
    .map((p) => ({ data: String(p.trade_date ?? '').slice(0, 10), preco: num(p.close ?? p.adjusted_close) }))
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.data) && Number.isFinite(p.preco) && p.preco > 0 && p.data >= de && p.data <= fim);
}
