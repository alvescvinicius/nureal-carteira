import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API, msgErro } from '../core/api.service';
import { ListaGenericaComponent, ItemListaGenerica } from '../ui/lista-generica.component';
import { FolhaComponent } from '../ui/folha.component';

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
  imports: [ListaGenericaComponent, FolhaComponent],
  template: `
    <section class="card" style="max-width: 760px; margin-top: 16px">
      <div class="cabecalho-fontes"><div><h2>Fontes de cotações</h2><span class="pequeno suave">{{ fontes().length }} configuradas · {{ ativas() }} ativas</span></div><button class="btn btn-primario" type="button" (click)="adicionando.set(true)">＋ Adicionar</button></div>
      @if (msg(); as m) { <div class="aviso" [class]="m.tipo" style="margin: 10px 0">{{ m.texto }}</div> }
      <p class="pequeno suave fontes-resumo">A ordem define a prioridade. Preço e histórico podem usar fontes diferentes.</p>
      <button class="fonte-abrir-lista" type="button" (click)="listaAberta.set(true)"><span>Gerenciar fontes e prioridade</span><b>›</b></button>
    </section>
    @if (listaAberta()) { <app-lista-generica titulo="Fontes de cotações" [itens]="itensLista()" [filtros]="filtrosFonte" primaria="＋ Adicionar fonte" [acoesLote]="semAcoes" (fechar)="listaAberta.set(false)" (acao)="acaoLista($event)" /> }
    @if (fonteAtual(); as f) {
      <section class="fonte-foco">
        <header><button class="btn" type="button" (click)="voltarLista()">‹ Fontes</button><div><h2>{{ f.nome }}</h2><span class="pequeno suave">{{ rotulo(f.tipo) }}</span></div><span class="badge" [class.badge-ok]="f.ativa">{{ f.ativa ? 'Ativa' : 'Pausada' }}</span></header>
        @if (!f.utilizavel) { <p class="aviso aviso-alerta">Sem token: esta fonte não será usada.</p> }
        <div class="fonte-chave-opcoes"><label class="check"><input type="checkbox" [checked]="f.ativa" (change)="alterar(f, { ativa: !f.ativa })" /> Ativa</label><label class="check"><input type="checkbox" [checked]="f.usarCotacao" (change)="alterar(f, { usarCotacao: !f.usarCotacao })" /> Preço do dia</label><label class="check"><input type="checkbox" [checked]="f.usarHistorico" (change)="alterar(f, { usarHistorico: !f.usarHistorico })" /> Histórico</label></div>
        @if (f.tipo !== 'yahoo') { <form class="fonte-token" (submit)="$event.preventDefault(); salvarToken(f, tk.value); tk.value = ''"><label class="campo"><span>{{ f.tipo === 'bolsai' ? 'Chave' : 'Token' }} · {{ f.tokenMascarado ?? (f.usaTokenDoServidor ? 'do servidor' : 'não configurado') }}</span><input #tk type="password" autocomplete="off" [placeholder]="f.tipo === 'brapi' ? 'Novo token' : 'Nova chave da bolsai'" /></label><button class="btn" type="submit" [disabled]="ocupado()">Salvar token</button></form> }
        <div class="fonte-foco-acoes"><button class="btn btn-primario" type="button" [disabled]="testando() === f.id" (click)="testar(f)">{{ testando() === f.id ? 'Testando…' : 'Testar fonte' }}</button><button class="btn" type="button" (click)="moverSelecionada(-1)" [disabled]="indiceAtual() === 0 || ocupado()">↑ Prioridade</button><button class="btn" type="button" (click)="moverSelecionada(1)" [disabled]="indiceAtual() + 1 >= fontes().length || ocupado()">↓ Prioridade</button><button class="btn btn-perigo" type="button" (click)="excluir(f)">Excluir</button></div>
        @if (testes()[f.id]; as t) { <div class="fonte-teste" [class.erro]="!t.cotacao.ok || !t.historico.ok"><b>{{ t.ms }} ms</b> · Preço {{ t.cotacao.ok ? 'OK · PETR4 ' + t.cotacao.preco : t.cotacao.erro }} · Histórico {{ t.historico.ok ? t.historico.pontos + ' pregões' : t.historico.erro }}</div> }
      </section>
    }
    @if (adicionando()) { <app-folha titulo="Adicionar fonte" (fechar)="adicionando.set(false)"><form class="fonte-adicionar" (submit)="$event.preventDefault(); adicionar(tipo.value, nm.value, tok.value); adicionando.set(false)"><label class="campo"><span>Provedor</span><select #tipo><option value="brapi">brapi.dev</option><option value="bolsai">bolsai</option><option value="yahoo">Yahoo Finance</option></select></label><label class="campo"><span>Nome</span><input #nm placeholder="Nome da fonte" maxlength="80" /></label><label class="campo"><span>Token ou chave</span><input #tok type="password" autocomplete="off" placeholder="Opcional" /></label><div rodape class="acoes"><button class="btn btn-primario" type="submit" [disabled]="ocupado()">Adicionar fonte</button></div></form></app-folha> }
  `,
  styles: `
    .cabecalho-fontes,.cabecalho-fontes>div,.fonte-foco header{display:flex;align-items:center;gap:10px}.cabecalho-fontes>div{display:grid;gap:3px;flex:1}.cabecalho-fontes h2,.fonte-foco h2{margin:0}.fontes-resumo{margin:8px 0}.fonte-abrir-lista{display:flex;justify-content:space-between;align-items:center;width:100%;min-height:46px;padding:0 12px;border:1px solid var(--cor-borda);border-radius:12px;background:var(--cor-superficie);color:var(--cor-texto);font:inherit;text-align:left}.fonte-abrir-lista b{font-size:20px}.fonte-foco{position:fixed;inset:0;z-index:70;display:flex;flex-direction:column;gap:16px;padding:max(14px,env(safe-area-inset-top)) 16px calc(14px + env(safe-area-inset-bottom));overflow:auto;background:var(--cor-fundo);color:var(--cor-texto)}.fonte-foco header>div{flex:1;min-width:0}.fonte-foco header .badge{flex:none}.fonte-chave-opcoes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.fonte-chave-opcoes .check{justify-content:flex-start;min-height:42px;padding:7px;border:1px solid var(--cor-borda);border-radius:11px;background:var(--cor-vidro);font-size:12px}.fonte-token{display:flex;align-items:end;gap:9px}.fonte-token .campo{flex:1}.fonte-foco-acoes{display:flex;flex-wrap:wrap;gap:8px}.fonte-teste{padding:11px;border-radius:12px;background:var(--cor-vidro);font-size:12px}.fonte-adicionar{display:grid;gap:8px}.fonte-adicionar .campo{display:grid;gap:5px}
    @media(max-width:860px){.fonte-foco{top:calc(56px + env(safe-area-inset-top));bottom:calc(var(--barra-inferior) + env(safe-area-inset-bottom));z-index:29;padding-top:12px}}
    @media(max-width:600px){.cabecalho-fontes .btn{min-height:40px;padding:8px 11px}.fonte-foco{gap:12px;padding-inline:12px}.fonte-foco header{gap:7px}.fonte-foco header>.btn{padding:8px}.fonte-chave-opcoes{grid-template-columns:1fr}.fonte-chave-opcoes .check{min-height:38px}.fonte-token{display:grid;align-items:stretch}.fonte-token>.btn{width:100%}.fonte-foco-acoes>.btn{flex:1 1 calc(50% - 8px);min-height:42px}}
    .erro { color: var(--cor-negativo); }
  `,
})
export class FontesCotacoesComponent {
  private readonly http = inject(HttpClient);
  protected readonly fontes = signal<FonteTela[]>([]);
  protected readonly listaAberta = signal(false);
  protected readonly adicionando = signal(false);
  protected readonly selecionada = signal<number | null>(null);
  protected readonly filtrosFonte = ['Todos', 'Ativa', 'Pausada'];
  protected readonly semAcoes: string[] = [];
  protected readonly ativas = computed(() => this.fontes().filter((f) => f.ativa).length);
  protected readonly itensLista = computed<ItemListaGenerica[]>(() => this.fontes().map((f, i) => ({ id: f.id, titulo: f.nome, resumo: `${f.ativa ? 'Ativa' : 'Pausada'} · ${this.rotulo(f.tipo)}`, detalhe: `${f.usarCotacao ? 'Preço' : ''}${f.usarCotacao && f.usarHistorico ? ' · ' : ''}${f.usarHistorico ? 'Histórico' : ''}`, valor: `#${i + 1}`, busca: `${f.ativa ? 'Ativa' : 'Pausada'} ${f.tipo}` })));
  protected readonly fonteAtual = computed(() => this.fontes().find((f) => f.id === this.selecionada()) ?? null);
  protected readonly indiceAtual = computed(() => this.fontes().findIndex((f) => f.id === this.selecionada()));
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

  protected acaoLista(e: { tipo: string; ids: (string | number)[] }) {
    if (e.tipo === 'primaria') { this.listaAberta.set(false); this.adicionando.set(true); return; }
    if (e.tipo === 'abrir' && e.ids.length) { this.selecionada.set(Number(e.ids[0])); this.listaAberta.set(false); }
  }
  protected voltarLista() { this.selecionada.set(null); this.listaAberta.set(true); }
  protected moverSelecionada(delta: number) { const i = this.indiceAtual(); if (i >= 0) void this.mover(i, delta); }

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
