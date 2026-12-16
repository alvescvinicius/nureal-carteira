import { recurso } from '../core/atualizacao';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { msgErro } from '../core/api.service';
import { CenarioResumo, Estrategia, LAB, LaboratorioService, Ranking, TipoEstrategia } from '../core/laboratorio';
import { NOME_PERIODO, Opcao, PERIODO_PADRAO, PERIODOS_TELA, PeriodoTela } from '../core/periodo';
import { TelaService } from '../core/tela.service';
import { EstadoComponent } from '../ui/estado.component';
import { FolhaComponent } from '../ui/folha.component';
import { SegmentosComponent } from '../ui/segmentos.component';
import { FORMATOS, hojeISO, sinalClasse } from '../core/formatos';
import { ParametrosComponent } from '../shared/parametros.component';
import { ExplicacaoComponent } from '../shared/explicacao.component';

@Component({
  selector: 'app-laboratorio',
  imports: [RouterLink, EstadoComponent, FolhaComponent, SegmentosComponent, ParametrosComponent, ExplicacaoComponent, ...FORMATOS],
  template: `
    <header class="page-header so-desktop">
      <div><h1>Laboratório</h1><p class="suave">Carteiras virtuais com cotações reais. Nada aqui mexe na sua carteira.</p></div>
      <div class="acoes">
        <button class="btn" type="button" (click)="atualizarTudo()" [disabled]="ocupado()">{{ ocupado() ? 'Atualizando…' : 'Atualizar' }}</button>
        @if (visao() === 'cenarios') { <button class="btn btn-primario" type="button" (click)="abrirCenario()">Novo cenário</button> }
        @else { <button class="btn btn-primario" type="button" (click)="novaEstrategia()">Nova estratégia</button> }
      </div>
    </header>

    <app-segmentos rotulo="Mostrar" [opcoes]="visoes" [(valor)]="visao" />

    @if (visao() === 'cenarios') {
      <app-estado [carregando]="cenarios.isLoading() && !cenarios.value()" [erro]="cenarios.error()" />
      @if (cenarios.value()) {
        @if (lista().length) {
          <app-segmentos [opcoes]="periodos" [(valor)]="periodo" />
          <section class="cartoes">
            @for (c of lista(); track c.id) {
              <a class="card cenario" [class.inativa]="c.arquivada" [routerLink]="['/laboratorio', c.id]">
                <div class="linha-dupla"><strong class="nome-cenario">{{ c.nome }}</strong><strong class="grande" [class]="cls(noPeriodo(c)?.rentabilidade)">{{ noPeriodo(c)?.rentabilidade | pct: true }}</strong></div>
                <div class="linha-dupla pequeno suave"><span>{{ c.arquivada ? 'Arquivado' : ativasDe(c).length ? (ativasDe(c).length | plural: 'estratégia' : 'estratégias') : 'Operado à mão' }}</span><span><b [class]="cls(noPeriodo(c)?.resultado)">{{ noPeriodo(c)?.resultado | brl: true }}</b> {{ desdeQuando(c) }}</span></div>
                <div class="faixa">
                  <div><span>Patrimônio</span><b>{{ c.patrimonio | brl }}</b></div>
                  <div><span>CDI</span><b>{{ noPeriodo(c)?.cdiPeriodo | pct: true }}</b></div>
                  <div><span>Maior queda</span><b>{{ noPeriodo(c)?.drawdownMaximo | pct }}</b></div>
                </div>
                @if (c.pendentes) { <div class="pequeno aprox" style="margin: 8px 0 0">{{ c.pendentes | plural: 'ordem' : 'ordens' }} para o próximo pregão</div> }
              </a>
            }
          </section>
        } @else {
          <section class="card sem-nada">Crie uma carteira virtual para testar estratégias sem mexer na sua.<br /><button class="btn btn-primario" type="button" (click)="abrirCenario()">Criar cenário</button></section>
        }
      }
    } @else {
      <section class="card">
        <ul class="lista quebra">
          @for (s of estrategias.value() ?? []; track s.id) {
            <li><button class="item" type="button" (click)="editar(s)">
              <span class="t"><span class="codigo">E{{ s.id }}</span>{{ s.nome }}</span><span class="x">{{ usos(s) ? (usos(s) === 1 ? 'em 1 cenário' : 'em ' + usos(s) + ' cenários') : 'sem uso' }}</span>
              <span class="s" style="grid-column: 1 / -1">{{ tipoDe(s.tipo)?.nome ?? s.tipo }}</span>
            </button></li>
          } @empty { <li class="sem-nada">Nenhuma estratégia ainda.<br /><button class="btn btn-primario" type="button" (click)="novaEstrategia()">Criar estratégia</button></li> }
        </ul>
      </section>
    }

    @if (folha() === 'cenario') {
      <app-folha titulo="Novo cenário" (fechar)="folha.set(null)">
        <div class="campo"><label for="c-nome">Nome</label><input id="c-nome" type="text" placeholder="ex.: Escalonada WRLD11" [value]="nc().nome" #n (input)="setNc('nome', n.value)" /></div>
        <div class="campo"><label>Começar com</label><app-segmentos rotulo="Começar com" style="margin: 0" [opcoes]="origens" [valor]="$any(nc().origem)" (valorChange)="setNc('origem', $event)" /></div>
        <div class="form-linha">
          @if (nc().origem === 'ZERADA') {
            <div class="campo"><label for="c-cap">Capital inicial (R$)</label><input id="c-cap" type="number" inputmode="decimal" min="0" step="1000" [value]="nc().capital" #c (input)="setNc('capital', c.value)" /></div>
          } @else {
            <div class="campo"><label for="c-extra">Caixa extra (R$)</label><input id="c-extra" type="number" inputmode="decimal" min="0" step="1000" [value]="nc().extra" #x (input)="setNc('extra', x.value)" /></div>
          }
          <div class="campo"><label for="c-data">Data de início</label><input id="c-data" type="date" [max]="hoje" [value]="nc().dataInicio" #d (input)="setNc('dataInicio', d.value)" /></div>
        </div>
        @if (nc().origem === 'CLONE') { <label class="check" style="margin-top: 12px"><input type="checkbox" [checked]="nc().rf" (change)="setNc('rf', !nc().rf)" /> Incluir a renda fixa como caixa</label> }
        <div class="campo" style="margin-top: 14px"><label>Estratégias (nenhuma = operar à mão)</label>
          <ul class="lista">
            @for (s of estrategias.value() ?? []; track s.id) {
              @if (s.atual; as v) {
                <li><label class="item" style="grid-template-columns: auto minmax(0, 1fr); min-height: 46px"><input type="checkbox" [checked]="estrategiasNc().includes(v.id)" (change)="alternarEstrategiaNc(v.id)" /><span class="t"><span class="codigo">E{{ s.id }}</span>{{ s.nome }}</span></label></li>
              }
            }
          </ul>
        </div>
        <details class="nota"><summary>Caixa e custos</summary>
          <div class="form-linha" style="margin-top: 8px">
            <div class="campo"><label for="c-cdi">Caixa rende (% do CDI)</label><input id="c-cdi" type="number" inputmode="decimal" min="0" step="1" [value]="nc().cdi" #k (input)="setNc('cdi', k.value)" /></div>
            <div class="campo"><label for="c-custo">Custo por operação (%)</label><input id="c-custo" type="number" inputmode="decimal" min="0" step="0.01" [value]="nc().custo" #t (input)="setNc('custo', t.value)" /></div>
          </div></details>
        <p class="pequeno suave" style="margin-top: 10px">Com uma data no passado, as estratégias são aplicadas desde aquele dia e o cenário segue sendo acompanhado a cada pregão.</p>
        @if (erroNc(); as e) { <div class="aviso aviso-erro" style="margin: 12px 0 0">{{ e }}</div> }
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="criarCenario()" [disabled]="ocupado()">{{ ocupado() ? 'Criando…' : 'Criar cenário' }}</button></div>
      </app-folha>
    }
    @if (folha() === 'estrategia') {
      <app-folha [titulo]="edicao() ? 'Editar estratégia' : 'Nova estratégia'" (fechar)="folha.set(null)">
        <div class="form-linha">
          <div class="campo" style="flex: 1 1 100%"><label for="e-nome">Nome</label><input id="e-nome" type="text" [value]="ne().nome" #en (input)="setNe('nome', en.value)" /></div>
          <div class="campo" style="flex: 1 1 100%"><label for="e-tipo">Tipo</label>
            <select id="e-tipo" #et (change)="escolherTipo(et.value)" [disabled]="!!edicao()">
              @for (t of tipos.value() ?? []; track t.tipo) { <option [value]="t.tipo" [selected]="ne().tipo === t.tipo">{{ t.nome }}</option> }
            </select></div>
        </div>
        @if (tipoAtual(); as t) {
          <p class="pequeno suave" style="margin-top: 8px">{{ t.descricao }}</p>
          <app-parametros [campos]="t.campos" [(valor)]="params" />
          <app-explicacao [tipo]="t.tipo" [parametros]="params()" />
        }
        <div class="campo" style="margin-top: 12px"><label for="e-desc">Descrição (opcional)</label><input id="e-desc" type="text" maxlength="500" [value]="ne().descricao" #ed (input)="setNe('descricao', ed.value)" /></div>
        @if (edicao(); as s) {
          @if (usos(s)) {
            <div class="campo"><label for="e-aplicar">Ao salvar, nos {{ usos(s) | plural: 'cenário' : 'cenários' }} que usam</label>
              <select id="e-aplicar" #ap (change)="aplicarDesde.set($any(ap.value))">
                <option value="inicio" [selected]="aplicarDesde() === 'inicio'">Refazer desde o começo</option>
                <option value="hoje" [selected]="aplicarDesde() === 'hoje'">Valer só daqui para frente</option>
              </select></div>
          } @else { <button class="btn btn-perigo" style="width: 100%; margin-top: 14px" type="button" (click)="excluirEstrategia(s)">Excluir estratégia</button> }
        }
        @if (erroNe(); as e) { <div class="aviso aviso-erro" style="margin: 12px 0 0">{{ e }}</div> }
        <div rodape class="acoes"><button class="btn btn-primario" type="button" (click)="salvarEstrategia()" [disabled]="salvando()">{{ salvando() ? 'Salvando…' : edicao() ? 'Salvar' : 'Criar estratégia' }}</button></div>
      </app-folha>
    }
  `,
  styles: `
    .cartoes { display: grid; gap: 10px; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); }
    .cenario { display: block; margin: 0; color: inherit; text-decoration: none; font-weight: 400; }
    .cenario:active { opacity: 0.7; }
    .cenario.inativa { opacity: 0.55; }
    .nome-cenario { font-size: 16px; white-space: nowrap; }
    .grande { font-size: 20px; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
    .cenario .faixa { margin-top: 12px; display: grid; grid-template-columns: auto auto auto; justify-content: space-between; gap: 12px; }
    `,
})
export class LaboratorioPage {
  private readonly lab = inject(LaboratorioService);
  private readonly router = inject(Router);
  protected readonly cenarios = recurso<CenarioResumo[]>(() => `${LAB}/carteiras`);
  protected readonly estrategias = recurso<Estrategia[]>(() => `${LAB}/estrategias`);
  protected readonly tipos = recurso<TipoEstrategia[]>(() => `${LAB}/estrategias/tipos`);
  protected readonly cls = sinalClasse;
  protected readonly hoje = hojeISO();
  protected readonly verArquivados = signal(false);
  protected readonly ocupado = signal(false);
  private readonly tela = inject(TelaService);

