/** Protocolo de validação: janelas cronológicas, critérios fixados antes, estabilidade e sensibilidade. */
import { camposOtimizaveis, definicao, gerarCombinacoes, valoresDoCampo } from '../estrategias';
import { conferirIndependente } from '../verificacao';
import { auditarSimulacao, criarIndiceCdi, Metricas } from '../laboratorio';
import { Candidato, Criterios, Janela, NomeJanela, Politicas } from './contratos';
import { pregoesDaJanela } from './estatistica';
import { Periodo, ResultadoSimulacao, SimuladorPesquisa } from './simulacao';

export const DIVISAO = { TREINO: 0.6, VALIDACAO: 0.2 } as const;
/** Abaixo disto as janelas ficam curtas demais para separar treino, validação e teste. */
export const MINIMO_PREGOES = 150;

export type Situacao = 'RASCUNHO' | 'TESTADA' | 'CANDIDATA' | 'VALIDADA_HISTORICAMENTE' | 'EM_ACOMPANHAMENTO' | 'DESCARTADA' | 'INCONCLUSIVA';

/** 60% treino, 20% validação e 20% teste, em pregões seguidos e sem sobreposição. */
export function dividirJanelas(inicio: string, fim: string): Record<NomeJanela, Janela> {
  const dias = pregoesDaJanela(inicio, fim);
  if (dias.length < MINIMO_PREGOES) throw Object.assign(new Error(`O período tem ${dias.length} pregões. São precisos ao menos ${MINIMO_PREGOES} para separar treino, validação e teste final.`), { status: 400 });
  const a = Math.floor(dias.length * DIVISAO.TREINO);
  const b = Math.floor(dias.length * (DIVISAO.TREINO + DIVISAO.VALIDACAO));
  const j = (de: number, ate: number): Janela => ({ inicio: dias[de], fim: dias[ate - 1], pregoes: ate - de });
  return { TREINO: j(0, a), VALIDACAO: j(a, b), TESTE: j(b, dias.length) };
}

/** Números de uma simulação que ficam gravados e vão para a tela e para o modelo. */
export interface ResumoJanela {
  inicio: string;
  fim: string;
  rentabilidade: number;
  rentabilidadeAnualizada: number | null;
  cdi: number;
  percentualCdi: number | null;
  drawdownMaximo: number;
  volatilidadeAnual: number;
  retornoRisco: number | null;
  patrimonioInicial: number;
  patrimonioFinal: number;
  compras: number;
  vendas: number;
  giroAnual: number;
  pesoMaximo: { ticker: string; peso: number } | null;
  taxas: number;
  impostoEstimado: number;
}

export function resumir(r: ResultadoSimulacao, p: Periodo): ResumoJanela {
  const m: Metricas = r.metricas;
  return {
    inicio: p.inicio, fim: p.fim, rentabilidade: m.rentabilidade, rentabilidadeAnualizada: m.rentabilidadeAnualizada, cdi: m.cdiPeriodo, percentualCdi: m.percentualCdi,
    drawdownMaximo: m.drawdownMaximo, volatilidadeAnual: m.volatilidadeAnual, retornoRisco: m.retornoRisco, patrimonioInicial: m.patrimonioInicial, patrimonioFinal: m.patrimonioFinal,
    compras: r.compras, vendas: r.vendas, giroAnual: r.giroAnual, pesoMaximo: r.pesoMaximo, taxas: r.taxas, impostoEstimado: r.impostoEstimado,
  };
}

const pct = (v: number) => `${(v * 100).toFixed(1).replace('.', ',')}%`;

/** O que a janela descumpre dos critérios (vazio = passou). A comparação é com o retorno já descontado do IR estimado. */
export function descumpridos(r: ResumoJanela, manter: ResumoJanela, c: Criterios, rotulo: string): string[] {
  const out: string[] = [];
  if (c.superarManter && r.rentabilidade <= manter.rentabilidade) out.push(`${rotulo}: rendeu ${pct(r.rentabilidade)} e manter a partida rendeu ${pct(manter.rentabilidade)}.`);
  if (c.superarCdi && r.rentabilidade <= r.cdi) out.push(`${rotulo}: rendeu ${pct(r.rentabilidade)} e o CDI rendeu ${pct(r.cdi)}.`);
  if (-r.drawdownMaximo * 100 > c.drawdownMaximoPct) out.push(`${rotulo}: queda máxima de ${pct(-r.drawdownMaximo)}, acima do limite de ${c.drawdownMaximoPct}%.`);
  if (c.giroMaximoAnual !== null && r.giroAnual > c.giroMaximoAnual) out.push(`${rotulo}: giro de ${r.giroAnual.toFixed(1).replace('.', ',')}x o patrimônio por ano, acima de ${c.giroMaximoAnual}x.`);
  if (c.pesoMaximoAtivoPct !== null && r.pesoMaximo && r.pesoMaximo.peso * 100 > c.pesoMaximoAtivoPct) out.push(`${rotulo}: ${r.pesoMaximo.ticker} chegou a ${pct(r.pesoMaximo.peso)} do patrimônio, acima de ${c.pesoMaximoAtivoPct}%.`);
  return out;
}

