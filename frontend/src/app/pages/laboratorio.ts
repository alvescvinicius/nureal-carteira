import { recurso } from '../core/atualizacao';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { msgErro } from '../core/api.service';
import { CenarioResumo, Estrategia, LAB, LaboratorioService, resumoParametros, TipoEstrategia } from '../core/laboratorio';
import { EstadoComponent } from '../shared/estado.component';
import { FORMATOS, hojeISO, sinalClasse } from '../shared/formatos';
import { ParametrosComponent } from '../shared/parametros.component';
import { ExplicacaoComponent } from '../shared/explicacao.component';

@Component({
  selector: 'app-laboratorio',
  imports: [RouterLink, EstadoComponent, ParametrosComponent, ExplicacaoComponent, ...FORMATOS],
  template: `
    <header class="page-header">
      <div>
        <h1>Laboratório</h1>
        <p class="suave">Carteiras virtuais que acompanham as cotações reais. Opere à mão ou associe uma estratégia; nada aqui mexe na sua carteira real.
          As estratégias rodam sozinhas a cada pregão fechado.</p>
      </div>
      <div class="acoes">
        <a class="btn so-desktop" routerLink="/comparador">Comparar com a carteira real</a>
        <button class="btn btn-primario" type="button" (click)="atualizarTudo()" [disabled]="ocupado()">{{ ocupado() ? 'Atualizando…' : 'Atualizar cotações e executar' }}</button>
      </div>
    </header>
    @if (automatica.value()?.ultima; as u) {
      @if (u.novas) {
        <div class="aviso aviso-ok">Estratégias rodaram sozinhas até {{ u.ate | dataBr }}: {{ u.novas }} operação(ões) nova(s) —
          @for (c of u.cenarios; track c.id; let ult = $last) { @if (c.novas) { <a [routerLink]="['/laboratorio', c.id]">{{ c.nome }}</a> ({{ c.novas }}){{ ult ? '' : ' · ' }} } }</div>
      }
    }
    @if (msg(); as m) { <div class="aviso" [class]="m.tipo">{{ m.texto }}@for (a of m.lista; track $index) { <div class="pequeno">• {{ a }}</div> }</div> }

    <section class="card">
      <div class="page-header" style="margin-bottom: 8px">
        <h2 style="margin: 0">Cenários</h2>
        <label class="check pequeno"><input type="checkbox" [checked]="verArquivados()" (change)="verArquivados.set(!verArquivados())" /> Mostrar arquivados</label>
      </div>
      <app-estado [carregando]="cenarios.isLoading()" [erro]="cenarios.error()" />
      @if (lista().length) {
        <ul class="lista-cenarios so-movel">
          @for (c of lista(); track c.id) {
            <li [class.inativa]="c.arquivada">
              <a class="cenario-item" [routerLink]="['/laboratorio', c.id]">
                <div class="linha-dupla">
                  <strong>{{ c.nome }}</strong>
                  <strong class="num" [class]="cls(c.metricas?.rentabilidade)">{{ c.metricas?.rentabilidade | pct: true }}</strong>
                </div>
                <div class="linha-dupla pequeno suave">
                  <span>@if (ativasDe(c).length) { @for (e of ativasDe(c); track e.id; let ult = $last) { {{ e.nome }}{{ ult ? '' : ', ' }} } } @else { Manual }</span>
                  <span class="num">{{ c.patrimonio | brl }}</span>
                </div>
                <div class="metricas-mini pequeno">
                  <span><em>CDI</em> {{ c.metricas?.percentualCdi | pct }}</span>
                  <span><em>Queda máx.</em> <span class="neg">{{ c.metricas?.drawdownMaximo | pct }}</span></span>
                  <span><em>Ops</em> {{ c.operacoes }}</span>
                  <span><em>Desde</em> {{ c.dataInicio | dataBr }}</span>
                </div>
                @if (c.pendentes) { <div class="pequeno aprox" style="margin-top: 4px">{{ c.pendentes }} ordem(ns) pendente(s)</div> }
              </a>
            </li>
          }
        </ul>
        <div class="tabela-wrap so-desktop">
          <table>
            <thead>
              <tr>
                <th>Cenário</th><th>Estratégia</th><th>Início</th><th class="num">Patrimônio</th><th class="num">Caixa</th>
                <th class="num">Rentabilidade</th><th class="num">% do CDI</th><th class="num">Maior queda</th><th class="num">Operações</th>
              </tr>
            </thead>
            <tbody>
              @for (c of lista(); track c.id) {
                <tr [class.inativa]="c.arquivada">
                  <td><a [routerLink]="['/laboratorio', c.id]"><strong>{{ c.nome }}</strong></a>
                    <div class="pequeno suave">{{ c.origem === 'CLONE' ? 'Clone da carteira real' : 'Carteira zerada' }} · caixa a {{ c.caixaPctCdi }}% do CDI</div></td>
                  <td>@if (ativasDe(c).length) {
                      @for (e of ativasDe(c); track e.id) { <div>{{ e.nome }}</div> }
                      <div class="pequeno suave">@if (c.processadoAte) { avaliadas até {{ c.processadoAte | dataBr }} } @else { ainda não avaliadas }@if (c.pendentes) { · {{ c.pendentes }} ordem(ns) pendente(s) }</div>
                    } @else { <span class="suave">Manual</span> }</td>
                  <td>{{ c.dataInicio | dataBr }}</td>
                  <td class="num">{{ c.patrimonio | brl }}</td>
                  <td class="num">{{ c.caixa | brl }}</td>
                  <td class="num" [class]="cls(c.metricas?.rentabilidade)">{{ c.metricas?.rentabilidade | pct: true }}</td>
                  <td class="num">{{ c.metricas?.percentualCdi | pct }}</td>
                  <td class="num neg">{{ c.metricas?.drawdownMaximo | pct }}</td>
                  <td class="num">{{ c.operacoes }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else if (!cenarios.isLoading()) {
        <p class="vazio">Nenhum cenário ainda. Crie o primeiro abaixo: clone a sua carteira real ou comece com um capital fictício.</p>
      }
    </section>

    <details class="card recolhivel" [open]="!lista().length">
      <summary><h2>Novo cenário</h2></summary>
      <div class="form-linha">
        <div class="campo"><label for="c-nome">Nome</label><input id="c-nome" type="text" style="width: 220px" placeholder="ex.: Escalonada WRLD11" [value]="nc().nome" #n (input)="setNc('nome', n.value)" /></div>
        <div class="campo"><label for="c-origem">Começar com</label>
          <select id="c-origem" #o (change)="setNc('origem', o.value)">
            <option value="ZERADA" [selected]="nc().origem === 'ZERADA'">Capital fictício</option>
            <option value="CLONE" [selected]="nc().origem === 'CLONE'">Cópia da carteira real</option>
          </select>
        </div>
        <div class="campo"><label for="c-data">Data de início</label><input id="c-data" type="date" [max]="hoje" [value]="nc().dataInicio" #d (input)="setNc('dataInicio', d.value)" /></div>
        @if (nc().origem === 'ZERADA') {
          <div class="campo"><label for="c-cap">Capital inicial (R$)</label><input id="c-cap" type="number" min="0" step="1000" style="width: 140px" [value]="nc().capital" #c (input)="setNc('capital', c.value)" /></div>
        } @else {
          <div class="campo"><label for="c-extra">Caixa extra (R$)</label><input id="c-extra" type="number" min="0" step="1000" style="width: 130px" [value]="nc().extra" #x (input)="setNc('extra', x.value)" /></div>
          <div class="campo"><label for="c-rf">&nbsp;</label><label class="check"><input id="c-rf" type="checkbox" [checked]="nc().rf" (change)="setNc('rf', !nc().rf)" /> Incluir renda fixa (vira caixa)</label></div>
        }
        <div class="campo"><label for="c-cdi">Caixa rende (% do CDI)</label><input id="c-cdi" type="number" min="0" step="1" style="width: 100px" [value]="nc().cdi" #k (input)="setNc('cdi', k.value)" /></div>
        <div class="campo"><label for="c-custo">Custo por operação (%)</label><input id="c-custo" type="number" min="0" step="0.01" style="width: 100px" [value]="nc().custo" #t (input)="setNc('custo', t.value)" /></div>
      </div>
      <div class="campo" style="margin-top: 10px">
        <label>Estratégias <span class="suave">(nenhuma = operar à mão; várias = dividem o mesmo caixa)</span></label>
        <div class="chips">
          @for (s of estrategias.value() ?? []; track s.id) {
            @if (s.atual; as v) {
              <button class="chip" type="button" [class.ativo]="estrategiasNc().includes(v.id)" (click)="alternarEstrategiaNc(v.id)">{{ s.nome }}</button>
            }
          }
          <button class="chip" type="button" (click)="irParaNovaEstrategia()">+ Nova estratégia</button>
        </div>
        @if ((estrategias.value() ?? []).length < 2) {
          <span class="pequeno suave">Para usar mais de uma, crie outras estratégias em "+ Nova estratégia": a nova já fica marcada aqui.</span>
        }
      </div>
      <p class="pequeno suave" style="margin-top: 8px">
        @if (nc().origem === 'CLONE') { O cenário copia as posições da carteira real na data escolhida, pelo preço de mercado daquele dia; a renda fixa entra como caixa. }
        @else { O capital entra como aporte na data de início e fica em caixa até ser investido. }
        Data no passado + estratégia = <strong>backtest</strong>; depois disso o mesmo cenário segue sendo <strong>acompanhado</strong> a cada pregão.
        A estratégia decide com o fechamento do dia e executa no fechamento do pregão seguinte.
      </p>
      @if (erroNc(); as e) { <div class="aviso aviso-erro">{{ e }}</div> }
      <button class="btn btn-primario" type="button" (click)="criarCenario()" [disabled]="ocupado()">{{ ocupado() ? 'Criando…' : 'Criar cenário' }}</button>
    </details>

    <section class="card">
      <h2>Estratégias</h2>
      <details class="nota pequeno suave"><summary>Como ler</summary>Uma estratégia é um conjunto de regras com parâmetros. Ao editar, a mudança vale para todos os cenários e simulações que a usam; por padrão os cenários são refeitos desde o começo com os parâmetros novos.</details>
      @if (estrategias.value()?.length) {
        <div class="tabela-wrap">
          <table>
            <thead><tr><th>Estratégia</th><th>Tipo</th><th>Parâmetros</th><th class="num">Cenários</th><th></th></tr></thead>
            <tbody>
              @for (s of estrategias.value() ?? []; track s.id) {
                <tr>
                  <td><strong>{{ s.nome }}</strong>@if (s.descricao) { <div class="pequeno suave">{{ s.descricao }}</div> }</td>
                  <td>{{ tipoDe(s.tipo)?.nome ?? s.tipo }}</td>
                  <td class="pequeno">{{ s.atual ? resumo(s.tipo, s.atual.parametros) : '' }}</td>
                  <td class="num">{{ usos(s) }}</td>
                  <td class="num" style="white-space: nowrap">
                    <button class="btn btn-mini" type="button" (click)="editar(s)">Editar</button>
                    <button class="btn btn-mini btn-perigo" type="button" (click)="excluirEstrategia(s)" [disabled]="usos(s) > 0">Excluir</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      <h3 style="margin-top: 16px" id="nova-estrategia">{{ edicao() ? 'Editar "' + edicao()!.nome + '"' : 'Nova estratégia' }}</h3>
      <div class="form-linha" style="margin-bottom: 10px">
        <div class="campo"><label for="e-nome">Nome</label><input id="e-nome" type="text" style="width: 220px" [value]="ne().nome" #en (input)="setNe('nome', en.value)" /></div>
        <div class="campo"><label for="e-tipo">Tipo</label>
          <select id="e-tipo" #et (change)="escolherTipo(et.value)" [disabled]="!!edicao()">
            @for (t of tipos.value() ?? []; track t.tipo) { <option [value]="t.tipo" [selected]="ne().tipo === t.tipo">{{ t.nome }}</option> }
          </select>
        </div>
        <div class="campo" style="flex: 1; min-width: 220px"><label for="e-desc">Descrição (opcional)</label><input id="e-desc" type="text" maxlength="500" style="width: 100%" [value]="ne().descricao" #ed (input)="setNe('descricao', ed.value)" /></div>
      </div>
      @if (tipoAtual(); as t) {
        <p class="pequeno suave">{{ t.descricao }}</p>
        <app-parametros [campos]="t.campos" [(valor)]="params" />
        <app-explicacao [tipo]="t.tipo" [parametros]="params()" />
      }
      @if (erroNe(); as e) { <div class="aviso aviso-erro" style="margin-top: 10px">{{ e }}</div> }
      <div class="acoes" style="margin-top: 12px">
        @if (edicao()) {
          <select aria-label="Como aplicar" #ap (change)="aplicarDesde.set($any(ap.value))">
            <option value="inicio" [selected]="aplicarDesde() === 'inicio'">Refazer os cenários desde o começo</option>
            <option value="hoje" [selected]="aplicarDesde() === 'hoje'">Só daqui para frente</option>
          </select>
        }
        <button class="btn btn-primario" type="button" (click)="salvarEstrategia()" [disabled]="salvando()">{{ salvando() ? 'Salvando…' : edicao() ? 'Salvar alterações' : 'Criar estratégia' }}</button>
        @if (edicao()) { <button class="btn" type="button" (click)="cancelarEdicao()">Cancelar</button> }
      </div>
    </section>
  `,
})
export class LaboratorioPage {
  private readonly lab = inject(LaboratorioService);
  private readonly router = inject(Router);
  protected readonly cenarios = recurso<CenarioResumo[]>(() => `${LAB}/carteiras`);
  protected readonly automatica = recurso<{ ultima: { em: string; ate: string; novas: number; cenarios: { id: number; nome: string; novas: number }[] } | null }>(
    () => `${LAB}/execucao-automatica`,
  );
  protected readonly estrategias = recurso<Estrategia[]>(() => `${LAB}/estrategias`);
  protected readonly tipos = recurso<TipoEstrategia[]>(() => `${LAB}/estrategias/tipos`);
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly verArquivados = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly msg = signal<{ tipo: string; texto: string; lista: string[] } | null>(null);

