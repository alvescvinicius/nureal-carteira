import { Component, computed, input, signal } from '@angular/core';
import { FORMATOS, hojeISO, sinalClasse } from '../../core/formatos';
import { CarteiraResp } from '../../core/models';
import { fotoDaCarteira } from '../../core/contratos.adaptadores';
import { pregao } from '../../core/pregao';

/** Topo do Início e da Carteira: quanto vale, quanto mudou no dia e no mês, quanto foi investido e quanto rendeu. */
@Component({
  selector: 'app-resumo-patrimonio',
  imports: [...FORMATOS],
  template: `
    @let f = foto();
    <section class="destaque" aria-label="Patrimônio hoje">
      <div class="rotulo topo-destaque">Patrimônio<button type="button" class="selo-pregao" [class.aberto]="pregao().aberto" (click)="detalhe.set(!detalhe())" [attr.aria-expanded]="detalhe()">{{ pregao().rotulo }}</button></div>
      @if (detalhe()) { <p class="detalhe-pregao">{{ pregao().detalhe }}</p> }
      <div class="valor">{{ f.marketValue | brl }}</div>
      @if (variacoes().length) {
        <div class="variacoes">
          @for (v of variacoes(); track v.rotulo) {
            <div class="variacao"><span class="suave">{{ v.rotulo }}</span>
              <span class="variacao-pilula" [class]="cls(v.resultado)">{{ v.resultado > 0 ? '▲' : v.resultado < 0 ? '▼' : '=' }} {{ v.variacao | pct: true }}</span>
              <span class="reais" [class]="cls(v.resultado)">{{ v.resultado | brl: true }}</span>
              @if (v.semCotacao) { <small class="suave">{{ v.semCotacao }} {{ v.falta }}</small> }</div>
          }
        </div>
      }
      <div class="faixa">
        <div><span>Investido</span><b>{{ f.costBasis | brl }}</b></div>
        <div><span>Lucro em aberto</span><b [class]="cls(f.unrealizedPnl)">{{ f.unrealizedPnl | brl: true }}</b>@if (f.unrealizedReturn !== null) { <small [class]="cls(f.unrealizedPnl)">{{ f.unrealizedReturn | pct: true }}</small> }</div>
        <div><span>Proventos</span><b>{{ dados().totais.proventos | brl }}</b><small>desde o início</small></div>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; margin-bottom: 12px; }
    .destaque { margin-bottom: 0; padding: 16px; }
    .variacoes { display: grid; gap: 5px; margin-top: 6px; }
    .variacao { display: grid; grid-template-columns: 62px auto minmax(0, 1fr); align-items: center; gap: 2px 8px; font-variant-numeric: tabular-nums; }
    .variacao .suave { font-size: 12px; } .variacao small { grid-column: 2 / -1; }
    .variacao-pilula { min-width: 78px; font-size: 13px; text-align: center; }
    @media (min-width: 861px) { .variacoes { display: flex; flex-wrap: wrap; gap: 6px 28px; } .variacao { grid-template-columns: auto auto auto; } }
    @media (max-width: 860px) { .faixa { grid-auto-columns: auto; justify-content: space-between; } }
    @media (max-width: 350px) { .faixa b { font-size: 12px; } }
    .faixa small { display: block; font-size: 11px; font-weight: 600; color: var(--cor-sobre-escuro-suave); }
    .faixa small.pos { color: var(--cor-positivo-sobre-escuro); } .faixa small.neg { color: var(--cor-negativo-sobre-escuro); }
  `,
})
export class ResumoPatrimonioComponent {
  readonly dados = input.required<CarteiraResp>();
  protected readonly foto = computed(() => fotoDaCarteira(this.dados()));
  protected readonly pregao = pregao;
  protected readonly detalhe = signal(false);
  protected readonly cls = sinalClasse;
  protected readonly variacoes = computed(() => {
    const { dia, mes } = this.dados();
    return [
      ...(dia ? [{ ...dia, rotulo: dia.data === hojeISO() ? 'Hoje' : `Em ${dia.data.slice(8, 10)}/${dia.data.slice(5, 7)}`, falta: 'sem preço do dia' }] : []),
      ...(mes ? [{ ...mes, rotulo: 'No mês', falta: 'sem preço no início do mês' }] : []),
    ];
  });
}
