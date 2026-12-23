import { Component, inject, signal } from '@angular/core';
import { TelaService } from '../core/tela.service';
import { mesAtual } from '../core/periodo';
import { Coluna, ItemFaixa, NomeIcone, UI } from './index';

interface Exemplo { ticker: string; nome: string; tipo: string; qtd: number; valor: number; resultado: number; rent: number; }

/**
 * Catálogo dos componentes (só em desenvolvimento: /ui).
 * É onde se desenha e revisa uma peça antes de usá-la nas telas. Veja em 390, 820 e 1440 px.
 */
@Component({
  selector: 'app-catalogo',
  imports: [...UI],
  template: `
    <header class="page-header mostrar-titulo">
      <div><h1>Componentes</h1><p class="suave">Biblioteca ui/ do Nureal Carteira. Só aparece em desenvolvimento.</p></div>
    </header>

    <ui-cartao titulo="Cores (tokens semânticos)">
      <div class="amostras">
        @for (c of cores; track c) {
          <div class="amostra"><span [style.background]="'var(' + c + ')'"></span><code>{{ c }}</code></div>
        }
      </div>
    </ui-cartao>

    <ui-cartao titulo="Superfícies da aplicação">
      <div class="superficies">
        <div><span class="superficie-cartao"></span><code>--fundo-cartao</code></div>
        <div><span class="superficie-item"></span><code>--fundo-item</code></div>
        <div><span class="superficie-destaque"></span><code>--fundo-destaque</code></div>
        <div><span class="superficie-marca"></span><code>--faixa-marca</code></div>
      </div>
    </ui-cartao>

    <ui-cartao titulo="Tipo">
      @for (t of tipos; track t) { <p [style.font-size]="'var(' + t + ')'" style="margin: 0 0 4px">{{ t }} · Patrimônio R$ 47.290,00</p> }
    </ui-cartao>

    <ui-cartao titulo="Botões">
      <div class="acoes">
        <button uiBotao>Normal</button>
        <button uiBotao="primario">Primário</button>
        <button uiBotao="perigo">Perigo</button>
        <button uiBotao="perigo-cheio">Excluir</button>
        <button uiBotao="primario" tamanho="mini">Mini</button>
        <button uiBotao="link">Link</button>
        <button uiBotao disabled>Desabilitado</button>
        <button class="btn-icone" type="button" aria-label="Atualizar"><svg appIcone="atualizar"></svg></button>
      </div>
    </ui-cartao>

    <ui-cartao titulo="Ícones">
      <div class="icones">
        @for (i of icones; track i) { <span class="btn-icone" [title]="i"><svg [appIcone]="i"></svg></span> }
      </div>
    </ui-cartao>

    <ui-cartao titulo="Campos">
      <div class="form-linha">
        <ui-campo rotulo="Ticker" ajuda="Como na B3, ex.: PETR4"><input type="text" placeholder="PETR4" /></ui-campo>
        <ui-campo rotulo="Quantidade" erro="Informe um número maior que zero"><input type="number" inputmode="decimal" value="0" /></ui-campo>
        <ui-campo rotulo="Tipo"><select><option>Ações</option><option>FIIs</option></select></ui-campo>
      </div>
    </ui-cartao>

    <ui-cartao titulo="Seletores">
      <app-segmentos rotulo="Período" [opcoes]="periodos" [(valor)]="periodo" />
      <app-mes [(mes)]="mes" />
      <div class="chips"><button class="chip ativo">Todos</button><button class="chip">Ações</button><button class="chip">FIIs</button></div>
    </ui-cartao>

    <ui-destaque rotulo="Patrimônio" [valor]="47290" [variacao]="1234.5" [variacaoPct]="0.0268" legenda="neste mês" [faixa]="faixa" />

    <section class="grid kpis">
      <ui-kpi rotulo="Patrimônio" [valor]="47290" sub="custo R$ 46.560,24" />
      <ui-kpi rotulo="Resultado" [valor]="729.76" formato="brl-sinal" sub="+1,57% sobre o custo" />
      <ui-kpi rotulo="Vendas" [valor]="-320" formato="brl-sinal" sub="inclui posições encerradas" />
      <ui-kpi rotulo="Proventos" [valor]="912.3" sub="à parte do resultado" />
    </section>

    <ui-cartao titulo="Valores">
      <p>
        <ui-valor [valor]="1234.5" formato="brl" /> ·
        <ui-valor [valor]="1234.5" formato="brl-sinal" /> ·
        <ui-valor [valor]="-87.1" formato="brl-sinal" seta /> ·
        <ui-valor [valor]="0.0412" formato="pct-sinal" seta /> ·
        <ui-valor [valor]="1100" formato="qtd" /> ·
        <ui-valor valor="2026-12-16" formato="data" /> ·
        <ui-valor [valor]="null" formato="brl" />
      </p>
    </ui-cartao>

    <ui-cartao titulo="Tabela de dados">
      <button acoes uiBotao tamanho="mini">Exportar</button>
      <ui-tabela-dados [colunas]="colunas" [linhas]="linhas" [chave]="porTicker" vazio="Nenhuma posição." />
    </ui-cartao>

    <ui-cartao titulo="Avisos e estados">
      <div class="aviso aviso-info">Informação neutra.</div>
      <div class="aviso aviso-ok">Tudo certo: 13 negociações importadas.</div>
      <div class="aviso aviso-alerta"><strong>Cotações desligadas.</strong> Informe os preços na tabela.</div>
      <app-estado [erro]="erroExemplo" />
      <app-estado [carregando]="true" />
      <div class="acoes">
        <button uiBotao (click)="tela.avisar('Cotações atualizadas.')">Recado</button>
        <button uiBotao (click)="tela.avisar('Não consegui salvar.', 'aviso-erro')">Recado de erro</button>
        <button uiBotao (click)="folha.set(true)">Abrir painel</button>
        <button uiBotao="perigo" (click)="tela.confirmar('Excluir cenário?', 'Esta ação não pode ser desfeita.', 'Excluir')">Confirmação</button>
      </div>
    </ui-cartao>

    @if (folha()) {
      <app-folha titulo="Painel de exemplo" (fechar)="folha.set(false)">
        <ui-campo rotulo="Nome"><input type="text" /></ui-campo>
        <div rodape class="acoes"><button uiBotao (click)="folha.set(false)">Cancelar</button><button uiBotao="primario" (click)="folha.set(false)">Salvar</button></div>
      </app-folha>
    }
  `,
  styles: `
    .amostras { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: var(--espaco-2); }
    .amostra { display: flex; align-items: center; gap: var(--espaco-2); font-size: var(--texto-12); }
    .amostra span { width: 28px; height: 28px; flex: none; border-radius: var(--raio-p); border: 1px solid var(--cor-borda); }
    .superficies { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--espaco-3); }
    .superficies > div { display: grid; gap: var(--espaco-2); font-size: var(--texto-12); }
    .superficies span { height: 64px; border: 1px solid var(--borda-cartao); border-radius: var(--raio-cartao); }
    .superficie-cartao { background: var(--fundo-cartao); }
    .superficie-item { background: var(--fundo-item); }
    .superficie-destaque { background: var(--fundo-destaque); }
    .superficie-marca { background: var(--faixa-marca); }
    .icones { display: flex; flex-wrap: wrap; gap: var(--espaco-1); }
    .aviso:last-of-type { margin-bottom: var(--espaco-3); }
  `,
})
export class CatalogoPage {
  protected readonly tela = inject(TelaService);
  protected readonly folha = signal(false);
  protected readonly periodo = signal<'mes' | 'ano' | 'tudo'>('mes');
  protected readonly periodos = [{ id: 'mes', rotulo: 'Mês' }, { id: 'ano', rotulo: 'Ano' }, { id: 'tudo', rotulo: 'Tudo' }] as const;
  protected readonly mes = signal(mesAtual());
  protected readonly erroExemplo = new Error('A API não respondeu.');
  protected readonly cores = [
    '--cor-fundo', '--cor-superficie', '--cor-borda', '--cor-texto', '--cor-texto-suave', '--cor-acao', '--cor-acao-forte', '--cor-acao-suave',
    '--cor-destaque', '--cor-escuro', '--cor-positivo', '--cor-negativo', '--cor-alerta', '--cor-alerta-suave',
  ];
  protected readonly tipos = ['--texto-12', '--texto-13', '--texto-14', '--texto-16', '--texto-24', '--texto-32'];
  protected readonly icones: NomeIcone[] = ['voltar', 'avancar', 'fechar', 'mais', 'atualizar', 'recarregar', 'buscar', 'filtro', 'ajustes', 'editar', 'opcoes', 'menu', 'carteira', 'laboratorio', 'comparar', 'recibo', 'inicio', 'movimentacoes', 'importar', 'configuracoes', 'sair', 'tendencia', 'percentual', 'moeda', 'etiqueta', 'patrimonio', 'relogio', 'ordenar', 'acima', 'abaixo'];
  protected readonly faixa: ItemFaixa[] = [
    { rotulo: 'Vendas', valor: 0, formato: 'brl-sinal' },
    { rotulo: 'Proventos', valor: 912.3 },
    { rotulo: 'Custo', valor: 46560.24 },
  ];
  protected readonly porTicker = (l: Exemplo) => l.ticker;
  protected readonly colunas: Coluna<Exemplo>[] = [
    { chave: 'ticker', rotulo: 'Ativo', valor: (l) => l.ticker, cartao: 'titulo' },
    { chave: 'tipo', rotulo: 'Tipo', valor: (l) => l.tipo, cartao: 'detalhe' },
    { chave: 'qtd', rotulo: 'Qtd.', valor: (l) => l.qtd, formato: 'qtd' },
    { chave: 'valor', rotulo: 'Valor', valor: (l) => l.valor, formato: 'brl', cartao: 'valor' },
    { chave: 'resultado', rotulo: 'Resultado', valor: (l) => l.resultado, formato: 'brl-sinal', cartao: 'resultado' },
    { chave: 'rent', rotulo: 'Rent.', valor: (l) => l.rent, formato: 'pct-sinal', cartao: 'resultado' },
  ];
  protected readonly linhas: Exemplo[] = [
    { ticker: 'TAEE11', nome: 'Taesa', tipo: 'FIIs', qtd: 612, valor: 21420, resultado: 0.24, rent: 0 },
    { ticker: 'ITSA4', nome: 'Itaúsa', tipo: 'Ações', qtd: 1100, valor: 10780, resultado: 980, rent: 0.1 },
    { ticker: 'PETR4', nome: 'Petrobras', tipo: 'Ações', qtd: 300, valor: 10140, resultado: -460, rent: -0.0434 },
  ];
}