  protected readonly visoes: Opcao<'cenarios' | 'estrategias'>[] = [{ id: 'cenarios', rotulo: 'Cenários' }, { id: 'estrategias', rotulo: 'Estratégias' }];
  protected readonly visao = signal<'cenarios' | 'estrategias'>('cenarios');
  protected readonly origens: Opcao<'ZERADA' | 'CLONE'>[] = [{ id: 'ZERADA', rotulo: 'Capital fictício' }, { id: 'CLONE', rotulo: 'Cópia da carteira' }];
  protected readonly folha = signal<'cenario' | 'estrategia' | null>(null);

  /* ---- período dos cartões (padrão: mês atual) ---- */
  protected readonly periodos = PERIODOS_TELA;
  protected readonly periodo = signal<PeriodoTela>(PERIODO_PADRAO);
  private readonly ranking = recurso<Ranking>(() => `${LAB}/ranking?janela=${this.periodo() === 'tudo' ? 'total' : this.periodo()}`);
  protected noPeriodo(c: CenarioResumo) {
    return this.ranking.value()?.linhas.find((l) => l.id === c.id)?.metricas ?? (this.periodo() === 'tudo' ? c.metricas : null);
  }

  /** "neste mês" ou, se o cenário é mais novo que o período, "desde" o dia em que ele começou. */
  protected desdeQuando(c: CenarioResumo) {
    const linha = this.ranking.value()?.linhas.find((l) => l.id === c.id);
    return linha && !linha.cobreJanela ? `desde ${c.dataInicio.split('-').reverse().join('/')}` : NOME_PERIODO[this.periodo()];
  }

