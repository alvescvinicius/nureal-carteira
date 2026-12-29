import { describe, expect, it } from 'vitest';
import { blocosDeTexto, descreverCriterios, descreverPartida, fmtUSD, lerAtivos, resumir } from './agente';

describe('agente', () => {
  it('separa títulos, parágrafos, listas e negrito', () => {
    const b = blocosDeTexto('## Resultado\nA regra **não** venceu\no CDI.\n\n- um\n- dois\n\nFim');
    expect(b.map((x) => x.tipo)).toEqual(['titulo', 'paragrafo', 'lista', 'paragrafo']);
    expect(b[1]).toEqual({ tipo: 'paragrafo', trechos: [{ texto: 'A regra ', forte: false }, { texto: 'não', forte: true }, { texto: ' venceu', forte: false }, { texto: ' o CDI.', forte: false }] });
    expect(b[2]).toMatchObject({ itens: [[{ texto: 'um' }], [{ texto: 'dois' }]] });
  });
  it('tabela vira linhas legíveis e HTML continua sendo só texto', () => {
    expect(blocosDeTexto('| a | b |\n|---|---|\n| 1 | 2 |').map((x) => (x.tipo === 'lista' ? '' : x.trechos[0].texto))).toEqual(['a · b', '1 · 2']);
    expect(blocosDeTexto('<img src=x onerror=1>')).toEqual([{ tipo: 'paragrafo', trechos: [{ texto: '<img src=x onerror=1>', forte: false }] }]);
  });
  it('lê ativos digitados de qualquer jeito', () => expect(lerAtivos(' wrld11, bova11;IVVB11 bova11 ')).toEqual(['WRLD11', 'BOVA11', 'IVVB11']));
  it('resume sem cortar palavra', () => {
    expect(resumir('Uma regra que use quedas, sem perder', 30)).toBe('Uma regra que use quedas…');
    expect(resumir('Curto demais.')).toBe('Curto demais');
  });
  it('custo pequeno não aparece como zero', () => {
    expect(fmtUSD(0)).toMatch(/0,00/);
    expect(fmtUSD(0.002)).toMatch(/^< /);
  });
  it('descreve partida e critérios', () => {
    expect(descreverPartida({ tipo: 'ALOCACAO', capital: 1000, alocacao: [{ ticker: 'BOVA11', percentual: 60 }] }, null, String)).toBe('1000: BOVA11 60%');
    expect(descreverCriterios({ drawdownMaximoPct: 20, superarManter: true, superarCdi: false, minimoOperacoes: 0, giroMaximoAnual: null, pesoMaximoAtivoPct: null })).toEqual(['Queda máxima de 20%', 'Render mais que não fazer nada']);
  });
});
