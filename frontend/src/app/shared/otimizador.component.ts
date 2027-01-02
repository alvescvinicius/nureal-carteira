import { Component, computed, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { BuscasLaboratorioService } from '../core/buscas-laboratorio';
import { CandidataOtimizacao, ConfigBacktest, ResultadoOtimizacao, resumoParametros, ROTULO_PAPEL_ESTRATEGIA, TipoEstrategia } from '../core/laboratorio';
import { ExplicacaoComponent } from './explicacao.component';
import { FORMATOS, sinalClasse } from '../core/formatos';
import { ehFragil } from './veredito-backtest';

/**
 * Otimizador: testa tipos, parâmetros e pares de compra/saída sobre a partida, escolhendo pela 1ª metade do período e provando na 2ª.
 */
@Component({
  selector: 'app-otimizador',
  imports: [ExplicacaoComponent, ...FORMATOS],
  host: { '[class.tem-resultado]': '!!res()' },
  template: `
    @if (res()) {
      <nav class="ot-paineis" aria-label="Visualização da busca">
        <button type="button" [class.ativo]="painel() === 'configuracao'" (click)="painel.set('configuracao')">Configuração</button>
        <button type="button" [class.ativo]="painel() === 'resultados'" (click)="painel.set('resultados')">Resultados <span>{{ res()?.melhores?.length ?? 0 }}</span></button>
      </nav>
    }
    <section class="otimizador-controles" aria-label="Parâmetros da busca" [hidden]="painel() === 'resultados' && !!res()">
    <div class="form-linha" style="align-items: flex-end">
      <div class="campo"><label for="ot-ativos">Ativos que a estratégia opera</label>
        <input id="ot-ativos" type="text" style="width: 220px; text-transform: uppercase" [value]="ativosTexto()" #oa (change)="ativosEditados.set(oa.value)" placeholder="WRLD11" /></div>
      <div class="campo"><label>Regras para testar</label>
        <div class="grupos-regras">
          @for (g of gruposTipos(); track g.papel) {
            <div><strong class="pequeno">{{ g.rotulo }}</strong><div class="chips">
              @for (t of g.itens; track t.tipo) {
                <button class="chip" type="button" [class.ativo]="escolhidos().includes(t.tipo)" (click)="alternar(t.tipo)">{{ t.rotulo }}</button>
              }
            </div></div>
          }
        </div>
        <small class="suave">Testa cada regra isolada e, quando há uma regra de compra e outra de venda selecionadas, também compara pares com as configurações mais promissoras de cada lado.</small>
      </div>
      <button class="btn btn-primario" type="button" (click)="procurar()" [disabled]="rodando() || !config() || !escolhidos().length || !ativos().length">
        {{ rodando() ? 'Procurando…' : 'Procurar a melhor' }}</button>
    </div>
    @if (!config()) { <p class="pequeno suave" style="margin: 6px 0 0">Monte a partida acima (ex.: 100% WRLD11) e o período antes de procurar.</p> }
    @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 8px">{{ e }}</div> }
    </section>

    @if (res(); as r) {
      <section class="otimizador-resultados" aria-label="Resultados das estratégias" [hidden]="painel() !== 'resultados'">
      <details class="aviso aviso-info ot-referencia" style="margin-top: 8px">
        <summary><strong>Referência e detalhes da busca</strong> · manter {{ r.manter.rentabilidade | pct: true }} · CDI {{ r.cdi | pct: true }} @if (r.avisos.length) { · {{ r.avisos.length }} aviso(s) }</summary>
        <div><strong>Referência — manter {{ r.ativos.join(' + ') }} parado:</strong> {{ r.manter.rentabilidade | pct: true }}
        de {{ r.inicio | dataBr }} a {{ r.fim | dataBr }} (1ª metade {{ r.manter.h1 | pct: true }}, 2ª metade {{ r.manter.h2 | pct: true }}; maior queda {{ r.manter.drawdown | pct }}).
        CDI no período {{ r.cdi | pct: true }}.
        <div class="pequeno" style="margin-top: 4px">Resultados das estratégias descontam IR mensal estimado; a referência “manter” não realiza vendas. Prejuízos fiscais anteriores começam zerados e o CDI do caixa fica bruto.</div>
        <div class="pequeno" style="margin-top: 4px">{{ r.simulacoes }} simulações · {{ r.quantasBatem }} combinações renderam mais que manter ·
          <strong>{{ r.quantasRobustas }} bateram o manter nas duas metades</strong> do período (divididas em {{ r.meio | dataBr }}).
          @if (r.ajustes) { Cada tipo teve os parâmetros ajustados um a um em toda a faixa ({{ r.ajustes }} buscas), escolhendo pela 1ª metade; a 2ª é a prova. }</div>
        @for (a of r.avisos; track $index) { <div class="pequeno">• {{ a }}</div> }
        </div>
      </details>

      @if (r.recomendada; as m) {
        <div class="estr-card recomendada">
          <div class="estr-topo">
            <div><span class="badge badge-ok">{{ m.regras?.length ? 'Par recomendado' : 'Recomendada' }}</span> <strong>{{ m.nomeTipo }}</strong> @if (fragil(m, r.manter.rentabilidade)) { <span class="badge badge-aviso" title="Mudando um pouco um parâmetro, some mais da metade do ganho">frágil</span> }
              <div class="pequeno">{{ resumo(m) }}</div></div>
            <button class="btn btn-primario btn-mini" type="button" (click)="usar(m)" [disabled]="criando()">Usar nesta simulação</button>
          </div>
          <p class="pequeno" style="margin: 6px 0 0">
            Resultado <strong [class]="cls(m.rentabilidade)">{{ m.rentabilidade | pct: true }}</strong>
            ({{ pp(m.rentabilidade - r.manter.rentabilidade) }} sobre manter) · 1ª metade {{ m.h1 | pct: true }} · 2ª metade {{ m.h2 | pct: true }}
            · vizinhos {{ m.vizinhos === null ? '—' : (m.vizinhos | pct: true) }} · maior queda {{ m.drawdown | pct }} · {{ m.operacoes }} operações.
            <span class="suave">Passou na prova (2ª metade) sem cair mais que manter. Entre as aprovadas, foi a melhor na 1ª metade: a prova não escolhe a vencedora.</span>
          </p>
          @if (m.regras?.length) { @for (r of m.regras; track r.tipo) { <app-explicacao [tipo]="r.tipo" [parametros]="r.parametros" [compacto]="true" /> } }
          @else { <app-explicacao [tipo]="m.tipo" [parametros]="m.parametros" [compacto]="true" /> }
        </div>
      } @else {
        <div class="aviso aviso-alerta" style="margin-top: 10px">Nenhuma combinação bateu o manter nas duas metades sem ultrapassar a queda máxima de manter.
          @if (r.quantasBatem) { Algumas renderam mais no total, mas só por causa de uma das metades — isso não atende aos critérios nas duas metades. }
          Nenhuma das configurações testadas atendeu a todos esses critérios.</div>
      }

      <div class="ot-paginacao">
        <input type="search" placeholder="Buscar tipo ou parâmetro…" aria-label="Buscar candidatas" [value]="buscaCandidatas()" (input)="buscarCandidatas($any($event.target).value)" />
        <label>Por página <select [value]="tamanhoCandidatas()" (change)="mudarTamanho($any($event.target).value)"><option value="10">10</option><option value="25">25</option><option value="50">50</option></select></label>
        <span>{{ inicioCandidatas() }}–{{ fimCandidatas() }} de {{ melhoresFiltradas().length }}</span>
        <button class="btn btn-mini" type="button" [disabled]="paginaCandidatas() === 0" (click)="paginaCandidatas.update(p => p - 1)">‹</button>
        <button class="btn btn-mini" type="button" [disabled]="paginaCandidatas() + 1 >= paginasCandidatas()" (click)="paginaCandidatas.update(p => p + 1)">›</button>
      </div>
      <div class="tabela-wrap rolagem so-desktop" style="margin-top: 10px"><table>
        <thead><tr><th>#</th><th>Estratégia e parâmetros</th><th class="num">Resultado</th><th class="num">vs. manter</th><th class="num">1ª metade</th><th class="num">2ª metade</th>
          <th class="num">Vizinhos</th><th class="num">Maior queda</th><th class="num">Ops.</th><th></th></tr></thead>
        <tbody>
          @for (c of melhoresPagina(); track $index; let i = $index) {
            <tr [class.robusta]="c.robusta">
              <td>{{ paginaCandidatas() * tamanhoCandidatas() + i + 1 }}</td>
              <td class="pequeno"><span class="badge">{{ c.regras?.length ? 'Par compra + venda' : rotulo(c.tipo) }}</span> <strong>{{ c.nomeTipo }}</strong> @if (fragil(c, r.manter.rentabilidade)) { <span class="badge badge-aviso" title="Mudando um pouco um parâmetro, some mais da metade do ganho">frágil</span> }@if (c.robusta) { <span class="badge badge-ok">prova + risco ✓</span> }@if (c.ajustada) { <span class="badge" title="Melhor ponto achado testando cada parâmetro em toda a faixa, um por vez">ajuste fino</span> }<div>{{ resumo(c) }}</div></td>
              <td class="num" [class]="cls(c.rentabilidade)"><strong>{{ c.rentabilidade | pct: true }}</strong></td>
              <td class="num" [class]="cls(c.rentabilidade - r.manter.rentabilidade)">{{ pp(c.rentabilidade - r.manter.rentabilidade) }}</td>
              <td class="num" [class]="cls(c.h1 - r.manter.h1)">{{ c.h1 | pct: true }}</td>
              <td class="num" [class]="cls(c.h2 - r.manter.h2)">{{ c.h2 | pct: true }}</td>
              <td class="num">{{ c.vizinhos === null ? '—' : (c.vizinhos | pct: true) }}</td>
              <td class="num neg">{{ c.drawdown | pct }}</td>
              <td class="num">{{ c.operacoes }}</td>
              <td class="num"><button class="btn btn-mini" type="button" (click)="usar(c)" [disabled]="criando()">Usar</button></td>
            </tr>
          }
        </tbody>
      </table></div>
      <ul class="ot-candidatas-movel so-movel" aria-label="Configurações candidatas">
        @for (c of melhoresPagina(); track $index; let i = $index) {
          <li class="ot-candidata" [class.robusta]="c.robusta">
            <div class="ot-candidata-topo"><div><span class="badge">{{ c.regras?.length ? 'Compra + venda' : rotulo(c.tipo) }}</span> <strong>{{ c.nomeTipo }}</strong> @if (fragil(c, r.manter.rentabilidade)) { <span class="badge badge-aviso" title="Mudando um pouco um parâmetro, some mais da metade do ganho">frágil</span> }</div><strong class="ot-candidata-retorno" [class]="cls(c.rentabilidade)">{{ c.rentabilidade | pct: true }}</strong></div>
            <div class="ot-candidata-parametros">{{ resumo(c) }}</div>
            <div class="ot-candidata-metricas"><span>vs. manter <b [class]="cls(c.rentabilidade - r.manter.rentabilidade)">{{ pp(c.rentabilidade - r.manter.rentabilidade) }}</b></span><span>Prova <b [class]="cls(c.h2 - r.manter.h2)">{{ c.h2 | pct: true }}</b></span><span>Queda <b class="neg">{{ c.drawdown | pct }}</b></span><span>{{ c.operacoes }} ops.</span></div>
            <button class="btn btn-primario" type="button" (click)="usar(c)" [disabled]="criando()">Usar configuração</button>
          </li>
        } @empty { <li class="ot-candidata vazio">Nenhuma configuração corresponde à busca.</li> }
      </ul>
      <details class="nota pequeno suave" style="margin-top: 6px"><summary>Como ler</summary>
        <strong>Como ler:</strong> "1ª/2ª metade" em verde = rendeu mais que manter naquela metade. "Vizinhos" = média das combinações com um parâmetro um
        passo acima ou abaixo. "Frágil" = nos vizinhos some mais da metade do ganho sobre manter: o resultado depende de um ajuste exato e tende a não se repetir.
        Uma combinação robusta rende pelo menos tanto quanto manter em cada metade, supera manter no período total e não tem queda máxima maior que manter. Entre elas, a recomendada é a melhor na 1ª metade; a 2ª só aprova ou reprova. A tabela mostra primeiro as robustas. A simulação usa preços e custos configurados, desconta IR mensal estimado e não inclui proventos.
      </details>
      </section>
    }
  `,
  styles: `
    :host { display:flex; flex:1 1 auto; flex-direction:column; min-height:0; overflow:hidden; gap:7px; }
    .otimizador-controles { display:flex; flex:1 1 auto; flex-direction:column; gap:7px; min-height:0; overflow-y:auto; overscroll-behavior:contain; }
    .otimizador-controles .form-linha { flex:none; }
    .otimizador-resultados { flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; -webkit-overflow-scrolling:touch; padding:0 2px 5px; }
    .otimizador-controles[hidden], .otimizador-resultados[hidden] { display:none!important; }
    .ot-paineis { display:grid; grid-template-columns:1fr 1fr; gap:3px; flex:none; padding:3px; border:1px solid var(--cor-borda); border-radius:11px; background:var(--cor-vidro); }
    .ot-paineis button { min-height:40px; border:0; border-radius:8px; background:transparent; color:var(--cor-texto-suave); font:inherit; font-weight:600; }
    .ot-paineis button.ativo { background:var(--cor-superficie); color:var(--cor-texto); }
    .ot-paineis span { color:var(--cor-acao-forte); }
    .ot-referencia summary { cursor:pointer; line-height:1.4; }
    .ot-referencia > div { margin-top:10px; }
    .ot-candidatas-movel { list-style:none; margin:0; padding:0; }
    .ot-candidata { display:grid; gap:7px; padding:10px; margin:7px 0; border:1px solid var(--cor-borda); border-radius:13px; background:var(--cor-superficie); }
    .ot-candidata.robusta { border-color:var(--cor-acao); }
    .ot-candidata-topo { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
    .ot-candidata-retorno { flex:none; font-size:17px; }
    .ot-candidata-parametros { color:var(--cor-texto-suave); font-size:12px; }
    .ot-candidata-metricas { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px; font-size:11px; color:var(--cor-texto-suave); }
    .ot-candidata-metricas b { color:var(--cor-texto); }
    .grupos-regras { display: grid; gap: 7px; }
    .ot-paginacao { display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin-top:10px; }
    .ot-paginacao input { flex:1 1 200px; min-width:120px; }
    .ot-paginacao label,.ot-paginacao span { color:var(--cor-texto-suave); font-size:11px; }
    .ot-paginacao select { width:auto; min-height:34px; padding:5px 22px 5px 8px; }
    .ot-paginacao span { margin-left:auto; white-space:nowrap; }
    .estr-card { border: 1px solid var(--cor-borda); border-radius: var(--raio); padding: 10px 12px; margin-top: 10px; }
    .estr-card.recomendada { border-color: var(--cor-acao); background: var(--cor-recomendado-fundo); }
    .estr-topo { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
    tr.robusta td:first-child { box-shadow: inset 3px 0 0 var(--cor-acao); }
    @media(max-width:600px){.otimizador-controles{overflow-y:auto}.otimizador-controles .form-linha{gap:6px}.otimizador-controles .form-linha>.campo{flex:1 1 100%}.otimizador-controles .form-linha>.btn{width:100%;min-height:44px}}
  `,
})
export class OtimizadorComponent {
  private readonly buscaFundo = inject(BuscasLaboratorioService);
  /** null = Simulador livre, sem cenário. */
  readonly cenarioId = input<number | null>(null);
  /** Partida e período da simulação (sem estratégias). */
  readonly config = input<ConfigBacktest | null>(null);
  /** Retrato do cenário de partida: se mudar, o que foi encontrado deixa de valer. */
  readonly situacao = input('');
  readonly ativosSugeridos = input<string[]>([]);
  readonly tiposEstrategia = input<TipoEstrategia[]>([]);
  /** Pede para criar a estratégia com estes parâmetros e marcá-la na simulação. */
  readonly escolher = output<{ tipo: string; nome: string; parametros: Record<string, unknown>; regras?: { tipo: string; nomeTipo: string; parametros: Record<string, unknown> }[] }>();

  /** Os tipos que o otimizador sabe testar: vêm do servidor (`otimizacao` de cada estratégia), com o rótulo e se já vêm marcados. */
  protected readonly tipos = computed(() =>
    this.tiposEstrategia().flatMap((t) => (t.otimizacao ? [{ tipo: t.tipo, papel: t.papel, rotulo: t.otimizacao.rotulo, padrao: t.otimizacao.marcada }] : [])));
  protected readonly gruposTipos = computed(() => (['COMPRA', 'VENDA', 'COMPRA_E_VENDA', 'GESTAO', 'APORTE'] as const).map((papel) => ({
    papel, rotulo: ROTULO_PAPEL_ESTRATEGIA[papel], itens: this.tipos().filter((t) => t.papel === papel),
  })).filter((g) => g.itens.length));
  protected readonly cls = sinalClasse;
  protected readonly fragil = ehFragil;
  protected readonly escolhidos = linkedSignal(() => this.tipos().filter((t) => t.padrao).map((t) => t.tipo));
  protected readonly ativosEditados = signal<string | null>(null);
  protected readonly ativosTexto = computed(() => this.ativosEditados() ?? this.ativosSugeridos().join(', '));
  protected readonly ativos = computed(() => this.ativosTexto().split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean));
  protected readonly painel = signal<'configuracao' | 'resultados'>('configuracao');
  private ultimaBuscaComResultado: string | null = null;
  protected readonly rodando = signal(false);
  protected readonly criando = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly res = signal<ResultadoOtimizacao | null>(null);
  protected readonly buscaCandidatas = signal('');
  protected readonly paginaCandidatas = signal(0);
  protected readonly tamanhoCandidatas = signal(10);
  protected readonly melhoresFiltradas = computed(() => {
    const termo = this.buscaCandidatas().trim().toLocaleLowerCase('pt-BR');
    return (this.res()?.melhores ?? []).filter((c) => !termo || `${c.nomeTipo} ${this.resumo(c)} ${JSON.stringify(c.parametros)}`.toLocaleLowerCase('pt-BR').includes(termo));
  });
  protected readonly paginasCandidatas = computed(() => Math.max(1, Math.ceil(this.melhoresFiltradas().length / this.tamanhoCandidatas())));
  protected readonly melhoresPagina = computed(() => this.melhoresFiltradas().slice(this.paginaCandidatas() * this.tamanhoCandidatas(), (this.paginaCandidatas() + 1) * this.tamanhoCandidatas()));
  protected readonly inicioCandidatas = computed(() => this.melhoresFiltradas().length ? this.paginaCandidatas() * this.tamanhoCandidatas() + 1 : 0);
  protected readonly fimCandidatas = computed(() => Math.min((this.paginaCandidatas() + 1) * this.tamanhoCandidatas(), this.melhoresFiltradas().length));
  private readonly chaveBusca = computed(() => JSON.stringify([this.cenarioId(), this.config(), this.situacao(), this.escolhidos(), this.ativos()]));

  protected alternar(t: string) {
    this.escolhidos.update((l) => (l.includes(t) ? l.filter((x) => x !== t) : [...l, t]));
  }
  protected buscarCandidatas(v: string) { this.buscaCandidatas.set(v); this.paginaCandidatas.set(0); }
  protected mudarTamanho(v: string) { this.tamanhoCandidatas.set(Number(v) || 10); this.paginaCandidatas.set(0); }
  protected pp(x: number) {
    return `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')} p.p.`;
  }
  protected resumo(c: CandidataOtimizacao) {
    if (c.regras?.length) return c.regras.map((r) => `${this.rotulo(r.tipo)}: ${resumoParametros(this.tiposEstrategia().find((t) => t.tipo === r.tipo), r.parametros)}`).join(' · ');
    const t = this.tiposEstrategia().find((x) => x.tipo === c.tipo);
    return resumoParametros(t, c.parametros);
  }
  protected rotulo(tipo: string) { return tipo === 'PAR_COMPRA_VENDA' ? 'Par compra + venda' : ROTULO_PAPEL_ESTRATEGIA[this.tiposEstrategia().find((t) => t.tipo === tipo)?.papel ?? 'GESTAO']; }
  /** Nome curto com os números que mudaram (ex.: "Tendência WRLD11 8/5/1"). */
  private nomeSugerido(c: CandidataOtimizacao) {
    if (c.regras?.length) return `Par compra e venda ${this.ativos().join('+')}`.slice(0, 115);
    const t = this.tiposEstrategia().find((x) => x.tipo === c.tipo);
    const nums = (t?.campos ?? []).filter((f) => f.tipo === 'numero' && f.sugestoes?.length).map((f) => c.parametros[f.chave]).filter((v) => v !== undefined);
    return `Otimizada ${c.nomeTipo.split(/[ (,]/)[0]} ${this.ativos().join('+')} ${nums.join('/')}`.slice(0, 115);
  }

  constructor() {
    // Voltou pelo aviso de busca: marca de novo o que foi pedido, para encontrar o resultado
    let retomada = false;
    effect(() => {
      if (retomada || !this.tipos().length) return;
      retomada = true;
      const b = this.buscaFundo.atual();
      if (b?.tipo !== 'parametros' || b.cenarioId !== this.cenarioId()) return;
      const [, , , escolhidos, ativos] = JSON.parse(b.chave);
      this.escolhidos.set(escolhidos);
      this.ativosEditados.set(ativos.join(', '));
    });
    effect(() => {
      const chave = this.chaveBusca();
      const busca = this.buscaFundo.encontrar(chave, 'parametros');
      untracked(() => {
        this.res.set(busca?.resultadoOtimizacao ?? null);
        this.erro.set(busca?.erro ?? null);
        this.rodando.set(!!busca && !busca.pronta);
        if (busca?.resultadoOtimizacao && this.ultimaBuscaComResultado !== busca.id) {
          this.ultimaBuscaComResultado = busca.id;
          this.paginaCandidatas.set(0);
          this.buscaCandidatas.set('');
          this.painel.set('resultados');
        } else if (!busca) {
          this.painel.set('configuracao');
        }
      });
    });
  }

  async procurar() {
    const cfg = this.config();
    if (!cfg) return;
    this.rodando.set(true);
    this.erro.set(null);
    await this.buscaFundo.otimizar({ cenarioId: this.cenarioId(), chave: this.chaveBusca(), pedido: {
      config: { ...cfg, versaoIds: [], parametros: {} }, tipos: this.escolhidos(), ativos: this.ativos(),
    } });
  }

  protected usar(c: CandidataOtimizacao) {
    this.escolher.emit({ tipo: c.tipo, nome: this.nomeSugerido(c), parametros: c.parametros, ...(c.regras ? { regras: c.regras } : {}) });
  }
}
