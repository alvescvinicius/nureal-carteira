import { fmtBRL, mesCurto } from '../core/formatos';
import { OCULTO_QTD, valoresOcultos } from '../core/privacidade';

/** Como um número ou texto aparece na tela. "-sinal" põe + nos positivos e pinta de verde ou vermelho. */
export type Formato = 'texto' | 'brl' | 'brl-sinal' | 'pct' | 'pct-sinal' | 'qtd' | 'data';

const pct = new Intl.NumberFormat('pt-BR', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 2 });
const qtd = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 8 });

/** Texto pronto para mostrar. Vazio (null/undefined) vira "—". */
export function formatar(v: unknown, f: Formato = 'texto'): string {
  if (v === null || v === undefined || v === '') return '—';
  switch (f) {
    case 'brl':
      return fmtBRL(Number(v));
    case 'brl-sinal':
      return (Number(v) > 0 && !valoresOcultos() ? '+' : '') + fmtBRL(Number(v));
    case 'pct':
      return pct.format(Number(v));
    case 'pct-sinal':
      return (Number(v) > 0 ? '+' : '') + pct.format(Number(v));
    case 'qtd':
      return valoresOcultos() ? OCULTO_QTD : qtd.format(Number(v));
    case 'data': {
      const s = String(v);
      if (/^\d{4}-\d{2}$/.test(s)) return mesCurto(s);
      const [y, m, d] = s.slice(0, 10).split('-');
      return `${d}/${m}/${y}`;
    }
    default:
      return String(v);
  }
}

/** 'pos' / 'neg' para formatos com sinal; '' para os demais. */
export function classeSinal(v: unknown, f: Formato = 'texto'): string {
  if (!f.endsWith('-sinal') || typeof v !== 'number' || !v) return '';
  return v > 0 ? 'pos' : 'neg';
}
