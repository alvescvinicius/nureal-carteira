import { Categoria, TipoAtivo } from './types';
import { normalizar } from './util';

const TICKER_B3 = /^[A-Z0-9]{4}\d{1,2}$/;

/**
 * Remove sufixos de mercado: F (fracionário: PETR4F) e L (liquidação de posição em empréstimo, que a B3 mostra
 * como DIRR3L no extrato de Movimentação). Ambos são a mesma ação para fins de carteira.
 */
export function normalizarTicker(t: string): string {
  const up = (t ?? '').trim().toUpperCase();
  const m = /^([A-Z0-9]{4}\d{1,2})[FL]$/.exec(up);
  return m ? m[1] : up;
}

/** ETFs de renda variável conhecidos (tickers terminados em 11 que NÃO são FII/units). */
export const ETFS_CONHECIDOS = new Set([
  'BOVA11', 'BOVB11', 'BOVS11', 'BOVV11', 'BBOV11', 'SMAL11', 'IVVB11', 'SPXI11', 'NASD11', 'WRLD11', 'ACWI11',
  'EURP11', 'XINA11', 'HODL11', 'QBTC11', 'ETHE11', 'GOLD11', 'DIVO11', 'FIND11', 'MATB11', 'ECOO11', 'ISUS11',
  'GOVE11', 'TECK11', 'URTH11', 'SPXI11', 'USTK11', 'JURO11',
]);

const RENDA_FIXA_PRODUTO = /^(CDB|RDB|LCI|LCA|CRI|CRA|LC|LF|LIG|DEBENTURE)\s+-\s+([A-Z0-9]+)(?:\s+-\s+(.+))?$/i;

/**
 * Extrai ticker e nome do campo "Produto" da B3.
 * Ex.: "PETR4 - PETROLEO BRASILEIRO S.A. PETROBRAS" -> { ticker: 'PETR4', nome: 'PETROLEO ...' }
 * Produtos sem código de negociação (Tesouro, CDB...) usam o próprio texto como identificador.
 */
export function separarProduto(produto: string): { ticker: string; nome: string } {
  const p = (produto ?? '').trim();
  // Renda fixa: "CDB - CDBA26BC227 - BANCO X" e "CDB - CDBA26BC227" são o mesmo título
  const rf = RENDA_FIXA_PRODUTO.exec(p);
  if (rf) return { ticker: `${rf[1].toUpperCase()} - ${rf[2].toUpperCase()}`, nome: (rf[3] ?? '').trim() };
  const idx = p.indexOf(' - ');
  if (idx > 0) {
    const cod = normalizarTicker(p.slice(0, idx));
    if (TICKER_B3.test(cod)) return { ticker: cod, nome: p.slice(idx + 3).trim() };
  }
  const so = normalizarTicker(p);
  if (TICKER_B3.test(so)) return { ticker: so, nome: '' };
  return { ticker: p.toUpperCase().slice(0, 80), nome: p };
}

/** Classificação heurística do tipo de ativo. O usuário pode corrigir pela tela de ativos. */
export function classificarAtivo(ticker: string, nome: string, dicaCategoria?: Categoria): TipoAtivo {
  const t = ticker.toUpperCase();
  const n = normalizar(nome);
  if (n.includes('tesouro') || t.startsWith('TESOURO')) return 'TESOURO';
  if (/^(CDB|RDB|LCI|LCA|CRI|CRA|LC|LIG|LF|DEBENTURE)\b/.test(t) || /\b(cdb|rdb|lci|lca|cri|cra|debenture|letra financeira)\b/.test(n)) {
    return 'RENDA_FIXA';
  }
  if (!TICKER_B3.test(t)) return 'OUTRO';
  if (/^[A-Z0-9]{4}3[1-59]$/.test(t)) return 'BDR';
  if (ETFS_CONHECIDOS.has(t)) return 'ETF';
  if (/11$/.test(t)) {
    if (/\b(fii|fiagro|fi-infra|imob|imobiliari|fdo inv imob|fundo de investimento imobiliario)/.test(n)) return 'FII';
    if (/\b(etf|ishares|indice|index|ci|it now|trend)\b/.test(n)) return 'ETF';
    if (/\b(unt|unit|units)\b/.test(n)) return 'ACAO';
    if (dicaCategoria === 'RENDIMENTO') return 'FII';
    if (dicaCategoria === 'DIVIDENDO' || dicaCategoria === 'JCP') return 'ACAO';
    return 'FII'; // maioria dos tickers 11 em carteiras de varejo; confirme na tela de ativos
  }
  return 'ACAO';
}

/** Mapeia o texto da coluna "Movimentação" da B3 para uma categoria interna. */
export function categoriaDaMovimentacao(mov: string, entradaSaida: 'CREDITO' | 'DEBITO' | null): Categoria {
  const m = normalizar(mov);
  if (m.endsWith('- transferido')) return 'OUTRO'; // repasse de provento entre instituições (evita duplicidade)
  if (m.startsWith('transferencia - liquidacao')) return entradaSaida === 'DEBITO' ? 'VENDA' : 'COMPRA';
  if (m === 'compra' || m.startsWith('compra ') || m.startsWith('aplicacao')) return 'COMPRA';
  if (m === 'venda' || m.startsWith('venda ')) return 'VENDA';
  if (m.startsWith('dividendo')) return 'DIVIDENDO';
  if (m.startsWith('juros sobre capital')) return 'JCP';
  if (m.startsWith('rendimento')) return 'RENDIMENTO';
  if (m.startsWith('desdobro')) return 'DESDOBRO';
  if (m.startsWith('grupamento')) return 'GRUPAMENTO';
  if (m.startsWith('bonificacao')) return 'BONIFICACAO';
  if (m.startsWith('fracao em ativos')) return 'FRACAO';
  if (m.startsWith('leilao de fracao')) return 'LEILAO_FRACAO';
  if (m.startsWith('amortizacao') || m.startsWith('restituicao de capital')) return 'AMORTIZACAO';
  if (m.startsWith('resgate') || m.startsWith('vencimento')) return 'RESGATE';
  return 'OUTRO';
}
