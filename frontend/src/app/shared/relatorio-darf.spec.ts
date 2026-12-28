import { describe, expect, it } from 'vitest';
import type { RelatorioIR } from '../core/models';
import { composicaoDarf, gerarRelatorioDarf } from './relatorio-darf';

const darf = {
  mes: '2026-03', codigo: '6015', periodoApuracao: '2026-03-31', vencimento: '2026-04-30', valor: 1014.75,
  impostoComum: 1000, impostoFII: 12, impostoDayTrade: 0, irrfUtilizado: 1.25, saldoAnterior: 4, situacao: 'PRAZO_ENCERRADO' as const,
};

describe('relatório dos DARFs', () => {
  it('a composição soma o valor do DARF', () => {
    expect(composicaoDarf(darf).reduce((s, x) => s + x.valor, 0)).toBeCloseTo(darf.valor);
  });
  it('traz os campos do Sicalc e escapa textos', () => {
    const r = {
      ano: 2026, darfs: [darf], meses: [], avisos: [{ mes: '2026-03', ticker: 'X<b>', texto: 'a & b' }],
      vendas: [{ data: '2026-03-10', mes: '2026-03', ticker: 'PETR4', tipo: 'ACAO', quantidade: 10, dayTrade: false, valorBruto: 1, valorVenda: 1, custo: 1, lucro: 0 }],
    } as unknown as RelatorioIR;
    const html = gerarRelatorioDarf(r);
    for (const t of ['6015', '31/03/2026', '30/04/2026', 'PETR4', 'X&lt;b&gt;', 'a &amp; b']) expect(html).toContain(t);
    expect(html).not.toContain('X<b>');
  });
});
