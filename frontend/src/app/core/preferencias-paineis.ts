import { Injectable, inject, signal } from '@angular/core';
import { AuthService } from './auth';

import { chavePainel, EstadoPainel, lerEstadoPainel } from './estado-painel';

@Injectable({ providedIn: 'root' })
export class PreferenciasPaineis {
  private readonly auth = inject(AuthService);
  private readonly estados = signal<Record<string, EstadoPainel>>({});

  private chave(id: string) {
    return chavePainel(this.auth.estado()?.usuario, id);
  }

  estado(id: string, padrao: EstadoPainel = 'recolhido'): EstadoPainel {
    const chave = this.chave(id);
    if (this.estados()[chave]) return this.estados()[chave];
    try { return lerEstadoPainel(localStorage.getItem(chave), padrao); }
    catch { return padrao; }
  }

  definir(id: string, estado: EstadoPainel) {
    const chave = this.chave(id);
    this.estados.update(estados => ({ ...estados, [chave]: estado }));
    try { localStorage.setItem(chave, estado); } catch { return; }
  }

  alternar(id: string, padrao: EstadoPainel = 'recolhido') {
    this.definir(id, this.estado(id, padrao) === 'aberto' ? 'recolhido' : 'aberto');
  }
}
