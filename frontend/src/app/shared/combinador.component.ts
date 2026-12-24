import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { msgErro } from '../core/api.service';
import { BuscasLaboratorioService } from '../core/buscas-laboratorio';
import { CombinacaoTestada, ConfigBacktest, EstadoBusca, ResultadoCombinacao, resumoParametros, ROTULO_PAPEL_ESTRATEGIA, TipoEstrategia } from '../core/laboratorio';
import { FORMATOS, sinalClasse } from '../core/formatos';
import { completarSelecao } from './selecao-estrategias';

/** Até quantas estratégias entram de uma vez (2^10 − 1 = 1.023 simulações); o servidor tem o mesmo limite. */
const MAXIMO = 10;

export interface EstrategiaCombinavel {
  versaoId: number;
  id: number;
  nome: string;
  nomeTipo: string;
  papel: TipoEstrategia['papel'];
  /** Desligada na tela de Estratégias: fica fora da busca até ser marcada. */
  ativa: boolean;
}

/** O que "Usar" leva para a simulação: as estratégias da combinação e os parâmetros trocados (ativos da carteira). */
export interface CombinacaoEscolhida {
  versaoIds: number[];
  parametros: Record<number, Record<string, unknown>>;
  /** Configuração do cenário encontrada pela busca, quando difere da atual. */
  cenario?: { valorMinimoOperacao: number; carenciaVendaDias: number };
}

/**
 * Combinador: roda todas as combinações possíveis das estratégias salvas sobre a partida do cenário (cada uma com os
 * ativos da carteira, se pedido) e mostra as que mais renderam, com a opção de usá-las na simulação e aplicar ao cenário.
 */
