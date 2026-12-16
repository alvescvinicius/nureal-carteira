/**
 * Casamento entre o extrato de Negociação (uma linha por negócio) e as linhas de liquidação do extrato de
 * Movimentação ("Transferência - Liquidação"), que a B3 agrega por ativo, lado e pregão e datam na liquidação
 * (D+2 úteis; mais com feriados). Uma liquidação casa quando a soma de 1 a 3 pregões consecutivos do mesmo
 * ativo/lado, até 8 dias antes, fecha com a mesma quantidade e o mesmo valor.
 */

export type Lado = 'COMPRA' | 'VENDA';
export const JANELA_LIQUIDACAO_DIAS = 8;
/** Marca "a importação que está sendo gravada agora" (ainda sem id). */
export const FONTE_NOVA = -1;

export interface Negocio {
  ticker: string;
  lado: Lado;
  data: string;
  quantidade: number;
  valor: number;
  fonte: number; // id da importação de Negociação (ou FONTE_NOVA)
}

export interface Liquidacao {
  id: number;
  ticker: string;
  lado: Lado;
  data: string;
  quantidade: number;
  valor: number;
}

const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const valorConfere = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.05, Math.abs(b) * 0.005);
const qtdConfere = (a: number, b: number) => Math.abs(a - b) < 1e-6;

interface Grupo {
  ticker: string;
  lado: Lado;
  data: string;
  quantidade: number;
  valor: number;
  fonte: number;
  usado: boolean;
}

/** Retorna: id da liquidação -> fonte (importação de Negociação) que a cobre. */
export function casarLiquidacoes(liquidacoes: Liquidacao[], negocios: Negocio[]): Map<number, number> {
  const grupos = new Map<string, Grupo>();
  for (const n of negocios) {
    const k = `${n.ticker}|${n.lado}|${n.data}`;
    const g = grupos.get(k) ?? { ticker: n.ticker, lado: n.lado, data: n.data, quantidade: 0, valor: 0, fonte: n.fonte, usado: false };
    g.quantidade += n.quantidade;
    g.valor += n.valor;
    grupos.set(k, g);
  }
  const porAtivo = new Map<string, Grupo[]>();
  for (const g of [...grupos.values()].sort((a, b) => a.data.localeCompare(b.data))) {
    const k = `${g.ticker}|${g.lado}`;
    if (!porAtivo.has(k)) porAtivo.set(k, []);
    porAtivo.get(k)!.push(g);
  }

  const resultado = new Map<number, number>();
  const ordenadas = [...liquidacoes].sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
  for (const liq of ordenadas) {
    const cand = (porAtivo.get(`${liq.ticker}|${liq.lado}`) ?? []).filter((g) => {
      const d = dias(g.data, liq.data);
      return !g.usado && d >= 0 && d <= JANELA_LIQUIDACAO_DIAS;
    });
    let escolhido: Grupo[] | null = null;
    // 1 pregão; depois 2 e 3 pregões que a B3 liquidou juntos (feriados)
    for (let tam = 1; tam <= 3 && !escolhido; tam++) {
      for (let i = 0; i + tam <= cand.length && !escolhido; i++) {
        const sel = cand.slice(i, i + tam);
        const q = sel.reduce((s, g) => s + g.quantidade, 0);
        const v = sel.reduce((s, g) => s + g.valor, 0);
        if (qtdConfere(q, liq.quantidade) && valorConfere(v, liq.valor)) escolhido = sel;
      }
    }
    if (escolhido) {
      escolhido.forEach((g) => (g.usado = true));
      resultado.set(liq.id, escolhido[0].fonte);
    }
  }
  return resultado;
}
