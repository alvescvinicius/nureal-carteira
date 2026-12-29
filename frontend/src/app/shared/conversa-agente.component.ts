import { Component, computed, effect, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { Conversa, ResumoConversa } from '../core/agente';
import { AGENTE, AgenteService, acompanhar } from '../core/agente.service';
import { msgErro } from '../core/api.service';
import { recurso } from '../core/atualizacao';
import { TelaService } from '../core/tela.service';
import { FolhaComponent } from '../ui/folha.component';
import { TextoAgenteComponent } from './texto-agente.component';

const SUGESTOES = ['Qual cenário caiu menos no último ano, e por quê?', 'Que regras do catálogo servem para reduzir a queda?', 'Como a minha carteira se compara ao CDI este ano?'];
const SUGESTOES_PESQUISA = ['Resuma o que esta pesquisa concluiu.', 'Por que os experimentos descartados não passaram?', 'O que vale testar a seguir?'];

/** Conversa com o agente. Aqui ele só consulta: não testa, não cria e não muda nada. */
@Component({
  selector: 'app-conversa-agente',
  imports: [FolhaComponent, TextoAgenteComponent],
  template: `
    <section class="card">
      <div class="titulo-lista"><h2>{{ conversa.value()?.titulo ?? (pesquisa() ? 'Sobre a pesquisa ' + pesquisa() : 'Nova conversa') }}</h2>
        <span class="acoes">
          @if (id()) { <button class="btn btn-mini" type="button" (click)="id.set(null)">Nova</button> }
          @if (lista.value()?.length) { <button class="btn btn-mini" type="button" (click)="abrirLista.set(true)">Anteriores</button> }
        </span></div>
      @if (!id()) {
        <p class="pequeno suave">Pergunte sobre cenários, estratégias e pesquisas. Nesta conversa o agente só consulta os dados: não cria nem muda nada.</p>
        <div class="sugestoes">@for (s of sugestoes(); track s) { <button class="btn" type="button" [disabled]="enviando() || !ativo()" (click)="enviar(s)">{{ s }}</button> }</div>
      }
      <div class="mensagens" aria-live="polite">
        @for (m of conversa.value()?.mensagens ?? []; track m.id) {
          <div class="msg" [class.minha]="m.autor === 'PESSOA'" [class.falhou]="m.situacao === 'FALHOU'">
            @if (m.situacao === 'RESPONDENDO') { <span class="suave">Consultando os dados…</span> }
            @else if (m.autor === 'PESSOA') { <span class="texto">{{ m.texto }}</span> }
            @else { <app-texto-agente [texto]="m.texto" /> }
            @if (m.consultas.length) { <small class="suave">Consultou {{ nomesConsultas(m.consultas) }}</small> }
          </div>
        }
      </div>
      @if (erro()) { <div class="aviso aviso-erro">{{ erro() }}</div> }
      <form #fim (submit)="$event.preventDefault(); enviar(tx.value, tx)">
        <textarea #tx rows="2" maxlength="4000" aria-label="Mensagem" [placeholder]="ativo() ? 'Escreva sua pergunta' : 'Ligue o agente em Ajustes para conversar'" [disabled]="!ativo()" (keydown.enter)="tecla($any($event), tx)"></textarea>
        <button class="btn btn-primario" type="submit" [disabled]="!ativo() || enviando() || respondendo()">Enviar</button>
      </form>
    </section>
    @if (abrirLista()) {
      <app-folha titulo="Conversas" (fechar)="abrirLista.set(false)">
        <ul class="lista">@for (c of lista.value() ?? []; track c.id) {
          <li class="linha"><button class="item" type="button" (click)="id.set(c.id); abrirLista.set(false)"><span class="t">{{ c.titulo }}</span></button><button class="btn btn-mini" type="button" [attr.aria-label]="'Excluir ' + c.titulo" (click)="excluir(c)">Excluir</button></li>
        }</ul>
      </app-folha>
    }
  `,
  styles: `
    h2 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; } .titulo-lista .acoes { flex: none; flex-wrap: nowrap; }
    .sugestoes { display: grid; gap: 8px; margin: 12px 0; } .sugestoes .btn { justify-content: flex-start; white-space: normal; text-align: left; font-weight: 500; border-radius: var(--raio-controle); }
    .mensagens { display: grid; gap: 10px; margin: 12px 0; }
    .msg { min-width: 0; } .msg small { display: block; margin-top: 4px; font-size: 12px; }
    .minha { justify-self: end; max-width: 88%; padding: 9px 13px; border-radius: 14px; background: var(--cor-acao-suave); font-size: 14px; }
    .falhou { color: var(--cor-negativo); } .texto { white-space: pre-wrap; overflow-wrap: anywhere; }
    form { display: flex; gap: 8px; align-items: flex-end; } textarea { flex: 1; resize: vertical; }
    .linha { display: flex; align-items: center; gap: 8px; }
  `,
})
export class ConversaAgenteComponent {
  readonly ativo = input(false);
  /** Pesquisa de que se fala: a conversa nova já começa com ela no contexto. */
  readonly pesquisa = input<number | null>(null);
  private readonly agente = inject(AgenteService);
  private readonly tela = inject(TelaService);
  protected readonly celular = matchMedia('(pointer: coarse)').matches;
  protected readonly id = signal<number | null>(null);
  protected readonly enviando = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly abrirLista = signal(false);
  protected readonly lista = recurso<ResumoConversa[]>(() => `${AGENTE}/conversas`);
  protected readonly conversa = recurso<Conversa>(() => (this.id() ? `${AGENTE}/conversas/${this.id()}` : undefined));
  protected readonly respondendo = computed(() => !!this.conversa.value()?.mensagens.some((m) => m.situacao === 'RESPONDENDO'));
  protected readonly sugestoes = computed(() => (this.pesquisa() ? SUGESTOES_PESQUISA : SUGESTOES));
  private readonly fim = viewChild.required<ElementRef<HTMLElement>>('fim');

  constructor() {
    acompanhar(() => this.respondendo(), () => this.conversa.reload(), 2000);
    effect(() => {
      if (this.conversa.value()?.mensagens.length) setTimeout(() => this.fim().nativeElement.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    });
  }

  protected nomesConsultas(l: { nome: string }[]) {
    return [...new Set(l.map((c) => c.nome.replace(/_/g, ' ')))].join(', ');
  }
  /** Enter envia no computador; no celular, e com Shift, quebra a linha. */
  protected tecla(e: KeyboardEvent, campo: HTMLTextAreaElement) {
    if (e.shiftKey || e.isComposing || this.celular) return;
    e.preventDefault();
    void this.enviar(campo.value, campo);
  }
  protected async enviar(texto: string, campo?: HTMLTextAreaElement) {
    if (!texto.trim() || this.enviando() || this.respondendo()) return;
    this.enviando.set(true);
    this.erro.set(null);
    try {
      const { conversaId } = await this.agente.perguntar(texto.trim(), this.id(), this.pesquisa());
      if (campo) campo.value = '';
      if (this.id() === conversaId) this.conversa.reload();
      else this.id.set(conversaId);
      this.lista.reload();
    } catch (e) {
      this.erro.set(msgErro(e));
    } finally {
      this.enviando.set(false);
    }
  }
  protected async excluir(c: ResumoConversa) {
    this.abrirLista.set(false);
    if (!(await this.tela.confirmar('Excluir a conversa?', c.titulo, 'Excluir'))) return;
    try {
      await this.agente.excluirConversa(c.id);
      if (this.id() === c.id) this.id.set(null);
      this.lista.reload();
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
    }
  }
}
