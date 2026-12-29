/** Uma pesquisa em execução: simula, conta, grava experimentos e aplica o protocolo. O modelo só pede; quem decide é aqui. */
import type { RowDataPacket } from 'mysql2/promise';
import { setImmediate as ceder } from 'node:timers/promises';
import { pool } from '../../db/pool';
import { assinaturaCandidato, Candidato, impressao, NomeJanela, validarCandidato, VERSAO_MOTOR } from '../../domain/agente/contratos';
import { LimiteAtingido, OPERACAO } from '../../domain/agente/politicas';
import { aquecimentoDe, Periodo, ResultadoSimulacao, SimuladorPesquisa } from '../../domain/agente/simulacao';
import { auditar, avaliarSelecao, avaliarTeste, descumpridos, resumir, ResumoJanela, sensibilidade, walkForward } from '../../domain/agente/validacao';
import { comAtivos, definicao, gerarCombinacoes } from '../../domain/estrategias';
import { ativas, buscarCarteira } from '../laboratorio.service';
import { Cancelada } from './ferramentas';
import { Experimento, listarExperimentos, mapearExperimento, Pesquisa, ResultadosExperimento } from './pesquisas';

const erro = (msg: string) => Object.assign(new Error(msg), { status: 400 });
/** Simulações do teste final por candidato, fora as da sensibilidade. */
const MINIMO_TESTE = 5;
type Regra = Candidato['estrategias'][number];
export interface PontoBusca { estrategias: Regra[]; rentabilidade: number; drawdownMaximo: number; operacoes: number; descumpre: string[] }

export class ExecucaoPesquisa {
  private simulacoesPendentes = 0;
  private base: number;
  private inicio = Date.now();

  constructor(readonly p: Pesquisa, readonly sim: SimuladorPesquisa, readonly hash: string, private sinal: AbortSignal) {
    this.base = p.segundos;
  }

  /* ---------- Limites ---------- */

  segundos = () => this.base + Math.round((Date.now() - this.inicio) / 1000);
  /** Guardadas para o teste final: a exploração não pode gastar tudo. */
  private reserva = () => (this.p.fase === 'CONGELADA' ? 0 : Math.min(60, Math.max(MINIMO_TESTE, Math.floor(this.p.plano.limites.simulacoes * 0.25))));
  restantes = () => Math.max(0, this.p.plano.limites.simulacoes - this.reserva() - this.p.simulacoes);

  orcamento() {
    const l = this.p.plano.limites;
    return {
      chamadasRestantes: Math.max(0, l.chamadas - this.p.chamadas), simulacoesRestantes: this.restantes(), experimentosMaximo: l.experimentos,
      custoRestanteUsd: Math.max(0, l.custoUsd - this.p.custoUsd), minutosRestantes: Math.max(0, Math.floor(l.minutos - this.segundos() / 60)),
    };
  }

  conferir() {
    if (this.sinal.aborted) throw new Cancelada();
    if (this.segundos() > this.p.plano.limites.minutos * 60) throw new LimiteAtingido(`A pesquisa usou os ${this.p.plano.limites.minutos} minutos do plano.`);
  }

  private exigirSimulacoes(n: number) {
    if (n > this.restantes()) throw erro(`São ${n} simulações e restam ${this.restantes()}. Reduza os pontos ou siga para a seleção.`);
  }

  async gravarContadores() {
    this.simulacoesPendentes = 0;
    await pool.query('UPDATE agente_pesquisas SET simulacoes = ?, chamadas = ?, custo_usd = ?, usos_validacao = ?, segundos = ? WHERE id = ?', [this.p.simulacoes, this.p.chamadas, this.p.custoUsd, this.p.usosValidacao, this.segundos(), this.p.id]);
  }

  async etapa(texto: string) {
    this.p.etapa = texto;
    await pool.query('UPDATE agente_pesquisas SET etapa = ? WHERE id = ? AND cancelar = 0', [texto.slice(0, 200), this.p.id]);
  }

  /** Uma simulação. Devolve a vez ao servidor antes de cada uma, para as telas continuarem respondendo. */
  rodar = async (c: Pick<Candidato, 'estrategias'> | null, j: Periodo, o?: { custoOperacaoPct?: number }): Promise<ResultadoSimulacao> => {
    await ceder();
    this.conferir();
    this.p.simulacoes++;
    if (++this.simulacoesPendentes >= 25) await this.gravarContadores();
    return this.sim.simular(c, j, o);
  };

