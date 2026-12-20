/** Contas de calendário usadas pelas estratégias (dias úteis = seg–sex; feriados contam como pregão). */

/**
 * Quando o dinheiro de uma venda em `data` volta a poder comprar: liquida em D+2 (dias úteis) e fica `dias` corridos
 * aplicado (ex.: 30, como num RDB, para não pagar IOF).
 */
export function liberacaoDaVenda(data: string, dias: number): string {
  let t = Date.parse(`${data}T12:00:00Z`);
  let falta = 2;
  while (falta > 0) {
    t += 86_400_000;
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) falta--;
  }
  return new Date(t + dias * 86_400_000).toISOString().slice(0, 10);
}

/** Dia útil (seg–sex) `n` pregões antes de `data`. Feriados contam como pregão: diferença de poucos dias na janela. */
export function pregoesAntes(data: string, n: number): string {
  let t = Date.parse(`${data}T12:00:00Z`);
  let falta = n;
  while (falta > 0) {
    t -= 86_400_000;
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) falta--;
  }
  return new Date(t).toISOString().slice(0, 10);
}

/** Quantos pregões (seg–sex) de `de` (exclusivo) até `ate` (inclusivo). */
const tempos = new Map<string, number>();
/** Date.parse com memória: as mesmas datas são lidas milhões de vezes numa busca. */
const tempo = (d: string) => {
  let t = tempos.get(d);
  if (t === undefined) {
    if (tempos.size > 50_000) tempos.clear();
    tempos.set(d, (t = Date.parse(d)));
  }
  return t;
};

export function pregoesEntre(de: string, ate: string): number {
  // Conta os dias úteis de `de` a `ate` sem montar a lista (as estratégias chamam isto a cada pregão)
  const t0 = tempo(de);
  const dias = Math.round((tempo(ate) - t0) / 86_400_000) + 1;
  if (!(dias > 0)) return 0;
  let uteis = Math.floor(dias / 7) * 5;
  const dow0 = new Date(t0).getUTCDay();
  for (let k = 0; k < dias % 7; k++) {
    const dow = (dow0 + k) % 7;
    if (dow !== 0 && dow !== 6) uteis++;
  }
  return Math.max(0, uteis - 1);
}

/** Último dia do mês `mes` (1–12, pode passar de 12 ou ficar abaixo de 1) de `ano`. */
export function fimDoMes(ano: number, mes: number): string {
  return new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10);
}

/** Fins de mês dos `k` meses completos antes do mês de `data`, do mais antigo ao mais novo. */
export function finsDeMes(data: string, k: number): string[] {
  const ano = Number(data.slice(0, 4));
  const mes = Number(data.slice(5, 7));
  return Array.from({ length: k }, (_, i) => fimDoMes(ano, mes - k + i));
}