@Component({
  selector: 'app-combinador',
  imports: [...FORMATOS],
  template: `
    @if (res()) {
      <nav class="comb-paineis" aria-label="Visualização da busca">
        <button type="button" [class.ativo]="painel() === 'estrategias'" (click)="painel.set('estrategias')">Estratégias <span>{{ escolhidas().length }}</span></button>
        <button type="button" [class.ativo]="painel() === 'resultados'" (click)="painel.set('resultados')">Resultados <span>{{ res()?.melhores?.length ?? 0 }}</span></button>
      </nav>
    }
    @if (painel() === 'estrategias' || !res()) {
    <div class="comb-config">
      <section class="seletor-estrategias" aria-labelledby="comb-titulo">
        <div class="selecao-cab">
          <div><h2 id="comb-titulo">Escolha as estratégias</h2><p>Selecione até {{ maximo }} para comparar.</p></div>
          <strong class="selecao-contagem" aria-live="polite">{{ escolhidas().length }}/{{ maximo }}</strong>
        </div>
        <div class="selecao-ferramentas">
          <input type="search" aria-label="Buscar estratégia" placeholder="Buscar pelo nome ou código" [value]="buscaEstrategias()" (input)="buscaEstrategias.set($any($event.target).value)" />
          <button class="btn btn-mini" type="button" (click)="marcarTodas()" [disabled]="escolhidas().length >= maximo || !estrategias().length">Selecionar até {{ maximo }}</button>
          <button class="btn btn-mini" type="button" (click)="limparSelecao()" [disabled]="!escolhidas().length">Limpar</button>
        </div>
        @if (escolhidas().length >= maximo) { <p class="selecao-limite" role="status">Limite atingido. Desmarque uma estratégia para escolher outra.</p> }
        <div class="lista-estrategias" role="group" aria-label="Estratégias incluídas na busca">
          @for (e of estrategiasFiltradas(); track e.versaoId) {
            <button class="estrategia-opcao" type="button" [class.selecionada]="escolhidas().includes(e.versaoId)"
              [disabled]="!escolhidas().includes(e.versaoId) && escolhidas().length >= maximo"
              [attr.aria-pressed]="escolhidas().includes(e.versaoId)" (click)="alternar(e.versaoId)">
              <span class="selecao-marca" aria-hidden="true">{{ escolhidas().includes(e.versaoId) ? '✓' : '' }}</span>
              <span class="estrategia-dados"><span class="estrategia-nome"><span class="codigo">E{{ e.id }}</span><strong>{{ e.nome }}</strong></span>
                <span class="estrategia-status">{{ rotuloPapel(e.papel) }} · {{ atuais().includes(e.versaoId) ? 'No cenário' : e.ativa ? 'Ativa' : 'Desativada' }}</span></span>
            </button>
          } @empty { <p class="selecao-vazia">{{ estrategias().length ? 'Nenhuma estratégia encontrada.' : 'Nenhuma estratégia disponível.' }}</p> }
        </div>
      </section>
      <section class="comb-opcoes" aria-labelledby="comb-opcoes-titulo">
        <h2 id="comb-opcoes-titulo">Opções da busca</h2>
        @if (!config()?.ativos?.length) { <label><input type="checkbox" [checked]="aplicarAosAtivos()" (change)="aplicarAosAtivos.set(!aplicarAosAtivos())" /> <span><strong>Usar ativos da carteira</strong><small>Aplicar os ativos da carteira às estratégias.</small></span></label> }
        <label><input type="checkbox" [checked]="ajustarParametros()" (change)="ajustarParametros.set(!ajustarParametros())" /> <span><strong>Ajustar parâmetros</strong><small>Busca adicional de até 20 minutos.</small></span></label>
        <label><input type="checkbox" [checked]="ajustarCenario()" (change)="ajustarCenario.set(!ajustarCenario())" /> <span><strong>Ajustar regras do cenário</strong><small>Testa valores mínimos e carência das vendas.</small></span></label>
      </section>
      <div class="comb-acao">
        <p>{{ escolhidas().length }} {{ escolhidas().length === 1 ? 'estratégia selecionada' : 'estratégias selecionadas' }} · {{ combinacoes() }} {{ combinacoes() === 1 ? 'combinação' : 'combinações' }}</p>
        <button class="btn btn-primario bt-busca-executar" type="button" (click)="procurar()" [disabled]="rodando() || !config() || !escolhidas().length">{{ rodando() ? 'Testando…' : 'Testar combinações' }}</button>
        @if (rodando() && andamento(); as a) { <div role="status" class="pequeno">{{ a.fase }}@if (a.total) { · {{ a.feitas }} de {{ a.total }} }</div>@if (a.total) { <progress [value]="a.feitas" [max]="a.total" style="width:100%"></progress> } }
        @if (!config()) { <p class="pequeno suave">Confira a data de início e o ponto de partida antes de testar.</p> }
        @if (erro(); as e) { <div class="aviso aviso-erro" role="alert">{{ e }}</div> }
      </div>
    </div>
    }

    @if (res(); as r) {
      <section class="combinador-resultados" aria-label="Resultados das combinações" [hidden]="painel() !== 'resultados'">
      <details class="aviso aviso-info comb-referencia" style="margin-top: 8px">
        <summary><strong>Referência e detalhes da busca</strong> · manter {{ r.manter.rentabilidade | pct: true }} · CDI {{ r.cdi | pct: true }} @if (r.avisos.length) { · {{ r.avisos.length }} aviso(s) }</summary>
        <div><strong>Referência — manter a partida parada:</strong> {{ r.manter.rentabilidade | pct: true }}
        de {{ r.inicio | dataBr }} a {{ r.fim | dataBr }} (escolha {{ r.manter.escolha | pct: true }}, prova {{ r.manter.prova | pct: true }}; maior queda {{ r.manter.drawdown | pct }}).
        CDI no período {{ r.cdi | pct: true }}.
        <div class="pequeno" style="margin-top: 4px">Resultados das combinações descontam IR mensal estimado; a referência “manter” não realiza vendas. Prejuízos fiscais anteriores começam zerados e o CDI do caixa fica bruto.</div>
        @if (r.atual; as a) { <div>Combinação que está no cenário hoje: <strong [class]="cls(a.rentabilidade)">{{ a.rentabilidade | pct: true }}</strong>.</div> }
        <div class="pequeno" style="margin-top: 4px">{{ r.simulacoes }} simulações em {{ r.segundos }} s
          @if (r.aplicouAosAtivos) { sobre {{ r.ativos.join(', ') }} } · {{ r.quantasBatem }} renderam mais que manter ·
          <strong>{{ r.quantasRobustas }} superaram manter na escolha e na prova, com queda máxima igual ou menor</strong>.
          @if (r.combinacoesParaAjustar) { {{ r.combinacoesAjustadas }} de {{ r.combinacoesParaAjustar }} combinações com todos os parâmetros ajustados um a um. }
          A busca escolhe olhando só até {{ r.corte | dataBr }} (2/3 do período); o que vem depois é a prova, que ela não viu.</div>
        @for (a of r.avisos; track $index) { <div class="pequeno">• {{ a }}</div> }
        </div>
      </details>

      @if (r.recomendada; as m) {
        <div class="estr-card recomendada">
          <div class="estr-topo">
            <div><span class="badge badge-ok">Recomendada</span> <strong>{{ nomes(m) }}</strong>
              @for (a of ajustes(m); track $index) { <div class="pequeno">{{ a }}</div> }</div>
            <button class="btn btn-primario btn-mini" type="button" (click)="usar(m)">Simular combinação</button>
          </div>
          <p class="pequeno" style="margin: 6px 0 0">
            Resultado <strong [class]="cls(m.rentabilidade)">{{ m.rentabilidade | pct: true }}</strong>
            ({{ pp(m.rentabilidade - r.manter.rentabilidade) }} sobre manter) · escolha {{ m.escolha | pct: true }} · prova {{ m.prova | pct: true }}
            @if (m.vizinhos !== null) { · vizinhos {{ m.vizinhos | pct: true }} }
            · maior queda {{ m.drawdown | pct }} · {{ m.operacoes }} operações.
            <span class="suave">Entre as robustas, esta teve o maior retorno na prova. As robustas também limitam a queda máxima ao nível de manter. @if (m.vizinhos !== null && m.vizinhos < m.rentabilidade - 0.03) { <strong>Atenção: com os parâmetros vizinhos o resultado cai bastante; é sensível.</strong> }</span>
          </p>
        </div>
      } @else {
        <div class="aviso aviso-alerta" style="margin-top: 10px">Nenhuma combinação bateu o manter na escolha e na prova sem exceder a queda máxima de manter.
          @if (r.quantasBatem) { Algumas renderam mais no total, mas só numa das partes do período. }
          Nenhuma das combinações testadas atendeu a todos esses critérios.</div>
      }

      <div class="comb-paginacao">
        <input type="search" placeholder="Buscar estratégias ou parâmetros…" aria-label="Buscar combinações" [value]="buscaCandidatas()" (input)="buscarCandidatas($any($event.target).value)" />
        <label>Por página <select [value]="tamanhoCandidatas()" (change)="mudarTamanho($any($event.target).value)"><option value="10">10</option><option value="25">25</option><option value="50">50</option></select></label>
        <span>{{ inicioCandidatas() }}–{{ fimCandidatas() }} de {{ melhoresFiltradas().length }}</span>
        <button class="btn btn-mini" type="button" [disabled]="paginaCandidatas() === 0" (click)="paginaCandidatas.update(p => p - 1)">‹</button>
        <button class="btn btn-mini" type="button" [disabled]="paginaCandidatas() + 1 >= paginasCandidatas()" (click)="paginaCandidatas.update(p => p + 1)">›</button>
      </div>
      <div class="tabela-wrap rolagem so-desktop" style="margin-top: 10px"><table>
        <thead><tr><th>#</th><th>Estratégias juntas</th><th class="num">Resultado</th><th class="num">vs. manter</th><th class="num">Escolha</th><th class="num">Prova</th>
          @if (r.ajustouParametros) { <th class="num">Vizinhos</th> }<th class="num">Maior queda</th><th class="num">Ops.</th><th></th></tr></thead>
        <tbody>
          @for (c of melhoresPagina(); track $index; let i = $index) {
            <tr [class.robusta]="c.robusta" [class.atual]="ehAtual(c)">
              <td>{{ paginaCandidatas() * tamanhoCandidatas() + i + 1 }}</td>
              <td class="pequeno">{{ nomes(c) }}
                @if (c.robusta) { <span class="badge badge-ok">escolha e prova ✓</span> }
                @if (c.ajustada) { <span class="badge" title="Todos os parâmetros desta combinação testados em toda a faixa, um por vez">ajuste fino</span> }
                @for (a of ajustes(c); track $index) { <div class="suave">{{ a }}</div> }
                @if (ehAtual(c)) { <span class="badge">no cenário</span> }</td>
              <td class="num" [class]="cls(c.rentabilidade)"><strong>{{ c.rentabilidade | pct: true }}</strong></td>
              <td class="num" [class]="cls(c.rentabilidade - r.manter.rentabilidade)">{{ pp(c.rentabilidade - r.manter.rentabilidade) }}</td>
              <td class="num" [class]="cls(c.escolha - r.manter.escolha)">{{ c.escolha | pct: true }}</td>
              <td class="num" [class]="cls(c.prova - r.manter.prova)">{{ c.prova | pct: true }}</td>
              @if (r.ajustouParametros) { <td class="num">{{ c.vizinhos === null ? '—' : (c.vizinhos | pct: true) }}</td> }
              <td class="num neg">{{ c.drawdown | pct }}</td>
              <td class="num">{{ c.operacoes }}</td>
              <td class="num"><button class="btn btn-mini" type="button" (click)="usar(c)">Usar</button></td>
            </tr>
          }
        </tbody>
      </table></div>
      <ul class="comb-candidatas-movel so-movel" aria-label="Combinações candidatas">
        @for (c of melhoresPagina(); track $index; let i = $index) {
          <li class="comb-candidata" [class.robusta]="c.robusta">
            <div class="comb-candidata-topo"><div><span class="badge">{{ paginaCandidatas() * tamanhoCandidatas() + i + 1 }}</span> <strong>{{ nomes(c) }}</strong></div><strong class="comb-candidata-retorno" [class]="cls(c.rentabilidade)">{{ c.rentabilidade | pct: true }}</strong></div>
            @for (a of ajustes(c); track $index) { <div class="pequeno suave">{{ a }}</div> }
            <div class="comb-candidata-metricas"><span>vs. manter <b [class]="cls(c.rentabilidade - r.manter.rentabilidade)">{{ pp(c.rentabilidade - r.manter.rentabilidade) }}</b></span><span>Prova <b [class]="cls(c.prova - r.manter.prova)">{{ c.prova | pct: true }}</b></span><span>Maior queda <b class="neg">{{ c.drawdown | pct }}</b></span><span>{{ c.operacoes }} operações</span></div>
            <button class="btn btn-primario" type="button" (click)="usar(c)">Simular combinação</button>
          </li>
        } @empty { <li class="comb-candidata vazio">Nenhuma combinação corresponde à busca.</li> }
      </ul>
      <details class="nota pequeno suave" style="margin-top: 6px"><summary>Como ler</summary>
        Cada linha é um grupo de estratégias rodando juntas desde o início, sobre o mesmo ponto de partida. "Escolha" = 2/3 iniciais do período,
        onde a busca compara; "Prova" = 1/3 final, que ela não usou para escolher. Em verde = rendeu mais que manter naquela parte.
        "Vizinhos" = média com cada parâmetro um passo acima ou abaixo: muito abaixo do resultado = combinação sensível, que acertou por pouco.
        Uma combinação robusta rende pelo menos tanto quanto manter nas duas janelas, supera manter no período total e não tem queda máxima maior que manter. As robustas aparecem primeiro, ordenadas pelo resultado na prova; o retorno total desempata. A busca dos parâmetros é feita na janela de escolha. Com "valor mínimo e dias", as melhores combinações são refeitas com cada valor mínimo
        por operação (R$ 0 a R$ 2.000) e carência das vendas (0 a 30 dias); custo por operação e % do CDI do caixa não entram, porque são fatos da corretora. As fatias do cenário não entram na busca (todas dividem a carteira). "Usar" coloca a combinação na simulação
        acima e abre "Aplicar ao cenário"; nada muda no cenário até você confirmar. Os resultados não incluem proventos; o IR mensal é estimado e o CDI do caixa fica bruto.
      </details>
      </section>
    }
  `,
  styles: `
    :host { display:flex; flex-direction:column; flex:1 1 auto; min-height:0; overflow:hidden; gap:7px; }
    .comb-config { flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; -webkit-overflow-scrolling:touch; padding:2px 2px 16px; }
    .selecao-cab h2,.comb-opcoes h2 { font-size:15px; margin:0; }
    .selecao-cab p,.comb-acao p { margin:3px 0 0; color:var(--cor-texto-suave); font-size:12px; }
    .selecao-contagem { flex:none; color:var(--cor-acao-forte); font-variant-numeric:tabular-nums; }
    .selecao-ferramentas { display:flex; flex-wrap:wrap; gap:6px; margin:10px 0; }
    .selecao-ferramentas input { flex:1 1 100%; min-width:0; min-height:44px; }
    .selecao-ferramentas button { min-height:40px; }
    .selecao-limite,.selecao-vazia { font-size:12px; color:var(--cor-texto-suave); margin:8px 0; }
    .comb-opcoes { display:grid; gap:8px; margin-top:18px; }
    .comb-opcoes label { display:flex; align-items:flex-start; gap:10px; padding:10px; border:1px solid var(--cor-borda); border-radius:var(--raio-item); cursor:pointer; }
    .comb-opcoes input { flex:none; width:20px; height:20px; margin:1px 0; }
    .comb-opcoes label span { display:grid; gap:3px; }
    .comb-opcoes small { color:var(--cor-texto-suave); line-height:1.3; }
    .comb-acao { display:grid; gap:8px; margin-top:16px; }
    .selecao-cab { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: nowrap; margin-bottom: 4px; }
    .selecao-titulo { display:flex; flex:1; align-items:center; justify-content:space-between; gap:8px; min-width:0; min-height:42px; padding:2px 4px; border:0; background:transparent; color:inherit; text-align:left; font:inherit; cursor:pointer; }
    .selecao-titulo>span:first-child { display:grid; gap:2px; min-width:0; }
    .selecao-titulo strong { font-size:14px; }
    .selecao-titulo small { color:var(--cor-texto-suave); font-size:11px; }
    .selecao-titulo>span:last-child { flex:none; color:var(--cor-texto-suave); font-size:11px; }
    .seletor-estrategias { display:block; margin:0; }
    .selecao-acoes { flex:none; margin: 0; gap: 4px; }
    .selecao-acoes .btn { min-height:36px; padding:5px 8px; font-size:11px; }
    .lista-estrategias { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); align-content:start; gap: 6px; padding: 2px; }
    .grupo-estrategias { min-width: 0; }
    .grupo-estrategias h3 { margin: 2px 0 5px; font-size: 12px; color: var(--cor-texto-suave); }
    .estrategia-opcao { display: flex; width:100%; align-items: center; gap: 9px; min-height: 48px; min-width: 0; padding: 6px 9px; border: 1px solid var(--cor-borda); border-radius: 10px; background: var(--cor-superficie); color:inherit; text-align:left; font:inherit; cursor: pointer; }
    .estrategia-opcao.selecionada { border-color: var(--cor-acao); background: var(--cor-recomendado-fundo); }
    .estrategia-opcao:disabled { opacity: .55; }
    .estrategia-opcao:focus-visible,.selecao-titulo:focus-visible { outline:2px solid var(--cor-acao); outline-offset:2px; }
    .selecao-marca { display:grid; flex:none; place-items:center; width:21px; height:21px; border:1.5px solid var(--cor-borda); border-radius:6px; color:var(--cor-sobre-acao); font-size:14px; font-weight:800; }
    .estrategia-opcao.selecionada .selecao-marca { border-color:var(--cor-acao); background:var(--cor-acao); }
    .estrategia-dados { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
    .estrategia-nome { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
    .estrategia-nome strong { overflow-wrap: anywhere; line-height: 1.2; }
    .estrategia-status { color: var(--cor-texto-suave); font-size: 11px; }
    @media (max-width: 600px) { .lista-estrategias { grid-template-columns: 1fr; } .estrategia-opcao { min-height:46px; } .selecao-cab { gap:4px; } .selecao-acoes .btn { padding:4px 6px; font-size:10px; } }
    .bt-busca-opcoes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:center;gap:4px}.bt-busca-opcoes label{display:flex;align-items:center;justify-content:flex-start;gap:6px;min-width:0;min-height:34px;padding:4px 7px;border:1px solid var(--cor-borda);border-radius:10px;font-size:11px;line-height:1.15;white-space:nowrap}.bt-busca-opcoes label span{min-width:0;overflow:hidden;text-overflow:ellipsis}.bt-busca-opcoes input{flex:none;width:16px;height:16px;margin:0}.bt-busca-opcoes small{color:var(--cor-texto-suave);font-size:10px}.bt-busca-executar.btn{display:flex;width:100%;height:44px;min-height:44px;max-height:44px;flex:none;margin:0;padding:0 12px;font-size:14px;line-height:1.1}
    .comb-paineis{display:grid;grid-template-columns:1fr 1fr;gap:3px;flex:none;padding:3px;border:1px solid var(--cor-borda);border-radius:11px;background:var(--cor-vidro)}.comb-paineis button{display:flex;align-items:center;justify-content:center;gap:5px;min-width:0;min-height:34px;padding:4px 8px;border:0;border-radius:8px;background:transparent;color:var(--cor-texto-suave);font:inherit;font-size:12px;font-weight:600}.comb-paineis button.ativo{background:var(--cor-superficie);color:var(--cor-texto)}.comb-paineis button span{color:var(--cor-acao-forte);font-size:10px}
    .comb-referencia summary { cursor:pointer; line-height:1.4; }
    .comb-referencia > div { margin-top:10px; }
    .combinador-resultados { flex:1 1 auto; min-height:0; overflow-x:hidden;overflow-y:auto; overscroll-behavior:contain; touch-action:pan-y;-webkit-overflow-scrolling:touch; padding:0 2px 4px; }
    .combinador-resultados[hidden] { display:none!important; }
    .comb-candidatas-movel { list-style:none; margin:0; padding:0; }
    .comb-candidata { display:grid; gap:7px; padding:10px; margin:7px 0; border:1px solid var(--cor-borda); border-radius:13px; background:var(--cor-superficie); }
    .comb-candidata.robusta { border-color:var(--cor-acao); }
    .comb-candidata-topo { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
    .comb-candidata-retorno { flex:none; font-size:17px; }
    .comb-candidata-metricas { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:5px; font-size:11px; color:var(--cor-texto-suave); }
    .comb-candidata-metricas b { color:var(--cor-texto); }
    .estr-card { border: 1px solid var(--cor-borda); border-radius: var(--raio); padding: 10px 12px; margin-top: 10px; }
    .estr-card.recomendada { border-color: var(--cor-acao); background: var(--cor-recomendado-fundo); }
    .comb-paginacao { display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin-top:10px; }
    .comb-paginacao input { flex:1 1 200px; min-width:120px; }
    .comb-paginacao label,.comb-paginacao span { color:var(--cor-texto-suave); font-size:11px; }
    .comb-paginacao select { width:auto; min-height:34px; padding:5px 22px 5px 8px; }
    .comb-paginacao span { margin-left:auto; white-space:nowrap; }
    .estr-topo { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; flex-wrap: wrap; }
    tr.robusta td:first-child { box-shadow: inset 3px 0 0 var(--cor-acao); }
    tr.atual td { font-weight: 600; }
  `,
})
export class CombinadorComponent {
  private readonly buscaFundo = inject(BuscasLaboratorioService);
  readonly cenarioId = input.required<number>();
  /** Partida e período da simulação (sem estratégias). */
  readonly config = input<ConfigBacktest | null>(null);
  /** Retrato do cenário de partida: se mudar, o que foi encontrado deixa de valer. */
  readonly situacao = input('');
  readonly estrategias = input<EstrategiaCombinavel[]>([]);
  /** Estratégias ativas no cenário hoje (entram primeiro e servem de comparação). */
  readonly atuais = input<number[]>([]);
  readonly tipos = input<TipoEstrategia[]>([]);
  protected readonly gruposEstrategias = computed(() => (['COMPRA', 'VENDA', 'COMPRA_E_VENDA', 'GESTAO', 'APORTE'] as const).map((papel) => ({
    papel, rotulo: ROTULO_PAPEL_ESTRATEGIA[papel], itens: this.estrategias().filter((e) => e.papel === papel),
  })).filter((g) => g.itens.length));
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
  protected readonly buscaEstrategias = signal('');
  protected readonly estrategiasFiltradas = computed(() => {
    const termo = this.buscaEstrategias().trim().toLocaleLowerCase('pt-BR');
    return this.estrategias().filter(e => !termo || `e${e.id} ${e.nome} ${e.nomeTipo} ${this.rotuloPapel(e.papel)}`.toLocaleLowerCase('pt-BR').includes(termo));
  });
  protected rotuloPapel(papel: TipoEstrategia['papel']) { return ROTULO_PAPEL_ESTRATEGIA[papel]; }
  protected readonly painel = signal<'estrategias' | 'resultados'>('estrategias');
  protected readonly aplicarAosAtivos = signal(true);
  protected readonly ajustarParametros = signal(true);
  protected readonly ajustarCenario = signal(false);
  protected readonly andamento = signal<EstadoBusca['progresso'] | null>(null);
  protected readonly rodando = signal(false);
  protected readonly erro = signal<string | null>(null);
  protected readonly res = signal<ResultadoCombinacao | null>(null);
  protected readonly buscaCandidatas = signal('');
  protected readonly paginaCandidatas = signal(0);
  protected readonly tamanhoCandidatas = signal(10);
  protected readonly melhoresFiltradas = computed(() => {
    const termo = this.buscaCandidatas().trim().toLocaleLowerCase('pt-BR');
    return (this.res()?.melhores ?? []).filter((c) => !termo || `${this.nomes(c)} ${this.ajustes(c).join(' ')} ${JSON.stringify(c)}`.toLocaleLowerCase('pt-BR').includes(termo));
  });
  protected readonly paginasCandidatas = computed(() => Math.max(1, Math.ceil(this.melhoresFiltradas().length / this.tamanhoCandidatas())));
  protected readonly melhoresPagina = computed(() => this.melhoresFiltradas().slice(this.paginaCandidatas() * this.tamanhoCandidatas(), (this.paginaCandidatas() + 1) * this.tamanhoCandidatas()));
  protected readonly inicioCandidatas = computed(() => this.melhoresFiltradas().length ? this.paginaCandidatas() * this.tamanhoCandidatas() + 1 : 0);
  protected readonly fimCandidatas = computed(() => Math.min((this.paginaCandidatas() + 1) * this.tamanhoCandidatas(), this.melhoresFiltradas().length));

