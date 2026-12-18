import { Component, computed, DestroyRef, inject, input, model } from '@angular/core';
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
              <div class="passos">
                <button class="passo" type="button" [attr.aria-label]="'Diminuir ' + c.rotulo" [disabled]="noLimite(c, -1)"
                  (click)="clicar(c, -1)" (pointerdown)="segurar(c, -1)" (pointerup)="soltar()" (pointerleave)="soltar()" (pointercancel)="soltar()" (contextmenu)="$event.preventDefault()">−</button>
                <input [id]="'p-' + c.chave" type="number" inputmode="decimal" step="any" [value]="valor()[c.chave]" #n (input)="set(c.chave, +n.value)" />
                <button class="passo" type="button" [attr.aria-label]="'Aumentar ' + c.rotulo" [disabled]="noLimite(c, 1)"
                  (click)="clicar(c, 1)" (pointerdown)="segurar(c, 1)" (pointerup)="soltar()" (pointerleave)="soltar()" (pointercancel)="soltar()" (contextmenu)="$event.preventDefault()">+</button>
              </div>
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
  styles: `
    .passos { display: flex; align-items: stretch; gap: 6px; width: 190px; max-width: 100%; }
    .passos input { flex: 1 1 auto; min-width: 0; width: auto !important; text-align: center !important; }
    .passo { flex: none; width: 42px; min-height: 42px; padding: 0; border: 1px solid var(--cor-borda-forte); border-radius: 10px; background: var(--cor-superficie);
      color: var(--cor-acao-forte); font-size: 22px; font-weight: 600; line-height: 1; cursor: pointer; user-select: none; -webkit-user-select: none; touch-action: manipulation; }
    .passo:active:not(:disabled) { background: var(--cor-acao); color: var(--cor-sobre-acao); }
    .passo:disabled { opacity: 0.35; cursor: default; }
    @media (max-width: 860px) { .passos { width: 100%; } }
  `,
})
export class ParametrosComponent {
  readonly campos = input.required<Campo[]>();
  readonly valor = model.required<Record<string, unknown>>();
  protected readonly comAjuda = computed(() => this.campos().filter((c) => c.ajuda || c.efeito));

  private relogio: ReturnType<typeof setTimeout> | undefined;
  /** Segurar o botão repetiu o passo: o clique que vem ao soltar não conta de novo. */
  private repetiu = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.soltar());
  }

  /** Quanto cada toque em − / + muda: o do campo, ou pelo tipo de valor (R$ em centenas/milhares, o resto de 1 em 1). */
  protected passoDe(c: Campo): number {
    if (c.passo) return c.passo;
    if (c.sufixo?.includes('R$')) return Math.abs(Number(this.valor()[c.chave]) || 0) >= 10000 ? 1000 : 100;
    return 1;
  }
  protected noLimite(c: Campo, direcao: 1 | -1) {
    const v = Number(this.valor()[c.chave]) || 0;
    return direcao < 0 ? v <= (c.minimo ?? 0) : c.maximo !== undefined && v >= c.maximo;
  }
  private passo(c: Campo, direcao: 1 | -1) {
    const atual = Number(this.valor()[c.chave]) || 0;
    const p = this.passoDe(c);
    // vai ao próximo múltiplo do passo (4,3 + 1 → 5), sem sobras de ponto flutuante
    let novo = direcao > 0 ? Math.floor(atual / p + 1e-9) * p + p : Math.ceil(atual / p - 1e-9) * p - p;
    novo = Math.round(novo * 1e6) / 1e6;
    novo = Math.max(c.minimo ?? 0, novo);
    if (c.maximo !== undefined) novo = Math.min(c.maximo, novo);
    if (novo !== atual) this.set(c.chave, novo);
  }
  protected clicar(c: Campo, direcao: 1 | -1) {
    if (this.repetiu) {
      this.repetiu = false;
      return;
    }
    this.passo(c, direcao);
  }
  /** Segurar o botão: depois de meio segundo, repete o passo rápido até soltar. */
  protected segurar(c: Campo, direcao: 1 | -1) {
    this.soltar();
    this.repetiu = false;
    const repetir = () => {
      this.repetiu = true;
      this.passo(c, direcao);
      if (this.noLimite(c, direcao)) return;
      this.relogio = setTimeout(repetir, 90);
    };
    this.relogio = setTimeout(repetir, 450);
  }
  protected soltar() {
    clearTimeout(this.relogio);
    this.relogio = undefined;
  }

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