  private async resumo(c: Pick<Candidato, 'estrategias'> | null, nome: NomeJanela): Promise<ResumoJanela> {
    return resumir(await this.rodar(c, this.p.plano.janelas[nome]), this.p.plano.janelas[nome]);
  }

  /* ---------- Referências ---------- */

  private async gravarReferencias() {
    await pool.query('UPDATE agente_pesquisas SET referencias = ? WHERE id = ?', [JSON.stringify(this.p.referencias), this.p.id]);
  }

  /** Manter a partida e, vindo de um cenário, as estratégias que ele usa hoje. O teste fica de fora. */
  async calcularReferencias() {
    if (this.p.referencias) return;
    const manter = { TREINO: await this.resumo(null, 'TREINO'), VALIDACAO: await this.resumo(null, 'VALIDACAO') };
    this.p.referencias = { manter };
    const vigente = await this.vigente();
    if (vigente) this.p.referencias.vigente = { nome: vigente.nome, regras: vigente.estrategias, janelas: { TREINO: await this.resumo(vigente, 'TREINO'), VALIDACAO: await this.resumo(vigente, 'VALIDACAO') } };
    await this.gravarReferencias();
  }

  private async vigente(): Promise<{ nome: string; estrategias: Regra[] } | null> {
    const k = this.p.plano.partida;
    if (k.tipo !== 'CENARIO') return null;
    const cv = await buscarCarteira(k.cenarioId);
    const l = ativas(cv).filter((e) => e.tipo !== 'APORTES');
    const semDados = l.flatMap((e) => definicao(e.tipo).tickers(e.parametros)).filter((t) => !(t in this.sim.dados.precos));
    return l.length && !semDados.length ? { nome: cv.nome, estrategias: l.map((e) => ({ tipo: e.tipo, parametros: e.parametros as Record<string, unknown>, fatia: e.fatia })) } : null;
  }

  /* ---------- Experimentos ---------- */

  async experimento(numero: number): Promise<Experimento> {
    const [[r]] = await pool.query<RowDataPacket[]>('SELECT * FROM agente_experimentos WHERE pesquisa_id = ? AND numero = ?', [this.p.id, numero]);
    if (!r) throw erro(`O experimento ${numero} não existe nesta pesquisa.`);
    return mapearExperimento(r);
  }

  private async gravar(e: Experimento) {
    await pool.query('UPDATE agente_experimentos SET situacao = ?, resultados = ?, motivos = ? WHERE id = ?', [e.situacao, JSON.stringify(e.resultados), JSON.stringify(e.motivos), e.id]);
  }

  /** Acha o experimento igual (mesmas regras, dados e políticas) ou cria. A validação só vale para quem já passou no treino. */
  private async abrir(c: Candidato, janela: NomeJanela): Promise<Experimento> {
    const assinatura = assinaturaCandidato(c, this.p.plano, this.hash);
    const existentes = await listarExperimentos(this.p.id);
    const igual = existentes.find((e) => e.assinatura === assinatura);
    if (janela === 'VALIDACAO' && !igual?.resultados.janelas.TREINO) throw erro('Teste primeiro no TREINO.');
    if (igual) return igual;
    this.exigirSimulacoes(1);
    if (existentes.length >= this.p.plano.limites.experimentos) throw erro(`O plano permite ${this.p.plano.limites.experimentos} experimentos e todos já foram usados. Siga para a seleção.`);
    const vazio: ResultadosExperimento = { janelas: {}, problemas: [], trouxeDinheiro: false, avisos: [] };
    const numero = (existentes.at(-1)?.numero ?? 0) + 1;
    await pool.query('INSERT INTO agente_experimentos (pesquisa_id, numero, assinatura, nome, hipotese, candidato, resultados, motivos, versao_motor) VALUES (?,?,?,?,?,?,?,?,?)', [
      this.p.id, numero, assinatura, c.nome, c.hipotese, JSON.stringify(c), JSON.stringify(vazio), '[]', VERSAO_MOTOR,
    ]);
    return this.experimento(numero);
  }

  private problemas(c: Candidato, nome: NomeJanela): string[] {
    return this.sim.qualidade(this.sim.tickersDe(c), this.p.plano.janelas[nome], aquecimentoDe(c)).problemas;
  }

