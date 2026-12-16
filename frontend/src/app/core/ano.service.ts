import { Injectable, signal } from '@angular/core';

/** Ano de referência global (seletor no topo). */
@Injectable({ providedIn: 'root' })
export class AnoService {
  readonly atual = new Date().getFullYear();
  readonly ano = signal(this.atual);
  readonly opcoes = Array.from({ length: 8 }, (_, i) => this.atual + 1 - i);
}
