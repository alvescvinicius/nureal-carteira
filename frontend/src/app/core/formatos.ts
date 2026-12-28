import { Pipe, PipeTransform } from '@angular/core';
import { OCULTO, OCULTO_QTD, valoresOcultos } from './privacidade';

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const num = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 8 });
const pct = new Intl.NumberFormat('pt-BR', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const fmtBRL = (v: number | null | undefined) => (v === null || v === undefined ? '—' : valoresOcultos() ? OCULTO : brl.format(v));
export const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : pct.format(v));

/** Impuro para acompanhar o botão do olho (valores ocultos). */
@Pipe({ name: 'brl', pure: false })
export class BrlPipe implements PipeTransform {
  transform(v: number | null | undefined, sinal = false): string {
    if (v === null || v === undefined) return '—';
    if (valoresOcultos()) return OCULTO;
    return (sinal && v > 0 ? '+' : '') + brl.format(v);
  }
}

@Pipe({ name: 'pct' })
export class PctPipe implements PipeTransform {
  transform(v: number | null | undefined, sinal = false): string {
    if (v === null || v === undefined) return '—';
    return (sinal && v > 0 ? '+' : '') + pct.format(v);
  }
}

const duas = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Preço sem "R$", para linhas compactas em que o contexto já diz que é dinheiro. */
@Pipe({ name: 'num2', pure: false })
export class Num2Pipe implements PipeTransform {
  transform(v: number | null | undefined, sinal = false): string {
    return v === null || v === undefined ? '—' : valoresOcultos() ? OCULTO_QTD : (sinal && v > 0 ? '+' : '') + duas.format(v);
  }
}

@Pipe({ name: 'qtd', pure: false })
export class QtdPipe implements PipeTransform {
  transform(v: number | null | undefined): string {
    return v === null || v === undefined ? '—' : valoresOcultos() ? OCULTO_QTD : num.format(v);
  }
}

/** 'YYYY-MM' -> 'mar/26' ; 'YYYY-MM-DD' -> 'dd/mm/aaaa' */
@Pipe({ name: 'dataBr' })
export class DataBrPipe implements PipeTransform {
  transform(v: string | null | undefined): string {
    if (!v) return '—';
    if (/^\d{4}-\d{2}$/.test(v)) return mesCurto(v);
    const [y, m, d] = v.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const mesCurto = (ym: string) => `${MESES[Number(ym.slice(5, 7)) - 1]}/${ym.slice(2, 4)}`;

/** Classe CSS para valores positivos/negativos. */
export const sinalClasse = (v: number | null | undefined) => (!v ? '' : v > 0 ? 'pos' : 'neg');

/** Data local de hoje (YYYY-MM-DD) sem o desvio de fuso do toISOString(). */
export const hojeISO = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export const NOME_FORMATO: Record<string, string> = { negociacao: 'Negociação', movimentacao: 'Movimentação' };

const compacto = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
/** Número curto para eixos de gráfico em R$ (some no modo de valores ocultos). */
export const fmtCompacto = (v: number) => (valoresOcultos() ? '' : compacto.format(v));

/** 1 | plural:'aviso':'avisos' -> '1 aviso' */
@Pipe({ name: 'plural' })
export class PluralPipe implements PipeTransform {
  transform(n: number, um: string, varios: string): string {
    return `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
  }
}

export const FORMATOS = [BrlPipe, PctPipe, QtdPipe, Num2Pipe, DataBrPipe, PluralPipe];
