import { describe, expect, it } from 'vitest';
import { parseArquivoB3 } from '../src/importer/b3-parser';
import { csvNegociacao, xlsxNegociacao } from './fixtures';

const BASE: (string | number)[][] = [
  ['05/01/2026', 'Compra', 'Mercado à Vista', '-', 'XP INVESTIMENTOS CCTVM S/A', 'PETR4', 100, 36.5, 3650],
  ['05/01/2026', 'Compra', 'Mercado à Vista', '-', 'XP INVESTIMENTOS CCTVM S/A', 'PETR4', 100, 36.5, 3650],
  ['05/01/2026', 'Compra', 'Mercado Fracionário', '-', 'XP INVESTIMENTOS CCTVM S/A', 'PETR4F', 7, 36.52, 255.64],
  ['20/02/2026', 'Venda', 'Mercado à Vista', '-', 'XP INVESTIMENTOS CCTVM S/A', 'PETR4', 50, 39.1, 1955],
];

describe('extrato de Negociação', () => {
  it('lê, normaliza fracionário e preserva mercado e código original', async () => {
    const r = await parseArquivoB3(await xlsxNegociacao(BASE), 'negociacao.xlsx', '2026-11-16');
    expect(r.formato).toBe('negociacao');
    expect(r.linhas).toHaveLength(4);
    expect(r.periodo).toEqual({ inicio: '2026-01-05', fim: '2026-02-20' });
    expect(r.linhas[2]).toMatchObject({ ticker: 'PETR4', codigoOriginal: 'PETR4F', mercado: 'Mercado Fracionário', categoria: 'COMPRA' });
    expect(r.linhas[3]).toMatchObject({ categoria: 'VENDA', entradaSaida: 'DEBITO', valor: 1955 });
  });

  it('linhas idênticas no mesmo dia são operações distintas (hashes diferentes)', async () => {
    const r = await parseArquivoB3(await xlsxNegociacao(BASE), 'n.xlsx', '2026-11-16');
    expect(r.linhas[0].hash).not.toBe(r.linhas[1].hash);
    expect(new Set(r.linhas.map((l) => l.hash)).size).toBe(4);
  });

  it('mesmo conteúdo em .xlsx e .csv gera os mesmos hashes', async () => {
    const a = await parseArquivoB3(await xlsxNegociacao(BASE), 'n.xlsx', '2026-11-16');
    const b = await parseArquivoB3(csvNegociacao(BASE), 'n.csv', '2026-11-16');
    expect(b.linhas.map((l) => l.hash)).toEqual(a.linhas.map((l) => l.hash));
  });

  it('período sobreposto reproduz os hashes das operações em comum', async () => {
    const a = await parseArquivoB3(await xlsxNegociacao(BASE.slice(0, 3)), 'jan.xlsx', '2026-11-16');
    const b = await parseArquivoB3(await xlsxNegociacao(BASE), 'jan-fev.xlsx', '2026-11-16');
    const hb = new Set(b.linhas.map((l) => l.hash));
    expect(a.linhas.every((l) => hb.has(l.hash))).toBe(true);
  });

  it('rejeita linhas inválidas com o motivo e avisa valor divergente', async () => {
    const r = await parseArquivoB3(
      await xlsxNegociacao([
        ['05/01/2026', 'Compra', 'Mercado à Vista', '-', 'XP', 'VALE3', 0, 60, 0],
        ['05/01/2026', 'Compra', 'Mercado à Vista', '-', 'XP', 'VALE3', 10, '-', '-'],
        ['31/02/2026', 'Compra', 'Mercado à Vista', '-', 'XP', 'VALE3', 10, 60, 600],
        ['05/01/2026', 'Transferência', 'Mercado à Vista', '-', 'XP', 'VALE3', 10, 60, 600],
        ['05/01/2030', 'Compra', 'Mercado à Vista', '-', 'XP', 'VALE3', 10, 60, 600],
        ['05/01/2026', 'Compra', 'Mercado à Vista', '-', 'XP', 'VALE3', 10, 60, 650],
        ['', '', '', '', '', '', '', '', ''],
      ]),
      'n.xlsx',
      '2026-11-16',
    );
    expect(r.linhas).toHaveLength(1);
    expect(r.ignoradas.map((i) => i.linha)).toEqual([2, 3, 4, 5, 6]);
    expect(r.avisos[0].linha).toBe(7);
    expect(r.totalLinhas).toBe(6);
  });
});
