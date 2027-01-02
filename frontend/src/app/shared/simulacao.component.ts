import { Component, computed, input, output } from '@angular/core';
import { recurso } from '../core/atualizacao';
import { LAB, NOME_PERIODO, SimulacaoDetalhe, SimulacaoResumo, TipoEstrategia } from '../core/laboratorio';
import { FORMATOS, sinalClasse } from '../core/formatos';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { ResultadoBacktestComponent } from './resultado-backtest.component';
import { sinaisDoTeste } from './veredito-backtest';

/** Uma simulação salva numa linha: o que ela junta e os números que decidem. Tocar abre os detalhes ou, na escolha, marca. */
@Component({
  selector: 'app-linha-simulacao',
  imports: [...FORMATOS],
  template: `
    @let x = s();
    @let m = x.comEstrategias.metricas;
    <div class="linha" [class.marcada]="selecionada()" [class.fora]="bloqueada()">
      <button class="corpo" type="button" [disabled]="bloqueada()" [attr.aria-pressed]="selecionavel() ? selecionada() : null" (click)="selecionavel() ? escolher.emit() : detalhes.emit()">
        @if (selecionavel()) { <span class="marca" aria-hidden="true">{{ selecionada() ? '✓' : '' }}</span> }
        <span class="textos">
          <strong class="nome">{{ x.nome }}</strong><strong class="num" [class]="cls(m?.rentabilidade)">{{ m?.rentabilidade | pct: true }}</strong>
          <small class="regras">{{ regras() }}</small><small class="num">{{ periodo() }}</small>
          <span class="numeros">
            <span><b [class]="cls(ganho())">{{ pp(ganho()) }}</b> que não mexer</span>
            <span>CDI <b>{{ m?.cdiPeriodo | pct }}</b></span>
            <span>queda <b>{{ m?.drawdownMaximo | pct }}</b></span>
            <span [class.bom]="aFavor() === sinais().length">{{ aFavor() }} de {{ sinais().length }} a favor</span>
          </span>
          @if (x.desativadas.length) { <small class="alerta">Desativada: {{ x.desativadas.join(', ') }}. Reative em Estratégias para usar.</small> }
        </span>
      </button>
      @if (selecionavel()) { <button class="ver" type="button" (click)="detalhes.emit()" [attr.aria-label]="'Detalhes de ' + x.nome">Ver</button> }
    </div>
  `,
  styles: `
    :host { display:block; } :host + :host { border-top:1px solid var(--cor-borda); }
    .linha { display:flex; align-items:stretch; } .linha.marcada { background:var(--cor-recomendado-fundo); }
    .corpo { display:flex; flex:1; gap:10px; min-width:0; padding:12px 14px; border:0; background:none; color:inherit; font:inherit; text-align:left; cursor:pointer; font-variant-numeric:tabular-nums; }
    .corpo:focus-visible, .ver:focus-visible { outline:2px solid var(--cor-acao-forte); outline-offset:-2px; }
    .fora .textos > :not(.alerta) { opacity:.5; } .corpo:disabled { cursor:default; }
    .marca { display:grid; flex:none; place-items:center; width:22px; height:22px; border:1.5px solid var(--cor-borda-forte); border-radius:50%; color:var(--cor-sobre-acao); font-size:13px; font-weight:800; }
    .marcada .marca { border-color:var(--cor-acao); background:var(--cor-acao); }
    .textos { display:grid; flex:1; grid-template-columns:minmax(0,1fr) auto; gap:3px 10px; min-width:0; }
    .nome { font-size:15px; overflow-wrap:anywhere; } strong.num { font-size:16px; } .num { text-align:right; white-space:nowrap; }
    small { font-size:12px; color:var(--cor-texto-suave); } .regras { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .numeros { grid-column:1 / -1; display:flex; flex-wrap:wrap; gap:2px 12px; margin-top:2px; font-size:12px; color:var(--cor-texto-suave); } .numeros b { font-weight:600; color:var(--cor-texto); }
    .numeros b.pos, .bom { color:var(--cor-positivo-texto); } .numeros b.neg { color:var(--cor-negativo); }
    .alerta { grid-column:1 / -1; color:var(--cor-alerta); }
    .ver { flex:none; min-width:52px; border:0; border-left:1px solid var(--cor-borda); background:none; color:var(--cor-acao-forte); font:inherit; font-size:13px; font-weight:600; cursor:pointer; }
  `,
})
export class LinhaSimulacaoComponent {
  readonly s = input.required<SimulacaoResumo>();
  /** Na criação de cenário: tocar marca a simulação, e "Ver" abre os detalhes. */
  readonly selecionavel = input(false);
  readonly selecionada = input(false);
  readonly escolher = output<void>();
  readonly detalhes = output<void>();
  protected readonly cls = sinalClasse;
  protected readonly bloqueada = computed(() => this.selecionavel() && this.s().desativadas.length > 0);
  protected readonly sinais = computed(() => sinaisDoTeste(this.s()));
  protected readonly aFavor = computed(() => this.sinais().filter((x) => x.ok).length);
  protected readonly ganho = computed(() => (this.s().comEstrategias.metricas?.rentabilidade ?? 0) - (this.s().semEstrategias.metricas?.rentabilidade ?? 0));
  protected readonly regras = computed(() => this.s().estrategias.map((e) => e.nome).join(' + '));
  protected readonly periodo = computed(() => {
    const { config, inicio, fim } = this.s();
    const d = (x: string | null) => (x ?? '').split('-').reverse().join('/').replace(/\/20(\d\d)$/, '/$1');
    return config.periodo && config.periodo !== 'data' ? `${NOME_PERIODO[config.periodo]} até ${d(fim)}` : `desde ${d(inicio)}`;
  });
  protected pp(v: number) { return `${Math.abs(v * 100).toFixed(1).replace('.', ',')} p.p. ${v >= 0 ? 'a mais' : 'a menos'}`; }
}

/** Os detalhes de uma simulação salva: o mesmo resultado que apareceu no Simulador. Os botões de baixo vêm de quem abre. */
@Component({
  selector: 'app-folha-simulacao',
  imports: [FolhaComponent, EstadoComponent, ResultadoBacktestComponent, ...FORMATOS],
  template: `
    <app-folha [telaCheia]="true" [titulo]="res.value()?.nome ?? 'Simulação'" (fechar)="fechar.emit()">
      <app-estado [carregando]="res.isLoading() && !res.value()" [erro]="res.error()" />
      @if (res.value(); as v) {
        <p class="pequeno suave" style="margin: 0 0 10px">Teste de {{ v.resultado.inicio | dataBr }} a {{ v.resultado.fim | dataBr }}, como foi salvo.</p>
        <app-resultado-backtest [r]="v.resultado" [contexto]="contexto()" />
      }
      <div rodape class="acoes"><ng-content /></div>
    </app-folha>
  `,
})
export class FolhaSimulacaoComponent {
  readonly id = input.required<number>();
  readonly fechar = output<void>();
  protected readonly res = recurso<SimulacaoDetalhe>(() => `${LAB}/simulacoes/${this.id()}`);
  private readonly tipos = recurso<TipoEstrategia[]>(() => `${LAB}/estrategias/tipos`);
  protected readonly contexto = computed(() => ({ titulo: this.res.value()?.nome, config: this.res.value()?.config ?? null, cenario: null, tipos: this.tipos.value() ?? [] }));
}
