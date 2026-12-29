/**
 * Registro das ferramentas do agente. O modelo só enxerga as do escopo dele; os argumentos passam pelo Zod e a pessoa,
 * a pesquisa e as permissões vêm do servidor. Nenhuma ferramenta altera carteira, cenário, estratégia ou ordem.
 */
import { z } from 'zod';
import { data, ticker, VERSAO_MOTOR } from '../../domain/agente/contratos';
import { coberturaDe, estatisticasDosAtivos } from '../../domain/agente/estatistica';
import { LimiteAtingido, OPERACAO } from '../../domain/agente/politicas';
import { definicao, ESTRATEGIAS, papelEstrategia } from '../../domain/estrategias';
import { TabelaPrecos } from '../../domain/laboratorio';
import { hojeISO } from '../../domain/util';
import { calcularTudo } from '../carteira.service';
import * as lab from '../laboratorio.service';
import { listarHistoricoCotacoes } from '../repositorio';
import { registrarEvento } from './consumo';
import type { ExecucaoPesquisa } from './execucao';
import { buscarPesquisa, descreverRegras, listarExperimentos, listarPesquisas } from './pesquisas';
import type { Chamada, FerramentaModelo } from './provedores/contrato';

export interface ContextoFerramenta {
  usuarioId: number;
  lerCarteira: boolean;
  conversaId?: number;
  /** Presente quando quem chama é uma pesquisa. */
  pesquisa?: ExecucaoPesquisa;
}
export interface Ferramenta {
  nome: string;
  descricao: string;
  entrada: z.ZodType;
  escopos: ('CHAT' | 'PESQUISA')[];
  /** Só faz sentido enquanto a seleção não foi congelada. */
  soExploracao?: boolean;
  executar(entrada: never, ctx: ContextoFerramenta): Promise<unknown>;
}

const negar = (msg: string) => Object.assign(new Error(msg), { status: 403 });
/** Interrompe a pesquisa no ponto seguro. */
export class Cancelada extends Error {}

export const ferramenta = <S extends z.ZodType>(f: Omit<Ferramenta, 'entrada' | 'executar'> & { entrada: S; executar(e: z.output<S>, ctx: ContextoFerramenta): Promise<unknown> }): Ferramenta => f as unknown as Ferramenta;
const AMBOS: Ferramenta['escopos'] = ['CHAT', 'PESQUISA'];
const paginado = { pagina: z.number().int().min(1).max(1000).default(1), porPagina: z.number().int().min(1).max(50).default(20) };
const paginar = <T>(l: T[], p: { pagina: number; porPagina: number }) => ({ total: l.length, pagina: p.pagina, itens: l.slice((p.pagina - 1) * p.porPagina, p.pagina * p.porPagina) });

