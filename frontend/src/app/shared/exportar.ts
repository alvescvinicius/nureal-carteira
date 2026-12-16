/** Exportar tabelas: copiar para a área de transferência (cola em colunas no Excel/Sheets) e baixar CSV. */

export interface Coluna<T> {
  titulo: string;
  valor: (x: T) => string | number | null | undefined;
}

/** Número no formato brasileiro, sem separador de milhar (o Excel/Sheets em pt-BR reconhecem como número). */
export function numBr(x: number | null | undefined, casas = 2): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '';
  return x.toFixed(casas).replace('.', ',');
}

export function dataBr(iso: string | null | undefined): string {
  return iso ? iso.split('-').reverse().join('/') : '';
}

const limpar = (v: unknown) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();

/** Tabela separada por tabulação: ao colar no Excel/Sheets, cada campo cai numa coluna. */
export function tabelaTSV<T>(linhas: T[], colunas: Coluna<T>[]): string {
  return [colunas.map((c) => c.titulo), ...linhas.map((l) => colunas.map((c) => limpar(c.valor(l))))].map((r) => r.join('\t')).join('\n');
}

/** CSV com ";" (padrão do Excel em português) e BOM para os acentos abrirem certo. */
export function tabelaCSV<T>(linhas: T[], colunas: Coluna<T>[]): string {
  const campo = (v: unknown) => {
    const s = limpar(v);
    return /[";]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [colunas.map((c) => campo(c.titulo)), ...linhas.map((l) => colunas.map((c) => campo(c.valor(l))))].map((r) => r.join(';')).join('\r\n');
}

export async function copiarTexto(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    // Sem permissão de clipboard (http, navegador antigo): usa um campo temporário
    const ta = document.createElement('textarea');
    ta.value = texto;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function baixarArquivo(nome: string, conteudo: string, tipo = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Nome de arquivo seguro: letras, números, espaço, ponto, hífen e sublinhado. */
export function nomeArquivo(base: string): string {
  return base.normalize('NFC').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'operacoes';
}
