import { describe, expect, it } from 'vitest';
import { acompanharCenario } from '../src/domain/acompanhamentoCenario';
import { criarIndiceCdi, OperacaoVirtual, PontoCota } from '../src/domain/laboratorio';

const op = (id: number, data: string, origem: OperacaoVirtual['origem'], tipo: OperacaoVirtual['tipo']): OperacaoVirtual => ({
  id, data, origem, tipo, ticker: 'NASD11', quantidade: 10, preco: 20, valor: 200, taxas: 0,
  estrategiaId: origem === 'ESTRATEGIA' ? 1 : null,
});
const cenario = {
  arquivada: false, criadoEm: '2026-12-10 10:00:00', processadoAte: '2026-12-15',
  ultimaExecucaoEm: '2026-12-15 19:05:00', historicoRecalculadoEm: null as string | null,
  estrategias: [{ id: 1, nome: 'Teste', estrategiaId: 2, ativa: true, memoria: { pendentes: [{ tipo: 'VENDA' }] } }],
};
const cotas: PontoCota[] = [
  { data: '2026-11-30', valor: 1000, cota: 100, fluxo: 0 },
  { data: '2026-12-10', valor: 1100, cota: 110, fluxo: 0 },
  { data: '2026-12-15', valor: 1210, cota: 121, fluxo: 0 },
  { data: '2026-12-16', valor: 1500, cota: 150, fluxo: 0 },
];
const base = {
  cenario, hoje: '2026-12-16', ultimoPregao: '2026-12-15', cotas, cdi: criarIndiceCdi([], 100),
  operacoes: [op(1, '2026-11-30', 'ESTRATEGIA', 'COMPRA'), op(2, '2026-12-10', 'CLONE', 'COMPRA'),
    op(3, '2026-12-14', 'MANUAL', 'VENDA'), op(4, '2026-12-15', 'ESTRATEGIA', 'VENDA')],
  cotacoesAtrasadas: [],
};

describe('monitoramento de cenários', () => {
  it('conta somente registros automáticos, sem misturar manuais, clone e ordens pendentes', () => {
    const m = acompanharCenario(base);
    expect(m.situacao).toBe('em_dia');
    expect(m.periodos.mes).toEqual({ total: 1, compras: 0, vendas: 1, aportes: 0 });
    expect(m.periodos.tudo.total).toBe(2);
    expect(m.pendentes).toBe(1);
    expect(m.recentes.map((o) => o.id)).toEqual([4, 1]);
    expect(m.recentes[0].estrategia).toBe('E2 Teste');
  });
  it('mede a evolução desde criação apenas até o último pregão processado', () => {
    const m = acompanharCenario(base);
    expect(m.acompanhamento.desde).toBe('2026-12-10');
    expect(m.acompanhamento.operacoes.total).toBe(1);
    expect(m.acompanhamento.metricas?.rentabilidade).toBeCloseTo(0.1);
    expect(m.acompanhamento.metricas?.fim).toBe('2026-12-15');
    expect(m.desempenho.mes.metricas?.rentabilidade).toBeCloseTo(0.5);
  });
  it('reinicia a janela após recálculo sem apagar os registros da leitura', () => {
    const m = acompanharCenario({ ...base, cenario: { ...cenario, historicoRecalculadoEm: '2026-12-15 20:00:00' } });
    expect(m.acompanhamento.desde).toBe('2026-12-15');
    expect(m.acompanhamento.metricas).toBeNull();
    expect(m.acompanhamento.operacoes.total).toBe(0);
    expect(m.periodos.tudo.total).toBe(2);
  });
  it('não confunde ausência de operações com atraso e distingue arquivado, manual e aguardando', () => {
    expect(acompanharCenario({ ...base, operacoes: [] }).situacao).toBe('em_dia');
    expect(acompanharCenario({ ...base, cenario: { ...cenario, processadoAte: null } }).situacao).toBe('aguardando');
    const atrasado = acompanharCenario({ ...base, ultimoPregao: '2026-12-16', erro: 'Sem cotação' });
    expect(atrasado.situacao).toBe('atrasado');
    expect(atrasado.erro).toBe('Sem cotação');
    expect(acompanharCenario({ ...base, cenario: { ...cenario, estrategias: [] } }).situacao).toBe('sem_estrategia');
    const arquivado = acompanharCenario({ ...base, cenario: { ...cenario, arquivada: true } });
    expect(arquivado.situacao).toBe('arquivado');
    expect(arquivado.pendentes).toBe(0);
  });
});
