/**
 * Fatias do patrimônio de um cenário: cada estratégia pode ter a sua parte (em % do patrimônio ou num valor em R$),
 * com caixa e posições só dela. O cenário continua sendo um único livro (a soma de todas as partes); as fatias só
 * dizem de quem é cada pedaço.
 *
 *  - A parte "livre" (id 0) fica com tudo o que não é de nenhuma fatia: operações manuais, o clone da carteira real e
 *    as estratégias sem fatia (que continuam dividindo esse dinheiro entre si, como antes).
 *  - Uma fatia é paga no primeiro pregão em que a estratégia decide (`desde`): % do patrimônio total do cenário nesse
 *    dia, ou o valor fixo. O dinheiro sai do caixa da parte livre (se não houver caixa suficiente, a fatia fica menor).
 *  - Aportes e retiradas manuais depois disso são divididos: cada fatia em % recebe (ou paga) a sua %.
 *    Fatias em R$ não participam.
 *  - Proventos vão para as partes na proporção das cotas que cada uma tem do ativo.
 *  - Se uma parte não tiver caixa ou cotas para a operação (ex.: uma venda manual de algo que está numa fatia), o que
 *    faltar vem das outras partes, a livre primeiro.
 *
 * Sem fatias, tudo fica na parte livre: o comportamento é exatamente o de antes (todas dividem o mesmo caixa).
 */
import { diasUteis, IndiceCdi, Livro, OperacaoVirtual, ordenarOps, TabelaPrecos } from './laboratorio';
import { round2 } from './util';

export type TipoFatia = 'PCT' | 'VALOR';

export interface Fatia {
  /** id da estratégia no cenário (o mesmo das operações que ela faz). */
  id: number;
  /** Primeiro dia em que a estratégia decide: a fatia é paga nesse pregão. */
  desde: string;
  tipo: TipoFatia;
  /** % do patrimônio (PCT) ou R$ (VALOR). */
  valor: number;
}

/** Fatia definida por uma estratégia (como vem do banco ou da tela). */
export interface ConfigFatia {
  tipo: TipoFatia;
  valor: number;
}

export const LIVRE = 0;

const EPS = 1e-7;

/** Primeiro dia útil a partir de `d` (é quando o motor passa por ele). */
const primeiroDiaUtil = (d: string) => diasUteis(d, new Date(Date.parse(d) + 7 * 86_400_000).toISOString().slice(0, 10))[0] ?? d;

/** Valida um conjunto de fatias: % entre 0 e 100, soma das % até 100, valores positivos. Devolve o erro ou null. */
export function validarFatias(lista: (ConfigFatia | null | undefined)[]): string | null {
  let soma = 0;
  for (const f of lista) {
    if (!f) continue;
    if (f.tipo !== 'PCT' && f.tipo !== 'VALOR') return 'Tipo de fatia inválido.';
    if (!(f.valor > 0)) return 'A fatia precisa ser maior que zero.';
    if (f.tipo === 'PCT') {
      if (f.valor > 100) return 'A fatia não pode passar de 100%.';
      soma += f.valor;
    }
  }
  if (soma > 100.0001) return `As fatias em % somam ${soma.toFixed(2).replace('.', ',')}%: o máximo é 100%.`;
  return null;
}

export class CarteiraFatiada {
  /** O cenário inteiro (a soma das partes). */
  readonly global: Livro;
  /** Parte livre (0) e uma por fatia. */
  readonly partes = new Map<number, Livro>();
  /** Operações como cada parte as viu (inclui as transferências entre partes), para calcular a rentabilidade dela. */
  readonly ops = new Map<number, OperacaoVirtual[]>();
  /** Valor efetivamente pago a cada fatia (pode ser menor que o pedido, se faltou caixa livre). */
  readonly pagas = new Map<number, number>();
  readonly avisos: string[] = [];
  private readonly fatias: Fatia[];

