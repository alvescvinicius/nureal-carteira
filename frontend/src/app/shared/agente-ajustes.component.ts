import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, computed, ElementRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ConfigAgente, fmtNum, fmtUSD, IdProvedor, LimitesAgente } from '../core/agente';
import { AGENTE, AgenteService } from '../core/agente.service';
import { msgErro } from '../core/api.service';
import { FORMATOS } from '../core/formatos';
import { TelaService } from '../core/tela.service';
import { SegmentosComponent } from '../ui/segmentos.component';

const OUTRO = '__outro';
const LIMITES: { chave: keyof LimitesAgente; rotulo: string; passo: string }[] = [
  { chave: 'custoMensalUsd', rotulo: 'Por mês, no total (US$)', passo: '1' },
  { chave: 'custoPesquisaUsd', rotulo: 'Por pesquisa (US$)', passo: '0.5' },
  { chave: 'chamadasPesquisa', rotulo: 'Chamadas ao modelo por pesquisa', passo: '1' },
  { chave: 'simulacoesPesquisa', rotulo: 'Simulações por pesquisa', passo: '100' },
  { chave: 'experimentosPesquisa', rotulo: 'Experimentos por pesquisa', passo: '1' },
  { chave: 'minutosPesquisa', rotulo: 'Minutos por pesquisa', passo: '5' },
];