  async backtest(bruto: unknown, janela: 'TREINO' | 'VALIDACAO') {
    const c = validarCandidato(bruto, this.p.plano);
    const e = await this.abrir(c, janela);
    if (e.resultados.janelas[janela]) return { ...this.envelope(e), aviso: 'Já testado: resultado guardado.' };
    this.exigirSimulacoes(1);
    if (janela === 'VALIDACAO') this.p.usosValidacao++;
    const j = this.p.plano.janelas[janela];
    const r = await this.rodar(e.candidato, j);
    e.resultados.janelas[janela] = resumir(r, j);
    e.resultados.trouxeDinheiro ||= r.trouxeDinheiro;
    e.resultados.problemas = [...new Set([...e.resultados.problemas, ...this.problemas(e.candidato, janela)])];
    e.resultados.avisos = [...new Set([...e.resultados.avisos, ...r.avisos])].slice(0, 20);
    Object.assign(e, avaliarSelecao(e.resultados.janelas, this.p.referencias!.manter as never, this.p.plano.criterios, e.resultados.problemas, e.resultados.trouxeDinheiro));
    await this.gravar(e);
    await this.gravarContadores();
    return this.envelope(e);
  }

  /** O que volta ao modelo sobre um experimento. */
  envelope(e: Experimento) {
    return {
      status: 'ok', pesquisa: this.p.id, experimento: e.numero, nome: e.candidato.nome, situacao: e.situacao, motivos: e.motivos, assinatura: e.assinatura.slice(0, 12), dados: this.hash.slice(0, 12),
      metricas: e.resultados.janelas, referencias: this.referenciasVisiveis(), avisos: e.resultados.avisos.slice(0, 6),
      ...(e.resultados.walkForward ? { walkForward: e.resultados.walkForward } : {}), ...(e.resultados.sensibilidade ? { sensibilidade: e.resultados.sensibilidade } : {}),
      orcamento: this.orcamento(),
    };
  }

  private referenciasVisiveis() {
    const curto = (j: Partial<Record<NomeJanela, ResumoJanela>>) => Object.fromEntries(Object.entries(j).map(([k, r]) => [k, { rentabilidade: r!.rentabilidade, cdi: r!.cdi, drawdownMaximo: r!.drawdownMaximo }]));
    const f = this.p.referencias!;
    return { manter: curto(f.manter), ...(f.vigente ? { estrategiaAtualDoCenario: curto(f.vigente.janelas) } : {}) };
  }

  /* ---------- Buscas no treino ---------- */

  private async buscar(tipo: 'PARAMETROS' | 'COMBINACAO', pedido: unknown, pontos: Regra[][]) {
    const assinatura = impressao({ tipo, pedido, dados: this.hash, motor: VERSAO_MOTOR });
    const [[ja]] = await pool.query<RowDataPacket[]>('SELECT id, resultados FROM agente_buscas WHERE pesquisa_id = ? AND assinatura = ?', [this.p.id, assinatura]);
    let lista: PontoBusca[];
    let id: number;
    if (ja) {
      id = ja.id;
      lista = typeof ja.resultados === 'string' ? JSON.parse(ja.resultados) : ja.resultados;
    } else {
      if (!pontos.length) throw erro('Nenhuma combinação válida para testar.');
      if (pontos.length > OPERACAO.pontosPorBusca) throw erro(`São ${pontos.length} pontos e o máximo por busca é ${OPERACAO.pontosPorBusca}.`);
      this.exigirSimulacoes(pontos.length);
      const j = this.p.plano.janelas.TREINO;
      const manter = this.p.referencias!.manter.TREINO!;
      lista = [];
      for (const estrategias of pontos) {
        const r = await this.rodar({ estrategias }, j);
        const x = resumir(r, j);
        lista.push({
          estrategias, rentabilidade: x.rentabilidade, drawdownMaximo: x.drawdownMaximo, operacoes: x.compras + x.vendas,
          descumpre: r.trouxeDinheiro ? ['trouxe dinheiro novo'] : descumpridos(x, manter, this.p.plano.criterios, 'Treino'),
        });
      }
      // Quem cumpre os critérios vem antes; depois o retorno líquido e, no empate, menos operações
      lista.sort((a, b) => Number(a.descumpre.length > 0) - Number(b.descumpre.length > 0) || b.rentabilidade - a.rentabilidade || a.operacoes - b.operacoes);
      const [ins] = await pool.query<import('mysql2').ResultSetHeader>('INSERT INTO agente_buscas (pesquisa_id, tipo, assinatura, pedido, resultados, simulacoes) VALUES (?,?,?,?,?,?)', [this.p.id, tipo, assinatura, JSON.stringify(pedido), JSON.stringify(lista), lista.length]);
      id = ins.insertId;
      await this.gravarContadores();
    }
    const rets = lista.map((x) => x.rentabilidade).sort((a, b) => a - b);
    return {
      status: 'ok', busca: id, janela: 'TREINO', pontosTestados: lista.length, cumpremCriterios: lista.filter((x) => !x.descumpre.length).length,
      medianaDoRetorno: rets[Math.floor(rets.length / 2)], manter: this.p.referencias!.manter.TREINO!.rentabilidade, cdi: this.p.referencias!.manter.TREINO!.cdi, melhores: lista.slice(0, 5),
      aviso: 'Melhor ponto do treino não é evidência. Registre a hipótese com executar_backtest (TREINO) e depois use VALIDACAO.', orcamento: this.orcamento(),
    };
  }

