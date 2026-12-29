import { HttpClient } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { API } from './api.service';
import { AtualizacaoService } from './atualizacao';
import { fmtBRL } from './formatos';
import { TelaService } from './tela.service';

export type Decisao = 'ACATADA' | 'IGNORADA';

export interface SinalEstrategia {
  cenarioId: number;
  estrategiaId: number;
  cenario: string;
  estrategia: string;
  tipo: 'COMPRA' | 'VENDA' | 'APORTE';
  ticker: string | null;
  quantidade: number;
  valor: number | null;
  motivo: string;
  /** Última cotação disponível, usada apenas como referência indicativa. */
  precoReferencia?: number | null;
  valorEstimado?: number | null;
  quantidadeAtual?: number;
  precoMedioAtual?: number | null;
  valorPosicaoAtual?: number;
  percentualPosicao?: number | null;
  percentualCarteira?: number | null;
  taxasEstimadas?: number;
  estimativaVenda?: { custo: number; lucro: number; ir: number; lucroLiquido: number; liquido: number; rentabilidade: number | null; rentabilidadeLiquida: number | null; aliquota: number };
  /** O que a pessoa registrou sobre a ordem no pregão em que ela vale. */
  decisao?: Decisao | null;
}
/** Ordem gerada que não entra na fila da carteira real. */
export interface SinalForaDaFila extends SinalEstrategia {
  previa: boolean;
  causa: 'sem_cotacao' | 'posicao_insuficiente' | 'abaixo_do_minimo' | 'cota_residual' | 'desempate';
  preferida?: string;
}
export interface SituacaoCenarioOrdens {
  id: number;
  nome: string;
  enviaOrdens: boolean;
  estrategias: number;
  processadoAte: string | null;
  dataInicio: string;
  situacao: 'em_dia' | 'aguardando' | 'atrasado';
  ordensGeradas: number;
}
export interface Sinais {
  pregaoAberto: boolean;
  /** 'YYYY-MM-DD HH:MM:SS' (horário de Brasília) da cotação mais antiga usada na prévia. */
  cotacoesDe: string | null;
  /** Decididas no último fechamento: valem para o próximo pregão. */
  confirmados: SinalEstrategia[];
  /** O que as estratégias decidiriam se o pregão fechasse agora. */
  previa: SinalEstrategia[];
  /** Há pelo menos um cenário promovido (que manda ordens para a carteira real). Ausente em servidores antigos. */
  temCenarioPromovido?: boolean;
  sinaisBloqueados?: number;
  foraDaFila?: SinalForaDaFila[];
  /** Todo cenário com estratégia ativa: se rodou e se envia ordens. */
  cenarios?: SituacaoCenarioOrdens[];
  /** Pregão em que as confirmadas valem. */
  pregao?: string;
  ultimoPregao?: string;
}

const CHAVE_VISTOS = 'sinais-vistos';
const CHAVE_FAIXA_FECHADA = 'sinais-faixa-fechada';
const assinatura = (s: Sinais) =>
  JSON.stringify([s.confirmados, s.previa].map((l) => l.map((x) => [x.cenarioId, x.estrategia, x.tipo, x.ticker, x.quantidade, x.valor]).sort()));

export const descreverSinal = (s: SinalEstrategia) =>
  s.tipo === 'APORTE' ? `Aporte de ${fmtBRL(s.valor)}` : `${s.tipo === 'COMPRA' ? 'Comprar' : 'Vender'} ${s.quantidade.toLocaleString('pt-BR')} ${s.ticker}`;

/**
 * Ordens das estratégias dos cenários, conferidas a cada 30 min com o app aberto e sempre que as telas recarregam
 * (cotações novas, operação gravada…). Quando muda alguma coisa, avisa uma vez e mostra a faixa até a pessoa dar "Ciente".
 */
@Injectable({ providedIn: 'root' })
export class SinaisService {
  private readonly http = inject(HttpClient);
  private readonly tela = inject(TelaService);
  readonly dados = signal<Sinais | null>(null);
  /** Quando a última conferência chegou (ms). */
  readonly conferidoEm = signal<number | null>(null);
  private readonly vistos = signal(localStorage.getItem(CHAVE_VISTOS) ?? '');
  private readonly faixaFechada = signal(localStorage.getItem(CHAVE_FAIXA_FECHADA) ?? '');
  private ultimaConferencia = 0;
  private avisado = '';

  /** Há ordens ou prévia que a pessoa ainda não viu. */
  readonly pendentes = computed(() => {
    const d = this.dados();
    return !!d && (d.confirmados.length > 0 || d.previa.length > 0) && assinatura(d) !== this.vistos();
  });

  /** Fechar a faixa não marca as ordens como vistas. Novos sinais voltam a aparecer. */
  readonly mostrarFaixa = computed(() => {
    const d = this.dados();
    return !!d && this.pendentes() && assinatura(d) !== this.faixaFechada();
  });

  fecharFaixa() {
    const d = this.dados();
    if (!d) return;
    const a = assinatura(d);
    localStorage.setItem(CHAVE_FAIXA_FECHADA, a);
    this.faixaFechada.set(a);
  }

  /** Selo do Laboratório: ordens confirmadas que esperam a decisão da pessoa (a prévia não conta). */
  readonly semDecisao = computed(() => (this.dados()?.confirmados ?? []).filter((s) => !s.decisao).length);

  /** Reflete na hora a decisão já gravada, sem refazer a conferência inteira. */
  marcarDecisao(s: SinalEstrategia, decisao: Decisao | null) {
    this.dados.update((d) => d && { ...d, confirmados: d.confirmados.map((x) =>
      x.cenarioId === s.cenarioId && x.estrategiaId === s.estrategiaId && x.tipo === s.tipo && x.ticker === s.ticker && x.quantidade === s.quantidade ? { ...x, decisao } : x) });
  }

  constructor() {
    const dados = inject(AtualizacaoService);
    setTimeout(() => this.conferir(10_000), 3000);
    setInterval(() => document.visibilityState === 'visible' && this.conferir(), 30 * 60_000);
    effect(() => {
      if (dados.versao() > 0) untracked(() => this.conferir(60_000));
    });
  }

  conferir(intervaloMinimoMs = 0) {
    if (Date.now() - this.ultimaConferencia < intervaloMinimoMs) return;
    this.ultimaConferencia = Date.now();
    this.http.get<Sinais>(`${API}/laboratorio/sinais`).subscribe({
      next: (s) => {
        this.dados.set(s);
        this.conferidoEm.set(Date.now());
        const a = assinatura(s);
        // Na própria fila de ordens o aviso é redundante
        if (!this.pendentes() || a === this.avisado || location.pathname.endsWith('/ordens')) return;
        this.avisado = a;
        const partes = [
          s.confirmados.length ? `${s.confirmados.length} ordem(ns) para o próximo pregão` : '',
          s.previa.length ? `${s.previa.length} sinal(is) na prévia de hoje` : '',
        ].filter(Boolean);
        this.tela.avisar(`Estratégias: ${partes.join(' e ')}.`, 'aviso-alerta');
      },
      error: () => undefined, // sem cenários ou servidor fora: tenta de novo na próxima conferência
    });
  }

  ciente() {
    const d = this.dados();
    if (!d) return;
    const a = assinatura(d);
    localStorage.setItem(CHAVE_VISTOS, a);
    this.vistos.set(a);
  }
}
