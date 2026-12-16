import { Directive, input } from '@angular/core';

export type VarianteBotao = 'normal' | 'primario' | 'perigo' | 'perigo-cheio' | 'link';

/**
 * Botão do app, aplicado num <button> ou <a>. Alvo de toque de 44 px no celular.
 * Uso: <button uiBotao="primario" tamanho="mini" (click)="…">Salvar</button>
 */
@Directive({
  selector: 'button[uiBotao], a[uiBotao]',
  host: {
    '[class.btn]': "uiBotao() !== 'link'",
    '[class.btn-primario]': "uiBotao() === 'primario' || uiBotao() === 'perigo-cheio'",
    '[class.btn-perigo]': "uiBotao() === 'perigo'",
    '[class.btn-perigo-cheio]': "uiBotao() === 'perigo-cheio'",
    '[class.btn-link]': "uiBotao() === 'link'",
    '[class.btn-mini]': "tamanho() === 'mini'",
  },
})
export class BotaoDirective {
  readonly uiBotao = input<VarianteBotao | ''>('normal');
  readonly tamanho = input<'normal' | 'mini'>('normal');
}
