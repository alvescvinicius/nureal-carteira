# Dashboard e organização patrimonial

A rota inicial é `/dashboard`. A navegação principal reúne Dashboard, Carteira, Movimentações e Laboratório; oportunidades e comparador ficam associados ao Laboratório. Rotas antigas continuam acessíveis. A Carteira abre as posições atuais, com abas de classes, resumo e rentabilidade.

O Dashboard usa os dados reais disponíveis nas APIs atuais e não depende de cenários simulados. É possível reordenar e ocultar widgets pela tela Personalizar; a configuração e a meta patrimonial ficam no navegador, por usuário. Os filtros de tempo abrangem mês atual, anterior, 3/6/12 meses, ano e total. O saldo e os pesos são a fotografia de hoje, não o saldo do período selecionado.

A rentabilidade por cotas tem a mesma base histórica do comparador e retorna pontos agrupados por janela, além de volatilidade e drawdown. O resultado em reais do histórico mensal usa a variação de patrimônio descontando os fluxos; vendas e proventos são apresentados separadamente, sem cálculo de imposto. As séries podem ficar parciais sem dados históricos e os valores não devem ser assumidos como resultado líquido.

RDBs são classificados como renda fixa, Tesouro como classe própria e ativos da bolsa conforme o classificador existente. A instituição pode ser informada nos lançamentos manuais. Não registre novamente um ativo já importado da B3. Para RDBs sem saldo/cotação atualizados, os valores da carteira refletem o último lançamento disponível: não representam necessariamente o valor que aparece no banco.

## Limites desta etapa

- Preferências de widgets locais ao dispositivo; sem sincronização entre dispositivos, drag-and-drop ou redimensionamento.
- O patrimônio consolidado do Dashboard corresponde às posições do extrato e lançamentos. O motor de séries pode também conter títulos de renda fixa em tabelas legadas; o cadastro, resgate, atualização de saldos e conciliação desse conjunto com os títulos da B3 precisam de um fluxo único antes de somar as fontes automaticamente.
- A rentabilidade bruta não é uma previsão de retorno. Não houve alterações nas regras de compra/venda, ordens, otimização ou alocação dos cenários.
- O resultado mensal/anual consolidado por instituição e filtros por data livre ainda não estão implementados.
