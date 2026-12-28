import { Component, computed, input, signal } from '@angular/core';
import { recurso } from '../core/atualizacao';
import { LAB, Rentabilidade } from '../core/laboratorio';
import { EstadoComponent } from '../ui/estado.component';
import { Opcao } from '../core/periodo';
import { FORMATOS, sinalClasse } from '../core/formatos';
import { SegmentosComponent } from '../ui/segmentos.component';

const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

/** Rentabilidade por período (mês atual, mês anterior, 3/6/12 meses, no ano, início), mês a mês e por ativo. */
@Component({
  selector: 'app-rentabilidade',
  imports: [EstadoComponent, SegmentosComponent, ...FORMATOS],
  styles: `
    .mm td, .mm th { padding: 6px 7px; }
    .mm .cdi td { color: var(--cor-texto-suave); font-size: 12px; border-bottom-width: 2px; }
    .grupo td { background: var(--cor-grupo-fundo); font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--cor-texto-suave); font-weight: 600; }
  `,
  template: `
    <app-estado [carregando]="res.isLoading() && !resposta()" [erro]="res.error()" />
    @if (resposta(); as r) {
      <section class="card">
        <h2>Rentabilidade por período @if (res.isLoading()) { <span class="pequeno suave">atualizando…</span> }</h2>
        <div class="tres-colunas so-movel-grade">
          <span class="cab">Período</span><span class="cab">{{ rotuloSerie() }}</span><span class="cab">CDI</span>
          @for (j of r.janelas; track j.id) {
            <span>{{ j.rotulo }}@if (j.parcial) { <span class="aprox">*</span> }</span><strong [class]="cls(j.rentabilidade)">{{ j.rentabilidade === null ? '—' : (j.rentabilidade | pct: true) }}</strong><span class="suave">{{ j.cdi === null ? '—' : (j.cdi | pct) }}</span>
          }
        </div>
        <div class="tabela-wrap so-desktop"><table class="tabela-grade">
          <thead><tr><th></th>@for (j of r.janelas; track j.id) { <th class="num">{{ j.rotulo }}</th> }</tr></thead>
          <tbody>
            <tr>
              <td><strong>{{ r.nome }}</strong></td>
              @for (j of r.janelas; track j.id) {
                <td class="num" [class]="cls(j.rentabilidade)"><strong>{{ j.rentabilidade === null ? '—' : (j.rentabilidade | pct: true) }}</strong>@if (j.parcial) { <span class="aprox" [title]="'Desde ' + (r.inicio | dataBr) + ' (início da série)'">*</span> }</td>
              }
            </tr>
            <tr>
              <td class="suave">CDI</td>
              @for (j of r.janelas; track j.id) { <td class="num suave">{{ j.cdi === null ? '—' : (j.cdi | pct) }}</td> }
            </tr>
            <tr>
              <td class="suave">% do CDI</td>
              @for (j of r.janelas; track j.id) { <td class="num suave">{{ pctCdi(j.rentabilidade, j.cdi) }}</td> }
            </tr>
            @if (r.ativos.length) {
              <tr class="grupo"><td [attr.colspan]="r.janelas.length + 1">Variação da cotação por ativo</td></tr>
              @for (a of r.ativos; track a.ticker) {
                <tr>
                  <td>{{ a.ticker }}@if (a.nome) { <div class="pequeno suave nome">{{ a.nome }}</div> }</td>
                  @for (v of a.variacoes; track $index) { <td class="num" [class]="cls(v)">{{ v === null ? '—' : (v | pct: true) }}</td> }
                </tr>
              }
            }
          </tbody>
        </table></div>
        <details class="nota pequeno suave"><summary>Como ler</summary>
          Só preço (por cotas): aportes, retiradas e proventos não contam. Cada período vai do fechamento anterior ao início até hoje
          (o mês anterior, até o último dia dele). <span class="aprox">*</span> = a série começou depois do início do período.
          @if (r.historicoDesde && r.inicio && r.historicoDesde > r.inicio) {
            Cotações históricas dos ativos atuais só desde {{ r.historicoDesde | dataBr }}: antes disso o valor usa o último preço negociado, então meses mais antigos são aproximados.
          }
          @if (r.semHistorico.length) { Sem histórico de cotação: {{ r.semHistorico.join(', ') }}. }
          @for (a of r.avisos; track $index) { {{ a }} }
        </details>
      </section>

      @if (r.ativos.length) {
        <section class="card so-movel">
          <h2>Cotação dos ativos</h2>
          <app-segmentos [opcoes]="janelasCurtas" [(valor)]="janelaAtivos" />
          <ul class="lista">
            @for (a of ativosNaJanela(); track a.ticker) {
              <li><div class="item" style="min-height: 46px"><span class="t">{{ a.ticker }}</span><span class="v" [class]="cls(a.variacao)">{{ a.variacao === null ? '—' : (a.variacao | pct: true) }}</span></div></li>
            }
          </ul>
        </section>
      }

      @if (r.mensal.length) {
        <section class="card">
          <h2>Mês a mês</h2>
          @for (a of anosRecentes(); track a.ano) {
            <div class="so-movel">
              <div class="linha-dupla"><strong>{{ a.ano }}</strong><span><strong [class]="cls(a.noAno)">{{ a.noAno | pct: true }}</strong><span class="pequeno suave" style="margin-left: 8px">CDI {{ a.cdiNoAno | pct }}</span></span></div>
              <div class="ano-meses">
                @for (v of a.meses; track $index) { <div [class]="v === null ? 'vazia' : cls(v)"><span>{{ meses[$index] }}</span><b>{{ v === null ? '—' : (v | pct) }}</b></div> }
              </div>
            </div>
          }
          <div class="tabela-wrap so-desktop"><table class="tabela-grade mm">
            <thead><tr><th>Ano</th><th></th>@for (m of meses; track m) { <th class="num">{{ m }}</th> }<th class="num">No ano</th><th class="num">Acumulado</th></tr></thead>
            <tbody>
              @for (a of r.mensal; track a.ano) {
                <tr>
                  <td rowspan="2"><strong>{{ a.ano }}</strong></td><td class="pequeno">{{ rotuloSerie() }}</td>
                  @for (v of a.meses; track $index) { <td class="num" [class]="cls(v)">{{ v === null ? '' : (v | pct) }}</td> }
                  <td class="num" [class]="cls(a.noAno)"><strong>{{ a.noAno === null ? '' : (a.noAno | pct) }}</strong></td>
                  <td class="num" [class]="cls(a.acumulado)">{{ a.acumulado === null ? '' : (a.acumulado | pct) }}</td>
                </tr>
                <tr class="cdi">
                  <td>CDI</td>
                  @for (v of a.cdiMeses; track $index) { <td class="num">{{ v === null ? '' : (v | pct) }}</td> }
                  <td class="num">{{ a.cdiNoAno === null ? '' : (a.cdiNoAno | pct) }}</td><td></td>
                </tr>
              }
            </tbody>
          </table></div>
          <details class="nota pequeno suave"><summary>Como ler</summary>Cada mês vai do último fechamento do mês anterior ao último fechamento do mês (o mês atual, até hoje). "No ano" compõe os meses; "Acumulado" é desde o início até o fim do ano.</details>
        </section>
      }
    }
  `,
})
export class RentabilidadeComponent {
  /** 'real' ou id do cenário. */
  readonly serie = input.required<string | number>();
  readonly dados = input<Rentabilidade>();
  protected readonly res = recurso<Rentabilidade>(() => this.dados() ? undefined : `${LAB}/rentabilidade/${this.serie()}`);
  protected readonly resposta = computed(() => this.dados() ?? this.res.value());
  protected readonly cls = sinalClasse;
  protected readonly meses = MESES;
  protected readonly janelasCurtas: Opcao[] = [{ id: 'mes', rotulo: 'Mês' }, { id: '3m', rotulo: '3M' }, { id: '6m', rotulo: '6M' }, { id: '12m', rotulo: '12M' }, { id: 'ano', rotulo: 'Ano' }];
  protected readonly janelaAtivos = signal('mes');
  protected readonly ativosNaJanela = computed(() => {
    const r = this.resposta();
    const i = r?.janelas.findIndex((j) => j.id === this.janelaAtivos()) ?? -1;
    return (r?.ativos ?? []).map((a) => ({ ticker: a.ticker, variacao: a.variacoes[i] ?? null })).sort((a, b) => (b.variacao ?? -Infinity) - (a.variacao ?? -Infinity));
  });
  protected readonly anosRecentes = computed(() => [...(this.resposta()?.mensal ?? [])].sort((a, b) => b.ano - a.ano));
  protected readonly rotuloSerie = computed(() => (this.serie() === 'real' ? 'Carteira' : 'Cenário'));

  protected pctCdi(r: number | null, cdi: number | null): string {
    if (r === null || cdi === null || cdi <= 1e-9) return '—';
    return `${Math.round((r / cdi) * 100)}%`;
  }
}
