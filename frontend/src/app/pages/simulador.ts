import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { recurso } from '../core/atualizacao';
import { CenarioResumo, DetalheCenario, LAB, SimulacaoResumo, situacaoDoCenario } from '../core/laboratorio';
import { TelaService } from '../core/tela.service';
import { BacktestComponent } from '../shared/backtest.component';
import { EstadoComponent } from '../ui/estado.component';

/** A bancada do Simulador: livre, a partir de uma simulação salva (`?de=`) ou otimizando um cenário (`?cenario=`). */
@Component({
  selector: 'app-simulador',
  imports: [BacktestComponent, EstadoComponent],
  template: `
    <header class="page-header so-desktop"><div><h1>{{ titulo() }}</h1></div></header>
    @if (cenarioId() !== null && !cenario.value()) { <app-estado [carregando]="cenario.isLoading()" [erro]="cenario.error()" /> }
    @if (pronto()) {
      <div class="backtest-page">
        <app-backtest [cenarioId]="cenarioId()" [doCenario]="ativas()" [situacao]="situacao()" [inicial]="salva()?.config ?? null" [simulacao]="salva()" [abrirBusca]="!!busca()"
          (rascunhoChange)="rascunho.set($event)" (salvou)="aoSalvar()" />
      </div>
    }
  `,
})
export class SimuladorPage {
  /** Parâmetros do endereço (?cenario=, ?de=, ?busca=1). */
  readonly cenario_ = input<string>(undefined, { alias: 'cenario' });
  readonly de = input<string>();
  readonly busca = input<string>();
  private readonly router = inject(Router);
  private readonly simulacoes = recurso<SimulacaoResumo[]>(() => (this.de() ? `${LAB}/simulacoes` : undefined));
  private readonly cenarios = recurso<CenarioResumo[]>(() => (this.de() ? `${LAB}/carteiras` : undefined));
  protected readonly salva = computed(() => this.simulacoes.value()?.find((s) => s.id === Number(this.de())) ?? null);
  /** O cenário pedido ou, numa simulação salva que partiu de um, aquele cenário (se ainda existir). */
  protected readonly cenarioId = computed<number | null>(() => {
    const pedido = Number(this.cenario_());
    if (pedido) return pedido;
    const c = this.salva()?.config;
    return c?.partida === 'CENARIO' && this.cenarios.value()?.some((x) => x.id === c.cenarioId) ? c.cenarioId! : null;
  });
  protected readonly cenario = recurso<DetalheCenario>(() => (this.cenarioId() === null ? undefined : `${LAB}/carteiras/${this.cenarioId()}`));
  protected readonly ativas = computed(() => (this.cenario.value()?.estrategias ?? []).filter((e) => e.ativa));
  protected readonly situacao = computed(() => situacaoDoCenario(this.cenario.value()));
  protected readonly pronto = computed(() => (!this.de() || (!!this.simulacoes.value() && !!this.cenarios.value())) && (this.cenarioId() === null || !!this.cenario.value()));
  protected readonly rascunho = signal(false);
  protected readonly titulo = computed(() => {
    const c = this.cenario.value()?.carteira.nome;
    return this.salva()?.nome ?? (c ? `Otimizar ${c}` : 'Nova simulação');
  });

  constructor() {
    inject(TelaService).usar({
      titulo: () => this.titulo(),
      voltar: () => (this.cenario_() ? { rotulo: 'Voltar ao cenário', fn: () => this.router.navigate(['/laboratorio', this.cenario_()]) } : { rotulo: 'Voltar ao Simulador', fn: () => this.router.navigate(['/laboratorio/simulador']) }),
    });
  }
  /** Salvou otimizando um cenário: continua nele. No Simulador livre, volta para a lista, onde ela aparece. */
  protected aoSalvar() {
    if (!this.cenario_()) void this.router.navigate(['/laboratorio/simulador']);
  }
}
