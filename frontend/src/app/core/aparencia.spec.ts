import { describe, expect, it } from 'vitest';
import { lerTema, resolverTema } from './aparencia';

describe('tema claro e escuro', () => {
  it('segue o aparelho quando não há escolha válida', () => {
    expect(lerTema(null)).toBe('sistema');
    expect(lerTema('roxo')).toBe('sistema');
    expect(resolverTema('sistema', true)).toBe('claro');
    expect(resolverTema('sistema', false)).toBe('escuro');
  });
  it('a escolha da pessoa vence o aparelho', () => {
    expect(resolverTema(lerTema('claro'), false)).toBe('claro');
    expect(resolverTema(lerTema('escuro'), true)).toBe('escuro');
  });
});
