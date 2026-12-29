/** Ferramentas que só existem dentro de uma pesquisa. Trabalham em memória, sobre os dados congelados. */
import { z } from 'zod';
import { FATIA } from '../../domain/backtest';
import { CANDIDATO, ticker } from '../../domain/agente/contratos';
import type { ContextoFerramenta } from './ferramentas';
import { ferramenta, registrarFerramentas } from './ferramentas';
import { proporCenario } from './propostas';

const x = (ctx: ContextoFerramenta) => ctx.pesquisa!;
const numero = z.number().int().positive().describe('número do experimento');
const parametros = z.record(z.string(), z.unknown());

registrarFerramentas([
  ferramenta({
    nome: 'executar_backtest', escopos: ['PESQUISA'], soExploracao: true, entrada: z.strictObject({ candidato: CANDIDATO, janela: z.enum(['TREINO', 'VALIDACAO']) }),
    descricao: 'Simula um candidato numa janela e registra o experimento, com a hipótese. VALIDACAO exige TREINO feito e cada uso fica contado.',
    async executar(e, ctx) {
      await x(ctx).etapa(`${e.janela === 'TREINO' ? 'Treino' : 'Validação'}: ${e.candidato.nome}`);
      return x(ctx).backtest(e.candidato, e.janela);
    },
  }),
  ferramenta({
    nome: 'iniciar_otimizacao', escopos: ['PESQUISA'], soExploracao: true,
    entrada: z.strictObject({
      regras: z.array(z.strictObject({ tipo: z.string(), parametros: parametros.optional().describe('ponto de partida completo; sem ele, o padrão do catálogo') })).min(1).max(5),
      ativos: z.array(ticker).max(12).default([]).describe('parte do universo; vazio = todo o universo'), pontosPorRegra: z.number().int().min(3).max(60).default(20),
    }),
    descricao: 'Varia os parâmetros de cada regra sozinha, só no TREINO. Guarda todos os pontos e devolve os 5 melhores entre os que cumprem os critérios.',
    async executar(e, ctx) {
      await x(ctx).etapa('Busca de parâmetros no treino');
      return x(ctx).otimizar(e);
    },
  }),
  ferramenta({
    nome: 'iniciar_combinacao', escopos: ['PESQUISA'], soExploracao: true,
    entrada: z.strictObject({ regras: z.array(z.strictObject({ tipo: z.string(), parametros, fatia: FATIA.nullable().default(null) })).min(2).max(6), tamanhoMaximo: z.number().int().min(2).max(4).default(3) }),
    descricao: 'Testa no TREINO as combinações de 2 ou mais das regras dadas, na ordem de prioridade informada.',
    async executar(e, ctx) {
      await x(ctx).etapa('Combinação de regras no treino');
      return x(ctx).combinar(e);
    },
  }),
  ferramenta({
    nome: 'validar_walk_forward', escopos: ['PESQUISA'], soExploracao: true, entrada: z.strictObject({ experimento: numero }),
    descricao: 'Três dobras cronológicas dentro de treino e validação: reescolhe os parâmetros só com o passado e mede no trecho seguinte. Mostra se a regra se sustenta no tempo.',
    async executar(e, ctx) {
      await x(ctx).etapa(`Walk-forward do experimento ${e.experimento}`);
      return x(ctx).walkForward(e.experimento);
    },
  }),
  ferramenta({
    nome: 'comparar_candidatos', escopos: ['PESQUISA'], entrada: z.strictObject({ experimentos: z.array(numero).min(2).max(8) }),
    descricao: 'Coloca lado a lado as métricas de experimentos desta pesquisa e as referências.',
    executar: (e, ctx) => x(ctx).comparar(e.experimentos),
  }),
  ferramenta({
    nome: 'auditar_experimento', escopos: ['PESQUISA'], soExploracao: true, entrada: z.strictObject({ experimento: numero }),
    descricao: 'Refaz a conta do experimento sem o motor e procura saltos e lacunas nas cotações.',
    executar: (e, ctx) => x(ctx).auditar(e.experimento),
  }),
  ferramenta({
    nome: 'consultar_resultado', escopos: ['PESQUISA'], entrada: z.strictObject({ experimento: numero }),
    descricao: 'Resultado guardado de um experimento, com as regras completas.',
    async executar(e, ctx) {
      const r = await x(ctx).experimento(e.experimento);
      return { ...x(ctx).envelope(r), candidato: r.candidato };
    },
  }),
  ferramenta({
    nome: 'congelar_selecao', escopos: ['PESQUISA'], soExploracao: true, entrada: z.strictObject({ experimentos: z.array(numero).min(1).max(3), justificativa: z.string().trim().min(20).max(1500) }),
    descricao: 'Fecha a escolha e abre o TESTE final, uma única vez. Aceita só experimentos CANDIDATA. Depois disso não há novos testes.',
    executar: (e, ctx) => x(ctx).congelar(e.experimentos, e.justificativa),
  }),
  ferramenta({
    nome: 'propor_cenario', escopos: ['PESQUISA'], entrada: z.strictObject({ experimento: numero, justificativa: z.string().trim().min(20).max(1500).describe('por que vale acompanhar e quais os riscos') }),
    descricao: 'Prepara a proposta de um cenário experimental para a pessoa aprovar. Só para experimentos VALIDADA_HISTORICAMENTE. Não cria o cenário.',
    async executar(e, ctx) {
      const p = await proporCenario(x(ctx).p, await x(ctx).experimento(e.experimento), e.justificativa);
      return { status: 'ok', proposta: p.id, situacao: 'PENDENTE', aviso: 'O cenário só existe se a pessoa aprovar na tela.' };
    },
  }),
]);
