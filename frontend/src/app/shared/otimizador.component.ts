import { Component, computed, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { msgErro } from '../core/api.service';
import { CandidataOtimizacao, ConfigBacktest, LaboratorioService, ResultadoOtimizacao, resumoParametros, ROTULO_PAPEL_ESTRATEGIA, TipoEstrategia } from '../core/laboratorio';
import { ExplicacaoComponent } from './explicacao.component';
import { FORMATOS, sinalClasse } from '../core/formatos';

/**
 * Otimizador: testa tipos, parâmetros e pares de compra/saída sobre a partida, priorizando o desempenho da prova.
 */
@Component({
  selector: 'app-otimizador',
  imports: [ExplicacaoComponent, ...FORMATOS],
  template: `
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

    @if (res(); as r) {
      <div class="aviso aviso-info" style="margin-top: 12px">
        <strong>Referência — manter {{ r.ativos.join(' + ') }} parado:</strong> {{ r.manter.rentabilidade | pct: true }}
        de {{ r.inicio | dataBr }} a {{ r.fim | dataBr }} (1ª metade {{ r.manter.h1 | pct: true }}, 2ª metade {{ r.manter.h2 | pct: true }}; maior queda {{ r.manter.drawdown | pct }}).
        CDI no período {{ r.cdi | pct: true }}.
        <div class="pequeno" style="margin-top: 4px">Resultados das estratégias descontam IR mensal estimado; a referência “manter” não realiza vendas. Prejuízos fiscais anteriores começam zerados e o CDI do caixa fica bruto.</div>
        <div class="pequeno" style="margin-top: 4px">{{ r.simulacoes }} simulações · {{ r.quantasBatem }} combinações renderam mais que manter ·
          <strong>{{ r.quantasRobustas }} bateram o manter nas duas metades</strong> do período (divididas em {{ r.meio | dataBr }}).
          @if (r.ajustes) { Cada tipo teve os parâmetros ajustados um a um em toda a faixa ({{ r.ajustes }} buscas), escolhendo pela 1ª metade; a 2ª é a prova. }</div>
        @for (a of r.avisos; track $index) { <div class="pequeno">• {{ a }}</div> }
      </div>

      @if (r.recomendada; as m) {
        <div class="estr-card recomendada">
          <div class="estr-topo">
            <div><span class="badge badge-ok">{{ m.regras?.length ? 'Par recomendado' : 'Recomendada' }}</span> <strong>{{ m.nomeTipo }}</strong>
              <div class="pequeno">{{ resumo(m) }}</div></div>
            <button class="btn btn-primario btn-mini" type="button" (click)="usar(m)" [disabled]="criando()">Usar nesta simulação</button>
          </div>
          <p class="pequeno" style="margin: 6px 0 0">
            Resultado <strong [class]="cls(m.rentabilidade)">{{ m.rentabilidade | pct: true }}</strong>
            ({{ pp(m.rentabilidade - r.manter.rentabilidade) }} sobre manter) · 1ª metade {{ m.h1 | pct: true }} · 2ª metade {{ m.h2 | pct: true }}
            · vizinhos {{ m.vizinhos === null ? '—' : (m.vizinhos | pct: true) }} · maior queda {{ m.drawdown | pct }} · {{ m.operacoes }} operações.
            <span class="suave">Passou a prova e não teve queda máxima maior que manter; entre essas, venceu pelo retorno na prova.</span>
          </p>
          @if (m.regras?.length) { @for (r of m.regras; track r.tipo) { <app-explicacao [tipo]="r.tipo" [parametros]="r.parametros" [compacto]="true" /> } }
          @else { <app-explicacao [tipo]="m.tipo" [parametros]="m.parametros" [compacto]="true" /> }
        </div>
      } @else {
        <div class="aviso aviso-alerta" style="margin-top: 10px">Nenhuma combinação bateu o manter nas duas metades sem ultrapassar a queda máxima de manter.
          @if (r.quantasBatem) { Algumas renderam mais no total, mas só por causa de uma das metades — sinal de sorte, não de regra que funcione. }
          Para este ativo e período, <strong>manter parado foi o melhor</strong> entre as estratégias testadas.</div>
      }

      <div class="tabela-wrap rolagem" style="margin-top: 10px"><table>
        <thead><tr><th>#</th><th>Estratégia e parâmetros</th><th class="num">Resultado</th><th class="num">vs. manter</th><th class="num">1ª metade</th><th class="num">2ª metade</th>
          <th class="num">Vizinhos</th><th class="num">Maior queda</th><th class="num">Ops.</th><th></th></tr></thead>
        <tbody>
          @for (c of r.melhores; track $index; let i = $index) {
            <tr [class.robusta]="c.robusta">
              <td>{{ i + 1 }}</td>
              <td class="pequeno"><span class="badge">{{ c.regras?.length ? 'Par compra + venda' : rotulo(c.tipo) }}</span> <strong>{{ c.nomeTipo }}</strong>@if (c.robusta) { <span class="badge badge-ok">prova + risco ✓</span> }@if (c.ajustada) { <span class="badge" title="Melhor ponto achado testando cada parâmetro em toda a faixa, um por vez">ajuste fino</span> }<div>{{ resumo(c) }}</div></td>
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
      <details class="nota pequeno suave" style="margin-top: 6px"><summary>Como ler</summary>
        <strong>Como ler:</strong> "1ª/2ª metade" em verde = rendeu mais que manter naquela metade. "Vizinhos" = média das combinações com um parâmetro um
        passo acima ou abaixo: se for muito pior que o resultado, aquela combinação acertou por pouco e tende a não se repetir.
        Uma combinação robusta rende pelo menos tanto quanto manter em cada metade, supera manter no período total e não tem queda máxima maior que manter. Entre elas, a recomendação prioriza o retorno na metade de prova. A tabela mostra primeiro as robustas. A simulação usa preços e custos configurados, desconta IR mensal estimado e não inclui proventos.
      </details>
    }
  `,
  styles: `
    .grupos-regras { display: grid; gap: 7px; }
    .estr-card { border: 1px solid var(--cor-borda); border-radius: var(--raio); padding: 10px 12px; margin-top: 10px; }
    .estr-card.recomendada { border-color: var(--cor-acao); background: var(--cor-recomendado-fundo); }
    .estr-topo { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
    tr.robusta td:first-child { box-shadow: inset 3px 0 0 var(--cor-acao); }
  `,
})
export class OtimizadorComponent {
  private readonly lab = inject(LaboratorioService);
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
  protected readonly escolhidos = linkedSignal(() => this.tipos().filter((t) => t.padrao).map((t) => t.tipo));
  protected readonly ativosEditados = signal<string | null>(null);
  protected readonly ativosTexto = computed(() => this.ativosEditados() ?? this.ativosSugeridos().join(', '));
  protected readonly ativos = computed(() => this.ativosTexto().split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean));
  protected readonly rodando = signal(false);
  protected readonly criando = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly res = signal<ResultadoOtimizacao | null>(null);

  protected alternar(t: string) {
    this.escolhidos.update((l) => (l.includes(t) ? l.filter((x) => x !== t) : [...l, t]));
  }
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

  private pedido = 0;
  /**
   * O que define a busca, comparado pelo conteúdo: recarregar a tela (depois de uma gravação, cotação nova ou voltar à aba)
   * cria objetos novos com os mesmos valores, e isso não pode cancelar uma busca em andamento.
   */
  private readonly chaveBusca = computed(() => JSON.stringify([this.config(), this.situacao()]));
  constructor() {
    effect(() => {
      this.chaveBusca();
      untracked(() => {
        this.pedido++;
        this.res.set(null);
        this.rodando.set(false);
      });
    });
  }

  async procurar() {
    const cfg = this.config();
    if (!cfg) return;
    const n = ++this.pedido;
    this.rodando.set(true);
    this.erro.set(null);
    try {
      const r = await this.lab.otimizar({ config: { ...cfg, versaoIds: [], parametros: {} }, tipos: this.escolhidos(), ativos: this.ativos() });
      if (n === this.pedido) this.res.set(r);
    } catch (e) {
      if (n === this.pedido) this.erro.set(msgErro(e));
    } finally {
      if (n === this.pedido) this.rodando.set(false);
    }
  }

  protected usar(c: CandidataOtimizacao) {
    this.escolher.emit({ tipo: c.tipo, nome: this.nomeSugerido(c), parametros: c.parametros, ...(c.regras ? { regras: c.regras } : {}) });
  }
}