  protected readonly lista = computed(() => (this.cenarios.value() ?? []).filter((c) => this.verArquivados() || !c.arquivada));

  /* ---- novo cenário ---- */
  protected readonly nc = signal({ nome: '', origem: 'ZERADA', dataInicio: hojeISO(), capital: '250000', extra: '0', rf: true, cdi: '100', custo: '0' });
  protected readonly estrategiasNc = signal<number[]>([]);
  protected alternarEstrategiaNc(versaoId: number) {
    this.estrategiasNc.update((l) => (l.includes(versaoId) ? l.filter((x) => x !== versaoId) : [...l, versaoId]));
  }
  protected abrirCenario() {
    this.erroNc.set(null);
    this.folha.set('cenario');
  }
  protected novaEstrategia() {
    this.cancelarEdicao();
    this.erroNe.set(null);
    this.folha.set('estrategia');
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
        estrategiaVersaoIds: this.estrategiasNc().filter((id) => this.estrategias.value()?.some((s) => s.atual?.id === id)), // sem as excluídas depois de marcadas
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
    try {
      const r = await this.lab.atualizarTudo();
      const novas = r.execucoes.reduce((s, e) => s + (e.novas ?? 0), 0);
      const problemas = [...r.avisos, ...r.execucoes.filter((e) => e.erro).map((e) => `${e.nome}: ${e.erro}`)];
      const texto = novas ? `Cotações em dia e ${novas} operação(ões) nova(s).` : 'Cotações em dia, nenhuma operação nova.';
      this.tela.avisar(problemas.length ? `${texto} ${problemas.join(' ')}` : texto, problemas.length ? 'aviso-alerta' : 'aviso-ok');
    } catch (e) {
      this.tela.avisar(msgErro(e), 'aviso-erro');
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
    this.tela.usar({
      atualizar: () => this.atualizarTudo(),
      atalhos: () => [{ rotulo: 'Atualizar cotações e estratégias', icone: 'atualizar', fn: () => this.atualizarTudo(), desabilitada: this.ocupado() }],
      menu: () =>
        this.visao() === 'cenarios' && (this.cenarios.value() ?? []).some((c) => c.arquivada)
          ? [{ rotulo: this.verArquivados() ? 'Esconder arquivados' : 'Mostrar arquivados', fn: () => this.verArquivados.set(!this.verArquivados()) }]
          : [],
      principal: () => (this.visao() === 'cenarios' ? { rotulo: 'Cenário', fn: () => this.abrirCenario() } : { rotulo: 'Estratégia', fn: () => this.novaEstrategia() }),
    });
    // Quando os tipos chegam da API, o formulário começa com os parâmetros padrão do tipo escolhido
    effect(() => {
      const t = this.tipoAtual();
      if (t && !untracked(() => Object.keys(this.params()).length)) this.params.set(structuredClone(t.padrao));
    });
  }

  protected tipoDe(tipo: string) {
    return this.tipos.value()?.find((t) => t.tipo === tipo);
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
    this.folha.set('estrategia');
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
        this.tela.avisar(texto);
      } else {
        const nova = await this.lab.criarEstrategia({ nome: f.nome.trim(), tipo: f.tipo, descricao: f.descricao || null, parametros: this.params() });
        this.estrategiasNc.update((l) => [...l, nova.versaoId]); // já fica marcada no "Novo cenário"
        this.tela.avisar(`"${f.nome.trim()}" criada e já marcada para o próximo cenário.`);
      }
      this.folha.set(null);
    } catch (e) {
      this.erroNe.set(msgErro(e));
    } finally {
      this.salvando.set(false);
    }
  }

  protected async excluirEstrategia(s: Estrategia) {
    if (!(await this.tela.confirmar(`Excluir "${s.nome}"?`, 'A estratégia sai da sua lista. Não dá para desfazer.', 'Excluir'))) return;
    try {
      await this.lab.excluirEstrategia(s.id);
      this.folha.set(null);
    } catch (e) {
      this.erroNe.set(msgErro(e));
    }
  }
}
