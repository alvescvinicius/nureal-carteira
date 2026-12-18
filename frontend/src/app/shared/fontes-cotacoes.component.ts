import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API, msgErro } from '../core/api.service';

interface FonteTela {
  id: number;
  tipo: 'brapi' | 'yahoo' | 'bolsai';
  nome: string;
  ativa: boolean;
  ordem: number;
  usarCotacao: boolean;
  usarHistorico: boolean;
  tokenMascarado: string | null;
  usaTokenDoServidor: boolean;
  utilizavel: boolean;
}
interface Teste { cotacao: { ok: boolean; preco?: number; erro?: string }; historico: { ok: boolean; pontos?: number; erro?: string }; ms: number }

const ROTULO_TIPO: Record<string, string> = { brapi: 'brapi.dev', yahoo: 'Yahoo Finance (não oficial, sem chave)', bolsai: 'bolsai (chave grátis: 200 consultas/dia; histórico só no Pro)' };

/**
 * Configurações → Fontes de cotações. A ordem define quem é tentado primeiro; se uma fonte falha ou não tem o ativo,
 * a próxima é chamada. O histórico só pede às fontes os dias que ainda não estão no banco.
 */
@Component({
  selector: 'app-fontes-cotacoes',
  template: `
    <section class="card" style="max-width: 760px; margin-top: 16px">
      <h2>Fontes de cotações</h2>
      <p class="pequeno suave">Tentadas de cima para baixo: se uma falhar ou não tiver o ativo, a próxima é chamada. O histórico só busca os dias que ainda não estão no seu banco.</p>
      @if (msg(); as m) { <div class="aviso" [class]="m.tipo" style="margin: 10px 0">{{ m.texto }}</div> }
      <ul class="fontes">
        @for (f of fontes(); track f.id; let i = $index; let ultimo = $last) {
          <li [class.desligada]="!f.ativa">
            <div class="topo">
              <span class="ordem">{{ i + 1 }}</span>
              <div class="nome">
                <strong>{{ f.nome }}</strong>
                <span class="pequeno suave">{{ rotulo(f.tipo) }}</span>
                @if (f.tipo !== 'yahoo') {
                  <span class="pequeno suave">{{ f.tipo === 'bolsai' ? 'Chave' : 'Token' }}: {{ f.tokenMascarado ?? (f.usaTokenDoServidor ? 'o do servidor (BRAPI_TOKEN)' : 'nenhum') }}</span>
                }
                @if (!f.utilizavel) { <span class="pequeno erro">Sem token: não será usada.</span> }
              </div>
              <div class="acoes">
                <button class="btn btn-mini" type="button" [disabled]="i === 0 || ocupado()" (click)="mover(i, -1)" aria-label="Subir">↑</button>
                <button class="btn btn-mini" type="button" [disabled]="ultimo || ocupado()" (click)="mover(i, 1)" aria-label="Descer">↓</button>
              </div>
            </div>
            <div class="opcoes">
              <label><input type="checkbox" [checked]="f.ativa" (change)="alterar(f, { ativa: !f.ativa })" /> Ativa</label>
              <label><input type="checkbox" [checked]="f.usarCotacao" (change)="alterar(f, { usarCotacao: !f.usarCotacao })" /> Preço do dia</label>
              <label><input type="checkbox" [checked]="f.usarHistorico" (change)="alterar(f, { usarHistorico: !f.usarHistorico })" /> Histórico</label>
            </div>
            @if (f.tipo !== 'yahoo') {
              <form class="token" (submit)="$event.preventDefault(); salvarToken(f, tk.value); tk.value = ''">
                <input #tk type="password" autocomplete="off" [placeholder]="f.tipo === 'brapi' ? 'Novo token (vazio = usar o do servidor)' : 'Nova chave da bolsai'" />
                <button class="btn btn-mini" type="submit" [disabled]="ocupado()">Salvar token</button>
              </form>
            }
            <div class="rodape">
              <button class="btn btn-mini" type="button" [disabled]="testando() === f.id" (click)="testar(f)">{{ testando() === f.id ? 'Testando…' : 'Testar' }}</button>
              <button class="btn-link pequeno" type="button" (click)="excluir(f)">Excluir</button>
              @if (testes()[f.id]; as t) {
                <span class="pequeno" [class.erro]="!t.cotacao.ok || !t.historico.ok">
                  Preço: {{ t.cotacao.ok ? 'PETR4 ' + t.cotacao.preco : t.cotacao.erro }} ·
                  Histórico: {{ t.historico.ok ? t.historico.pontos + ' pregões' : t.historico.erro }} · {{ t.ms }} ms
                </span>
              }
            </div>
          </li>
        } @empty {
          <li class="suave">Nenhuma fonte: as cotações só mudam quando você informa o preço.</li>
        }
      </ul>
      <form class="nova" (submit)="$event.preventDefault(); adicionar(tipo.value, nm.value, tok.value); nm.value = ''; tok.value = ''">
        <h3>Adicionar fonte</h3>
        <div class="campos">
          <select #tipo>
            <option value="brapi">brapi.dev (token)</option>
            <option value="bolsai">bolsai (chave)</option>
            <option value="yahoo">Yahoo Finance</option>
          </select>
          <input #nm placeholder="Nome (ex.: brapi conta 2)" maxlength="80" />
          <input #tok type="password" autocomplete="off" placeholder="Token ou chave" />
          <button class="btn btn-primario" type="submit" [disabled]="ocupado()">Adicionar</button>
        </div>
      </form>
    </section>
  `,
  styles: `
    .fontes { list-style: none; padding: 0; margin: 12px 0 0; display: grid; gap: 10px; }
    .fontes > li { border: 1px solid var(--borda, #ddd); border-radius: 10px; padding: 10px 12px; display: grid; gap: 8px; }
    .fontes > li.desligada { opacity: 0.6; }
    .topo { display: flex; align-items: center; gap: 10px; }
    .ordem { width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; font-weight: 600; background: var(--fundo-suave, #eee); }
    .nome { display: grid; flex: 1; }
    .acoes { display: flex; gap: 4px; }
    .opcoes { display: flex; flex-wrap: wrap; gap: 14px; }
    .opcoes label { display: flex; align-items: center; gap: 6px; }
    .token, .rodape, .campos { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .token input { flex: 1; min-width: 200px; }
    .nova { margin-top: 16px; }
    .campos input { flex: 1; min-width: 140px; }
    .erro { color: var(--negativo, #c0392b); }
  `,
})
export class FontesCotacoesComponent {
  private readonly http = inject(HttpClient);
  protected readonly fontes = signal<FonteTela[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly testando = signal<number | null>(null);
  protected readonly testes = signal<Record<number, Teste>>({});
  protected readonly msg = signal<{ tipo: string; texto: string } | null>(null);
  private readonly url = `${API}/fontes-cotacoes`;

  constructor() {
    void this.executar(() => firstValueFrom(this.http.get<{ fontes: FonteTela[] }>(this.url)));
  }

  protected rotulo(tipo: string) {
    return ROTULO_TIPO[tipo] ?? tipo;
  }

  private async executar(fn: () => Promise<{ fontes: FonteTela[] }>, ok?: string) {
    this.ocupado.set(true);
    try {
      this.fontes.set((await fn()).fontes);
      this.msg.set(ok ? { tipo: 'aviso-ok', texto: ok } : null);
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected alterar(f: FonteTela, d: Partial<Pick<FonteTela, 'ativa' | 'usarCotacao' | 'usarHistorico'>>) {
    return this.executar(() => firstValueFrom(this.http.put<{ fontes: FonteTela[] }>(`${this.url}/${f.id}`, d)));
  }

  protected salvarToken(f: FonteTela, token: string) {
    return this.executar(
      () => firstValueFrom(this.http.put<{ fontes: FonteTela[] }>(`${this.url}/${f.id}`, { token: token.trim() || null })),
      token.trim() ? 'Token salvo.' : 'Token apagado: a fonte usa o do servidor, se houver.',
    );
  }

  protected mover(i: number, delta: number) {
    const ids = this.fontes().map((f) => f.id);
    [ids[i], ids[i + delta]] = [ids[i + delta], ids[i]];
    return this.executar(() => firstValueFrom(this.http.put<{ fontes: FonteTela[] }>(`${this.url}/ordem`, { ids })));
  }

  protected excluir(f: FonteTela) {
    if (!confirm(`Excluir a fonte "${f.nome}"?`)) return;
    return this.executar(() => firstValueFrom(this.http.delete<{ fontes: FonteTela[] }>(`${this.url}/${f.id}`)), 'Fonte excluída.');
  }

  protected adicionar(tipo: string, nome: string, token: string) {
    const n = nome.trim() || ({ yahoo: 'Yahoo Finance', bolsai: 'bolsai' } as Record<string, string>)[tipo] || 'brapi';
    return this.executar(
      () => firstValueFrom(this.http.post<{ fontes: FonteTela[] }>(this.url, { tipo, nome: n, token: token.trim() || null, usarHistorico: tipo !== 'bolsai' })),
      `Fonte "${n}" adicionada no fim da lista.`,
    );
  }

  protected async testar(f: FonteTela) {
    this.testando.set(f.id);
    try {
      const t = await firstValueFrom(this.http.post<Teste>(`${this.url}/${f.id}/testar`, {}));
      this.testes.update((m) => ({ ...m, [f.id]: t }));
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
    } finally {
      this.testando.set(null);
    }
  }
}
