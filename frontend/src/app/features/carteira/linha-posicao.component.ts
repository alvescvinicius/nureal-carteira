import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FORMATOS, sinalClasse } from '../../core/formatos';
import { PosicaoPeriodo } from '../../core/models';

/**
 * Uma posição em duas linhas, para ler de relance no celular:
 *   PETR4  7,0%  ▼0,52%                 R$ 10.236,00
 *   300 × 35,33 → 34,12              −364,00 · −3,43%
 * Em cima: ativo, peso, variação no dia e valor. Embaixo: quantidade × preço médio → cotação e o lucro ou prejuízo.
 */
@Component({
  selector: 'app-linha-posicao',
  imports: [RouterLink, ...FORMATOS],
  template: `
    @let p = posicao();
    <a class="linha" [class.encerrada]="p.quantidade <= 0" [routerLink]="['/carteira', p.ticker]">
      <span class="sigla t-{{ p.tipo }}" aria-hidden="true">{{ p.ticker.slice(0, 2) }}</span>
      <span class="cima"><span class="nome"><b>{{ p.ticker }}</b>
          @if (p.quantidade > 0) { <small class="peso-txt">{{ p.participacao | pct }}</small> }
          @if (p.variacaoDia != null && !fixa()) { <small class="dia" [class]="cls(p.variacaoDia)" title="Variação no último pregão">{{ p.variacaoDia > 0 ? '▲' : p.variacaoDia < 0 ? '▼' : '=' }} {{ abs(p.variacaoDia) | pct }}</small> }</span>
        <b>{{ p.valorMercado | brl }}</b></span>
      <span class="baixo"><span class="nome">
          @if (p.quantidade <= 0) { Encerrada }
          @else if (fixa()) { Aplicado {{ p.custo | brl }} }
          @else { {{ p.quantidade | qtd }} × {{ p.precoMedio | num2 }} → {{ p.cotacao === null ? 'sem cotação' : (p.cotacao | num2) }} }</span>
        @if (indisponivel()) { <span>sem histórico</span> }
        @else if (fixa() && !resultado()) { <span>—</span> }
        @else { <strong [class]="cls(resultado())">{{ resultado() | num2: true }} · {{ percentual() | pct: true }}</strong> }</span>
    </a>
  `,
  styles: `
    :host { display: block; }
    .linha { display: grid; grid-template-columns: 34px minmax(0, 1fr); align-items: center; gap: 3px 10px; min-height: 60px; padding: 9px 0; color: inherit; font-weight: 400; text-decoration: none; font-variant-numeric: tabular-nums; }
    .linha:active { opacity: .6; }
    .linha.encerrada { opacity: .55; }
    .sigla { grid-row: span 2; width: 34px; height: 34px; }
    .cima, .baixo { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; min-width: 0; line-height: 1.3; white-space: nowrap; }
    .cima { align-self: end; } .baixo { align-self: start; color: var(--cor-texto-suave); font-size: 12px; }
    .nome { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    b { font-size: 15px; font-weight: 650; letter-spacing: -.01em; }
    strong { font-weight: 600; }
    small { margin-left: 5px; font-size: 11px; }
    .peso-txt { color: var(--cor-texto-suave); }
    .dia { font-weight: 600; }
    @media (max-width: 350px) { .peso-txt { display: none; } .linha { grid-template-columns: 28px minmax(0, 1fr); } .sigla { width: 28px; } .baixo { font-size: 11px; } }
    .pos { color: var(--cor-positivo); } .neg { color: var(--cor-negativo); }
  `,
})
export class LinhaPosicaoComponent {
  readonly posicao = input.required<PosicaoPeriodo>();
  /** true: lucro desde a compra. false: o do período que veio da API. */
  readonly desdeCompra = input(false);
  protected readonly cls = sinalClasse;
  protected readonly abs = Math.abs;
  protected readonly fixa = computed(() => ['RENDA_FIXA', 'TESOURO'].includes(this.posicao().tipo));
  protected readonly indisponivel = computed(() => !this.desdeCompra() && this.posicao().resultadoIndisponivel);
  protected readonly resultado = computed(() => { const p = this.posicao(); return this.desdeCompra() ? p.lucroNaoRealizado : p.resultadoPeriodo; });
  protected readonly percentual = computed(() => { const p = this.posicao(); return this.desdeCompra() ? p.rentabilidadeNaoRealizada : p.rentabilidadePeriodo; });
}
