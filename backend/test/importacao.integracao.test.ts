/**
 * Teste de integração da importação contra um MySQL real.
 * Rode com:  RUN_DB_TESTS=1 npm test
 * Usa o banco "<DB_NAME>_teste" (apagado e recriado a cada execução).
 */
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { csvNegociacao, xlsxNegociacao } from './fixtures';

const ATIVO = process.env.RUN_DB_TESTS === '1';
process.env.DB_NAME = `${process.env.DB_NAME ?? 'carteira'}_teste`;

type Svc = typeof import('../src/services/importacao.service');
let svc: Svc;
let pool: typeof import('../src/db/pool').pool;

const contar = async (where = '1=1') => {
  const [[r]] = await pool.query<import('mysql2').RowDataPacket[]>(`SELECT COUNT(*) n FROM movimentacoes WHERE ativa = 1 AND ${where}`);
  return Number(r.n);
};

const X = 'XP INVESTIMENTOS CCTVM S/A';
const JAN: (string | number)[][] = [
  ['05/01/2026', 'Compra', 'Mercado à Vista', '-', X, 'PETR4', 100, 36.5, 3650],
  ['05/01/2026', 'Compra', 'Mercado à Vista', '-', X, 'PETR4', 100, 36.5, 3650],
  ['05/01/2026', 'Compra', 'Mercado Fracionário', '-', X, 'PETR4F', 7, 36.52, 255.64],
  ['20/01/2026', 'Venda', 'Mercado à Vista', '-', X, 'PETR4', 50, 39.1, 1955],
];
const FEV: (string | number)[][] = [
  ['03/02/2026', 'Compra', 'Mercado à Vista', '-', X, 'VALE3', 100, 58, 5800],
  ['10/02/2026', 'Venda', 'Mercado à Vista', '-', X, 'VALE3', 40, 61, 2440],
];

