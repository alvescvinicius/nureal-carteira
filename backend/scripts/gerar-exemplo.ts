/** Gera uma planilha de exemplo no formato "Movimentação" da B3 (dados fictícios) para testar a aplicação. */
import ExcelJS from 'exceljs';
import path from 'node:path';

const linhas: (string | number)[][] = [
  ['Credito', '05/02/2025', 'Transferência - Liquidação', 'PETR4 - PETROLEO BRASILEIRO S.A. PETROBRAS', 'CORRETORA EXEMPLO', 300, 36.5, 10950],
  ['Credito', '05/02/2025', 'Transferência - Liquidação', 'ITSA4 - ITAUSA S.A.', 'CORRETORA EXEMPLO', 1000, 9.8, 9800],
  ['Credito', '12/02/2025', 'Transferência - Liquidação', 'HGLG11 - CSHG LOGISTICA FDO INV IMOB - FII', 'CORRETORA EXEMPLO', 40, 158, 6320],
  ['Credito', '12/02/2025', 'Transferência - Liquidação', 'BOVA11 - ISHARES BOVA CI', 'CORRETORA EXEMPLO', 50, 122, 6100],
  ['Credito', '14/03/2025', 'Rendimento', 'HGLG11 - CSHG LOGISTICA FDO INV IMOB - FII', 'CORRETORA EXEMPLO', 40, 1.1, 44],
  ['Credito', '20/05/2025', 'Dividendo', 'PETR4 - PETROLEO BRASILEIRO S.A. PETROBRAS', 'CORRETORA EXEMPLO', 300, 0.95, 285],
  ['Credito', '02/06/2025', 'Juros Sobre Capital Próprio', 'ITSA4 - ITAUSA S.A.', 'CORRETORA EXEMPLO', 1000, 0.17, 170],
  ['Credito', '10/07/2025', 'Transferência - Liquidação', 'VALE3 - VALE S.A.', 'CORRETORA EXEMPLO', 200, 56, 11200],
  ['Debito', '18/09/2025', 'Transferência - Liquidação', 'PETR4 - PETROLEO BRASILEIRO S.A. PETROBRAS', 'CORRETORA EXEMPLO', 100, 38.9, 3890],
  ['Credito', '15/12/2025', 'Bonificação em Ativos', 'ITSA4 - ITAUSA S.A.', 'CORRETORA EXEMPLO', 100, '-', '-'],
  ['Credito', '14/01/2026', 'Rendimento', 'HGLG11 - CSHG LOGISTICA FDO INV IMOB - FII', 'CORRETORA EXEMPLO', 40, 1.1, 44],
  ['Debito', '03/03/2026', 'Transferência - Liquidação', 'VALE3 - VALE S.A.', 'CORRETORA EXEMPLO', 200, 49, 9800],
  ['Credito', '10/04/2026', 'Transferência - Liquidação', 'TAEE11 - TAESA UNT', 'CORRETORA EXEMPLO', 300, 35, 10500],
  ['Credito', '22/05/2026', 'Dividendo', 'PETR4 - PETROLEO BRASILEIRO S.A. PETROBRAS', 'CORRETORA EXEMPLO', 200, 1.05, 210],
  ['Debito', '16/06/2026', 'Transferência - Liquidação', 'HGLG11 - CSHG LOGISTICA FDO INV IMOB - FII', 'CORRETORA EXEMPLO', 10, 165, 1650],
  ['Credito', '08/08/2026', 'Transferência - Liquidação', 'PETR4 - PETROLEO BRASILEIRO S.A. PETROBRAS', 'CORRETORA EXEMPLO', 200, 33, 6600],
  ['Debito', '08/08/2026', 'Transferência - Liquidação', 'PETR4 - PETROLEO BRASILEIRO S.A. PETROBRAS', 'CORRETORA EXEMPLO', 100, 33.8, 3380],
  ['Debito', '21/09/2026', 'Transferência - Liquidação', 'BOVA11 - ISHARES BOVA CI', 'CORRETORA EXEMPLO', 50, 140, 7000],
  ['Credito', '15/10/2026', 'Rendimento', 'HGLG11 - CSHG LOGISTICA FDO INV IMOB - FII', 'CORRETORA EXEMPLO', 30, 1.1, 33],
  ['Credito', '20/10/2026', 'Juros Sobre Capital Próprio', 'ITSA4 - ITAUSA S.A.', 'CORRETORA EXEMPLO', 1100, 0.18, 198],
  ['Credito', '20/10/2026', 'Juros Sobre Capital Próprio - Transferido', 'ITSA4 - ITAUSA S.A.', 'CORRETORA EXEMPLO', 1100, 0.18, 198],
  ['Credito', '30/10/2026', 'Atualização', 'TAEE11 - TAESA UNT', 'CORRETORA EXEMPLO', 300, '-', '-'],
];

async function main() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Movimentação');
  ws.addRow(['Entrada/Saída', 'Data', 'Movimentação', 'Produto', 'Instituição', 'Quantidade', 'Preço unitário', 'Valor da Operação']);
  linhas.forEach((l) => ws.addRow(l));
  const destino = process.argv[2] ?? path.join(__dirname, '..', '..', 'exemplos', 'movimentacao-exemplo.xlsx');
  await wb.xlsx.writeFile(destino);
  console.log('Gerado:', destino);
}
main();
