import { Component, input, model } from '@angular/core';
import { ConfigFatia } from '../core/laboratorio';

/** Formulário da fatia do patrimônio de uma estratégia: sem fatia, % do patrimônio ou valor em R$. */
export interface FatiaForm {
  tipo: '' | 'PCT' | 'VALOR';
  valor: string;
}

export const SEM_FATIA: FatiaForm = { tipo: '', valor: '' };

export const fatiaDoForm = (f: FatiaForm): ConfigFatia | null => {
  const valor = Number(String(f.valor).replace(',', '.'));
  return f.tipo && valor > 0 ? { tipo: f.tipo, valor } : null;
};

export const formDaFatia = (f: ConfigFatia | null | undefined): FatiaForm => (f ? { tipo: f.tipo, valor: String(f.valor) } : { ...SEM_FATIA });

@Component({
  selector: 'app-fatia',
  template: `
    <div class="form-linha">
      <div class="campo">
        <label [for]="id() + '-tipo'">Fatia do patrimônio</label>
        <select [id]="id() + '-tipo'" #t (change)="valor.set({ ...valor(), tipo: $any(t.value) })">
          <option value="" [selected]="valor().tipo === ''">Sem fatia (divide o resto)</option>
          <option value="PCT" [selected]="valor().tipo === 'PCT'">% do patrimônio</option>
          <option value="VALOR" [selected]="valor().tipo === 'VALOR'">Valor fixo (R$)</option>
        </select>
      </div>
      @if (valor().tipo) {
        <div class="campo">
          <label [for]="id() + '-valor'">{{ valor().tipo === 'PCT' ? 'Percentual (%)' : 'Valor (R$)' }}</label>
          <input [id]="id() + '-valor'" type="number" inputmode="decimal" min="0" [max]="valor().tipo === 'PCT' ? 100 : null" step="any" style="width: 130px"
            [value]="valor().valor" #v (input)="valor.set({ ...valor(), valor: v.value })" />
        </div>
      }
    </div>
    <p class="pequeno suave" style="margin-top: 6px">
      @if (valor().tipo) {
        A estratégia opera só com a parte dela (caixa e posições próprios), separada do resto do cenário.
        {{ valor().tipo === 'PCT' ? 'Aportes manuais seguintes também são divididos por essa %.' : 'O valor sai do caixa livre no dia em que ela começa.' }}
      } @else {
        Sem fatia, ela usa o caixa e as posições que não são de nenhuma fatia, junto com as outras estratégias sem fatia.
      }
    </p>
  `,
})
export class FatiaComponent {
  readonly id = input('fatia');
  readonly valor = model<FatiaForm>({ ...SEM_FATIA });
}
