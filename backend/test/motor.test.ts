import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { calcularCarteira } from '../src/domain/carteira';
import { calcularIR, CONFIG_IR_PADRAO } from '../src/domain/imposto';
import { calcularProgressoMeta } from '../src/domain/metas';
import { planejarMeta, simular } from '../src/domain/simulacao';
import { Ativo, Movimentacao } from '../src/domain/types';
import { classificarAtivo, separarProduto } from '../src/domain/classificacao';
import { parseArquivoB3, parseNumero } from '../src/importer/b3-parser';

const ativos = new Map<string, Ativo>([
  ['PETR4', { ticker: 'PETR4', nome: 'PETROBRAS', tipo: 'ACAO' }],
  ['VALE3', { ticker: 'VALE3', nome: 'VALE', tipo: 'ACAO' }],
  ['HGLG11', { ticker: 'HGLG11', nome: 'CSHG LOG', tipo: 'FII' }],
  ['BOVA11', { ticker: 'BOVA11', nome: 'ISHARES BOVA', tipo: 'ETF' }],
]);
let id = 1;
const mov = (data: string, categoria: Movimentacao['categoria'], ticker: string, quantidade: number, preco: number | null, extra: Partial<Movimentacao> = {}): Movimentacao => ({
  id: id++, data, categoria, ticker, quantidade, preco, valor: preco !== null ? quantidade * preco : null, taxas: 0,
  entradaSaida: ['VENDA', 'RESGATE'].includes(categoria) ? 'DEBITO' : 'CREDITO', ...extra,
});

describe('motor de carteira', () => {
  it('calcula preço médio, venda e lucro realizado', () => {
    const r = calcularCarteira([
      mov('2026-01-10', 'COMPRA', 'PETR4', 100, 30),
      mov('2026-02-10', 'COMPRA', 'PETR4', 100, 40),
      mov('2026-03-10', 'VENDA', 'PETR4', 50, 50),
    ], ativos, new Map([['PETR4', 45]]));
    const p = r.posicoes[0];
    expect(p.quantidade).toBe(150);
    expect(p.precoMedio).toBeCloseTo(35);
    expect(r.vendas[0].lucro).toBeCloseTo(750);
    expect(p.valorMercado).toBe(6750);
    expect(p.lucroNaoRealizado).toBeCloseTo(6750 - 5250);
  });

  it('desdobro mantém custo e ajusta PM; taxas entram no custo', () => {
    const r = calcularCarteira([
      mov('2026-01-10', 'COMPRA', 'VALE3', 100, 60, { taxas: 10 }),
      mov('2026-02-01', 'DESDOBRO', 'VALE3', 100, null),
    ], ativos, new Map());
    expect(r.posicoes[0].quantidade).toBe(200);
    expect(r.posicoes[0].custo).toBe(6010);
    expect(r.posicoes[0].precoMedio).toBeCloseTo(30.05);
  });

  it('separa day trade da operação comum', () => {
    const r = calcularCarteira([
      mov('2026-01-05', 'COMPRA', 'PETR4', 100, 30),
      mov('2026-01-20', 'COMPRA', 'PETR4', 50, 32),
      mov('2026-01-20', 'VENDA', 'PETR4', 80, 33),
    ], ativos, new Map());
    const dt = r.vendas.find((v) => v.dayTrade)!;
    const comum = r.vendas.find((v) => !v.dayTrade)!;
    expect(dt.quantidade).toBe(50);
    expect(dt.lucro).toBeCloseTo(50);
    expect(comum.quantidade).toBe(30);
    expect(comum.lucro).toBeCloseTo(90);
    expect(r.posicoes[0].quantidade).toBe(70);
  });

  it('venda sem custo conhecido não gera lucro fantasma e avisa', () => {
    const r = calcularCarteira([
      mov('2026-01-10', 'COMPRA', 'PETR4', 10, 30),
      mov('2026-02-10', 'VENDA', 'PETR4', 25, 40), // 15 sem compra anterior
    ], ativos, new Map());
    expect(r.vendas[0].lucro).toBeCloseTo(10 * 10); // só as 10 com custo: (40-30)*10
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toContain('faltam 15');
    expect(r.posicoes).toHaveLength(0);
  });

  it('proventos e amortização', () => {
    const r = calcularCarteira([
      mov('2026-01-05', 'COMPRA', 'HGLG11', 10, 160),
      mov('2026-02-15', 'RENDIMENTO', 'HGLG11', 10, 1.1),
      mov('2026-03-15', 'AMORTIZACAO', 'HGLG11', 10, 2),
    ], ativos, new Map());
    expect(r.totais.proventos).toBe(11);
    expect(r.posicoes[0].custo).toBe(1580);
  });
});

