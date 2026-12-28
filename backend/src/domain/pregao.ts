/**
 * Calendário da B3: em que dias houve (ou haverá) pregão. Só trata a operação do dia a dia (até que pregão avançar,
 * quais preços valem); os backtests continuam percorrendo dias úteis, e um dia sem preço simplesmente não negocia.
 */
import { feriadosBancarios } from './imposto';

const cache = new Map<number, Set<string>>();

/** Dias de semana sem pregão: feriados nacionais, Carnaval, Sexta-feira Santa, Corpus Christi, 24/12 e 31/12. */
export function feriadosB3(ano: number): Set<string> {
  let s = cache.get(ano);
  if (!s) {
    s = new Set([...feriadosBancarios(ano), `${ano}-12-24`]);
    if (ano < 2024) s.delete(`${ano}-11-20`); // virou feriado nacional em 2024
    cache.set(ano, s);
  }
  return s;
}

export function ehPregao(data: string): boolean {
  const dow = new Date(`${data}T12:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6 && !feriadosB3(Number(data.slice(0, 4))).has(data);
}

const somar = (data: string, n: number) => new Date(Date.parse(`${data}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function pregaoAnterior(data: string): string {
  let d = somar(data, -1);
  while (!ehPregao(d)) d = somar(d, -1);
  return d;
}
export function proximoPregao(data: string): string {
  let d = somar(data, 1);
  while (!ehPregao(d)) d = somar(d, 1);
  return d;
}

/**
 * Até que pregão um cenário pode avançar. Um dia processado nunca é recalculado: avançar por um pregão cujo fechamento
 * ainda não chegou (fonte fora do ar) faria as regras perderem a decisão daquele dia. Então espera: até 2 pregões por um
 * ativo que falta sozinho (depois disso ele é tratado como parado) e até 10 quando nenhum ativo tem preço.
 */
export function ateComFechamento(ate: string, tickers: Iterable<string>, temPreco: (t: string, d: string) => boolean): string {
  const lista = [...tickers];
  let d = ate;
  for (let i = 0; i < 10; i++) {
    if (!ehPregao(d)) return d;
    const algumTem = lista.some((t) => temPreco(t, d));
    const anteriores: string[] = [];
    for (let x = d, n = 0; n < (algumTem ? 2 : 10); n++) anteriores.push((x = pregaoAnterior(x)));
    const espera = lista.some((t) => !temPreco(t, d) && anteriores.some((x) => temPreco(t, x)));
    if (!espera) return d;
    d = pregaoAnterior(d);
  }
  return d;
}
