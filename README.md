# Carteira B3 — acompanhamento, IR e laboratório de estratégias

- `backend/`  Node + TypeScript + Express + MySQL (pronto e testado)
- `frontend/` Angular
- `exemplos/` planilhas fictícias nos formatos da B3
- `docker-compose.yml` MySQL 8.4 local


> **Publicar na internet (VPS, HTTPS, login, celular):** veja [PUBLICAR.md](PUBLICAR.md).

## Subir o backend
```bash
docker compose up -d                 # MySQL (usuário/senha/banco: carteira)
cd backend && cp .env.example .env && npm install
npm run dev                          # aplica as migrações sozinho e sobe em :3000
npm test                             # testes unitários
npm run test:db                      # + integração da importação (usa o banco carteira_teste)
```

## Importação da B3 (`POST /api/importacoes`, multipart, campo `arquivo`)
Aceita `.xlsx`/`.csv` de **Extratos > Negociação** e **Extratos > Movimentação**.
Parâmetros: `?previa=true` (analisa sem gravar), `?incluirOutroFormato=true`.

Proteção contra duplicidade, em camadas:
1. **Arquivo** — SHA-256; reenviar o mesmo arquivo não grava nada (`ARQUIVO_JA_IMPORTADO`).
2. **Linha** — hash canônico (data, tipo, código, mercado, prazo, corretora, qtd, preço, valor + nº da ocorrência).
   Mesmo período em xlsx e csv, ou períodos sobrepostos, só gravam o que é novo. `UNIQUE(hash)` no banco garante sob concorrência.
3. **Entre extratos** — a Movimentação traz compras/vendas *agregadas por ativo e pregão* (data de liquidação, D+2 ou mais),
   a Negociação traz cada negócio. Quando a soma dos negócios fecha com a liquidação, a linha da Movimentação fica
   **inativa** (guardada, ignorada nos cálculos). Funciona em qualquer ordem de importação; excluir a importação de
   Negociação reativa as linhas da Movimentação. Recomendado: importe **as duas** (Negociação dá o detalhe das operações;
   Movimentação traz proventos, bonificações, desdobramentos, renda fixa).
4. **Transação** — o arquivo entra inteiro ou não entra. Linhas inválidas são listadas com número da linha e motivo.
Excluir uma importação (`DELETE /api/importacoes/:id`) remove suas operações e permite reimportar.

Particularidades da B3 tratadas: sufixo `F` (fracionário) e `L` no ticker, CDB/LCI com e sem nome do emissor,
ETFs distintos de FIIs (lista de ETFs conhecidos; corrija o tipo de qualquer ativo em `PUT /api/ativos/:ticker`),
`APLICAÇÃO`/`RESGATE` de renda fixa, bonificação, fração e leilão de fração.

**Avisos de histórico incompleto:** venda maior que a posição conhecida (compra anterior ao período exportado,
conversão de ticker como JBSS3 -> JBSS32, etc.) tem a parte sem custo tratada como *lucro zero* — nunca como lucro
integral — e aparece em `avisos` no `/api/carteira` (botão "Avisos do histórico" na Carteira). Complete com um lançamento manual (`POST /api/movimentacoes`).

Principais endpoints (carteira real): `/api/carteira[/:ticker]`, `/api/evolucao`, `/api/ir?ano=`, `/api/cotacoes`,
`/api/movimentacoes`, `/api/importacoes`.

> O IR é uma **estimativa** (15% ações/ETF/BDR, 20% FII e day trade, isenção de R$ 20 mil/mês só em ações, compensação de prejuízo por classe, IRRF, DARF mínimo de R$ 10, alerta da Lei 15.270 para dividendos > R$ 50 mil/mês por empresa). Confira com seu informe/contador.

## Cotações automáticas (brapi.dev)

