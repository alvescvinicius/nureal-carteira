import { HttpClient } from '@angular/common/http';
import { DestroyRef, inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConfigAgente, DetalhePesquisa, IdProvedor, LimitesAgente, LimitesPesquisa, PedidoPesquisa, Proposta } from './agente';
import { API } from './api.service';

export const AGENTE = `${API}/agente`;

/** Repete `fn` enquanto `quando()` valer e a aba estiver visível. Chamar no construtor; para sozinho ao sair da tela. */
export function acompanhar(quando: () => boolean, fn: () => unknown, ms: number) {
  const t = setInterval(() => document.visibilityState === 'visible' && quando() && fn(), ms);
  inject(DestroyRef).onDestroy(() => clearInterval(t));
}

/* ---------- Escritas ---------- */

@Injectable({ providedIn: 'root' })
export class AgenteService {
  private readonly http = inject(HttpClient);

  salvarConfig(d: { ativo?: boolean; provedor?: IdProvedor; modelo?: string; limites?: LimitesAgente; lerCarteira?: boolean }) {
    return firstValueFrom(this.http.put<ConfigAgente>(`${AGENTE}/config`, d));
  }
  salvarChave(p: IdProvedor, chave: string) {
    return firstValueFrom(this.http.put<ConfigAgente>(`${AGENTE}/config/chaves/${p}`, { chave }));
  }
  removerChave(p: IdProvedor) {
    return firstValueFrom(this.http.delete<ConfigAgente>(`${AGENTE}/config/chaves/${p}`));
  }
  testar() {
    return firstValueFrom(this.http.post<ConfigAgente>(`${AGENTE}/config/testar`, {}));
  }

  criar(d: PedidoPesquisa) {
    return firstValueFrom(this.http.post<DetalhePesquisa>(`${AGENTE}/pesquisas`, d));
  }
  excluir(id: number) {
    return firstValueFrom(this.http.delete<void>(`${AGENTE}/pesquisas/${id}`));
  }
  iniciar(id: number, impressao: string) {
    return firstValueFrom(this.http.post<DetalhePesquisa>(`${AGENTE}/pesquisas/${id}/iniciar`, { impressao }));
  }
  cancelar(id: number) {
    return firstValueFrom(this.http.post<DetalhePesquisa>(`${AGENTE}/pesquisas/${id}/cancelar`, {}));
  }
  retomar(id: number, limites?: Partial<LimitesPesquisa>) {
    return firstValueFrom(this.http.post<DetalhePesquisa>(`${AGENTE}/pesquisas/${id}/retomar`, limites ? { limites } : {}));
  }

  aprovar(p: Proposta, nome: string) {
    return firstValueFrom(this.http.post<{ cenarioId: number; novo: boolean }>(`${AGENTE}/propostas/${p.id}/aprovar`, { impressao: p.impressao, nome }));
  }
  rejeitar(id: number) {
    return firstValueFrom(this.http.post<void>(`${AGENTE}/propostas/${id}/rejeitar`, {}));
  }

  perguntar(texto: string, conversaId: number | null, pesquisaId: number | null) {
    return firstValueFrom(conversaId
      ? this.http.post<{ conversaId: number }>(`${AGENTE}/conversas/${conversaId}/mensagens`, { texto })
      : this.http.post<{ conversaId: number }>(`${AGENTE}/conversas`, pesquisaId ? { texto, pesquisaId } : { texto }));
  }
  excluirConversa(id: number) {
    return firstValueFrom(this.http.delete<void>(`${AGENTE}/conversas/${id}`));
  }
}
