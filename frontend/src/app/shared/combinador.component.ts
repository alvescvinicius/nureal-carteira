import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { msgErro } from '../core/api.service';
import { CombinacaoTestada, ConfigBacktest, LaboratorioService, ResultadoCombinacao } from '../core/laboratorio';
import { FORMATOS, sinalClasse } from '../core/formatos';

/** Até quantas estratégias entram de uma vez (2^10 − 1 = 1.023 simulações); o servidor tem o mesmo limite. */
const MAXIMO = 10;

export interface EstrategiaCombinavel {
  versaoId: number;
  id: number;
  nome: string;
  nomeTipo: string;
  /** Desligada na tela de Estratégias: fica fora da busca até ser marcada. */
  ativa: boolean;
}

/** O que "Usar" leva para a simulação: as estratégias da combinação e os parâmetros trocados (ativos da carteira). */
export interface CombinacaoEscolhida {
  versaoIds: number[];
  parametros: Record<number, Record<string, unknown>>;
}

/**
 * Combinador: roda todas as combinações possíveis das estratégias salvas sobre a partida do cenário (cada uma com os
 * ativos da carteira, se pedido) e mostra as que mais renderam, com a opção de usá-las na simulação e aplicar ao cenário.
 */
@Component({
  selector: 'app-combinador',
  imports: [...FORMATOS],
  template: `
    <div class="campo"><label>Estratégias que entram nas combinações</label>
      <div class="chips">
        @for (e of estrategias(); track e.versaoId) {
          <button class="chip" type="button" [class.ativo]="escolhidas().includes(e.versaoId)" (click)="alternar(e.versaoId)"
            [disabled]="!escolhidas().includes(e.versaoId) && escolhidas().length >= maximo">E{{ e.id }} {{ e.nome }}</button>
        } @empty { <span class="pequeno suave">Você ainda não tem estratégias salvas.</span> }
      </div>
      <div class="pequeno suave" style="margin-top: 4px">
        {{ escolhidas().length }} de no máximo {{ maximo }} · {{ combinacoes() }} combinações a testar.
        @if (estrategias().length > 1) { <button class="btn-link pequeno" type="button" (click)="marcarTodas()">Marcar {{ estrategias().length > maximo ? 'as ' + maximo + ' primeiras' : 'todas' }}</button> }
      </div>
    </div>
    <label class="pequeno" style="display: flex; gap: 6px; align-items: center; margin-top: 8px">
      <input type="checkbox" [checked]="aplicarAosAtivos()" (change)="aplicarAosAtivos.set(!aplicarAosAtivos())" />
      Aplicar cada estratégia aos ativos da carteira (troca os ativos salvos nela pelos da partida)
    </label>
    <div style="margin-top: 10px">
      <button class="btn btn-primario" type="button" (click)="procurar()" [disabled]="rodando() || !config() || !escolhidas().length">
        {{ rodando() ? 'Testando ' + combinacoes() + ' combinações…' : 'Testar todas as combinações' }}</button>
    </div>
    @if (!config()) { <p class="pequeno suave" style="margin: 6px 0 0">Confira a data de início e o ponto de partida antes de testar.</p> }
    @if (erro(); as e) { <div class="aviso aviso-erro" style="margin-top: 8px">{{ e }}</div> }

    @if (res(); as r) {
      <div class="aviso aviso-info" style="margin-top: 12px">
        <strong>Referência — manter a partida parada:</strong> {{ r.manter.rentabilidade | pct: true }}
        de {{ r.inicio | dataBr }} a {{ r.fim | dataBr }} (1ª metade {{ r.manter.h1 | pct: true }}, 2ª metade {{ r.manter.h2 | pct: true }}; maior queda {{ r.manter.drawdown | pct }}).
        CDI no período {{ r.cdi | pct: true }}.
        @if (r.atual; as a) { <div>Combinação que está no cenário hoje: <strong [class]="cls(a.rentabilidade)">{{ a.rentabilidade | pct: true }}</strong>.</div> }
        <div class="pequeno" style="margin-top: 4px">{{ r.simulacoes }} combinações testadas
          @if (r.aplicouAosAtivos) { sobre {{ r.ativos.join(', ') }} } · {{ r.quantasBatem }} renderam mais que manter ·
          <strong>{{ r.quantasRobustas }} bateram o manter nas duas metades</strong> do período (divididas em {{ r.meio | dataBr }}).</div>
        @for (a of r.avisos; track $index) { <div class="pequeno">• {{ a }}</div> }
      </div>

      @if (r.recomendada; as m) {
        <div class="estr-card recomendada">
          <div class="estr-topo">
            <div><span class="badge badge-ok">Recomendada</span> <strong>{{ nomes(m) }}</strong></div>
            <button class="btn btn-primario btn-mini" type="button" (click)="usar(m)">Usar neste cenário</button>
          </div>
          <p class="pequeno" style="margin: 6px 0 0">
            Resultado <strong [class]="cls(m.rentabilidade)">{{ m.rentabilidade | pct: true }}</strong>
            ({{ pp(m.rentabilidade - r.manter.rentabilidade) }} sobre manter) · 1ª metade {{ m.h1 | pct: true }} · 2ª metade {{ m.h2 | pct: true }}
            · maior queda {{ m.drawdown | pct }} · {{ m.operacoes }} operações.
            <span class="suave">A melhor entre as que bateram o manter nas duas metades (menos chance de ser sorte).</span>
          </p>
        </div>
      } @else {
        <div class="aviso aviso-alerta" style="margin-top: 10px">Nenhuma combinação bateu o manter nas duas metades do período.
          @if (r.quantasBatem) { Algumas renderam mais no total, mas só por causa de uma das metades. }
          Para esta partida e período, <strong>manter parado foi o melhor</strong>.</div>
      }

      <div class="tabela-wrap rolagem" style="margin-top: 10px"><table>
        <thead><tr><th>#</th><th>Estratégias juntas</th><th class="num">Resultado</th><th class="num">vs. manter</th><th class="num">1ª metade</th><th class="num">2ª metade</th>
          <th class="num">Maior queda</th><th class="num">Ops.</th><th></th></tr></thead>
        <tbody>
          @for (c of r.melhores; track $index; let i = $index) {
            <tr [class.robusta]="c.robusta" [class.atual]="ehAtual(c)">
              <td>{{ i + 1 }}</td>
              <td class="pequeno">{{ nomes(c) }}
                @if (c.robusta) { <span class="badge badge-ok">2 metades ✓</span> }
                @if (ehAtual(c)) { <span class="badge">no cenário</span> }</td>
              <td class="num" [class]="cls(c.rentabilidade)"><strong>{{ c.rentabilidade | pct: true }}</strong></td>
              <td class="num" [class]="cls(c.rentabilidade - r.manter.rentabilidade)">{{ pp(c.rentabilidade - r.manter.rentabilidade) }}</td>
              <td class="num" [class]="cls(c.h1 - r.manter.h1)">{{ c.h1 | pct: true }}</td>
              <td class="num" [class]="cls(c.h2 - r.manter.h2)">{{ c.h2 | pct: true }}</td>
              <td class="num neg">{{ c.drawdown | pct }}</td>
              <td class="num">{{ c.operacoes }}</td>
              <td class="num"><button class="btn btn-mini" type="button" (click)="usar(c)">Usar</button></td>
            </tr>
          }
        </tbody>
      </table></div>
      <details class="nota pequeno suave" style="margin-top: 6px"><summary>Como ler</summary>
        Cada linha é um grupo de estratégias rodando juntas desde o início, sobre o mesmo ponto de partida. "1ª/2ª metade" em verde = rendeu mais
        que manter naquela metade. As fatias do cenário não entram na busca (todas dividem a carteira). "Usar" coloca a combinação na simulação
        acima e abre "Aplicar ao cenário"; nada muda no cenário até você confirmar. Resultados só de preço, sem proventos e IR.
      </details>
    }
  `,
  styles: `
    .estr-card { border: 1px solid var(--cor-borda); border-radius: var(--raio); padding: 10px 12px; margin-top: 10px; }
    .estr-card.recomendada { border-color: var(--cor-acao); background: var(--cor-recomendado-fundo); }
    .estr-topo { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
    tr.robusta td:first-child { box-shadow: inset 3px 0 0 var(--cor-acao); }
    tr.atual td { font-weight: 600; }
  `,
})
export class CombinadorComponent {
  private readonly lab = inject(LaboratorioService);
  /** Partida e período da simulação (sem estratégias). */
  readonly config = input<ConfigBacktest | null>(null);
  /** Retrato do cenário de partida: se mudar, o que foi encontrado deixa de valer. */
  readonly situacao = input('');
  readonly estrategias = input<EstrategiaCombinavel[]>([]);
  /** Estratégias ativas no cenário hoje (entram primeiro e servem de comparação). */
  readonly atuais = input<number[]>([]);
  readonly escolher = output<CombinacaoEscolhida>();

