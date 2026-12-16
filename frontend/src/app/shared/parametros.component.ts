import { Component, computed, input, model } from '@angular/core';
import { Campo } from '../core/laboratorio';

type Alocacao = { ticker: string; percentual: number }[];

/** Formulário gerado a partir dos campos que o backend descreve para cada tipo de estratégia. */
@Component({
  selector: 'app-parametros',
  template: `
    <div class="form-linha">
      @for (c of campos(); track c.chave) {
        @switch (c.tipo) {
          @case ('numero') {
            <div class="campo">
              <label [for]="'p-' + c.chave">{{ c.rotulo }} @if (c.sufixo) { <span class="suave">({{ c.sufixo }})</span> }</label>
              <input [id]="'p-' + c.chave" type="number" step="any" style="width: 130px" [value]="valor()[c.chave]" #n (input)="set(c.chave, +n.value)" />
            </div>
          }
          @case ('opcao') {
            <div class="campo">
              <label [for]="'p-' + c.chave">{{ c.rotulo }}</label>
              <select [id]="'p-' + c.chave" #s (change)="set(c.chave, s.value)">
                @for (o of c.opcoes ?? []; track o.valor) { <option [value]="o.valor" [selected]="valor()[c.chave] === o.valor">{{ o.rotulo }}</option> }
              </select>
            </div>
          }
          @case ('data') {
            <div class="campo">
              <label [for]="'p-' + c.chave">{{ c.rotulo }}</label>
              <input [id]="'p-' + c.chave" type="date" [value]="valor()[c.chave] ?? ''" #dt (change)="set(c.chave, dt.value)" />
            </div>
          }
          @case ('ativos') {
            <div class="campo">
              <label [for]="'p-' + c.chave">{{ c.rotulo }} <span class="suave">(separados por vírgula)</span></label>
              <input [id]="'p-' + c.chave" type="text" style="width: 220px; text-transform: uppercase" [value]="lista(c.chave)" #a (change)="setLista(c.chave, a.value)" />
            </div>
          }
        }
      }
    </div>
    @for (c of campos(); track c.chave) {
      @if (c.tipo === 'alocacao') {
        <div class="campo" style="margin-top: 10px">
          <label>{{ c.rotulo }} — total {{ total(c.chave) }}%@if (total(c.chave) < 100) { <span class="suave"> ({{ 100 - total(c.chave) }}% em caixa)</span> }</label>
          @for (a of aloc(c.chave); track $index; let i = $index) {
            <div class="acoes" style="margin-bottom: 4px">
              <input type="text" placeholder="Ativo" style="width: 110px; text-transform: uppercase" [value]="a.ticker" #t (change)="setAloc(c.chave, i, 'ticker', t.value)" />
              <input type="number" step="any" min="0" max="100" style="width: 80px" [value]="a.percentual" #p (input)="setAloc(c.chave, i, 'percentual', p.value)" /> %
              <button class="btn btn-mini" type="button" (click)="remover(c.chave, i)" [disabled]="aloc(c.chave).length <= 1">Remover</button>
            </div>
          }
          <div><button class="btn btn-mini" type="button" (click)="adicionar(c.chave)">+ Ativo</button></div>
        </div>
      }
    }
    @if (comAjuda().length) {
      <details class="ajuda-params" style="margin-top: 6px">
        <summary class="pequeno">O que cada parâmetro muda</summary>
        @for (c of comAjuda(); track c.chave) {
          <p class="pequeno" style="margin: 4px 0 0"><strong>{{ c.rotulo }}:</strong> {{ c.ajuda }}@if (c.ajuda && c.efeito) { <br /> }@if (c.efeito) { <span class="suave">↕ {{ c.efeito }}</span> }</p>
        }
      </details>
    }
  `,
})
export class ParametrosComponent {
  readonly campos = input.required<Campo[]>();
  readonly valor = model.required<Record<string, unknown>>();
  protected readonly comAjuda = computed(() => this.campos().filter((c) => c.ajuda || c.efeito));

  protected set(chave: string, v: unknown) {
    this.valor.update((x) => ({ ...x, [chave]: v }));
  }
  protected lista(chave: string) {
    return ((this.valor()[chave] as string[]) ?? []).join(', ');
  }
  protected setLista(chave: string, texto: string) {
    this.set(chave, texto.split(/[,;\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean));
  }
  protected aloc(chave: string): Alocacao {
    return (this.valor()[chave] as Alocacao) ?? [];
  }
  protected total(chave: string) {
    return Math.round(this.aloc(chave).reduce((s, a) => s + (Number(a.percentual) || 0), 0) * 100) / 100;
  }
  protected setAloc(chave: string, i: number, campo: 'ticker' | 'percentual', v: string) {
    const l = this.aloc(chave).map((a, j) => (j === i ? { ...a, [campo]: campo === 'percentual' ? Number(v) : v.trim().toUpperCase() } : a));
    this.set(chave, l);
  }
  protected adicionar(chave: string) {
    this.set(chave, [...this.aloc(chave), { ticker: '', percentual: 10 }]);
  }
  protected remover(chave: string, i: number) {
    this.set(chave, this.aloc(chave).filter((_, j) => j !== i));
  }
}
