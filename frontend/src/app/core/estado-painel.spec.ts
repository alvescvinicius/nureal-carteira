import { describe, expect, it } from 'vitest';
import { chavePainel, lerEstadoPainel } from './estado-painel';

describe('preferências de exibição de painéis', () => {
  it('começa com a preferência padrão quando não há escolha ou ela é inválida', () => {
    expect(lerEstadoPainel(null, 'recolhido')).toBe('recolhido');
    expect(lerEstadoPainel('inválido', 'aberto')).toBe('aberto');
  });
  it('restaura os três estados persistidos sem substituir a escolha pelo padrão', () => {
    expect(lerEstadoPainel('oculto', 'aberto')).toBe('oculto');
    expect(lerEstadoPainel('recolhido', 'aberto')).toBe('recolhido');
    expect(lerEstadoPainel('aberto', 'recolhido')).toBe('aberto');
  });
  it('separa as preferências por usuário, painel e cenário', () => {
    const ids = [
      chavePainel('a', 'laboratorio-cenario-1'),
      chavePainel('a', 'laboratorio-cenario-2'),
      chavePainel('b', 'laboratorio-cenario-1'),
      chavePainel('a', 'laboratorio-oportunidades'),
      chavePainel(null, 'laboratorio-cenario-1'),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });
});
