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
