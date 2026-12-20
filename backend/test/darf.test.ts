import { describe, expect, it } from 'vitest';
import { vencimentoDarf } from '../src/domain/imposto';

describe('vencimento do DARF', () => {
  it('último dia útil do mês seguinte', () => {
    expect(vencimentoDarf('2026-04')).toBe('2026-05-29'); // 30 e 31/05/2026 são fim de semana
  });
  it('pula o 31/12, sem expediente bancário', () => {
    expect(vencimentoDarf('2026-11')).toBe('2026-12-30');
  });
  it('pula a Sexta-feira Santa no fim de março', () => {
    expect(vencimentoDarf('2024-02')).toBe('2024-03-28'); // 29/03/2024 foi Sexta-feira Santa
  });
  it('dezembro vence em janeiro do ano seguinte', () => {
    expect(vencimentoDarf('2026-12')).toBe('2027-01-29');
  });
});