export interface Janelas { TREINO?: ResumoJanela; VALIDACAO?: ResumoJanela; TESTE?: ResumoJanela }

/** Situação do candidato depois de treino e validação, com os motivos. */
export function avaliarSelecao(janelas: Janelas, manter: Required<Pick<Janelas, 'TREINO' | 'VALIDACAO'>>, c: Criterios, problemasDados: string[], trouxeDinheiro: boolean): { situacao: Situacao; motivos: string[] } {
  if (trouxeDinheiro) return { situacao: 'DESCARTADA', motivos: ['As regras trouxeram dinheiro novo; a comparação exige o mesmo capital.'] };
  if (!janelas.TREINO) return { situacao: 'RASCUNHO', motivos: [] };
  if (problemasDados.length) return { situacao: 'INCONCLUSIVA', motivos: problemasDados };
  const treino = descumpridos(janelas.TREINO, manter.TREINO, c, 'Treino');
  if (!janelas.VALIDACAO) return { situacao: 'TESTADA', motivos: treino };
  const motivos = [...treino, ...descumpridos(janelas.VALIDACAO, manter.VALIDACAO, c, 'Validação')];
  const operacoes = [janelas.TREINO, janelas.VALIDACAO].reduce((s, j) => s + j.compras + j.vendas, 0);
  if (motivos.length) return { situacao: 'DESCARTADA', motivos };
  if (operacoes < c.minimoOperacoes) return { situacao: 'INCONCLUSIVA', motivos: [`Só ${operacoes} operações em treino e validação; o plano pede ao menos ${c.minimoOperacoes}.`] };
  return { situacao: 'CANDIDATA', motivos: ['Cumpriu os critérios do plano em treino e validação.'] };
}

/* ---------- Estabilidade, sensibilidade e auditoria ---------- */

type Rodar = (c: Pick<Candidato, 'estrategias'> | null, p: Periodo, o?: { custoOperacaoPct?: number }) => Promise<ResultadoSimulacao>;

export interface DobraWalkForward {
  treino: Periodo;
  teste: Periodo;
  /** Regras com os parâmetros reescolhidos só com o passado de cada dobra. */
  reotimizado: number;
  /** O candidato como está. */
  fixo: number;
  manter: number;
  cdi: number;
}

/**
 * Walk-forward dentro de treino + validação (o teste final não entra): em cada dobra, os parâmetros são reescolhidos
 * só com o que veio antes e medidos no trecho seguinte. Cada trecho recomeça da mesma partida.
 */
export async function walkForward(c: Candidato, j: Record<NomeJanela, Janela>, rodar: Rodar, pontos = 12): Promise<DobraWalkForward[]> {
  const dias = pregoesDaJanela(j.TREINO.inicio, j.VALIDACAO.fim);
  const quarto = Math.floor(dias.length / 4);
  const out: DobraWalkForward[] = [];
  for (let k = 1; k <= 3; k++) {
    const treino = { inicio: dias[0], fim: dias[quarto * k - 1] };
    const teste = { inicio: dias[quarto * k], fim: k === 3 ? dias.at(-1)! : dias[quarto * (k + 1) - 1] };
    let melhor: Pick<Candidato, 'estrategias'> = c;
    let nota = (await rodar(c, treino)).metricas.rentabilidade;
    for (let i = 0; i < c.estrategias.length; i++) {
      const e = c.estrategias[i];
      for (const v of gerarCombinacoes(definicao(e.tipo), e.parametros, pontos)) {
        const x = { estrategias: melhor.estrategias.map((y, n) => (n === i ? { ...y, parametros: v.parametros } : y)) };
        const r = await rodar(x, treino);
        if (!r.trouxeDinheiro && r.metricas.rentabilidade > nota) {
          nota = r.metricas.rentabilidade;
          melhor = x;
        }
      }
    }
    const fixo = await rodar(c, teste);
    out.push({
      treino, teste, reotimizado: (await rodar(melhor, teste)).metricas.rentabilidade, fixo: fixo.metricas.rentabilidade,
      manter: (await rodar(null, teste)).metricas.rentabilidade, cdi: fixo.metricas.cdiPeriodo,
    });
  }
  return out;
}

export interface Sensibilidade {
  /** Cada parâmetro numérico um passo acima e abaixo, em treino + validação. */
  vizinhos: { regra: string; parametro: string; valor: number; rentabilidade: number; drawdownMaximo: number }[];
  base: number;
  /** Fração dos vizinhos que ainda rende mais que manter. */
  acimaDeManter: number | null;
  /** O mesmo candidato pagando o dobro de custo, mais 0,2 ponto. */
  custoMaior: { custoOperacaoPct: number; rentabilidade: number };
}