describe('IR', () => {
  it('isenção de R$20 mil e compensação de prejuízo', () => {
    const c = calcularCarteira([
      mov('2026-01-05', 'COMPRA', 'PETR4', 1000, 30),
      mov('2026-01-05', 'COMPRA', 'VALE3', 1000, 60),
      mov('2026-02-10', 'VENDA', 'PETR4', 500, 35), // 17.500 vendidos, lucro 2.500 isento
      mov('2026-03-10', 'VENDA', 'VALE3', 500, 50), // 25.000 vendidos, prejuízo 5.000
      mov('2026-04-10', 'VENDA', 'PETR4', 500, 50), // 25.000 vendidos, lucro 10.000 - 5.000 = 5.000 * 15%
    ], ativos, new Map());
    const ir = calcularIR(c.vendas, c.proventos, CONFIG_IR_PADRAO);
    const fev = ir.meses.find((m) => m.mes === '2026-02')!;
    const mar = ir.meses.find((m) => m.mes === '2026-03')!;
    const abr = ir.meses.find((m) => m.mes === '2026-04')!;
    expect(fev.isentoAcoes).toBe(true);
    expect(fev.lucroIsento).toBe(2500);
    expect(fev.impostoDevido).toBe(0);
    expect(mar.prejuizoAcumuladoComum).toBe(5000);
    expect(abr.baseComum).toBe(5000);
    expect(abr.impostoComum).toBe(750);
    expect(abr.irrf).toBeCloseTo(1.25);
    expect(abr.darf).toBeCloseTo(750 - (0.875 + 1.25 + 1.25), 2); // IRRF de meses anteriores do ano é dedutível
  });

  it('FII 20% sem isenção e DARF abaixo de R$10 acumula', () => {
    const c = calcularCarteira([
      mov('2026-01-05', 'COMPRA', 'HGLG11', 10, 100),
      mov('2026-02-10', 'VENDA', 'HGLG11', 1, 120), // lucro 20 -> 4,00 de IR
      mov('2026-03-10', 'VENDA', 'HGLG11', 2, 130), // lucro 60 -> 12,00
    ], ativos, new Map());
    const ir = calcularIR(c.vendas, c.proventos, CONFIG_IR_PADRAO);
    expect(ir.meses[0].darf).toBe(0);
    expect(ir.meses[0].saldoAcumuladoAbaixoMinimo).toBeCloseTo(3.99, 1);
    expect(ir.meses[1].darf).toBeCloseTo(15.98, 1);
  });
});