  constructor(
    private readonly cdi: IndiceCdi,
    fatias: Fatia[],
    private readonly precos: TabelaPrecos | null,
  ) {
    this.global = new Livro(cdi);
    this.fatias = fatias.filter((f) => f.id !== LIVRE && f.valor > 0).map((f) => ({ ...f, desde: primeiroDiaUtil(f.desde) }));
    for (const id of [LIVRE, ...this.fatias.map((f) => f.id)]) {
      this.partes.set(id, new Livro(cdi));
      this.ops.set(id, []);
    }
  }

  get temFatias() {
    return this.fatias.length > 0;
  }

  /** De quem é a operação feita por esta estratégia (a fatia dela, ou a parte livre). */
  dono(estrategiaId: number | null | undefined): number {
    return estrategiaId && this.partes.has(estrategiaId) ? estrategiaId : LIVRE;
  }

  livroDe(estrategiaId: number | null | undefined): Livro {
    return this.partes.get(this.dono(estrategiaId))!;
  }

  /** Aplica uma operação no cenário e na parte dona. Erro só se for inválida para o cenário inteiro. */
  aplicar(op: OperacaoVirtual): string | null {
    this.pagarAte(op.data, false);
    const e = this.global.aplicar(op);
    if (e) return e;
    this.repartir(op);
    return null;
  }

  /** Avança o tempo até `d` e paga as fatias que começam até ele. */
  avancar(d: string) {
    this.pagarAte(d, true);
    this.global.avancar(d);
    for (const l of this.partes.values()) l.avancar(d);
  }

  /** Paga as fatias que começam antes de `d` (ou até `d`, inclusive: as operações do dia já entraram). */
  private pagarAte(d: string, inclusive: boolean) {
    for (const f of this.fatias) {
      if (this.pagas.has(f.id) || (inclusive ? f.desde > d : f.desde >= d)) continue;
      this.global.avancar(f.desde);
      for (const l of this.partes.values()) l.avancar(f.desde);
      const preco = (t: string) => this.precos?.em(t, f.desde) ?? null;
      const alvo = round2(f.tipo === 'PCT' ? (this.global.patrimonio(preco) * f.valor) / 100 : f.valor);
      const livre = this.partes.get(LIVRE)!;
      const valor = round2(Math.min(alvo, Math.floor(livre.caixa * 100 + EPS) / 100));
      if (valor > 0) this.transferir(LIVRE, f.id, valor, f.desde, 'Fatia da estratégia');
      this.pagas.set(f.id, valor);
      if (valor < alvo - 0.01) {
        this.avisos.push(
          `Fatia ${f.tipo === 'PCT' ? `de ${String(f.valor).replace('.', ',')}%` : ''} (R$ ${alvo.toFixed(2).replace('.', ',')}) maior que o caixa livre em ` +
            `${f.desde.split('-').reverse().join('/')}: recebeu R$ ${valor.toFixed(2).replace('.', ',')}.`,
        );
      }
    }
  }

  private registrar(id: number, op: OperacaoVirtual): string | null {
    const e = this.partes.get(id)!.aplicar(op);
    if (!e) this.ops.get(id)!.push(op);
    return e;
  }

  private transferir(de: number, para: number, valor: number, data: string, motivo: string) {
    const base = { data, ticker: null, quantidade: 0, preco: null, valor, taxas: 0, origem: 'MANUAL' as const, motivo };
    this.registrar(de, { ...base, tipo: 'RETIRADA' });
    this.registrar(para, { ...base, tipo: 'APORTE' });
  }

  /** As outras partes, na ordem em que cedem dinheiro ou cotas: a livre primeiro, depois as fatias. */
  private outras(id: number): number[] {
    return [LIVRE, ...this.fatias.map((f) => f.id)].filter((x) => x !== id);
  }

  /** Fatias em % já pagas (participam dos aportes e retiradas manuais). */
  private fatiasPct(): Fatia[] {
    return this.fatias.filter((f) => f.tipo === 'PCT' && this.pagas.has(f.id));
  }

  /** Garante `valor` de caixa na parte `id`, trazendo o que faltar das outras. */
  private cobrir(id: number, valor: number, data: string) {
    let falta = round2(valor - this.partes.get(id)!.caixa);
    for (const o of this.outras(id)) {
      if (falta <= 0.005) break;
      const tem = Math.floor(this.partes.get(o)!.caixa * 100 + EPS) / 100;
      const v = round2(Math.min(falta, tem));
      if (v > 0) {
        this.transferir(o, id, v, data, 'Cobre operação de outra parte');
        falta = round2(falta - v);
      }
    }
  }

