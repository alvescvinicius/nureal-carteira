/**
 * O catálogo: toda estratégia disponível está nesta lista. Para criar uma nova, copie um arquivo de `catalogo/`,
 * mude `tipo`, `nome`, os parâmetros e `decidir`, e inclua aqui. Tudo o mais (tela, validação, otimizador,
 * evidências) vem da própria definição.
 */
import { DefinicaoEstrategia, Evidencia } from './tipos';
import { buyAndHold } from './catalogo/buyAndHold';
import { rebalanceamento } from './catalogo/rebalanceamento';
import { compraEscalonada } from './catalogo/compraEscalonada';
import { vendaEscalonadaPura } from './catalogo/vendaEscalonadaPura';
import { compraEmQuedas } from './catalogo/compraEmQuedas';
import { forcaDoMovimento } from './catalogo/forcaDoMovimento';
import { vendaEscalonada } from './catalogo/vendaEscalonada';
import { realizarAcimaCdi } from './catalogo/realizarAcimaCdi';
import { garantirLucro } from './catalogo/garantirLucro';
import { carneiro } from './catalogo/carneiro';
import { seguirTendencia } from './catalogo/seguirTendencia';
import { aportes } from './catalogo/aportes';
import { mediaMovel } from './catalogo/mediaMovel';
import { momentoAbsoluto } from './catalogo/momentoAbsoluto';
import { rotacaoMomento } from './catalogo/rotacaoMomento';
import { volatilidadeAlvo } from './catalogo/volatilidadeAlvo';
import { ifrCurto } from './catalogo/ifrCurto';
import { estacionarCaixa } from './catalogo/estacionarCaixa';
import { tendenciaMeses } from './catalogo/tendenciaMeses';
import { momentoDuplo } from './catalogo/momentoDuplo';
import { volCarteira } from './catalogo/volCarteira';
import { paridadeRisco } from './catalogo/paridadeRisco';
import { momentoAcelerado } from './catalogo/momentoAcelerado';

/** A ordem é a das telas. */
export const ESTRATEGIAS: DefinicaoEstrategia<any>[] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
  buyAndHold, rebalanceamento, compraEscalonada, vendaEscalonadaPura, compraEmQuedas, forcaDoMovimento, vendaEscalonada, realizarAcimaCdi, garantirLucro, carneiro, seguirTendencia, aportes,
  mediaMovel, momentoAbsoluto, rotacaoMomento, volatilidadeAlvo, ifrCurto, estacionarCaixa,
  tendenciaMeses, momentoDuplo, volCarteira, paridadeRisco, momentoAcelerado,
];

/** Papel principal para organizar regras e formar pares de entrada/saída no Laboratório. */
export type PapelEstrategia = 'COMPRA' | 'VENDA' | 'COMPRA_E_VENDA' | 'GESTAO' | 'APORTE';
const PAPEIS: Record<string, PapelEstrategia> = {
  BUY_AND_HOLD: 'GESTAO', REBALANCEAMENTO: 'GESTAO', COMPRA_ESCALONADA: 'COMPRA', VENDA_ESCALONADA_PURA: 'VENDA', COMPRA_EM_QUEDAS: 'COMPRA',
  FORCA_MOVIMENTO: 'COMPRA_E_VENDA', VENDA_ESCALONADA: 'COMPRA_E_VENDA', REALIZAR_ACIMA_CDI: 'VENDA', GARANTIR_LUCRO: 'VENDA', CARNEIRO: 'COMPRA_E_VENDA',
  SEGUIR_TENDENCIA: 'COMPRA_E_VENDA', APORTES: 'APORTE', MEDIA_MOVEL: 'COMPRA_E_VENDA',
  MOMENTO_ABSOLUTO: 'COMPRA_E_VENDA', ROTACAO_MOMENTO: 'GESTAO', VOLATILIDADE_ALVO: 'GESTAO',
  IFR_CURTO: 'COMPRA_E_VENDA', ESTACIONAR_CAIXA: 'GESTAO', TENDENCIA_MESES: 'GESTAO',
  MOMENTO_DUPLO: 'GESTAO', VOL_ALVO_CARTEIRA: 'GESTAO', PARIDADE_RISCO: 'GESTAO', MOMENTO_ACELERADO: 'GESTAO',
};
export const papelEstrategia = (tipo: string): PapelEstrategia => {
  const papel = PAPEIS[tipo];
  if (!papel) throw Object.assign(new Error(`Papel não definido para a estratégia ${tipo}.`), { status: 500 });
  return papel;
};

export function definicao(tipo: string): DefinicaoEstrategia<unknown> {
  const d = ESTRATEGIAS.find((e) => e.tipo === tipo);
  if (!d) throw Object.assign(new Error(`Estratégia desconhecida: ${tipo}`), { status: 400 });
  return d as DefinicaoEstrategia<unknown>;
}

/** O que os estudos dizem de cada tipo (os que têm). */
export const EVIDENCIAS: Record<string, Evidencia> = Object.fromEntries(ESTRATEGIAS.flatMap((e) => (e.evidencia ? [[e.tipo, e.evidencia]] : [])));

/** Tipos que o otimizador sabe testar sozinhos sobre os ativos escolhidos. */
export const TIPOS_OTIMIZAVEIS: string[] = ESTRATEGIAS.filter((e) => e.otimizacao).map((e) => e.tipo);