const LEITURA: Ferramenta[] = [
  ferramenta({
    nome: 'consultar_capacidades', escopos: AMBOS, entrada: z.strictObject({}),
    descricao: 'Ferramentas liberadas, limites e o que o agente não pode fazer.',
    async executar(_e, ctx) {
      return {
        ferramentas: ferramentasDe(ctx).map((f) => ({ nome: f.nome, descricao: f.descricao })), podeLerCarteira: ctx.lerCarteira, versaoMotor: VERSAO_MOTOR,
        naoFaz: ['enviar ordens à corretora', 'promover cenários', 'decidir ordens', 'alterar ou excluir estratégias, cenários ou operações', 'acessar a internet ou o banco de dados'],
        criarCenario: 'só pela aprovação da pessoa, na tela da proposta', ...(ctx.pesquisa ? { orcamento: ctx.pesquisa.orcamento() } : {}),
      };
    },
  }),
  ferramenta({
    nome: 'consultar_catalogo', escopos: AMBOS,
    entrada: z.strictObject({ tipos: z.array(z.string()).max(6).default([]).describe('tipos para ver em detalhe (parâmetros, padrão, evidência); vazio lista todos em resumo'), papel: z.enum(['COMPRA', 'VENDA', 'COMPRA_E_VENDA', 'GESTAO', 'APORTE']).optional() }),
    descricao: 'Tipos de estratégia do catálogo da Nureal: o que fazem, papel, parâmetros válidos e o que os estudos dizem.',
    async executar(e) {
      if (!e.tipos.length) {
        return ESTRATEGIAS.filter((d) => !e.papel || papelEstrategia(d.tipo) === e.papel).map((d) => ({ tipo: d.tipo, nome: d.nome, papel: papelEstrategia(d.tipo), descricao: d.descricao, evidencia: d.evidencia?.nivel ?? null }));
      }
      return e.tipos.map((t) => {
        const d = definicao(t);
        return {
          tipo: d.tipo, nome: d.nome, papel: papelEstrategia(d.tipo), descricao: d.descricao, evidencia: d.evidencia ?? null, padrao: d.padrao, aquecimentoPregoes: d.aquecimento?.(d.padrao) ?? 0,
          parametros: d.campos.map((c) => ({ chave: c.chave, rotulo: c.rotulo, tipo: c.tipo, unidade: c.sufixo, ajuda: c.ajuda, efeito: c.efeito, opcoes: c.opcoes, sugestoes: c.sugestoes, minimo: c.minimo ?? c.acimaDe, maximo: c.maximo, variaNaBusca: c.otimizar !== false && !!c.sugestoes?.length })),
          comoFunciona: d.explicar(d.padrao).regras, cuidados: d.explicar(d.padrao).atencao,
        };
      });
    },
  }),
  ferramenta({
    nome: 'listar_estrategias', escopos: AMBOS, entrada: z.strictObject({ tipo: z.string().optional(), ...paginado }),
    descricao: 'Estratégias salvas pela pessoa, com os parâmetros globais e os cenários que as usam.',
    async executar(e) {
      const l = (await lab.listarEstrategias()).filter((x) => !e.tipo || x.tipo === e.tipo);
      return paginar(l.map((x) => ({ id: x.id, codigo: x.codigo, nome: x.nome, tipo: x.tipo, ativa: x.ativa, parametros: x.atual?.parametros ?? null, cenarios: x.cenarios.map((c) => ({ id: c.id, nome: c.nome, ativa: c.ativa })) })), e);
    },
  }),
  ferramenta({
    nome: 'listar_cenarios', escopos: AMBOS, entrada: z.strictObject({ incluirArquivados: z.boolean().default(false), ...paginado }),
    descricao: 'Cenários do Laboratório: estado, estratégias e, na conversa, o desempenho do acompanhamento.',
    async executar(e, ctx) {
      if (ctx.pesquisa) return paginar((await lab.listarCarteiras(e.incluirArquivados)).map((c) => ({ id: c.id, nome: c.nome, promovido: c.promovido, inicio: c.dataInicio, estrategias: lab.ativas(c).map((x) => x.tipo) })), e);
      const l = (await lab.resumoCarteiras()).filter((c) => e.incluirArquivados || !c.arquivada);
      return paginar(l.map((c) => ({
        id: c.id, nome: c.nome, promovido: c.promovido, arquivado: c.arquivada, inicio: c.dataInicio, patrimonio: c.patrimonio, caixa: c.caixa, operacoes: c.operacoes, ordensPendentes: c.pendentes,
        estrategias: c.estrategias.filter((x) => x.ativa).map((x) => ({ nome: x.nome, tipo: x.tipo })), metricas: c.metricas, situacao: c.monitoramento.situacao,
      })), e);
    },
  }),
  ferramenta({
    nome: 'consultar_cenario', escopos: AMBOS, entrada: z.strictObject({ cenarioId: z.number().int().positive() }),
    descricao: 'Um cenário: configuração, estratégias com os parâmetros locais e fatias. Na conversa, também posições e desempenho.',
    async executar(e, ctx) {
      const c = await lab.buscarCarteira(e.cenarioId);
      const config = {
        id: c.id, nome: c.nome, promovido: c.promovido, arquivado: c.arquivada, inicio: c.dataInicio, custoOperacaoPct: c.custoOperacaoPct, caixaPctCdi: c.caixaPctCdi, carenciaVendaDias: c.carenciaVendaDias,
        valorMinimoOperacao: c.valorMinimoOperacao, cotaResidual: c.cotaResidual,
        estrategias: c.estrategias.map((x) => ({ codigo: lab.codigoEstrategia(x.estrategiaId), nome: x.nome, tipo: x.tipo, ativa: x.ativa, desde: x.desde, fatia: x.fatia, parametros: x.parametros })),
      };
      if (ctx.pesquisa) return config;
      const d = await lab.detalheCarteira(e.cenarioId);
      return {
        ...config, resumo: d.resumo, metricas: d.metricas, avisos: d.avisos,
        posicoes: d.posicoes.map((p) => ({ ticker: p.ticker, quantidade: p.quantidade, precoMedio: p.precoMedio, cotacao: p.cotacao, dataCotacao: p.dataCotacao, valor: p.valor, peso: p.peso })),
        ordensDecididas: d.estrategias.flatMap((x) => x.pendentes),
      };
    },
  }),
  ferramenta({
    nome: 'consultar_operacoes', escopos: ['CHAT'],
    entrada: z.strictObject({ cenarioId: z.number().int().positive(), de: data.optional(), ate: data.optional(), ticker: ticker.optional(), tipo: z.enum(['COMPRA', 'VENDA', 'APORTE', 'RETIRADA', 'PROVENTO']).optional(), ...paginado }),
    descricao: 'Operações virtuais de um cenário, da mais recente para a mais antiga. Não são operações na corretora.',
    async executar(e) {
      const c = await lab.buscarCarteira(e.cenarioId);
      const nomes = new Map(c.estrategias.map((x) => [x.id, x.nome]));
      const l = (await lab.listarOps(e.cenarioId)).filter((o) => (!e.de || o.data >= e.de) && (!e.ate || o.data <= e.ate) && (!e.ticker || o.ticker === e.ticker) && (!e.tipo || o.tipo === e.tipo)).reverse();
      return { natureza: 'operações virtuais do cenário', ...paginar(l.map((o) => ({ data: o.data, tipo: o.tipo, ticker: o.ticker, quantidade: o.quantidade, preco: o.preco, valor: o.valor, motivo: o.motivo, estrategia: o.estrategiaId ? nomes.get(o.estrategiaId) ?? null : null })), e) };
    },
  }),
  ferramenta({
    nome: 'consultar_carteira', escopos: AMBOS, entrada: z.strictObject({ ticker: ticker.optional() }),
    descricao: 'Posições atuais da carteira real (só leitura). Na pesquisa, só ativos e quantidades.',
    async executar(e, ctx) {
      if (!ctx.lerCarteira) throw negar('A pessoa não liberou a leitura da carteira real. Ela pode liberar em Ajustes.');
      const { carteira } = await calcularTudo();
      const l = carteira.posicoes.filter((p) => p.quantidade > 0 && (!e.ticker || p.ticker === e.ticker));
      if (ctx.pesquisa) return { posicoes: l.map((p) => ({ ticker: p.ticker, tipo: p.tipo, quantidade: p.quantidade })) };
      const total = l.reduce((s, p) => s + p.valorMercado, 0);
      return {
        em: hojeISO(), origem: 'extratos importados da B3 e cotações da Nureal', totalListado: total,
        posicoes: l.map((p) => ({ ticker: p.ticker, tipo: p.tipo, quantidade: p.quantidade, precoMedio: p.precoMedio, custo: p.custo, valorMercado: p.valorMercado, peso: total > 0 ? p.valorMercado / total : null })),
      };
    },
  }),
  ferramenta({
    nome: 'verificar_dados', escopos: AMBOS, entrada: z.strictObject({ ativos: z.array(ticker).min(1).max(12), inicio: data, fim: data.optional() }),
    descricao: 'Qualidade das cotações guardadas: primeira e última data, cobertura dos pregões e maior lacuna. Não busca nem inventa cotação.',
    async executar(e, ctx) {
      const { precos, ultimo } = await fonteDePrecos(ctx, e.ativos);
      const fim = e.fim && e.fim < ultimo ? e.fim : ultimo;
      if (e.inicio > fim) throw Object.assign(new Error('O início é depois do fim.'), { status: 400 });
      return { inicio: e.inicio, fim, ativos: e.ativos.map((t) => coberturaDe(precos, t, e.inicio, fim)) };
    },
  }),
  ferramenta({
    nome: 'analisar_estatisticas', escopos: AMBOS, entrada: z.strictObject({ ativos: z.array(ticker).min(1).max(12), inicio: data, fim: data.optional() }),
    descricao: 'Retorno, volatilidade anual, queda máxima, melhor e pior dia e correlação dos retornos diários. Na pesquisa, só até o fim da VALIDACAO.',
    async executar(e, ctx) {
      const { precos, ultimo } = await fonteDePrecos(ctx, e.ativos);
      const fim = e.fim && e.fim < ultimo ? e.fim : ultimo;
      if (e.inicio >= fim) throw Object.assign(new Error(`O início precisa ser antes de ${fim}.`), { status: 400 });
      return { ...estatisticasDosAtivos(precos, e.ativos, e.inicio, fim), ...(ctx.pesquisa && e.fim && e.fim > fim ? { aviso: `A janela TESTE é reservada: a conta vai só até ${fim}.` } : {}) };
    },
  }),
  ferramenta({
    nome: 'listar_pesquisas', escopos: ['CHAT'], entrada: z.strictObject({ ...paginado }),
    descricao: 'Pesquisas do agente feitas pela pessoa, com o estado de cada uma.',
    async executar(e, ctx) {
      return listarPesquisas(ctx.usuarioId, e);
    },
  }),
  ferramenta({
    nome: 'consultar_pesquisa', escopos: ['CHAT'], entrada: z.strictObject({ pesquisaId: z.number().int().positive(), experimento: z.number().int().positive().optional().describe('número do experimento, para ver as regras completas') }),
    descricao: 'Uma pesquisa: plano, referências, experimentos com métricas por janela, situação e relatório.',
    async executar(e, ctx) {
      const p = await buscarPesquisa(e.pesquisaId, ctx.usuarioId);
      const exps = await listarExperimentos(p.id);
      if (e.experimento) {
        const x = exps.find((y) => y.numero === e.experimento);
        if (!x) throw Object.assign(new Error('Experimento não encontrado nesta pesquisa.'), { status: 404 });
        return { pesquisa: p.id, numero: x.numero, nome: x.candidato.nome, hipotese: x.candidato.hipotese, situacao: x.situacao, motivos: x.motivos, regras: descreverRegras(x.candidato).map(({ campos: _c, ...r }) => r), resultados: x.resultados, referencias: p.referencias };
      }
      return {
        id: p.id, nome: p.nome, objetivo: p.objetivo, estado: p.estado, plano: p.plano, avisos: p.avisos, erro: p.erro, referencias: p.referencias, usosDaValidacao: p.usosValidacao, relatorio: p.relatorio,
        experimentos: exps.slice(-40).map((x) => ({ numero: x.numero, nome: x.candidato.nome, situacao: x.situacao, rentabilidade: Object.fromEntries(Object.entries(x.resultados.janelas).map(([k, j]) => [k, j!.rentabilidade])), motivos: x.motivos.slice(0, 2) })),
      };
    },
  }),
];