  protected readonly maximo = MAXIMO;
  protected readonly cls = sinalClasse;
  /** null = ainda não mexeu: segue o padrão (as do cenário e as ativas, até o máximo). */
  private readonly marcadas = signal<number[] | null>(null);
  protected readonly escolhidas = computed(() => {
    const existem = new Set(this.estrategias().map((e) => e.versaoId));
    const m = this.marcadas();
    if (m) return m.filter((v) => existem.has(v));
    const cenario = this.atuais().filter((v) => existem.has(v));
    const ativas = this.estrategias().filter((e) => e.ativa && !cenario.includes(e.versaoId)).map((e) => e.versaoId);
    return [...cenario, ...ativas].slice(0, MAXIMO);
  });
  protected readonly combinacoes = computed(() => 2 ** this.escolhidas().length - 1);
  protected readonly aplicarAosAtivos = signal(true);
  protected readonly rodando = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly res = signal<ResultadoCombinacao | null>(null);

  private pedido = 0;
  constructor() {
    effect(() => {
      JSON.stringify(this.config());
      this.situacao();
      untracked(() => {
        this.pedido++;
        this.res.set(null);
        this.rodando.set(false);
      });
    });
  }

  protected alternar(v: number) {
    const l = this.escolhidas();
    this.marcadas.set(l.includes(v) ? l.filter((x) => x !== v) : l.length < MAXIMO ? [...l, v] : l);
  }
  protected marcarTodas() {
    this.marcadas.set(this.estrategias().map((e) => e.versaoId).slice(0, MAXIMO));
  }
  protected pp(x: number) {
    return `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')} p.p.`;
  }
  protected nomes(c: CombinacaoTestada) {
    const es = this.res()?.estrategias ?? [];
    return c.versaoIds.map((v) => es.find((e) => e.versaoId === v)).filter((e) => !!e).map((e) => `${e.codigo} ${e.nome}`).join(' + ');
  }
  protected ehAtual(c: CombinacaoTestada) {
    const a = this.res()?.atual;
    return !!a && a.versaoIds.length === c.versaoIds.length && a.versaoIds.every((v) => c.versaoIds.includes(v));
  }

  async procurar() {
    const cfg = this.config();
    if (!cfg) return;
    const n = ++this.pedido;
    this.rodando.set(true);
    this.erro.set(null);
    try {
      const r = await this.lab.combinar({
        config: { ...cfg, versaoIds: [], parametros: {}, fatias: {} }, versaoIds: this.escolhidas(), aplicarAosAtivos: this.aplicarAosAtivos(), atuais: this.atuais(),
      });
      if (n === this.pedido) this.res.set(r);
    } catch (e) {
      if (n === this.pedido) this.erro.set(msgErro(e));
    } finally {
      if (n === this.pedido) this.rodando.set(false);
    }
  }

  protected usar(c: CombinacaoTestada) {
    const es = this.res()?.estrategias ?? [];
    const parametros: CombinacaoEscolhida['parametros'] = {};
    for (const v of c.versaoIds) {
      const e = es.find((x) => x.versaoId === v);
      if (e?.ajustada) parametros[v] = e.parametros;
    }
    this.escolher.emit({ versaoIds: c.versaoIds, parametros });
  }
}