/** Ajustes → Agente de pesquisa: provedor, chave, limites de gasto e o que ele pode ler. */
@Component({
  selector: 'app-agente-ajustes',
  imports: [RouterLink, SegmentosComponent, ...FORMATOS],
  template: `
    <section class="card" id="agente">
      <div class="topo"><h2>Agente de pesquisa</h2>@if (config(); as c) { <span class="badge" [class.badge-ok]="c.ativo">{{ c.ativo ? 'Ligado' : 'Desligado' }}</span> }</div>
      @if (semLogin()) { <p class="pequeno suave">O agente guarda chaves e gastos por pessoa e só funciona com login. <a routerLink="/login" [queryParams]="{ voltar: '/conta' }">Entrar</a></p> }
      @else if (msg() && !config()) { <p class="pequeno suave">{{ msg()!.texto }}</p> }
      @if (config(); as c) {
        <p class="pequeno suave">Pesquisa estratégias com IA usando a sua chave de API, cobrada à parte pelo provedor. Assinaturas de chat, como ChatGPT Plus ou Claude Pro, não incluem a API.</p>
        <app-segmentos rotulo="Provedor" [opcoes]="opcoes()" [valor]="c.provedor" (valorChange)="salvar({ provedor: $event })" />
        @if (atual(); as p) {
          <form (submit)="$event.preventDefault(); salvarChave(p.id, ch.value, ch)">
            <div class="campo"><label for="ag-chave">Chave de API · {{ p.chaveFinal ? 'guardada, termina em ' + p.chaveFinal : 'não informada' }}</label>
              <div class="linha"><input id="ag-chave" #ch type="password" autocomplete="off" spellcheck="false" [placeholder]="p.chaveFinal ? 'Trocar a chave' : 'Colar a chave'" /><button class="btn" type="submit" [disabled]="ocupado()">Salvar</button></div>
              <small class="suave">Fica cifrada no servidor e não volta para a tela. @if (p.ondeCriar) { <a [href]="p.ondeCriar" target="_blank" rel="noopener">Criar chave do {{ p.nome }}</a> }</small></div>
          </form>
          <div class="campo"><label for="ag-modelo">Modelo</label>
            <select id="ag-modelo" [disabled]="ocupado()" #mo (change)="mo.value === outro ? digitando.set(true) : salvar({ modelo: mo.value })">
              @for (m of p.modelos; track m) { <option [value]="m" [selected]="m === p.modelo && !digitando()">{{ m }}</option> }
              <option [value]="outro" [selected]="digitando()">Outro…</option>
            </select>
            @if (digitando()) { <div class="linha"><input #om aria-label="Nome do modelo" autocapitalize="none" spellcheck="false" placeholder="Nome exato do modelo" /><button class="btn" type="button" [disabled]="!om.value.trim() || ocupado()" (click)="salvar({ modelo: om.value.trim() })">Usar</button></div> }
            <small class="suave">{{ p.precoConhecido ? 'Preço' : 'Preço desconhecido; para não passar do limite, conta como' }} US$ {{ n(p.preco.entrada) }} por milhão de tokens lidos e US$ {{ n(p.preco.saida) }} escritos.</small></div>
          @if (msg(); as m) { <div class="aviso" [class]="m.tipo">{{ m.texto }}</div> }
          @if (p.conectado && p.ferramentas === false) { <div class="aviso aviso-alerta">A chave funciona, mas este modelo não usou as ferramentas de pesquisa no teste. Escolha outro modelo.</div> }
          <div class="acoes">
            <button class="btn" type="button" [disabled]="!p.chaveFinal || ocupado()" (click)="testar()">{{ testando() ? 'Testando…' : 'Testar conexão' }}</button>
            @if (p.chaveFinal) { <button class="btn btn-perigo" type="button" [disabled]="ocupado()" (click)="remover(p.id, p.nome)">Remover chave</button> }
            @if (p.conectado && p.ferramentas) { <span class="pequeno pos">Conexão testada</span> }
          </div>
          <label class="linha-check"><span>Ligar o agente<small>{{ p.chaveFinal ? 'Libera as pesquisas e a conversa no Laboratório.' : 'Primeiro salve a chave de API.' }}</small></span><input type="checkbox" [checked]="c.ativo" [disabled]="ocupado() || (!c.ativo && !p.chaveFinal)" #at (change)="ligar(at)" /></label>
        }
        <label class="linha-check"><span>Pode ler a minha carteira<small>Quando você pede, posições e valores vão para o provedor escolhido. Seu nome e seu e-mail não vão.</small></span><input type="checkbox" [checked]="c.lerCarteira" [disabled]="ocupado()" (change)="salvar({ lerCarteira: !c.lerCarteira })" /></label>
        <div class="linha-check gasto"><span>Gasto estimado no mês<small>{{ c.consumoMes.chamadas | plural: 'chamada' : 'chamadas' }} ao modelo</small></span><b class="num">{{ usd(c.consumoMes.custoUsd) }} de {{ usd(c.limites.custoMensalUsd) }}</b></div>
        <details class="nota"><summary>Limites de gasto</summary>
          <form class="form-linha" (submit)="$event.preventDefault(); salvarLimites()">
            @for (l of limites; track l.chave) {
              <div class="campo"><label [for]="'ag-' + l.chave">{{ l.rotulo }}</label><input [id]="'ag-' + l.chave" type="number" inputmode="decimal" [min]="c.faixas[l.chave].minimo" [max]="c.faixas[l.chave].maximo" [step]="l.passo" [value]="rascunho()[l.chave] ?? c.limites[l.chave]" #li (input)="editar(l.chave, li.value)" /></div>
            }
            <button class="btn" type="submit" [disabled]="ocupado()">Salvar limites</button>
          </form>
          <p class="pequeno suave">O gasto é calculado pela tabela de preços do provedor e pode diferir da fatura. Ao chegar no limite, a pesquisa para e dá para retomar.</p>
        </details>
      }
    </section>
  `,
  styles: `
    :host { display: block; scroll-margin-top: 72px; }
    .topo { display: flex; align-items: center; justify-content: space-between; gap: 12px; } .topo h2 { margin: 0; }
    .campo { margin-bottom: 12px; } .campo select { width: 100%; } .campo small { line-height: 1.4; }
    .linha { display: flex; gap: 8px; } .linha input { flex: 1; min-width: 0; }
    .aviso { margin: 0 0 12px; }
    .linha-check { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 56px; padding: 8px 0; margin-top: 8px; border-top: 1px solid var(--cor-borda); font-size: 15px; font-weight: 500; cursor: pointer; }
    .linha-check + .linha-check { margin-top: 0; }
    .linha-check small { display: block; color: var(--cor-texto-suave); font-size: 12px; font-weight: 400; }
    .linha-check input { flex: none; width: 22px; height: 22px; } .gasto { cursor: default; } .gasto b { font-size: 14px; white-space: nowrap; }
    .form-linha { margin-top: 10px; } .form-linha .campo { flex: 1 1 220px; margin: 0; }
  `,
})
export class AgenteAjustesComponent {
  private readonly http = inject(HttpClient);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly agente = inject(AgenteService);
  private readonly tela = inject(TelaService);
  protected readonly usd = fmtUSD;
  protected readonly n = fmtNum;
  protected readonly outro = OUTRO;
  protected readonly limites = LIMITES;
  protected readonly config = signal<ConfigAgente | null>(null);
  protected readonly semLogin = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly testando = signal(false);
  protected readonly digitando = signal(false);
  protected readonly msg = signal<{ tipo: string; texto: string } | null>(null);
  protected readonly rascunho = signal<Partial<Record<keyof LimitesAgente, string>>>({});
  protected readonly atual = computed(() => this.config()?.provedores.find((p) => p.id === this.config()!.provedor) ?? null);
  protected readonly opcoes = computed(() => (this.config()?.provedores ?? []).map((p) => ({ id: p.id, rotulo: p.nome })));

