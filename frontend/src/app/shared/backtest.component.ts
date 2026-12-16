import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import { Estrategia, LAB, LaboratorioService, ResultadoBacktest } from '../core/laboratorio';
import { FORMATOS, hojeISO } from './formatos';
import { ResultadoBacktestComponent } from './resultado-backtest.component';

type Partida = 'CENARIO' | 'REAL' | 'CAPITAL';

/**
 * Backtest de simulação: como as estratégias escolhidas teriam se comportado desde uma data, comparando com
 * "sem estratégias" (só manter o ponto de partida) e com o CDI. Nada é gravado.
 */
@Component({
  selector: 'app-backtest',
  imports: [ResultadoBacktestComponent, ...FORMATOS],
  template: `
    <section class="card" id="backtest">
      <h2>Backtest (simulação)</h2>
      <p class="pequeno suave">Veja como as estratégias teriam se comportado a partir de uma data. <strong>Nada é gravado no cenário.</strong>
        Mesmo motor dos cenários: decide com o fechamento do dia e executa no pregão seguinte.</p>

      <div class="form-linha">
        <div class="campo"><label>Desde</label>
          <div class="chips">
            @for (j of janelas; track j.meses) { <button class="chip" type="button" [class.ativo]="inicio() === dataDe(j.meses)" (click)="inicio.set(dataDe(j.meses))">{{ j.rotulo }}</button> }
          </div>
        </div>
        <div class="campo"><label for="bt-inicio">Data de início</label><input id="bt-inicio" type="date" [max]="hoje" [value]="inicio()" #di (change)="inicio.set(di.value)" /></div>
        <div class="campo"><label for="bt-partida">Começar com</label>
          <select id="bt-partida" #pa (change)="partida.set($any(pa.value))">
            @if (cenarioId()) { <option value="CENARIO" [selected]="partida() === 'CENARIO'">As posições atuais deste cenário</option> }
            <option value="REAL" [selected]="partida() === 'REAL'">A carteira real naquela data</option>
            <option value="CAPITAL" [selected]="partida() === 'CAPITAL'">Capital fictício</option>
          </select>
        </div>
        @if (partida() === 'CAPITAL') {
          <div class="campo"><label for="bt-cap">Capital (R$)</label><input id="bt-cap" type="number" min="0" step="1000" style="width: 140px" [value]="capital()" #cp (input)="capital.set(+cp.value)" /></div>
        }
      </div>
      <div class="campo" style="margin-top: 10px">
        <label>Estratégias a testar</label>
        <div class="chips">
          @for (s of estrategias.value() ?? []; track s.id) {
            @if (s.atual; as v) { <button class="chip" type="button" [class.ativo]="selecionadas().includes(v.id)" (click)="alternar(v.id)">{{ s.nome }}</button> }
          } @empty { <span class="pequeno suave">Crie uma estratégia primeiro.</span> }
        </div>
      </div>
      <div class="acoes" style="margin-top: 12px">
        <button class="btn btn-primario" type="button" (click)="simular()" [disabled]="rodando() || !selecionaveis().length || !inicio()">{{ rodando() ? 'Simulando…' : 'Simular' }}</button>
        <span class="pequeno suave">Os fechamentos do período são conferidos na brapi (plano gratuito: ~3 meses) e o CDI no Banco Central.</span>
      </div>
      @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 10px">{{ e }}</div> }

      <app-resultado-backtest [r]="r()" />
    </section>
  `,
})
export class BacktestComponent {
  /** Cenário de onde vêm as posições de partida (opcional). */
  readonly cenarioId = input<number | null>(null);
  /** Versões pré-selecionadas (ex.: as estratégias ativas do cenário). */
  readonly versoesIniciais = input<number[]>([]);

  private readonly lab = inject(LaboratorioService);
  protected readonly estrategias = recurso<Estrategia[]>(() => `${LAB}/estrategias`);
  protected readonly hoje = hojeISO();
  protected readonly janelas = [{ meses: 1, rotulo: '1 mês' }, { meses: 3, rotulo: '3 meses' }, { meses: 6, rotulo: '6 meses' }, { meses: 12, rotulo: '12 meses' }];

  protected readonly inicio = signal(this.dataDe(3));
  protected readonly partida = signal<Partida>('REAL');
  protected readonly capital = signal(100000);
  protected readonly selecionadas = signal<number[]>([]);
  protected readonly rodando = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly r = signal<ResultadoBacktest | null>(null);

  /** Versões atuais de cada estratégia (as que aparecem para escolher). */
  private readonly idsAtuais = computed(() => new Set((this.estrategias.value() ?? []).map((e) => e.atual?.id).filter((x): x is number => !!x)));

  constructor() {
    // Acompanha as estratégias ativas do cenário (ex.: depois de editar parâmetros, a versão nova entra no lugar)
    effect(() => {
      const ini = this.versoesIniciais();
      untracked(() => this.selecionadas.set([...ini]));
    });
    effect(() => {
      if (this.cenarioId()) untracked(() => this.partida.set('CENARIO'));
    });
  }

  protected readonly selecionaveis = computed(() => this.selecionadas().filter((v) => this.idsAtuais().has(v)));

  protected dataDe(meses: number): string {
    const d = new Date(`${hojeISO()}T12:00:00`);
    d.setMonth(d.getMonth() - meses);
    return d.toISOString().slice(0, 10);
  }

  protected alternar(v: number) {
    this.selecionadas.update((l) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]));
  }

  protected async simular() {
    this.erro.set(null);
    this.rodando.set(true);
    try {
      this.r.set(
        await this.lab.backtest({
          inicio: this.inicio(), versaoIds: this.selecionadas().filter((v) => this.idsAtuais().has(v)), partida: this.partida(),
          cenarioId: this.partida() === 'CENARIO' ? this.cenarioId() ?? undefined : undefined,
          capital: this.partida() === 'CAPITAL' ? this.capital() : undefined,
        }),
      );
    } catch (e) {
      this.erro.set(msgErro(e));
    } finally {
      this.rodando.set(false);
    }
  }

}
