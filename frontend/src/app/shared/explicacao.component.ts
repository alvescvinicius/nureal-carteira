import { httpResource } from '@angular/common/http';
import { Component, input } from '@angular/core';
import { Explicacao, LAB } from '../core/laboratorio';

/** "Como ela age": a estratégia em português com os parâmetros atuais (atualiza enquanto se edita). */
@Component({
  selector: 'app-explicacao',
  template: `
    @if (res.hasValue() ? res.value() : null; as e) {
      @if (e.erro) {
        <div class="explicacao erro pequeno">Parâmetro inválido: {{ e.erro }}</div>
      } @else {
        <div class="explicacao">
          <div class="rotulo-exp">Como ela age</div>
          <ul>@for (r of e.regras; track $index) { <li>{{ r }}</li> }</ul>
          @if (e.exemplo.length) {
            <div class="rotulo-exp">Exemplo</div>
            <ul>@for (r of e.exemplo; track $index) { <li>{{ r }}</li> }</ul>
          }
          @if (e.atencao.length && !compacto()) {
            <div class="rotulo-exp">Cuidado</div>
            <ul class="atencao">@for (r of e.atencao; track $index) { <li>{{ r }}</li> }</ul>
          }
        </div>
      }
    }
  `,
  styles: `
    .explicacao { background: var(--cor-explicacao-fundo); border-left: 3px solid var(--cor-acao); border-radius: 6px; padding: 8px 12px; margin-top: 8px; font-size: 13px; }
    .explicacao.erro { background: var(--cor-explicacao-erro-fundo); border-left-color: var(--cor-negativo); }
    .rotulo-exp { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.03em; color: var(--cor-texto-suave); margin-top: 4px; }
    ul { margin: 2px 0 4px; padding-left: 18px; line-height: 1.5; }
    ul.atencao li { color: var(--cor-atencao-texto); }
  `,
})
export class ExplicacaoComponent {
  readonly tipo = input.required<string>();
  readonly parametros = input.required<Record<string, unknown>>();
  /** Sem a parte "Cuidado" (para cartões pequenos). */
  readonly compacto = input(false);
  protected readonly res = httpResource<Explicacao>(() =>
    this.tipo() ? { url: `${LAB}/estrategias/explicar`, method: 'POST', body: { tipo: this.tipo(), parametros: this.parametros() } } : undefined,
  );
}