  constructor() {
    void this.executar(() => firstValueFrom(this.http.get<ConfigAgente>(`${AGENTE}/config`))).then(() => {
      // veio de "Configurar em Ajustes": o cartão só tem a altura final depois de carregar
      if (location.hash === '#agente') setTimeout(() => this.el.nativeElement.scrollIntoView({ block: 'start' }));
    });
  }

  private async executar(fn: () => Promise<ConfigAgente>, ok?: string): Promise<boolean> {
    this.ocupado.set(true);
    this.msg.set(null);
    try {
      this.config.set(await fn());
      if (ok) this.msg.set({ tipo: 'aviso-ok', texto: ok });
      return true;
    } catch (e) {
      if (e instanceof HttpErrorResponse && e.status === 401) this.semLogin.set(true);
      else this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e) });
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async salvar(d: Parameters<AgenteService['salvarConfig']>[0]) {
    if (await this.executar(() => this.agente.salvarConfig(d))) this.digitando.set(false);
  }
  protected async ligar(caixa: HTMLInputElement) {
    const ativo = caixa.checked;
    if (!(await this.executar(() => this.agente.salvarConfig({ ativo }), ativo ? 'Agente ligado. Ele está no Laboratório, na aba Agente.' : 'Agente desligado.'))) caixa.checked = !ativo;
  }
  protected async salvarChave(p: IdProvedor, chave: string, campo: HTMLInputElement) {
    if (!chave.trim()) return;
    if (await this.executar(() => this.agente.salvarChave(p, chave.trim()), 'Chave guardada. Teste a conexão antes de ligar.')) campo.value = '';
  }
  protected async remover(p: IdProvedor, nome: string) {
    if (!(await this.tela.confirmar(`Remover a chave do ${nome}?`, 'O agente fica desligado até você informar outra.', 'Remover'))) return;
    await this.executar(() => this.agente.removerChave(p), 'Chave removida.');
  }
  protected async testar() {
    this.testando.set(true);
    await this.executar(() => this.agente.testar());
    this.testando.set(false);
  }
  protected editar(k: keyof LimitesAgente, v: string) {
    this.rascunho.update((r) => ({ ...r, [k]: v }));
  }
  protected async salvarLimites() {
    const c = this.config()!;
    const limites = Object.fromEntries(LIMITES.map((l) => [l.chave, Number(this.rascunho()[l.chave] ?? c.limites[l.chave])])) as unknown as LimitesAgente;
    if (await this.executar(() => this.agente.salvarConfig({ limites }), 'Limites salvos.')) this.rascunho.set({});
  }
}