  private ultimaBuscaComResultado: string | null = null;
  /**
   * O que define a busca, comparado pelo conteúdo: recarregar a tela (depois de uma gravação, cotação nova ou voltar à aba)
   * cria objetos novos com os mesmos valores, e isso não pode cancelar uma busca em andamento.
   */
  private readonly chaveBusca = computed(() => JSON.stringify([
    this.cenarioId(), this.config(), this.situacao(), this.escolhidas(), this.atuais(), this.aplicarAosAtivos(), this.ajustarParametros(), this.ajustarCenario(),
  ]));
  constructor() {
    effect(() => {
      const chave = this.chaveBusca();
      const busca = this.buscaFundo.encontrar(chave, 'combinacoes');
      untracked(() => {
        if (busca?.chave === chave) {
          this.andamento.set(busca.progresso);
          this.rodando.set(!busca.pronta);
          this.res.set(busca.resultado);
          this.erro.set(busca.erro);
          if (busca.resultado && this.ultimaBuscaComResultado !== busca.id) {
            this.ultimaBuscaComResultado = busca.id;
            this.paginaCandidatas.set(0);
            this.buscaCandidatas.set('');
            this.painel.set('resultados');
          }
        } else {
          this.res.set(null);
          this.erro.set(null);
          this.rodando.set(false);
          this.andamento.set(null);
          this.painel.set('estrategias');
        }
      });
    });
  }

