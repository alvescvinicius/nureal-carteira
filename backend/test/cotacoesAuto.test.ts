import { describe, expect, it } from 'vitest';
import { idadeMaximaCotacao } from '../src/services/cotacoes.service';

// Horários em UTC; São Paulo = UTC−3
const sp = (iso: string) => new Date(`${iso}-03:00`);

describe('idade máxima de cotação', () => {
  it('no pregão: 30 min (padrão)', () => {
    expect(idadeMaximaCotacao(sp('2026-12-15T14:00:00'))).toBe(30 * 60);
  });
  it('depois do fechamento disponível (19h): só o que veio depois das 19h vale', () => {
    expect(idadeMaximaCotacao(sp('2026-12-15T20:30:00'))).toBe(90 * 60);
  });
  it('antes da abertura: vale desde as 19h do dia útil anterior', () => {
    expect(idadeMaximaCotacao(sp('2026-12-15T09:00:00'))).toBe(14 * 3600);
  });
  it('fim de semana: vale desde sexta 19h', () => {
    expect(idadeMaximaCotacao(sp('2026-12-13T12:00:00'))).toBe((5 + 24 + 12) * 3600); // domingo 12h
    expect(idadeMaximaCotacao(sp('2026-12-14T08:00:00'))).toBe((5 + 48 + 8) * 3600); // segunda 8h
  });
});