1. Crie um token gratuito em https://brapi.dev e coloque em `backend/.env`: `BRAPI_TOKEN=seu_token`.
2. Reinicie a API. Na tela **Carteira**, o botão "Atualizar cotações (brapi)" busca todas as posições abertas de ações/FII/ETF/BDR; na tela de cada **Ativo**, "Buscar na brapi" atualiza só aquele.
3. Plano gratuito = 1 ticker por requisição (padrão, `BRAPI_LOTE=1`). Em plano pago, aumente `BRAPI_LOTE` para agrupar tickers.
4. As cotações vêm da lista completa da brapi (`/api/quote/list`): uma consulta traz o preço de todos os ativos, o que é bem mais rápido e gasta pouco da cota mensal (o plano gratuito tem 1.000 consultas/mês). Ativos que não vierem na lista são buscados um a um. Para desligar, `BRAPI_LISTA=false`.
5. **Fontes de cotações** (Configurações → Fontes de cotações): a brapi e o Yahoo Finance vêm cadastrados; a ordem define quem é tentado primeiro e, se uma falhar ou não tiver o ativo, a próxima é chamada. Dá para ligar/desligar, usar só para preço do dia ou só para histórico, trocar o token e testar. O histórico é guardado no banco e só os dias que faltam são pedidos às fontes. Também dá para cadastrar a bolsai (chave gratuita, 200 consultas/dia).
6. **Histórico da B3**: o servidor baixa sozinho a série histórica oficial (COTAHIST) do site da B3, a cada 30 min: o arquivo do dia sai à noite ou na manhã seguinte, os meses do ano no mensal e os anos fechados no anual, desde o que a carteira, os cenários e os backtests usam (com 1 ano de folga). O fechamento oficial substitui o de outras fontes (preço informado à mão é mantido). Preços sem ajuste por desdobramentos e proventos. O endereço não é uma API documentada: se parar, o app avisa no menu e em Importar, onde dá para enviar o .zip à mão. Variáveis: `B3_AUTOMATICO=false` desliga, `B3_URL` troca o endereço (padrão `https://bvmf.bmfbovespa.com.br/InstDados/SerHist`), `B3_HISTORICO_DESDE=2015` fixa o início.
7. Renda fixa e tesouro não são cotados: o valor vem das operações. Tickers que a brapi não conhece (ex.: JBSS32) aparecem como falha; informe o preço manualmente.

## Laboratório: cenários, estratégias e comparação

Telas **Laboratório** e **Comparador** no menu. Nada aqui mexe na carteira real: os cenários só compartilham cotações e CDI.

- **Cenário** = carteira virtual com livro de operações próprio (aporte, retirada, compra, venda, provento).
  Nasce **zerado** (capital fictício) ou **clonado** da carteira real numa data (posições pelo preço de mercado do dia;
  renda fixa vira caixa). O caixa rende um % do CDI (o "RDB" do cenário). Compra sem caixa ou venda sem posição é
  recusada em qualquer data.
- **Várias estratégias por cenário**: dividem o mesmo caixa e as mesmas posições; cada operação registra qual
  estratégia a fez (coluna "Feita por" no livro, com o motivo e o lucro da venda). Adicione uma estratégia a um cenário
  existente "a partir de hoje" ou "desde o início" (refaz o backtest); desative para ela parar (o histórico fica).
- **Fatia do patrimônio por estratégia** (opcional): cada estratégia pode ter a sua parte do cenário, em % do
  patrimônio ou num valor fixo em R$ (ex.: 25% para uma, 75% para outra). Ela opera só com o caixa e as posições dela
  e mostra patrimônio e rentabilidade próprios. A fatia é paga do caixa livre no dia em que a estratégia começa; aportes
  e retiradas manuais seguintes são divididos pelas %. Estratégias sem fatia dividem o resto (a "parte livre"), como antes.
  Mudar a fatia refaz o cenário desde o começo. No backtest do cenário dá para testar fatias sem mudar o cenário.
- **Editar cenário**: nome, descrição, % do CDI do caixa e custo por operação (opcional: refazer as operações das
  estratégias com as novas configurações). "Editar parâmetros" altera a própria estratégia (vale em todos os cenários
  que a usam); por padrão os cenários são refeitos desde o começo. A data de início não muda — use o backtest.
