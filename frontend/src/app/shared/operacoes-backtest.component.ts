import { Component, computed, input, signal } from '@angular/core';
import type { ResultadoBacktest } from '../core/laboratorio';
import { FORMATOS, sinalClasse } from '../core/formatos';
import { SegmentosComponent } from '../ui/segmentos.component';
import { emCarteira, linhasOperacoes, motivoBr, resumoVendas, tracoAcumulado } from './operacoes-backtest';

type Filtro = 'todas' | 'vendas' | 'compras';

/** Histórico das operações da simulação: resultado das vendas, evolução e cada compra e venda com preços, R$ e %. */
@Component({
  selector: 'app-operacoes-backtest',
  imports: [SegmentosComponent, ...FORMATOS],
  template: `
    @let s = resumo();
    <section class="resumo" aria-label="Resultado das vendas">
      <div class="total"><span>Resultado das vendas</span><strong [class]="cls(s.total)">{{ s.total | brl: true }}</strong></div>
      <div class="acerto"><span>Vendas com lucro</span><strong>{{ s.comLucro }} de {{ s.vendas }}@if (s.acerto !== null) { <small>{{ (s.acerto * 100).toFixed(0) }}%</small> }</strong></div>
      @if (traco(); as t) {
        <svg viewBox="0 0 300 40" preserveAspectRatio="none" role="img" aria-label="Evolução do resultado acumulado das vendas" [class]="cls(s.total)">
          <line x1="0" x2="300" [attr.y1]="t.zero" [attr.y2]="t.zero" /><path [attr.d]="t.d" />
        </svg>
      }
      <p>Média por venda: ganho <b class="pos">{{ s.ganhoMedio | brl: true }}</b> · perda <b class="neg">{{ s.perdaMedia | brl }}</b></p>
    </section>

    @if (abertas().length) {
      <section class="abertas" aria-label="Ainda em carteira">
        <h3>Ainda em carteira</h3>
        @for (p of abertas(); track p.ticker) {
          <div class="linha">
            <span class="ativo">{{ p.ticker }} <small>{{ p.quantidade | qtd }} un</small></span><strong class="res" [class]="cls(p.resultado)">{{ p.resultado | brl: true }}</strong>
            <span class="precos">compra <b>{{ p.precoMedio | num2 }}</b> → agora <b>{{ p.precoAtual | num2 }}</b></span><span class="pc" [class]="cls(p.percentual)">{{ p.percentual | pct: true }}</span>
          </div>
        }
      </section>
    }

    <div class="controles">
      <app-segmentos rotulo="Mostrar operações" [opcoes]="filtros()" [valor]="filtro()" (valorChange)="filtro.set($event)" />
      <button class="btn btn-mini" type="button" (click)="antigasPrimeiro.set(!antigasPrimeiro())" [attr.aria-label]="antigasPrimeiro() ? 'Mostrando as mais antigas primeiro; trocar' : 'Mostrando as mais recentes primeiro; trocar'"><span>{{ antigasPrimeiro() ? 'Antigas' : 'Recentes' }}</span> {{ antigasPrimeiro() ? '↑' : '↓' }}</button>
    </div>

    <ul class="historico so-movel">
      @for (l of exibidas(); track l.op.id) {
        @let o = l.op;
        <li [class]="o.lucro === null ? '' : 'venda ' + cls(o.lucro)"><details>
          <summary>
            <span class="data">{{ o.data.slice(8, 10) }}/{{ o.data.slice(5, 7) }}<small>{{ o.data.slice(0, 4) }}</small></span>
            <span class="ativo">{{ nomes[o.tipo] ?? o.tipo }} {{ o.ticker }}</span>
            @if (o.lucro !== null) {
              <strong class="res" [class]="cls(o.lucro)">{{ o.lucro | brl: true }}</strong>
              <span class="precos"><span>compra <b>{{ l.precoCompra | num2 }}</b></span> → <span>venda <b>{{ o.preco | num2 }}</b></span></span>
              <span class="pc" [class]="cls(l.percentual)">{{ l.percentual | pct: true }}</span>
            } @else {
              <span class="res">{{ o.valor | brl }}</span>
              <span class="precos">@if (o.quantidade) { {{ o.tipo === 'VENDA' ? 'venda' : 'compra' }} <b>{{ o.preco | num2 }}</b> }</span>
              <span class="pc">@if (o.quantidade) { {{ o.quantidade | qtd }} un }</span>
            }
          </summary>
          <dl>
            @if (o.lucro !== null) {
              <div><dt>Quantidade</dt><dd>{{ o.quantidade | qtd }}</dd></div>
              <div><dt>Valor da venda</dt><dd>{{ o.valor | brl }}</dd></div>
              @if (l.ultimaCompra) { <div><dt>Última compra</dt><dd>{{ l.ultimaCompra | dataBr }}</dd></div> }
              <div><dt>Acumulado até aqui</dt><dd [class]="cls(l.acumulado)">{{ l.acumulado | brl: true }}</dd></div>
            }
            @if (o.taxas) { <div><dt>Custos</dt><dd>{{ o.taxas | brl }}</dd></div> }
            @if (o.estrategia) { <div><dt>Estratégia</dt><dd>{{ o.estrategia }}</dd></div> }
            @if (o.motivo) { <div><dt>Motivo</dt><dd>{{ motivoBr(o.motivo) }}</dd></div> }
          </dl>
        </details></li>
      } @empty { <li class="vazio">Nenhuma operação deste tipo no período.</li> }
    </ul>

    <div class="tabela-wrap so-desktop"><table>
      <thead><tr><th>Data</th><th>Operação</th><th class="num">Quantidade</th><th class="num">Preço de compra</th><th class="num">Preço de venda</th><th class="num">Valor</th><th class="num">Lucro ou prejuízo</th><th class="num">%</th><th class="num">Acumulado</th><th>Estratégia e motivo</th></tr></thead>
      <tbody>
        @for (l of exibidas(); track l.op.id) {
          @let o = l.op;
          <tr>
            <td>{{ o.data | dataBr }}</td><td><strong>{{ nomes[o.tipo] ?? o.tipo }} {{ o.ticker }}</strong></td>
            <td class="num">{{ o.quantidade ? (o.quantidade | qtd) : '' }}</td>
            <td class="num">{{ o.tipo === 'COMPRA' ? (o.preco | brl) : l.precoCompra !== null ? (l.precoCompra | brl) : '' }}</td>
            <td class="num">{{ o.tipo === 'VENDA' ? (o.preco | brl) : '' }}</td>
            <td class="num">{{ o.valor | brl }}@if (o.taxas) { <div class="pequeno suave">custos {{ o.taxas | brl }}</div> }</td>
            <td class="num" [class]="cls(o.lucro)">@if (o.lucro !== null) { <strong>{{ o.lucro | brl: true }}</strong> }</td>
            <td class="num" [class]="cls(l.percentual)">@if (l.percentual !== null) { <strong>{{ l.percentual | pct: true }}</strong> }</td>
            <td class="num" [class]="cls(l.acumulado)">@if (o.lucro !== null) { {{ l.acumulado | brl: true }} }</td>
            <td>{{ o.estrategia }}@if (o.motivo) { <div class="pequeno suave">{{ motivoBr(o.motivo) }}</div> }</td>
          </tr>
        } @empty { <tr><td colspan="10" class="suave">Nenhuma operação deste tipo no período.</td></tr> }
      </tbody>
    </table></div>
    @if (!todas() && filtradas().length > exibidas().length) { <button class="btn ver-todas" type="button" (click)="todas.set(true)">Ver todas as {{ filtradas().length }}</button> }
    <p class="nota-calculo">Lucro e prejuízo sobre o preço médio de compra, já com os custos e antes do imposto de renda.</p>
  `,
  styles: `
    :host { display:block; font-variant-numeric:tabular-nums; }
    .resumo { display:grid; grid-template-columns:1fr auto; gap:2px 12px; padding:10px 12px; border:1px solid var(--cor-borda); border-radius:var(--raio-item); background:var(--fundo-item); }
    .resumo div { display:grid; } .resumo .acerto { text-align:right; }
    .resumo span, .resumo p, .nota-calculo { color:var(--cor-texto-suave); font-size:11px; }
    .resumo strong { font-size:15px; } .resumo .total strong { font-size:19px; line-height:1.25; }
    .resumo small { margin-left:6px; color:var(--cor-texto-suave); font-size:12px; font-weight:500; }
    .resumo svg { grid-column:1 / -1; width:100%; height:40px; margin:4px 0 2px; }
    .resumo path { fill:none; stroke:currentColor; stroke-width:2; stroke-linejoin:round; vector-effect:non-scaling-stroke; }
    .resumo line { stroke:var(--cor-borda-forte); stroke-dasharray:3 3; vector-effect:non-scaling-stroke; }
    .resumo p { grid-column:1 / -1; margin:0; }
    .ver-todas { width:100%; margin-top:8px; }
    .tabela-wrap { border:1px solid var(--cor-borda); border-radius:var(--raio-item); background:var(--cor-superficie-solida); }
    .abertas { background:var(--fundo-item); margin-top:8px; padding:8px 12px; border:1px solid var(--cor-borda); border-radius:var(--raio-item); }
    .abertas h3 { margin:0 0 2px; font-size:11px; font-weight:500; color:var(--cor-texto-suave); }
    .abertas .linha { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:1px 8px; padding:4px 0; }
    .abertas small { color:var(--cor-texto-suave); font-weight:400; }
    .controles { position:sticky; top:0; z-index:2; display:flex; align-items:center; gap:6px; padding:8px 0 6px; background:var(--cor-fundo); }
    .controles app-segmentos { flex:1; min-width:0; margin:0; max-width:420px; }
    .controles .btn { flex:none; margin-left:auto; white-space:nowrap; }
    .historico { background:var(--fundo-item); list-style:none; margin:0; padding:0; border:1px solid var(--cor-borda); border-radius:var(--raio-item); overflow:hidden; }
    .historico li { border-left:3px solid var(--cor-borda-forte); color:inherit; }
    .historico li + li { border-top:1px solid var(--cor-borda); }
    .historico li.venda.pos { border-left-color:var(--cor-positivo); } .historico li.venda.neg { border-left-color:var(--cor-negativo); }
    .historico summary { display:grid; grid-template-columns:36px minmax(0,1fr) auto; gap:1px 8px; align-items:baseline; min-height:44px; padding:7px 9px 7px 7px; list-style:none; cursor:pointer; }
    .historico summary::-webkit-details-marker { display:none; }
    .data { grid-row:1 / 3; align-self:center; font-size:12px; color:var(--cor-texto-medio); }
    .data small { display:block; font-size:11px; color:var(--cor-texto-suave); }
    .ativo { min-width:0; font-size:13px; font-weight:600; color:var(--cor-texto); overflow-wrap:anywhere; }
    .res { font-size:14px; text-align:right; white-space:nowrap; } span.res { font-size:13px; color:var(--cor-texto-medio); }
    .precos { min-width:0; font-size:12px; color:var(--cor-texto-suave); } .precos b { color:var(--cor-texto); font-weight:600; }
    .pc { font-size:12px; text-align:right; white-space:nowrap; color:var(--cor-texto-suave); }
    .pc.pos { color:var(--cor-positivo); font-weight:600; } .pc.neg { color:var(--cor-negativo); font-weight:600; }
    dl { display:grid; gap:4px; margin:0; padding:2px 9px 10px 51px; font-size:12px; }
    dl div { display:flex; justify-content:space-between; gap:12px; } dt { flex:none; color:var(--cor-texto-suave); } dd { margin:0; text-align:right; color:var(--cor-texto); overflow-wrap:anywhere; }
    dd.pos { color:var(--cor-positivo); } dd.neg { color:var(--cor-negativo); }
    .vazio { padding:14px; font-size:13px; }
    .nota-calculo { margin:8px 0 0; }
    .precos span { white-space:nowrap; }
    @media (max-width:390px) { .controles .btn span { display:none; } .controles .btn { min-width:44px; } }
  `,
})
export class OperacoesBacktestComponent {
  readonly r = input.required<ResultadoBacktest>();
  protected readonly filtro = signal<Filtro>('todas');
  protected readonly antigasPrimeiro = signal(false);
  protected readonly cls = sinalClasse;
  protected readonly motivoBr = motivoBr;
  protected readonly nomes: Record<string, string> = { COMPRA: 'Compra', VENDA: 'Venda', APORTE: 'Aporte', RETIRADA: 'Retirada', PROVENTO: 'Provento' };

  private readonly linhas = computed(() => linhasOperacoes(this.r().operacoes));
  protected readonly resumo = computed(() => resumoVendas(this.linhas()));
  protected readonly traco = computed(() => tracoAcumulado(this.linhas(), 300, 40));
  protected readonly abertas = computed(() => emCarteira(this.r().posicoesFinais, this.r().operacoes));
  protected readonly filtros = computed(() => {
    const n = (t: string) => this.linhas().filter((l) => l.op.tipo === t).length;
    return [
      { id: 'todas' as const, rotulo: `Todas ${this.linhas().length}` },
      { id: 'vendas' as const, rotulo: `Vendas ${n('VENDA')}` },
      { id: 'compras' as const, rotulo: `Compras ${n('COMPRA')}` },
    ];
  });
  protected readonly todas = signal(false);
  protected readonly exibidas = computed(() => (this.todas() ? this.filtradas() : this.filtradas().slice(0, 8)));
  protected readonly filtradas = computed(() => {
    const f = this.filtro();
    const l = this.linhas().filter((x) => f === 'todas' || x.op.tipo === (f === 'vendas' ? 'VENDA' : 'COMPRA'));
    return this.antigasPrimeiro() ? l : l.reverse();
  });
}