  protected alternar(v: number) {
    const l = this.escolhidas();
    this.marcadas.set(l.includes(v) ? l.filter((x) => x !== v) : l.length < MAXIMO ? [...l, v] : l);
  }
  protected buscarCandidatas(v: string) { this.buscaCandidatas.set(v); this.paginaCandidatas.set(0); }
  protected mudarTamanho(v: string) { this.tamanhoCandidatas.set(Number(v) || 10); this.paginaCandidatas.set(0); }
  protected marcarTodas() {
    this.marcadas.set(completarSelecao(this.escolhidas(), this.estrategias().map((e) => e.versaoId), MAXIMO));
  }
  protected limparSelecao() {
    this.marcadas.set([]);
  }
  protected pp(x: number) {
    return `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2).replace('.', ',')} p.p.`;
  }
  protected nomes(c: CombinacaoTestada) {
    const es = this.res()?.estrategias ?? [];
    return c.versaoIds.map((v) => es.find((e) => e.versaoId === v)).filter((e) => !!e).map((e) => `${e.codigo} ${e.nome}`).join(' + ');
  }
  /** Parâmetros que a busca trocou (fora os ativos), por estratégia. */
  protected ajustes(c: CombinacaoTestada) {
    const es = this.res()?.estrategias ?? [];
    const l = Object.entries(c.parametros).flatMap(([v, par]) => {
      const e = es.find((x) => x.versaoId === Number(v));
      if (!e || JSON.stringify(par) === JSON.stringify(e.parametros)) return [];
      return [`${e.codigo}: ${resumoParametros(this.tipos().find((t) => t.tipo === e.tipo), par)}`];
    });
    if (this.mudaCenario(c)) {
      l.push(`Cenário: mínimo de ${c.valorMinimo ? 'R$ ' + c.valorMinimo.toLocaleString('pt-BR') : 'R$ 0 (sem mínimo)'} por operação; ` +
        (c.carencia ? `dinheiro das vendas volta a comprar ${c.carencia} dias após liquidar` : 'dinheiro das vendas volta a comprar ao liquidar'));
    }
    return l;
  }
  private mudaCenario(c: CombinacaoTestada) {
    const a = this.res()?.cenario;
    return !!a && c.valorMinimo !== undefined && (c.valorMinimo !== a.valorMinimo || c.carencia !== a.carencia);
  }
  protected ehAtual(c: CombinacaoTestada) {
    const a = this.res()?.atual;
    return !!a && !this.mudaCenario(c) && a.versaoIds.length === c.versaoIds.length && a.versaoIds.every((v) => c.versaoIds.includes(v));
  }