- **Simulador** (`/laboratorio/simulador`): testa grupos de estratégias fora dos cenários, busca a melhor combinação ou os
  melhores parâmetros e salva o teste com nome (tabela `simulacoes`: configuração congelada e resultado). O "Novo
  cenário" parte de uma simulação salva, e "Otimizar para este cenário" abre o Simulador com as posições dele.
- **Backtest (simulação)**: no Simulador, escolha a data de início (1/3/6/12 meses ou qualquer data), as
  estratégias e o ponto de partida (posições do cenário, carteira real na data ou capital fictício). Mostra com ×
  sem estratégias × CDI, resultado por estratégia e as operações que teriam sido feitas. **Nada é gravado.**
  A **Conferência dos dados** lista os dias de maior variação com o ativo responsável e os fechamentos usados (para
  conferir num gráfico de cotações), além de saltos de mais de 12% num dia e faltas de cotação por 3+ pregões.
  Fechamentos oficiais são buscados de novo uma vez por dia (corrige dias sem cotação e preços do meio do pregão) e o
  CDI vem do Banco Central (SGS 12, grátis, sem limite de período; a brapi fica de reserva).
- **Estratégia** = regras com parâmetros: Buy and Hold, Rebalanceamento (banda/mensal/trimestral), Compra em quedas,
  Venda escalonada (degraus sobre o preço médio, reinício e recompra opcionais), Realizar o que passar do CDI, Garantir o lucro da carteira
  (lucro de X% do patrimônio → vende o lucro e recomeça a contagem), Carneiro d'água (compra na queda, vende na alta só o que
  devolve o dinheiro gasto e guarda as cotas que sobram) e Sair na queda do pico / voltar na subida do fundo, **Força da queda e da alta** (compra ou realiza quando a variação em N pregões é
  grande e também forte: variação ÷ oscilação normal do ativo, medida nos pregões anteriores) e **Aportes** (mensal e estratégico: num mês do ano, numa data ou na queda de
  um ativo; o dinheiro fica em caixa, compra pela alocação ou o que está mais abaixo do alvo). Compra em quedas também
  pode aportar dinheiro novo a cada compra. Aportes não contam como rentabilidade. **Sem versões**: editar muda a estratégia em todos os cenários e simulações
  que a usam; por padrão os cenários são refeitos desde o começo (ou, se preferir, só daqui para frente). A adição de
  uma estratégia a um cenário também vale desde o começo por padrão.
- **Estratégias com evidência publicada** (alocadores mensais: investem o caixa e decidem os pesos de todos os ativos
  delas, como nos estudos): **Alocação com tendência de 10 meses** (Faber, 2007/2013), **Momento duplo** (Antonacci,
  2012/2014), **Carteira com volatilidade-alvo** (Moreira e Muir, 2017; Harvey et al., 2018), **Paridade de risco**
  (pesos inversos à oscilação, com filtro de tendência opcional; Qian, 2005; Asness et al., 2012) e **Momento acelerado**
  (escore 1-3-6-12 meses contra o mesmo escore do CDI; Keller e Keuning, 2017). Fora do risco, o dinheiro
  fica no caixa (CDI) ou num ETF de renda fixa. A migração 023 cria quatro estratégias prontas com BOVA11, IVVB11, GOLD11
  e IMAB11 (e um rebalanceamento de referência). Cada tipo mostra na tela o que os estudos dizem dele (forte, moderada,
  fraca ou contra) e as fontes. A migração 026 cria cinco estratégias com os parâmetros que mais renderam no backtest
  com cotações reais da B3 (COTAHIST 2015–2026), conferidos com início em 2016, 2018, 2020, 2022 e 2024 e custo de 0,3%
  por operação: Dividendos + EUA trimestral (DIVO11/IVVB11, 18,7% a.a. desde 2016, CDI 9,4%), Paridade de risco com
  ouro (17,8%), Volatilidade-alvo 15% (17,0%, pior queda -18%), Paridade de risco com filtro (14,8%, -13%) e Momento
  acelerado (13,7%, -13%). Resultado passado: boa parte veio da alta do dólar e do S&P 500 no período.
