import { Component, computed, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { classeSinal, Formato, formatar } from './formato';

/**
 * Uma coluna da tabela de dados. A mesma definição serve ao desktop (tabela) e ao celular (cartão).
 * cartao: onde a coluna aparece no cartão do celular.
 *   'titulo'    nome em destaque (à esquerda, em cima)
 *   'valor'     número principal (à direita, em cima)
 *   'detalhe'   linha de baixo, à esquerda (várias colunas são unidas com " · ")
 *   'resultado' linha de baixo, à direita (idem)
 *   'oculto'    só no desktop (padrão)
 */
export interface Coluna<T> {
  chave: string;
  rotulo: string;
  valor: (linha: T) => unknown;
  formato?: Formato;
  cartao?: 'titulo' | 'valor' | 'detalhe' | 'resultado' | 'oculto';
  /** Permite ordenar clicando no cabeçalho (padrão: sim). */
  ordenavel?: boolean;
}

/**
 * Tabela de dados responsiva: no desktop, tabela ordenável; no celular, lista de cartões que se toca.
 * Uso:
 *   <ui-tabela-dados [colunas]="colunas" [linhas]="posicoes()" [chave]="porTicker" [link]="linkAtivo" vazio="Nenhuma posição." />
 * Uma coluna nova é uma linha a mais em `colunas`: aparece nos dois formatos.
 */
@Component({
  selector: 'ui-tabela-dados',
  imports: [RouterLink, NgTemplateOutlet],
  template: `
    @if (!linhas().length) {
      <p class="vazio">{{ vazio() }}</p>
    } @else {
      <ul class="lista so-movel">
        @for (l of ordenadas(); track chave()(l)) {
          <li>
            @if (link(); as f) {
              <a class="item" [routerLink]="f(l)"><ng-container *ngTemplateOutlet="cartao; context: { $implicit: l }" /></a>
            } @else {
              <div class="item"><ng-container *ngTemplateOutlet="cartao; context: { $implicit: l }" /></div>
            }
          </li>
        }
      </ul>
      <div class="tabela-wrap so-desktop">
        <table>
          <thead>
            <tr>
              @for (c of colunas(); track c.chave) {
                <th [class.num]="ehNumero(c)" [class.ordena]="c.ordenavel !== false" (click)="ordenar(c)"
                    [attr.aria-sort]="ordem().chave === c.chave ? (ordem().dir === 1 ? 'ascending' : 'descending') : null">
                  {{ c.rotulo }}@if (ordem().chave === c.chave) { {{ ordem().dir === 1 ? '▲' : '▼' }} }
                </th>
              }
            </tr>
          </thead>
          <tbody>
            @for (l of ordenadas(); track chave()(l)) {
              <tr>
                @for (c of colunas(); track c.chave; let i = $index) {
                  <td [class.num]="ehNumero(c)" [class]="classeSinal(c.valor(l), c.formato)">
                    @if (i === 0 && link(); as f) { <a [routerLink]="f(l)">{{ formatar(c.valor(l), c.formato) }}</a> }
                    @else { {{ formatar(c.valor(l), c.formato) }} }
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
    <ng-template #cartao let-l>
      <span class="t">{{ texto(l, 'titulo') }}</span><span class="v">{{ texto(l, 'valor') }}</span>
      <span class="s">{{ texto(l, 'detalhe') }}</span><span class="x" [class]="sinal(l, 'resultado')">{{ texto(l, 'resultado') }}</span>
    </ng-template>
  `,
})
export class TabelaDadosComponent<T> {
  readonly colunas = input.required<Coluna<T>[]>();
  readonly linhas = input.required<T[]>();
  /** Identifica cada linha (para o Angular não recriar a lista a cada atualização). */
  readonly chave = input<(linha: T) => unknown>((l) => l);
  /** Rota ao tocar na linha (celular) ou clicar na 1ª coluna (desktop). */
  readonly link = input<((linha: T) => unknown[]) | null>(null);
  readonly vazio = input('Nada para mostrar.');

  protected readonly ordem = signal<{ chave: string | null; dir: 1 | -1 }>({ chave: null, dir: 1 });
  protected readonly formatar = formatar;
  protected readonly classeSinal = classeSinal;

  protected readonly ordenadas = computed(() => {
    const { chave, dir } = this.ordem();
    const c = this.colunas().find((x) => x.chave === chave);
    if (!c) return this.linhas();
    return [...this.linhas()].sort((a, b) => {
      const va = c.valor(a);
      const vb = c.valor(b);
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      return (typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), 'pt-BR')) * dir;
    });
  });

  protected ordenar(c: Coluna<T>) {
    if (c.ordenavel === false) return;
    // números começam do maior para o menor; textos de A a Z
    this.ordem.update((o) => (o.chave === c.chave ? { chave: c.chave, dir: o.dir === 1 ? -1 : 1 } : { chave: c.chave, dir: this.ehNumero(c) ? -1 : 1 }));
  }

  protected ehNumero(c: Coluna<T>) {
    return !!c.formato && c.formato !== 'texto' && c.formato !== 'data';
  }

  private doCartao(onde: Coluna<T>['cartao']) {
    return this.colunas().filter((c) => (c.cartao ?? 'oculto') === onde);
  }
  protected texto(l: T, onde: Coluna<T>['cartao']) {
    return this.doCartao(onde).map((c) => formatar(c.valor(l), c.formato)).join(' · ');
  }
  /** Cor do resultado no cartão: segue a 1ª coluna com sinal. */
  protected sinal(l: T, onde: Coluna<T>['cartao']) {
    const c = this.doCartao(onde).find((x) => x.formato?.endsWith('-sinal'));
    return c ? classeSinal(c.valor(l), c.formato) : '';
  }
}
