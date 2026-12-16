/** Geradores de planilhas no formato do extrato de Negociação da B3 (para testes). */
import ExcelJS from 'exceljs';

export const CABECALHO = ['Data do Negócio', 'Tipo de Movimentação', 'Mercado', 'Prazo/Vencimento', 'Instituição', 'Código de Negociação', 'Quantidade', 'Preço', 'Valor'];

export async function xlsxNegociacao(linhas: (string | number)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Negociação');
  ws.addRow(CABECALHO);
  linhas.forEach((l) => ws.addRow(l));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function csvNegociacao(linhas: (string | number)[][]): Buffer {
  const br = (v: string | number) => (typeof v === 'number' ? `"${String(v).replace('.', ',')}"` : v);
  return Buffer.from([CABECALHO.join(';'), ...linhas.map((l) => l.map(br).join(';'))].join('\r\n'));
}