- **Dados das cotações**: desdobramentos e grupamentos são detectados na série (salto de um dia quase igual a 1/k ou k):
  as estratégias olham a série na base de preço do dia e o cenário recebe o acerto das cotas (valor igual), salvo se a
  carteira real já trouxe o acerto. Uma cotação antiga (ex.: preço manual de semanas atrás) não é mais tratada como o
  preço de hoje.
- **Backtest e acompanhamento são o mesmo laço**: cenário com data de início no passado + estratégia = backtest; depois
  ele segue sendo avaliado a cada pregão. A estratégia decide com o fechamento do dia e executa no fechamento do pregão
  seguinte (sem olhar o futuro). Dias já processados nunca são recalculados ("Reprocessar" refaz do início).
- **Comparador**: carteira real × cenários em base 100 (cotas: aportes não contam como ganho), CDI de referência,
  rentabilidade, % do CDI, maior queda, volatilidade, retorno/risco e ranking por janela (1, 3, 6, 12 meses, tudo).
  Rentabilidade só de preço: proventos (dividendos, JCP, rendimentos) NÃO contam como ganho, nem na carteira real nem
  nos cenários. Na carteira real, compras contam como dinheiro entrando e vendas como saindo; renda fixa manual entra pelo
  valor bruto. Tudo bruto de IR.
- **Aplicar na carteira real**: na tela do cenário, mostra quanto comprar/vender de cada ativo para a carteira real
  ficar com os mesmos pesos. Você executa no banco e importa a planilha da B3.

Dados de mercado: o botão **"Atualizar cotações e executar"** busca na brapi o histórico de todos os ativos usados e o
CDI, e roda todas as estratégias. No plano gratuito da brapi o histórico vai só até 3 meses: backtests mais longos
precisam de um plano pago (ou de histórico carregado por outra fonte em `cotacoes_historico`). Proventos nos cenários
são lançados à mão (operação "Provento").

Endpoints em `/api/laboratorio`: `estrategias[/tipos|/:id]`, `carteiras[/:id]`, `carteiras/:id/operacoes`,
`carteiras/:id/estrategias` (POST adiciona; DELETE `/:ceId` desativa), `carteiras/:id/executar`, `carteiras/:id/reprocessar`, `carteiras/:id/proposta`, `atualizar`, `executar`,
`carteiras/:id/estrategias/:ceId/parametros`, `backtest` (POST, não grava), `comparar?ids=real,1,2&ativos=IBOV,BOVA11&cdi=100&de=AAAA-MM-DD`, `ranking?janela=6m`.

**Comparador**: junte no mesmo gráfico a carteira real, cenários, qualquer ativo da B3 (ação, FII, ETF, BDR), o
Ibovespa (IBOV) e o CDI a um percentual (100%, 110%…). Atalhos de período (1, 3, 6, 12 meses, no ano, tudo) ou data
livre; a seleção fica salva no navegador. O histórico de ativos que faltar é buscado na brapi (3 meses no plano gratuito).

## Agente de pesquisa (IA)

**Laboratório → Agente.** A pessoa descreve o que quer descobrir, confere o plano e o gasto máximo, e o servidor pesquisa
sozinho: o modelo escolhe regras do catálogo, o motor do Laboratório simula, e o relatório mostra o que passou e o que não passou.

- **Vem desligado.** Em Ajustes → Agente de pesquisa: escolher Gemini, OpenAI ou Claude, informar a chave de API, testar e ligar.
  Exige login sempre, mesmo com `LOGIN_OBRIGATORIO=false`. `AGENTE_HABILITADO=false` desliga no servidor inteiro.
- **Chaves**: cifradas (AES-256-GCM) com uma chave derivada de `SESSAO_SEGREDO`; só entram, nunca voltam. Trocar `SESSAO_SEGREDO` obriga a informá-las de novo.
  Os endereços dos provedores são fixos no código.
- **Protocolo**: 60% treino, 20% validação, 20% teste final. O servidor só abre o teste final depois que a seleção é congelada.
  As cotações usadas ficam congeladas com a pesquisa, então cada experimento pode ser refeito igual.