/** Na pesquisa, os dados congelados e só até o fim da validação; na conversa, o que está no banco. */
async function fonteDePrecos(ctx: ContextoFerramenta, ativos: string[]) {
  if (ctx.pesquisa) {
    const x = ctx.pesquisa;
    const fora = ativos.filter((t) => !(t in x.sim.dados.precos));
    if (fora.length) throw Object.assign(new Error(`Ativos fora dos dados da pesquisa: ${fora.join(', ')}.`), { status: 400 });
    const ultimo = x.p.plano.janelas.VALIDACAO.fim;
    return { precos: x.sim.precosAte(ultimo), ultimo };
  }
  return { precos: new TabelaPrecos(await listarHistoricoCotacoes(ativos)), ultimo: lab.ultimoPregaoFechado() };
}

const REGISTRO = new Map<string, Ferramenta>(LEITURA.map((f) => [f.nome, f]));
export const registrarFerramentas = (l: Ferramenta[]) => l.forEach((f) => REGISTRO.set(f.nome, f));

export function ferramentasDe(ctx: ContextoFerramenta): Ferramenta[] {
  const escopo = ctx.pesquisa ? 'PESQUISA' : 'CHAT';
  return [...REGISTRO.values()].filter((f) => f.escopos.includes(escopo));
}