describe('IR por tipo de ativo', () => {
  const ativosIR = new Map<string, Ativo>([
    ...ativos,
    ['CDB - TESTE', { ticker: 'CDB - TESTE', nome: '', tipo: 'RENDA_FIXA', aliquotaIr: 0.175 }],
    ['LCI - ISENTA', { ticker: 'LCI - ISENTA', nome: '', tipo: 'RENDA_FIXA', aliquotaIr: 0 }],
  ]);

  it('ETF 15% e FII 20% sobre o lucro, sem isenção', () => {
    const c = calcularCarteira([
      mov('2026-01-10', 'COMPRA', 'BOVA11', 10, 100), mov('2026-02-10', 'VENDA', 'BOVA11', 10, 120), // lucro 200 -> 30
      mov('2026-01-10', 'COMPRA', 'HGLG11', 10, 100), mov('2026-02-11', 'VENDA', 'HGLG11', 10, 130), // lucro 300 -> 60
    ], ativosIR, new Map());
    const m = calcularIR(c.vendas, c.proventos).meses.find((x) => x.mes === '2026-02')!;
    expect(m.impostoComum).toBeCloseTo(30);
    expect(m.impostoFII).toBeCloseTo(60);
  });

  it('renda fixa usa a alíquota cadastrada no ativo e não gera DARF', () => {
    const c = calcularCarteira([
      mov('2026-01-10', 'COMPRA', 'CDB - TESTE', 1, 1000),
      mov('2026-03-10', 'RESGATE', 'CDB - TESTE', 1, 1100), // lucro 100 -> 17,50
      mov('2026-01-10', 'COMPRA', 'LCI - ISENTA', 1, 500),
      mov('2026-03-10', 'RESGATE', 'LCI - ISENTA', 1, 530), // isenta
    ], ativosIR, new Map());
    const m = calcularIR(c.vendas, c.proventos).meses.find((x) => x.mes === '2026-03')!;
    expect(m.lucroRendaFixa).toBeCloseTo(130);
    expect(m.irRendaFixa).toBeCloseTo(17.5);
    expect(m.impostoTotal).toBeCloseTo(17.5);
    expect(m.darf).toBe(0);
  });

  it('posição mostra alíquota e resultado líquido de IR', () => {
    const c = calcularCarteira([mov('2026-01-10', 'COMPRA', 'HGLG11', 10, 100)], ativosIR, new Map([['HGLG11', 120]]));
    expect(c.posicoes[0].aliquotaIr).toBe(0.2);
    expect(c.posicoes[0].irEstimadoNaoRealizado).toBeCloseTo(40);
    expect(c.posicoes[0].lucroLiquidoNaoRealizado).toBeCloseTo(160);
  });

  it('simulação traz IR e valor líquido por venda', () => {
    const ctx = {
      movimentacoes: [mov('2026-01-10', 'COMPRA', 'HGLG11', 10, 100), mov('2026-01-10', 'COMPRA', 'BOVA11', 10, 100)],
      ativos: ativosIR, cotacoes: new Map<string, number>(), configIR: CONFIG_IR_PADRAO, meta: null, hoje: '2026-11-16',
    };
    const r = simular(ctx, [
      { ticker: 'HGLG11', tipo: 'VENDA', quantidade: 10, preco: 120, data: '2026-11-16' },
      { ticker: 'BOVA11', tipo: 'VENDA', quantidade: 10, preco: 110, data: '2026-11-16' },
    ], 2026);
    const fii = r.vendasSimuladas.find((v) => v.ticker === 'HGLG11')!;
    const etf = r.vendasSimuladas.find((v) => v.ticker === 'BOVA11')!;
    expect(fii.irEstimado).toBeCloseTo(40);
    expect(fii.liquido).toBeCloseTo(1160);
    expect(etf.irEstimado).toBeCloseTo(15);
    expect(r.diferenca.irAno).toBeCloseTo(54.89, 1); // 55 menos o IRRF de 0,005% (R$ 0,115) abatido
  });
});

describe('meta e simulação', () => {
  const movs = [
    mov('2026-01-05', 'COMPRA', 'PETR4', 1000, 30),
    mov('2026-03-05', 'DIVIDENDO', 'PETR4', 1000, 1),
  ];
  const cot = new Map([['PETR4', 40]]);
  const meta = { ano: 2026, valor: 10000, incluiProventos: true, incluiLucroRealizado: true, descontaIR: true };

  it('progresso da meta', () => {
    const c = calcularCarteira(movs, ativos, cot);
    const p = calcularProgressoMeta(2026, meta, c, calcularIR(c.vendas, c.proventos), '2026-11-16');
    expect(p.realizado).toBe(1000);
    expect(p.faltante).toBe(9000);
    expect(p.mesesRestantes).toBe(2);
  });

  it('simula venda isenta e compara cenários', () => {
    const r = simular(
      { movimentacoes: movs, ativos, cotacoes: cot, configIR: CONFIG_IR_PADRAO, meta, hoje: '2026-11-16' },
      [{ ticker: 'PETR4', tipo: 'VENDA', quantidade: 400, preco: 40, data: '2026-11-16' }],
      2026,
    );
    expect(r.diferenca.lucroRealizado).toBe(4000);
    expect(r.diferenca.irAno).toBe(0);
    expect(r.depois.apuracaoMeses[0].isentoAcoes).toBe(true);
    expect(r.depois.posicoes[0].quantidade).toBe(600);
  });

  it('plano para meta respeita margem de isenção', () => {
    const c = calcularCarteira(movs, ativos, cot);
    const plano = planejarMeta(c, 0, 9000, CONFIG_IR_PADRAO);
    expect(plano.planoIsento[0].quantidade).toBe(500); // 20.000 / 40
    expect(plano.lucroPlanoIsento).toBe(5000);
    expect(plano.faltanteAposPlano).toBe(4000);
  });
});

