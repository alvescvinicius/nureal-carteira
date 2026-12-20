import { describe, expect, it } from 'vitest';
import { comAtivos, definicao } from '../src/domain/estrategias';
import { momentoDuplo } from '../src/domain/estrategias/catalogo/momentoDuplo';

describe('comAtivos', () => {
  it('com menos ativos que "ficar com os N melhores", fica com todos eles em vez de falhar', () => {
    const d = definicao(momentoDuplo.tipo);
    const base = { ...(d.padrao as Record<string, unknown>), quantos: 2 };
    const r = comAtivos(d, base, ['WRLD11']);
    expect(r).not.toBeNull();
    expect(r!.ativos).toEqual(['WRLD11']);
    expect(r!.quantos).toBe(1);
  });
  it('lista que cabe não muda o N', () => {
    const d = definicao(momentoDuplo.tipo);
    const r = comAtivos(d, { ...(d.padrao as Record<string, unknown>), quantos: 2 }, ['WRLD11', 'IVVB11', 'BOVA11']);
    expect(r!.quantos).toBe(2);
  });
});

describe('comAtivos com alocação', () => {
  it('estratégia de alocação fixa (50% DIVO11 + 50% IVVB11) passa a usar só a lista pedida', () => {
    const d = definicao('REBALANCEAMENTO');
    const base = { ...(d.padrao as Record<string, unknown>), alocacao: [{ ticker: 'DIVO11', percentual: 50 }, { ticker: 'IVVB11', percentual: 50 }] };
    const r = comAtivos(d, base, ['WRLD11', 'NASD11'])!;
    expect(r.alocacao).toEqual([{ ticker: 'WRLD11', percentual: 50 }, { ticker: 'NASD11', percentual: 50 }]);
  });
  it('quem está na lista fica e recebe o peso de quem saiu', () => {
    const d = definicao('REBALANCEAMENTO');
    const base = { ...(d.padrao as Record<string, unknown>), alocacao: [{ ticker: 'DIVO11', percentual: 30 }, { ticker: 'WRLD11', percentual: 60 }] };
    const r = comAtivos(d, base, ['WRLD11', 'NASD11'])!;
    expect(r.alocacao).toEqual([{ ticker: 'WRLD11', percentual: 90 }]);
  });
});