  protected readonly lista = computed(() => (this.cenarios.value() ?? []).filter((c) => this.verArquivados() || !c.arquivada));

  /* ---- novo cenário ---- */
  protected readonly nc = signal({ nome: '', origem: 'ZERADA', dataInicio: hojeISO(), capital: '250000', extra: '0', rf: true, cdi: '100', custo: '0' });
  protected readonly estrategiasNc = signal<number[]>([]);
  protected alternarEstrategiaNc(versaoId: number) {
    this.estrategiasNc.update((l) => (l.includes(versaoId) ? l.filter((x) => x !== versaoId) : [...l, versaoId]));
  }
  protected irParaNovaEstrategia() {
    this.cancelarEdicao();
    document.getElementById('nova-estrategia')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => (document.getElementById('e-nome') as HTMLInputElement | null)?.focus(), 400);
  }
  protected ativasDe(c: CenarioResumo) {
    return c.estrategias.filter((e) => e.ativa);
  }
  protected readonly erroNc = signal<string | null>(null);
  protected setNc(k: string, v: unknown) {
    this.nc.update((x) => ({ ...x, [k]: v }));
  }

  protected async criarCenario() {
    const f = this.nc();
    this.erroNc.set(null);
    if (!f.nome.trim()) return this.erroNc.set('Dê um nome ao cenário.');
    this.ocupado.set(true);
    try {
      const r = await this.lab.criarCenario({
        nome: f.nome.trim(),
        origem: f.origem as 'ZERADA' | 'CLONE',
        dataInicio: f.dataInicio || undefined,
        capitalInicial: f.origem === 'ZERADA' ? Number(f.capital) : undefined,
        caixaExtra: f.origem === 'CLONE' ? Number(f.extra) || 0 : undefined,
        incluirRendaFixa: f.rf,
        caixaPctCdi: Number(f.cdi) || 0,
        custoOperacaoPct: Number(f.custo) || 0,
        estrategiaVersaoIds: this.estrategiasNc(),
      });
      await this.router.navigate(['/laboratorio', r.id], { state: { avisos: r.avisos } });
    } catch (e) {
      this.erroNc.set(msgErro(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async atualizarTudo() {
    this.ocupado.set(true);
    this.msg.set(null);
    try {
      const r = await this.lab.atualizarTudo();
      const novas = r.execucoes.reduce((s, e) => s + (e.novas ?? 0), 0);
      const erros = r.execucoes.filter((e) => e.erro).map((e) => `${e.nome}: ${e.erro}`);
      this.msg.set({
        tipo: erros.length || r.avisos.length ? 'aviso-alerta' : 'aviso-ok',
        texto: `${r.execucoes.length} estratégia(s) avaliada(s), ${novas} operação(ões) nova(s). ${r.tickers} ativo(s) acompanhados.`,
        lista: [...r.avisos, ...erros],
      });
      this.cenarios.reload();
    } catch (e) {
      this.msg.set({ tipo: 'aviso-erro', texto: msgErro(e), lista: [] });
    } finally {
      this.ocupado.set(false);
    }
  }

  /* ---- estratégias ---- */
  protected readonly ne = signal({ nome: '', tipo: 'VENDA_ESCALONADA', descricao: '' });
  protected readonly params = signal<Record<string, unknown>>({});
  protected readonly edicao = signal<Estrategia | null>(null);
  protected readonly erroNe = signal<string | null>(null);
  protected readonly tipoAtual = computed(() => this.tipoDe(this.ne().tipo));

  constructor() {
    // Quando os tipos chegam da API, o formulário começa com os parâmetros padrão do tipo escolhido
    effect(() => {
      const t = this.tipoAtual();
      if (t && !untracked(() => Object.keys(this.params()).length)) this.params.set(structuredClone(t.padrao));
    });
  }

  protected tipoDe(tipo: string) {
    return this.tipos.value()?.find((t) => t.tipo === tipo);
  }
  protected resumo(tipo: string, p: Record<string, unknown>) {
    return resumoParametros(this.tipoDe(tipo), p);
  }
  protected usos(s: Estrategia) {
    return s.versoes.reduce((n, v) => n + v.cenarios, 0);
  }
  protected setNe(k: string, v: string) {
    this.ne.update((x) => ({ ...x, [k]: v }));
  }
  protected escolherTipo(tipo: string) {
    this.setNe('tipo', tipo);
    const t = this.tipoDe(tipo);
    if (t) this.params.set(structuredClone(t.padrao));
  }
  protected editar(s: Estrategia) {
    this.edicao.set(s);
    this.ne.set({ nome: s.nome, tipo: s.tipo, descricao: s.descricao ?? '' });
    this.params.set(structuredClone(s.atual?.parametros ?? this.tipoDe(s.tipo)?.padrao ?? {}));
    this.erroNe.set(null);
  }
  protected cancelarEdicao() {
    this.edicao.set(null);
    this.ne.set({ nome: '', tipo: this.ne().tipo, descricao: '' });
    this.params.set(structuredClone(this.tipoDe(this.ne().tipo)?.padrao ?? {}));
  }

  protected readonly aplicarDesde = signal<'inicio' | 'hoje'>('inicio');
  protected readonly salvando = signal(false);

  protected async salvarEstrategia() {
    const f = this.ne();
    this.erroNe.set(null);
    if (!f.nome.trim()) return this.erroNe.set('Dê um nome à estratégia.');
    this.salvando.set(true);
    try {
      const ed = this.edicao();
      if (ed) {
        const r = await this.lab.atualizarEstrategia(ed.id, { nome: f.nome.trim(), descricao: f.descricao || null, parametros: this.params(), reprocessar: this.aplicarDesde() === 'inicio' });
        const texto = !r.mudou
          ? 'Estratégia salva (parâmetros iguais aos anteriores).'
          : r.reprocessados.length
            ? `Estratégia alterada. ${r.reprocessados.length} cenário(s) refeito(s) desde o começo com os parâmetros novos.`
            : r.cenarios.length ? `Estratégia alterada. Vale daqui para frente em ${r.cenarios.length} cenário(s).` : 'Estratégia alterada.';
        this.msg.set({ tipo: 'aviso-ok', texto, lista: [] });
        this.cancelarEdicao();
      } else {
        const nova = await this.lab.criarEstrategia({ nome: f.nome.trim(), tipo: f.tipo, descricao: f.descricao || null, parametros: this.params() });
        this.estrategiasNc.update((l) => [...l, nova.versaoId]); // já fica marcada no "Novo cenário"
        this.msg.set({ tipo: 'aviso-ok', texto: `Estratégia "${f.nome.trim()}" criada e marcada em "Novo cenário". Crie outras para combinar.`, lista: [] });
        this.ne.update((x) => ({ ...x, nome: '', descricao: '' }));
      }
      this.estrategias.reload();
    } catch (e) {
      this.erroNe.set(msgErro(e));
    } finally {
      this.salvando.set(false);
    }
  }

  protected async excluirEstrategia(s: Estrategia) {
    if (!confirm(`Excluir a estratégia "${s.nome}"?`)) return;
    try {
      await this.lab.excluirEstrategia(s.id);
      this.estrategias.reload();
    } catch (e) {
      this.erroNe.set(msgErro(e));
    }
  }
}