describe.skipIf(!ATIVO)('importação idempotente (MySQL)', () => {
  beforeAll(async () => {
    const mysql = await import('mysql2/promise');
    const { env } = await import('../src/config/env');
    const { database, ...c } = env.db;
    const admin = await mysql.createConnection(c);
    await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
    await admin.end();
    const { migrate } = await import('../src/db/migrate');
    await migrate();
    svc = await import('../src/services/importacao.service');
    pool = (await import('../src/db/pool')).pool;
  });
  afterAll(async () => pool?.end());

  const imp = async (buf: Buffer, nome: string, gravar = true) => svc.importarArquivo(buf, nome, { gravar });

  it('importa o arquivo e reenvio idêntico não grava nada', async () => {
    const buf = await xlsxNegociacao(JAN);
    const r1 = await imp(buf, 'jan.xlsx');
    expect(r1).toMatchObject({ status: 'IMPORTADO', novas: 4, jaExistentes: 0 });
    const r2 = await imp(buf, 'jan (1).xlsx');
    expect(r2).toMatchObject({ status: 'ARQUIVO_JA_IMPORTADO', importacaoId: r1.importacaoId });
    expect(await contar()).toBe(4);
  });

  it('mesmo período em CSV é reconhecido linha a linha', async () => {
    const r = await imp(csvNegociacao(JAN), 'jan.csv');
    expect(r).toMatchObject({ status: 'SEM_NOVIDADES', novas: 0, jaExistentes: 4 });
    expect(await contar()).toBe(4);
  });

  it('período sobreposto grava só as operações novas', async () => {
    const r = await imp(await xlsxNegociacao([...JAN, ...FEV]), 'jan-fev.xlsx');
    expect(r).toMatchObject({ status: 'IMPORTADO', novas: 2, jaExistentes: 4 });
    expect(await contar()).toBe(6);
  });

  it('prévia não grava', async () => {
    const r = await imp(await xlsxNegociacao([['02/03/2026', 'Compra', 'Mercado à Vista', '-', X, 'ITSA4', 100, 11, 1100]]), 'mar.xlsx', false);
    expect(r).toMatchObject({ status: 'PREVIA', novas: 1 });
    expect(await contar()).toBe(6);
  });

  it('importações concorrentes do mesmo período não duplicam', async () => {
    const MAR: (string | number)[][] = [
      ['02/03/2026', 'Compra', 'Mercado à Vista', '-', X, 'ITSA4', 100, 11, 1100],
      ['03/03/2026', 'Compra', 'Mercado à Vista', '-', X, 'ITSA4', 200, 11.2, 2240],
    ];
    const [a, b, c] = await Promise.all([
      imp(await xlsxNegociacao(MAR), 'mar-a.xlsx'),
      imp(csvNegociacao(MAR), 'mar-b.csv'),
      imp(await xlsxNegociacao([...FEV, ...MAR]), 'fev-mar.xlsx'),
    ]);
    expect(await contar("ticker = 'ITSA4'")).toBe(2);
    expect(await contar()).toBe(8);
    expect([a, b, c].filter((r) => r.status === 'IMPORTADO').reduce((s, r) => s + r.novas, 0)).toBe(2);
  });

  const xlsxMov = async (linhas: (string | number)[][]) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Movimentação');
    ws.addRow(['Entrada/Saída', 'Data', 'Movimentação', 'Produto', 'Instituição', 'Quantidade', 'Preço unitário', 'Valor da Operação']);
    linhas.forEach((l) => ws.addRow(l));
    return Buffer.from(await wb.xlsx.writeBuffer());
  };
  const LIQ_BBAS3 = ['Credito', '08/04/2026', 'Transferência - Liquidação', 'BBAS3 - BANCO DO BRASIL S.A.', X, 200, 27, 5400];
  const NEG_BBAS3: (string | number)[][] = [
    ['06/04/2026', 'Compra', 'Mercado à Vista', '-', X, 'BBAS3', 100, 27, 2700],
    ['06/04/2026', 'Compra', 'Mercado à Vista', '-', X, 'BBAS3', 100, 27, 2700],
  ];

  it('Movimentação primeiro, Negociação depois: a liquidação agregada deixa de contar', async () => {
    const m = await imp(await xlsxMov([LIQ_BBAS3 as never]), 'movimentacao-abr.xlsx');
    expect(m).toMatchObject({ status: 'IMPORTADO', novas: 1, coberturaOutroExtrato: 0 });
    expect(await contar("ticker = 'BBAS3'")).toBe(1);
    const n = await imp(await xlsxNegociacao(NEG_BBAS3), 'negociacao-abr.xlsx');
    expect(n).toMatchObject({ status: 'IMPORTADO', novas: 2, coberturaOutroExtrato: 1 });
    expect(await contar("ticker = 'BBAS3'")).toBe(2); // 2 negócios; a liquidação ficou inativa
    expect(await contar("ticker = 'BBAS3' AND origem = 'movimentacao'")).toBe(0);
  });

  it('excluir a Negociação reativa a liquidação da Movimentação', async () => {
    const [[row]] = await pool.query<import('mysql2').RowDataPacket[]>("SELECT id FROM importacoes WHERE arquivo = 'negociacao-abr.xlsx'");
    const repo = await import('../src/services/repositorio');
    await repo.excluirImportacao(row.id);
    expect(await contar("ticker = 'BBAS3'")).toBe(1);
    expect(await contar("ticker = 'BBAS3' AND origem = 'movimentacao'")).toBe(1);
  });

  it('Negociação primeiro, Movimentação depois: a liquidação nasce inativa e o reenvio não a reativa', async () => {
    await imp(await xlsxNegociacao(NEG_BBAS3), 'negociacao-abr-2.xlsx');
    expect(await contar("ticker = 'BBAS3' AND origem = 'movimentacao'")).toBe(0); // já desativada pela Negociação
    const m = await imp(await xlsxMov([LIQ_BBAS3 as never, ['Credito', '15/04/2026', 'Dividendo', 'BBAS3 - BANCO DO BRASIL S.A.', X, 200, 0.5, 100] as never]), 'movimentacao-abr-2.xlsx');
    expect(m).toMatchObject({ status: 'IMPORTADO', novas: 1, jaExistentes: 1 }); // só o dividendo é novo
    expect(await contar("ticker = 'BBAS3'")).toBe(3); // 2 negócios + 1 dividendo
  });

  it('excluir a importação remove as operações e permite reimportar', async () => {
    const buf = await xlsxNegociacao([['04/05/2026', 'Compra', 'Mercado à Vista', '-', X, 'WEGE3', 10, 40, 400]]);
    const r1 = await imp(buf, 'mai.xlsx');
    const repo = await import('../src/services/repositorio');
    expect(await repo.excluirImportacao(r1.importacaoId!)).toBe(true);
    expect(await contar("ticker = 'WEGE3'")).toBe(0);
    const r2 = await imp(buf, 'mai.xlsx');
    expect(r2.status).toBe('IMPORTADO');
    expect(await contar("ticker = 'WEGE3'")).toBe(1);
  });

  it('carteira calculada a partir do banco confere', async () => {
    const { calcularTudo } = await import('../src/services/carteira.service');
    const { carteira } = await calcularTudo(2026);
    const petr = carteira.posicoes.find((p) => p.ticker === 'PETR4')!;
    expect(petr.quantidade).toBe(157); // 100 + 100 + 7 (fracionário) - 50
    expect(petr.custo).toBeCloseTo((7555.64 * 157) / 207, 1);
    expect(carteira.posicoes.find((p) => p.ticker === 'VALE3')!.quantidade).toBe(60);
    expect(carteira.posicoes.find((p) => p.ticker === 'BBAS3')!.quantidade).toBe(200); // sem contar a liquidação duas vezes
  });
});
