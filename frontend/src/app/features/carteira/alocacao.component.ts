import { Component, computed, input, output } from '@angular/core';
import { OCULTO, valoresOcultos } from '../../core/privacidade';
import { NOME_TIPO, TipoAtivo } from '../../core/models';
import { FORMATOS } from '../../core/formatos';

export interface FatiaAlocacao { tipo: TipoAtivo; valor: number; ativos: number; }

const RAIO = 15.915; // circunferência de 100: cada fatia mede o próprio percentual

/** Rosca de alocação por classe com a tabela ao lado. Clicar numa classe filtra a carteira. */
@Component({
  selector: 'app-alocacao',
  imports: [...FORMATOS],
  template: `
    @if (!compacta()) { <header class="painel-topo"><div><h2>Alocação por classe</h2><p class="pequeno suave">{{ fatias().length | plural: 'classe' : 'classes' }} · valor de mercado</p></div></header> }
    <div class="alocacao" [class.vertical]="vertical()" [class.compacta]="compacta()">
      <svg class="rosca" viewBox="0 0 42 42" role="img" aria-label="Alocação por classe">
        <circle cx="21" cy="21" [attr.r]="raio" class="trilho" />
        @for (f of fatias(); track f.tipo) {
          <circle cx="21" cy="21" [attr.r]="raio" class="fatia" [class.apagada]="marcada() && marcada() !== f.tipo"
            [style.stroke]="'var(--classe-' + f.tipo + ')'" [attr.stroke-dasharray]="f.arco + ' ' + (100 - f.arco)" [attr.stroke-dashoffset]="f.offset"
            (click)="escolher.emit(f.tipo)"><title>{{ nome[f.tipo] }}: {{ f.peso | pct }}</title></circle>
        }
        <text x="21" y="19.6" class="rosca-rotulo">Total</text>
        <text x="21" y="24.4" class="rosca-valor">{{ totalCurto() }}</text>
      </svg>
      @if (compacta()) {
        <ul class="legenda-alocacao">
          @for (f of fatias(); track f.tipo) {
            <li><button type="button" (click)="escolher.emit(f.tipo)"><i [style.background]="'var(--classe-' + f.tipo + ')'"></i><span>{{ nome[f.tipo] }}</span><small>{{ f.valor | num2 }}</small><b>{{ f.peso | pct }}</b></button></li>
          }
        </ul>
      } @else {
      <table class="tabela-alocacao tabela-grade">
        <thead><tr><th>Classe</th><th class="num">Valor</th><th class="num">%</th></tr></thead>
        <tbody>
          @for (f of fatias(); track f.tipo) {
            <tr [class.marcada]="marcada() === f.tipo" (click)="escolher.emit(f.tipo)">
              <td><i class="ponto" [style.background]="'var(--classe-' + f.tipo + ')'"></i>{{ nome[f.tipo] }} <span class="suave pequeno">{{ f.ativos }}</span></td>
              <td class="num">{{ f.valor | brl }}</td>
              <td class="num"><b>{{ f.peso | pct }}</b></td>
            </tr>
          }
        </tbody>
        <tfoot><tr><td>Total</td><td class="num">{{ total() | brl }}</td><td class="num">100%</td></tr></tfoot>
      </table>
      }
    </div>
  `,
})
export class AlocacaoComponent {
  readonly classes = input.required<FatiaAlocacao[]>();
  readonly marcada = input<TipoAtivo | null>(null);
  readonly vertical = input(false);
  /** Rosca pequena com a legenda ao lado, sem título (dentro de um painel). */
  readonly compacta = input(false);
  readonly escolher = output<TipoAtivo>();
  protected readonly nome = NOME_TIPO;
  protected readonly raio = RAIO;
  protected readonly total = computed(() => this.classes().reduce((s, c) => s + c.valor, 0));
  protected readonly totalCurto = computed(() => {
    const t = this.total();
    if (valoresOcultos()) return OCULTO;
    return t >= 1e6 ? `R$ ${(t / 1e6).toFixed(2).replace('.', ',')} mi` : t >= 1e3 ? `R$ ${(t / 1e3).toFixed(1).replace('.', ',')} mil` : `R$ ${t.toFixed(0)}`;
  });
  protected readonly fatias = computed(() => {
    const total = this.total();
    let acumulado = 0;
    return this.classes()
      .filter((c) => c.valor > 0)
      .sort((a, b) => b.valor - a.valor)
      .map((c) => {
        const peso = total > 0 ? c.valor / total : 0;
        const arco = Math.max(peso * 100 - 0.6, 0.4); // pequeno vão entre as fatias
        // começa no topo (25) e segue no sentido horário
        const f = { ...c, peso, arco, offset: 25 - acumulado };
        acumulado += peso * 100;
        return f;
      });
  });
}