export async function sensibilidade(c: Candidato, p: Periodo, politicas: Politicas, rodar: Rodar, maximo = 16): Promise<Sensibilidade> {
  const base = (await rodar(c, p)).metricas.rentabilidade;
  const manter = (await rodar(null, p)).metricas.rentabilidade;
  const variacoes: { i: number; chave: string; rotulo: string; valor: number; parametros: Record<string, unknown> }[] = [];
  c.estrategias.forEach((e, i) => {
    const d = definicao(e.tipo);
    for (const campo of camposOtimizaveis(d)) {
      const atual = Number(e.parametros[campo.chave]);
      if (!Number.isFinite(atual)) continue;
      const vals = valoresDoCampo(campo, [atual]);
      const k = vals.indexOf(atual);
      for (const v of [vals[k - 1], vals[k + 1]]) {
        if (v === undefined) continue;
        const r = d.schema.safeParse({ ...e.parametros, [campo.chave]: v });
        if (r.success) variacoes.push({ i, chave: campo.chave, rotulo: campo.rotulo, valor: v, parametros: r.data as Record<string, unknown> });
      }
    }
  });
  const passo = Math.max(1, variacoes.length / maximo);
  const vizinhos: Sensibilidade['vizinhos'] = [];
  for (let k = 0; k < Math.min(maximo, variacoes.length); k++) {
    const v = variacoes[Math.floor(k * passo)];
    const r = await rodar({ estrategias: c.estrategias.map((e, i) => (i === v.i ? { ...e, parametros: v.parametros } : e)) }, p);
    vizinhos.push({ regra: definicao(c.estrategias[v.i].tipo).nome, parametro: v.rotulo, valor: v.valor, rentabilidade: r.metricas.rentabilidade, drawdownMaximo: r.metricas.drawdownMaximo });
  }
  const custo = Math.round((politicas.custoOperacaoPct * 2 + 0.2) * 1000) / 1000;
  return {
    vizinhos, base, acimaDeManter: vizinhos.length ? vizinhos.filter((v) => v.rentabilidade > manter).length / vizinhos.length : null,
    custoMaior: { custoOperacaoPct: custo, rentabilidade: (await rodar(c, p, { custoOperacaoPct: custo })).metricas.rentabilidade },
  };
}

export interface Auditoria {
  /** Problemas da conta refeita sem o motor (vazio = confere). */
  problemas: string[];
  diferencaFinal: number;
  saltos: { ticker: string; data: string; variacao: number }[];
  lacunas: { ticker: string; de: string; ate: string; dias: number }[];
}

/** Refaz a conta da simulação sem o motor e procura saltos e lacunas nas cotações. */
export function auditar(sim: SimuladorPesquisa, r: ResultadoSimulacao, p: Periodo, politicas: Politicas): Auditoria {
  const precos = sim.precosAte(p.fim);
  const cdi = sim.dados.cdi.filter(([d]) => d <= p.fim).map(([data, valor]) => ({ data, valor }));
  // Os acertos de desdobramento entram pela cotação de antes do evento, sem taxa: não são negócios
  const ind = conferirIndependente(r.operacoes, cdi, politicas.caixaPctCdi, precos, p.fim, politicas.custoOperacaoPct);
  const ajustes = new Set(r.operacoes.filter((o) => /ajuste de posição, valor igual/.test(o.motivo ?? '')).map((o) => `${o.data} `));
  const a = auditarSimulacao(r.operacoes, criarIndiceCdi(cdi, politicas.caixaPctCdi), precos, p.fim);
  return {
    problemas: ind.problemas.filter((x) => ![...ajustes].some((d) => x.startsWith(d))).slice(0, 10),
    diferencaFinal: Math.round(((ind.serie.at(-1)?.valor ?? 0) - r.impostoEstimado - (r.pontos.at(-1)?.valor ?? 0)) * 100) / 100,
    saltos: a.saltos.slice(0, 10).map(({ ticker, data, variacao }) => ({ ticker, data, variacao })),
    lacunas: a.lacunas.slice(0, 10),
  };
}

/** Situação depois do teste final reservado. */
export function avaliarTeste(teste: ResumoJanela, manter: ResumoJanela, c: Criterios, problemasDados: string[], auditoria: Auditoria, s: Sensibilidade): { situacao: Situacao; motivos: string[] } {
  if (problemasDados.length) return { situacao: 'INCONCLUSIVA', motivos: problemasDados };
  if (auditoria.problemas.length || Math.abs(auditoria.diferencaFinal) > Math.max(1, teste.patrimonioFinal * 1e-4)) {
    return { situacao: 'INCONCLUSIVA', motivos: ['A conta refeita sem o motor não bateu com a simulação.', ...auditoria.problemas] };
  }
  const falhas = descumpridos(teste, manter, c, 'Teste final');
  if (falhas.length) return { situacao: 'DESCARTADA', motivos: falhas };
  const motivos = ['Cumpriu os critérios do plano também no teste final reservado.'];
  if (s.acimaDeManter !== null && s.acimaDeManter < 0.5) motivos.push(`Atenção: só ${Math.round(s.acimaDeManter * 100)}% das variações de parâmetros próximas superam manter; o resultado pode depender do ajuste exato.`);
  if (teste.compras + teste.vendas === 0) motivos.push('Atenção: não houve operação no teste final; o resultado vem da posição mantida.');
  return { situacao: 'VALIDADA_HISTORICAMENTE', motivos };
}