  async otimizar(d: { regras: { tipo: string; parametros?: Record<string, unknown> }[]; ativos: string[]; pontosPorRegra: number }) {
    const ativos = d.ativos.length ? d.ativos : this.p.plano.universo;
    const pontos = d.regras.flatMap((r) => {
      const def = definicao(r.tipo);
      const base = r.parametros ?? comAtivos(def, def.padrao as Record<string, unknown>, ativos);
      if (!base) throw erro(`${r.tipo}: não aceita a lista de ativos. Informe os parâmetros completos.`);
      const [regra] = this.validar([{ tipo: r.tipo, parametros: base, fatia: null }]);
      return gerarCombinacoes(def, regra.parametros, d.pontosPorRegra).map((k) => this.validar([{ ...regra, parametros: k.parametros }]));
    });
    return this.buscar('PARAMETROS', d, pontos);
  }

  async combinar(d: { regras: Regra[]; tamanhoMaximo: number }) {
    const regras = this.validar(d.regras.map((r) => ({ ...r, fatia: null }))).map((r, i) => ({ ...r, fatia: d.regras[i].fatia }));
    const pontos: Regra[][] = [];
    for (let m = 1; m < 2 ** regras.length; m++) {
      const s = regras.filter((_, i) => m & (1 << i));
      if (s.length < 2 || s.length > d.tamanhoMaximo) continue;
      try {
        pontos.push(this.validar(s));
      } catch {
        // fatias que juntas passam de 100% não formam uma carteira
      }
    }
    return this.buscar('COMBINACAO', d, pontos);
  }

  private validar = (estrategias: Regra[]): Regra[] => validarCandidato({ nome: 'busca', hipotese: 'ponto de uma busca no treino', estrategias }, this.p.plano).estrategias;

  /* ---------- Estabilidade e conferência ---------- */

  async walkForward(numero: number) {
    const e = await this.experimento(numero);
    if (e.resultados.walkForward) return this.envelope(e);
    if (!e.resultados.janelas.VALIDACAO) throw erro('Leve o experimento à VALIDACAO antes do walk-forward.');
    const pontos = Math.min(12, Math.floor((this.restantes() / 3 - 4) / e.candidato.estrategias.length));
    if (pontos < 3) throw erro('Restam poucas simulações para o walk-forward.');
    e.resultados.walkForward = await walkForward(e.candidato, this.p.plano.janelas, this.rodar, pontos);
    await this.gravar(e);
    await this.gravarContadores();
    return this.envelope(e);
  }

  private async auditarJanela(e: Experimento, nome: NomeJanela, r?: ResultadoSimulacao) {
    const j = this.p.plano.janelas[nome];
    const a = auditar(this.sim, r ?? (await this.rodar(e.candidato, j)), j, this.p.plano.politicas);
    (e.resultados.auditoria ??= {})[nome] = a;
    return a;
  }