describe('importação B3', () => {
  it('classificação e produto', () => {
    expect(separarProduto('PETR4 - PETROLEO BRASILEIRO S.A. PETROBRAS')).toEqual({ ticker: 'PETR4', nome: 'PETROLEO BRASILEIRO S.A. PETROBRAS' });
    expect(separarProduto('PETR4F - PETROBRAS').ticker).toBe('PETR4');
    expect(classificarAtivo('HGLG11', 'CSHG LOGISTICA FDO INV IMOB - FII')).toBe('FII');
    expect(classificarAtivo('BOVA11', 'ISHARES BOVA CI')).toBe('ETF');
    expect(classificarAtivo('TAEE11', 'TAESA UNT')).toBe('ACAO');
    expect(classificarAtivo('AAPL34', 'APPLE DRN')).toBe('BDR');
    expect(classificarAtivo('TESOURO IPCA+ 2029', 'Tesouro IPCA+ 2029')).toBe('TESOURO');
    expect(parseNumero('1.234,56')).toBe(1234.56);
    expect(parseNumero('-')).toBeNull();
  });

  it('lê planilha de movimentação e deduplica linhas iguais', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Movimentação');
    ws.addRow(['Entrada/Saída', 'Data', 'Movimentação', 'Produto', 'Instituição', 'Quantidade', 'Preço unitário', 'Valor da Operação']);
    ws.addRow(['Credito', '10/03/2026', 'Transferência - Liquidação', 'PETR4 - PETROBRAS', 'XP', 100, 30, 3000]);
    ws.addRow(['Credito', '10/03/2026', 'Transferência - Liquidação', 'PETR4 - PETROBRAS', 'XP', 100, 30, 3000]);
    ws.addRow(['Debito', '12/03/2026', 'Transferência - Liquidação', 'PETR4 - PETROBRAS', 'XP', 50, 35, 1750]);
    ws.addRow(['Credito', '20/03/2026', 'Dividendo', 'PETR4 - PETROBRAS', 'XP', 150, 0.5, 75]);
    ws.addRow(['Credito', '21/03/2026', 'Rendimento', 'HGLG11 - CSHG LOGISTICA FDO INV IMOB', 'XP', 10, 1.1, 11]);
    ws.addRow(['Credito', '22/03/2026', 'Atualização', 'PETR4 - PETROBRAS', 'XP', 150, '-', '-']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const r = await parseArquivoB3(buf, 'movimentacao.xlsx');
    expect(r.formato).toBe('movimentacao');
    expect(r.linhas).toHaveLength(6);
    expect(r.linhas.map((l) => l.categoria)).toEqual(['COMPRA', 'COMPRA', 'VENDA', 'DIVIDENDO', 'RENDIMENTO', 'OUTRO']);
    expect(new Set(r.linhas.map((l) => l.hash)).size).toBe(6);
    expect(r.linhas[0].data).toBe('2026-03-10');
    const again = await parseArquivoB3(buf, 'movimentacao.xlsx');
    expect(again.linhas.map((l) => l.hash)).toEqual(r.linhas.map((l) => l.hash));
  });

  it('importa renda fixa e Tesouro custodiados na B3 (aplicação = compra, resgate = resgate)', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Movimentação');
    ws.addRow(['Entrada/Saída', 'Data', 'Movimentação', 'Produto', 'Instituição', 'Quantidade', 'Preço unitário', 'Valor da Operação']);
    ws.addRow(['Credito', '10/03/2026', 'Transferência - Liquidação', 'PETR4 - PETROBRAS', 'XP', 100, 30, 3000]);
    ws.addRow(['Credito', '11/03/2026', 'APLICAÇÃO', 'CDB - CDBA26BC227 - BANCO DO BRASIL S/A', 'BB', 100000, 0.01, 1000]);
    ws.addRow(['Debito', '12/03/2026', 'RESGATE ANTECIPADO/', 'CDB - CDBA26BC227 - BANCO DO BRASIL S/A', 'BB', 40000, 0.0101, 404]);
    const r = await parseArquivoB3(Buffer.from(await wb.xlsx.writeBuffer()), 'movimentacao.xlsx');
    expect(r.ignoradas).toHaveLength(0);
    expect(r.linhas.map((l) => [l.ticker, l.categoria, l.tipoSugerido])).toEqual([
      ['PETR4', 'COMPRA', 'ACAO'],
      ['CDB - CDBA26BC227', 'COMPRA', 'RENDA_FIXA'],
      ['CDB - CDBA26BC227', 'RESGATE', 'RENDA_FIXA'],
    ]);
  });

  it('lê CSV de negociação', async () => {
    const csv = 'Data do Negócio;Tipo de Movimentação;Mercado;Prazo/Vencimento;Instituição;Código de Negociação;Quantidade;Preço;Valor\n' +
      '05/01/2026;Compra;Mercado à Vista;-;XP;VALE3;100;"60,50";"6.050,00"\n' +
      '06/01/2026;Venda;Mercado Fracionário;-;XP;VALE3F;5;61;305';
    const r = await parseArquivoB3(Buffer.from(csv), 'negociacao.csv');
    expect(r.formato).toBe('negociacao');
    expect(r.linhas[0]).toMatchObject({ ticker: 'VALE3', categoria: 'COMPRA', preco: 60.5, valor: 6050 });
    expect(r.linhas[1]).toMatchObject({ ticker: 'VALE3', categoria: 'VENDA' });
  });
});