/** Zod → JSON Schema, sem as chaves que alguns provedores recusam. */
function limpar(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(limpar);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).filter(([k]) => k !== '$schema' && k !== 'propertyNames').map(([k, x]) => [k, limpar(x)]));
}
export const paraModelo = (l: Ferramenta[]): FerramentaModelo[] => l.map((f) => ({ nome: f.nome, descricao: f.descricao, esquema: limpar(z.toJSONSchema(f.entrada, { io: 'input' })) as Record<string, unknown> }));

/** Números com 6 algarismos significativos: economiza tokens sem mudar a leitura. */
const enxuto = (_k: string, v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(6)) : v);

/** Executa uma chamada do modelo. Erros de argumento e de permissão voltam para ele em texto, sem detalhes internos. */
export async function executarFerramenta(c: Chamada, ctx: ContextoFerramenta): Promise<{ id: string; nome: string; conteudo: string; erro: boolean }> {
  const t0 = performance.now();
  const f = ferramentasDe(ctx).find((x) => x.nome === c.nome);
  let conteudo: string;
  let situacao: 'OK' | 'ERRO' | 'NEGADA' = 'OK';
  try {
    if (!f) throw negar(`Ferramenta ${String(c.nome).slice(0, 60)} não existe ou não é permitida aqui.`);
    if (f.soExploracao && ctx.pesquisa?.p.fase === 'CONGELADA') throw negar('A seleção já foi congelada e o teste final aberto: não há novos testes nesta pesquisa.');
    const r = await f.executar((await f.entrada.parseAsync(c.argumentos ?? {})) as never, ctx);
    conteudo = JSON.stringify(r, enxuto);
    if (conteudo.length > OPERACAO.caracteresResultado) conteudo = JSON.stringify({ aviso: 'Resultado cortado por tamanho. Peça menos itens ou use filtros.', parcial: conteudo.slice(0, OPERACAO.caracteresResultado) });
  } catch (e) {
    if (e instanceof Cancelada || e instanceof LimiteAtingido) throw e;
    const status = (e as { status?: number }).status;
    situacao = status === 403 ? 'NEGADA' : 'ERRO';
    if (e instanceof z.ZodError) conteudo = `Argumentos inválidos: ${e.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'entrada'}: ${i.message}`).join('; ')}`;
    else if (status && status < 500) conteudo = (e as Error).message;
    else {
      console.error(`Agente: falha na ferramenta ${c.nome}:`, e);
      conteudo = 'A ferramenta falhou por um problema interno. Siga sem esse dado e diga que ele faltou.';
    }
  }
  await registrarEvento({ usuarioId: ctx.usuarioId, pesquisaId: ctx.pesquisa?.p.id, conversaId: ctx.conversaId, tipo: 'FERRAMENTA', nome: String(c.nome), situacao, resumo: situacao === 'OK' ? null : conteudo, duracaoMs: performance.now() - t0 });
  return { id: c.id, nome: c.nome, conteudo, erro: situacao !== 'OK' };
}