  async procurar() {
    const cfg = this.config();
    if (!cfg) return;
    this.rodando.set(true);
    this.erro.set(null);
    try {
      this.andamento.set(null);
      await this.buscaFundo.iniciar({
        cenarioId: this.cenarioId(),
        chave: this.chaveBusca(),
        pedido: {
        config: { ...cfg, versaoIds: [], parametros: {}, fatias: {} }, versaoIds: this.escolhidas(), aplicarAosAtivos: this.aplicarAosAtivos(),
        ajustarParametros: this.ajustarParametros(), ajustarCenario: this.ajustarCenario(), atuais: this.atuais(),
        },
      });
    } catch (e) {
      this.erro.set(msgErro(e));
      this.rodando.set(false);
    }
  }

  protected usar(c: CombinacaoTestada) {
    const es = this.res()?.estrategias ?? [];
    const parametros: CombinacaoEscolhida['parametros'] = {};
    for (const v of c.versaoIds) {
      const e = es.find((x) => x.versaoId === v);
      // A busca usa os parâmetros retornados para cada estratégia, não os ajustes locais do cenário.
      if (c.parametros[v]) parametros[v] = c.parametros[v];
      else if (e) parametros[v] = e.parametros;
    }
    this.escolher.emit({
      versaoIds: c.versaoIds, parametros,
      cenario: { valorMinimoOperacao: c.valorMinimo, carenciaVendaDias: c.carencia },
    });
  }
}
