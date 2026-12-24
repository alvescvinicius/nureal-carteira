import { describe, expect, it } from 'vitest';
import { completarSelecao } from './selecao-estrategias';

describe('seleção de estratégias', () => {
  it('mantém escolhas anteriores e completa até o limite sem duplicatas', () => {
    expect(completarSelecao([7, 3], [1, 3, 7, 5, 8], 4)).toEqual([7, 3, 1, 5]);
  });
  it('mantém a seleção quando já atingiu o limite', () => {
    expect(completarSelecao([9, 8], [1, 2], 2)).toEqual([9, 8]);
  });
});
