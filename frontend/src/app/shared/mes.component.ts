import { Component, computed, model } from '@angular/core';
import { mesAtual, somarMeses } from '../core/periodo';
import { IconeComponent } from '../ui/icone.component';

const NOMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const nomeDoMes = (m: string) => `${NOMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** Passa de mês em mês (‹ Dezembro 2026 ›). Não vai além do mês atual. */
@Component({
  selector: 'app-mes',
  imports: [IconeComponent],
  template: `
    <div class="passo-mes">
      <button class="btn-icone" type="button" aria-label="Mês anterior" (click)="mes.set(somar(mes(), -1))"><svg appIcone="voltar"></svg></button>
      <strong aria-live="polite">{{ nome() }}</strong>
      <button class="btn-icone" type="button" aria-label="Próximo mês" [disabled]="mes() >= atual" (click)="mes.set(somar(mes(), 1))"><svg appIcone="avancar"></svg></button>
    </div>
  `,
})
export class MesComponent {
  readonly mes = model.required<string>();
  protected readonly atual = mesAtual();
  protected readonly somar = somarMeses;
  protected readonly nome = computed(() => nomeDoMes(this.mes()));
}