describe('períodos', () => {
  it('resolve mês atual, anterior, 3 meses, ano e total', async () => {
    const { resolverPeriodo, noPeriodo } = await import('../src/domain/periodo');
    const { janelasRentabilidade } = await import('../src/domain/laboratorio');
    expect(resolverPeriodo('mes', '2026-11-16')).toMatchObject({ inicio: '2026-11-01', fim: null });
    expect(resolverPeriodo('mes_anterior', '2026-11-16')).toMatchObject({ inicio: '2026-10-01', fim: '2026-10-31' });
    expect(resolverPeriodo('3m', '2026-11-16').inicio).toBe('2026-08-17'); // base: fechamento de 16/08, igual ao Comparador
    expect(janelasRentabilidade('2026-11-16').find((j) => j.id === '3m')!.base).toBe('2026-08-16');
    expect(resolverPeriodo('3m', '2026-01-10').inicio).toBe('2025-10-11'); // vira o ano
    expect(resolverPeriodo('mes_anterior', '2026-01-10')).toMatchObject({ inicio: '2025-12-01', fim: '2025-12-31' });
    expect(resolverPeriodo('ano', '2026-11-16').inicio).toBe('2026-01-01');
    expect(resolverPeriodo('total', '2026-11-16').inicio).toBeNull();
    const p = resolverPeriodo('mes_anterior', '2026-11-16');
    expect(noPeriodo('2026-10-31', p)).toBe(true);
    expect(noPeriodo('2026-11-01', p)).toBe(false);
  });
});

describe('ativo removido da carteira', () => {
  it('ignora posições, vendas e proventos do ativo, sem apagar movimentações', () => {
    const movs = [
      mov('2026-01-10', 'COMPRA', 'PETR4', 100, 30), mov('2026-02-10', 'VENDA', 'PETR4', 50, 40),
      mov('2026-02-15', 'DIVIDENDO', 'PETR4', 100, 1),
      mov('2026-01-10', 'COMPRA', 'VALE3', 10, 60),
    ];
    const com = calcularCarteira(movs, ativos, new Map());
    expect(com.posicoes.map((p) => p.ticker).sort()).toEqual(['PETR4', 'VALE3']);
    const removido = new Map(ativos);
    removido.set('PETR4', { ...ativos.get('PETR4')!, ignorado: true });
    const sem = calcularCarteira(movs, removido, new Map());
    expect(sem.posicoes.map((p) => p.ticker)).toEqual(['VALE3']);
    expect(sem.vendas).toHaveLength(0);
    expect(sem.proventos).toHaveLength(0);
    expect(sem.totais.lucroRealizado).toBe(0);
    expect(movs).toHaveLength(4); // nada apagado
  });
});
