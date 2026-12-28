import { Component, computed, input, signal } from '@angular/core';
import { FORMATOS, hojeISO, sinalClasse } from '../../core/formatos';
import { CarteiraResp } from '../../core/models';
import { fotoDaCarteira } from '../../core/contratos.adaptadores';
import { pregao } from '../../core/pregao';

/** Topo do Início e da Carteira: quanto vale, quanto mudou no dia, quanto foi investido e quanto rendeu. */
@Component({
  selector: 'app-resumo-patrimonio',
  imports: [...FORMATOS],
  template: `
    @let f = foto();
    <section class="destaque" aria-label="Patrimônio hoje">
      <div class="rotulo topo-destaque">Patrimônio<button type="button" class="selo-pregao" [class.aberto]="pregao().aberto" (click)="detalhe.set(!detalhe())" [attr.aria-expanded]="detalhe()">{{ pregao().rotulo }}</button></div>
      @if (detalhe()) { <p class="detalhe-pregao">{{ pregao().detalhe }}</p> }
      <div class="valor">{{ f.marketValue | brl }}</div>
      @if (dados().dia; as d) {
        <div class="variacao"><span class="variacao-pilula" [class]="cls(d.resultado)">{{ d.resultado > 0 ? '▲' : d.resultado < 0 ? '▼' : '=' }} {{ d.variacao | pct: true }}</span>
          <span [class]="cls(d.resultado)">{{ d.resultado | brl: true }}</span> <span class="suave">{{ rotuloDia() }}@if (d.semCotacao) { · {{ d.semCotacao }} sem preço do dia }</span></div>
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
    .variacao { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: 4px; }
    .variacao .suave { font-size: 12px; }
    .variacao-pilula { min-width: 0; font-size: 13px; }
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
  protected readonly rotuloDia = computed(() => {
    const d = this.dados().dia?.data;
    return !d ? '' : d === hojeISO() ? 'hoje' : `em ${d.slice(8, 10)}/${d.slice(5, 7)}`;
  });
}
