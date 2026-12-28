import { describe, expect, it } from 'vitest';
import { destaquesDoDia, grupoPatrimonial, moverWidget, normalizarWidgets, WIDGETS } from './dashboard';

describe('preferências do dashboard', () => {
  it('restaura defaults quando não há configuração', () => {
    expect(normalizarWidgets(null)).toHaveLength(WIDGETS.length);
    expect(normalizarWidgets(null).every(w => w.visivel)).toBe(true);
  });
  it('preserva ordem e visibilidade e inclui widgets novos sem duplicar', () => {
    const r = normalizarWidgets([{ id: 'meta', visivel: false }, { id: 'meta' }, null, { id: 'antigo' }]);
    expect(r[0]).toEqual({ id: 'meta', visivel: false });
    expect(r).toHaveLength(WIDGETS.length);
  });
  it('move sem alterar o original nem extrapolar limites', () => {
    const original = normalizarWidgets(null);
    expect(moverWidget(original, 'patrimonio', 1)[1].id).toBe('patrimonio');
    expect(moverWidget(original, 'patrimonio', -1)).toBe(original);
    expect(original[0].id).toBe('patrimonio');
  });
  it('não confunde Tesouro e renda fixa com renda variável', () => {
    expect(grupoPatrimonial('TESOURO')).toBe('fixa');
    expect(grupoPatrimonial('RENDA_FIXA')).toBe('fixa');
    expect(grupoPatrimonial('ETF')).toBe('variavel');
    expect(grupoPatrimonial('OUTRO')).toBe('outros');
  });
  it('destaques do dia: separa altas e baixas e ignora renda fixa e quem não tem preço', () => {
    const p = (ticker: string, variacaoDia: number | null, tipo = 'ACAO' as const) => ({ ticker, tipo, variacaoDia });
    const [altas, baixas] = destaquesDoDia([p('A', .01), p('B', .03), p('C', -.02), p('D', null), p('E', 0), { ticker: 'RDB', tipo: 'RENDA_FIXA', variacaoDia: 0 }])!;
    expect(altas.itens.map((x) => x.ticker)).toEqual(['B', 'A']);
    expect(baixas.itens.map((x) => x.ticker)).toEqual(['C']);
    expect(destaquesDoDia([p('D', null)])).toBeNull();
  });
});
