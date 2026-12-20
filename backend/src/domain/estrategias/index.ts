/**
 * Estratégias parametrizáveis e o motor que as executa sobre uma carteira virtual.
 *
 *   tipos.ts        contratos (DefinicaoEstrategia, ContextoDecisao, Ordem, Campo)
 *   parametros.ts   declarar parâmetros uma vez: validação + padrão + campos da tela
 *   catalogo/       uma estratégia por arquivo (parâmetros, regras, explicação, evidência)
 *   registro.ts     a lista de estratégias e o que se deriva dela
 *   motor.ts        o laço pregão a pregão (backtest e acompanhamento)
 *   otimizacao.ts   combinações de parâmetros para o otimizador
 *   busca.ts        ajuste um a um: o melhor valor de cada parâmetro, um por vez
 *   calendario.ts, textos.ts, ordens.ts   ajudantes
 */
export * from './tipos';
export * from './parametros';
export * from './calendario';
export * from './ordens';
export * from './registro';
export * from './motor';
export * from './otimizacao';
export * from './busca';
export { medirForca, type MedidaForca } from './catalogo/forcaDoMovimento';
export { ifr } from './catalogo/ifrCurto';
export { volatilidadeCarteira } from './catalogo/volCarteira';
