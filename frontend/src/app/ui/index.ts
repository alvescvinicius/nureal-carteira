/** Biblioteca de componentes do app. Telas importam daqui; nada aqui conhece regra de negócio. */
export { BotaoDirective, type VarianteBotao } from './botao.directive';
export { CampoComponent } from './campo.component';
export { CartaoComponent } from './cartao.component';
export { DestaqueComponent, type ItemFaixa } from './destaque.component';
export { EstadoComponent } from './estado.component';
export { FolhaComponent } from './folha.component';
export { classeSinal, type Formato, formatar } from './formato';
export { IconeComponent, type NomeIcone } from './icone.component';
export { KpiComponent } from './kpi.component';
export { MesComponent, nomeDoMes } from './mes.component';
export { RecadoComponent } from './recado.component';
export { SegmentosComponent } from './segmentos.component';
export { type Coluna, TabelaDadosComponent } from './tabela-dados.component';
export { ValorComponent } from './valor.component';

import { BotaoDirective } from './botao.directive';
import { CampoComponent } from './campo.component';
import { CartaoComponent } from './cartao.component';
import { DestaqueComponent } from './destaque.component';
import { EstadoComponent } from './estado.component';
import { FolhaComponent } from './folha.component';
import { IconeComponent } from './icone.component';
import { KpiComponent } from './kpi.component';
import { MesComponent } from './mes.component';
import { SegmentosComponent } from './segmentos.component';
import { TabelaDadosComponent } from './tabela-dados.component';
import { ValorComponent } from './valor.component';

/** Tudo de uma vez, para o `imports` de uma tela: imports: [...UI]. */
export const UI = [
  BotaoDirective, CampoComponent, CartaoComponent, DestaqueComponent, EstadoComponent, FolhaComponent, IconeComponent,
  KpiComponent, MesComponent, SegmentosComponent, TabelaDadosComponent, ValorComponent,
] as const;