  private repartir(op: OperacaoVirtual) {
    const dono = this.dono(op.estrategiaId);
    const manual = op.origem !== 'ESTRATEGIA' || dono === LIVRE;
    switch (op.tipo) {
      case 'APORTE':
      case 'RETIRADA': {
        if (dono !== LIVRE || op.origem === 'ESTRATEGIA' || !this.temFatias) {
          if (op.tipo === 'RETIRADA') this.cobrir(dono, op.valor, op.data);
          this.registrar(dono, op);
          return;
        }
        // Manual: cada fatia em % fica com a sua parte; o resto é da parte livre.
        const partes = this.fatiasPct().map((f) => ({ id: f.id, valor: round2((op.valor * f.valor) / 100) }));
        const resto = round2(op.valor - partes.reduce((s, p) => s + p.valor, 0));
        if (resto > 0) partes.unshift({ id: LIVRE, valor: resto });
        for (const p of partes) {
          if (!(p.valor > 0)) continue;
          if (op.tipo === 'RETIRADA') this.cobrir(p.id, p.valor, op.data);
          this.registrar(p.id, { ...op, valor: p.valor });
        }
        return;
      }
      case 'PROVENTO': {
        const t = op.ticker ?? '';
        const donos = [...this.partes.entries()].map(([id, l]) => ({ id, q: l.quantidade(t) })).filter((x) => x.q > EPS);
        const total = donos.reduce((s, x) => s + x.q, 0);
        if (!donos.length || !t) {
          this.registrar(manual ? LIVRE : dono, op);
          return;
        }
        let restante = op.valor;
        donos.forEach((x, i) => {
          const v = i === donos.length - 1 ? round2(restante) : round2((op.valor * x.q) / total);
          restante -= v;
          if (v > 0) this.registrar(x.id, { ...op, valor: v });
        });
        return;
      }
      case 'COMPRA': {
        this.cobrir(dono, op.valor + op.taxas, op.data);
        if (this.registrar(dono, op)) {
          // Arredondamento: força pela parte livre (o cenário inteiro tinha caixa).
          this.avisos.push(`${op.data} ${op.ticker}: compra sem caixa na parte da estratégia.`);
        }
        return;
      }
      case 'VENDA': {
        const t = op.ticker!;
        let falta = op.quantidade;
        for (const id of [dono, ...this.outras(dono)]) {
          if (falta <= EPS) break;
          const tem = this.partes.get(id)!.quantidade(t);
          const q = Math.min(falta, tem);
          if (!(q > EPS)) continue;
          const frac = q / op.quantidade;
          this.registrar(id, frac >= 1 - EPS ? op : { ...op, quantidade: q, valor: round2(op.valor * frac), taxas: round2(op.taxas * frac) });
          falta -= q;
        }
        return;
      }
    }
  }

  /** Patrimônio, caixa e números de uma parte. */
  resumo(id: number, preco: (t: string) => number | null) {
    const l = this.partes.get(id)!;
    const patrimonio = l.patrimonio(preco);
    return {
      patrimonio: round2(patrimonio),
      caixa: round2(l.caixa),
      investido: round2(patrimonio - l.caixa),
      recebido: round2(l.aportes - l.retiradas),
      resultado: round2(patrimonio - (l.aportes - l.retiradas)),
      lucroRealizado: round2(l.lucroRealizado),
      posicoes: [...l.posicoes.entries()].map(([ticker, p]) => ({ ticker, quantidade: p.quantidade })),
    };
  }
}

/** Reproduz o livro inteiro com as fatias (para mostrar cada parte). */
export function reproduzirFatiado(ops: OperacaoVirtual[], cdi: IndiceCdi, fatias: Fatia[], precos: TabelaPrecos | null, ate: string) {
  const c = new CarteiraFatiada(cdi, fatias, precos);
  for (const op of ordenarOps(ops)) c.aplicar(op);
  c.avancar(ate);
  return c;
}