  async auditar(numero: number) {
    const e = await this.experimento(numero);
    const nomes = (['TREINO', 'VALIDACAO'] as const).filter((n) => e.resultados.janelas[n] && !e.resultados.auditoria?.[n]);
    this.exigirSimulacoes(nomes.length);
    for (const n of nomes) await this.auditarJanela(e, n);
    await this.gravar(e);
    await this.gravarContadores();
    return { status: 'ok', experimento: numero, auditoria: e.resultados.auditoria ?? {}, explicacao: 'problemas vazio = a conta refeita sem o motor confere; saltos e lacunas são das cotações' };
  }

  async comparar(numeros: number[]) {
    const l = await Promise.all(numeros.map((n) => this.experimento(n)));
    return {
      base: 'mesmos dados, partida, janelas, custos e regra de IR estimado; CDI é bruto', referencias: this.referenciasVisiveis(),
      experimentos: l.map((e) => ({ numero: e.numero, nome: e.candidato.nome, situacao: e.situacao, regras: e.candidato.estrategias.length, metricas: e.resultados.janelas })),
    };
  }

  /* ---------- Teste final ---------- */

  async congelar(numeros: number[], justificativa: string) {
    const unicos = [...new Set(numeros)];
    const l = await Promise.all(unicos.map((n) => this.experimento(n)));
    const fora = l.filter((e) => e.situacao !== 'CANDIDATA');
    if (fora.length) throw erro(`Só experimentos na situação CANDIDATA podem ser congelados. Fora: ${fora.map((e) => `${e.numero} (${e.situacao})`).join(', ')}.`);
    const livres = this.p.plano.limites.simulacoes - this.p.simulacoes;
    if (livres < unicos.length * MINIMO_TESTE) throw erro(`Restam ${livres} simulações: o teste final aceita no máximo ${Math.floor(livres / MINIMO_TESTE)} experimento(s).`);
    this.p.selecao = { experimentos: unicos, justificativa };
    this.p.fase = 'CONGELADA';
    await pool.query("UPDATE agente_pesquisas SET fase = 'CONGELADA', selecao = ?, teste_aberto_em = NOW() WHERE id = ? AND fase = 'EXPLORACAO'", [JSON.stringify(this.p.selecao), this.p.id]);
    await this.testeFinal();
    return { status: 'ok', selecao: unicos, resultados: await Promise.all(unicos.map(async (n) => this.envelope(await this.experimento(n)))) };
  }

  /** Mede os congelados na janela reservada. Se o servidor cair no meio, continua com os que faltam. */
  async testeFinal() {
    if (this.p.fase !== 'CONGELADA' || !this.p.selecao) return;
    const { plano } = this.p;
    const f = this.p.referencias!;
    if (!f.manter.TESTE) {
      f.manter.TESTE = await this.resumo(null, 'TESTE');
      if (f.vigente) f.vigente.janelas.TESTE = await this.resumo({ estrategias: f.vigente.regras }, 'TESTE');
      await this.gravarReferencias();
    }
    const faltam = (await listarExperimentos(this.p.id)).filter((e) => this.p.selecao!.experimentos.includes(e.numero) && !e.resultados.janelas.TESTE);
    for (const [i, e] of faltam.entries()) {
      await this.etapa(`Teste final do experimento ${e.numero}`);
      const j = plano.janelas.TESTE;
      const r = await this.rodar(e.candidato, j);
      const problemas = [...new Set([...e.resultados.problemas, ...this.problemas(e.candidato, 'TESTE')])];
      const auditoria = await this.auditarJanela(e, 'TESTE', r);
      const livres = Math.floor((plano.limites.simulacoes - this.p.simulacoes) / (faltam.length - i)) - 3;
      const s = await sensibilidade(e.candidato, { inicio: plano.janelas.TREINO.inicio, fim: plano.janelas.VALIDACAO.fim }, plano.politicas, this.rodar, Math.max(0, Math.min(16, livres)));
      e.resultados = { ...e.resultados, problemas, sensibilidade: s, avisos: [...new Set([...e.resultados.avisos, ...r.avisos])].slice(0, 20), janelas: { ...e.resultados.janelas, TESTE: resumir(r, j) } };
      Object.assign(e, r.trouxeDinheiro ? { situacao: 'DESCARTADA', motivos: ['As regras trouxeram dinheiro novo no teste final.'] } : avaliarTeste(e.resultados.janelas.TESTE!, f.manter.TESTE, plano.criterios, problemas, auditoria, s));
      await this.gravar(e);
    }
    await this.gravarContadores();
  }
}