- **Gasto**: antes de cada chamada, o pior custo possível é reservado contra o limite da pesquisa e o do mês. Os preços ficam em
  `domain/agente/politicas.ts`; modelo sem preço conhecido conta por um valor alto.
- **O que ele não faz**: enviar ordens, promover cenários, mudar ou excluir estratégias, executar código, SQL ou endereços livres.
  Um cenário só nasce quando a pessoa aprova a proposta, e nasce sem enviar ordens.
- **Fila**: uma pesquisa por vez, no MySQL. Se o servidor reiniciar, ela continua do último ponto salvo. A tela acompanha por consultas periódicas.

Onde mexer: `domain/agente/` (plano, simulação, validação, limites), `services/agente/` (fila, ferramentas, provedores, propostas, conversa),
`routes/agente.routes.ts`; no frontend, `core/agente.ts`, `pages/agente.ts` e `pages/pesquisa.ts`.
Provedor novo: um adaptador do contrato em `services/agente/provedores/`, registrado em `registro.ts` e `politicas.ts`.
`AGENTE_SIMULADO=true` acrescenta um provedor de mentira, sem rede e sem custo, usado nos testes.

## Estratégias e backtest: onde mexer

```
backend/src/domain/estrategias/
  catalogo/<estrategia>.ts   uma estratégia por arquivo: parâmetros, regras (decidir), explicação e evidência
  parametros.ts              numero(), opcao(), listaDeAtivos(), alocacao(): cada parâmetro declarado uma vez
  registro.ts                a lista de estratégias (incluir aqui as novas)
  motor.ts                   o laço pregão a pregão (backtest e acompanhamento)
backend/src/domain/backtest.ts       formato da configuração, padrões (custo, carência, CDI…) e limites das buscas
backend/src/services/backtest.service.ts   backtest, cartão dos cenários, otimizador e combinador
backend/src/services/simulacoes.service.ts simulações salvas do Simulador
```

- **Mudar um parâmetro** (rótulo, padrão, limites, valores que o otimizador testa): só no arquivo da estratégia.
  Validação, tela e otimizador seguem juntos. Parâmetro novo numa estratégia já salva: dê `seAusente`.
- **Nova estratégia**: copie um arquivo de `catalogo/`, troque `tipo`, `nome`, parâmetros e `decidir`, inclua em
  `registro.ts`. `otimizacao: { rotulo, marcada }` a coloca no otimizador; `vendeForaDaLista` aplica a regra de
  venda aos outros ativos da carteira.
- **Padrões das simulações e tamanho das buscas**: `PADRAO_BACKTEST` e `BUSCA` em `domain/backtest.ts`.
- **Busca da melhor estratégia** (`estrategias/busca.ts`): além da grade com os valores sugeridos, cada parâmetro é
  testado em toda a faixa que aceita, um por vez, com refino em volta do melhor ponto e voltas até parar de melhorar.
  No otimizador, para cada tipo (saindo do padrão e dos melhores da grade); no combinador, para cada estratégia e
  depois para cada combinação, com todos os parâmetros de todas elas (as mais promissoras primeiro, até o limite de
  tempo). A escolha olha só a primeira parte do período; a parte final é a prova. Tamanho em `BUSCA_UM_A_UM`.
- **Testar**: `test/kit.ts` monta cotações sintéticas e roda o motor sem banco:
  `rodarEstrategias(cenarioDeTeste(), [{ tipo: 'MEDIA_MOVEL', parametros: { janela: 50 } }])`.
  `estrategias.definicoes.test.ts` confere toda estratégia do catálogo (padrão válido, campos, limites, otimizador) e
  `estrategias.snapshot.test.ts` trava o resultado de cada uma com cada valor sugerido. Mudou uma regra de propósito?
  Aceite o novo resultado com `npx vitest run -u test/estrategias.snapshot.test.ts`.

- [Dashboard patrimonial](docs/dashboard.md): organização, personalização e limites dos cálculos.
