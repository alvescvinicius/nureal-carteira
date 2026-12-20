-- Estratégias com os parâmetros que mais renderam no backtest com cotações reais da B3 (COTAHIST, 2015–2026),
-- conferidas com início em 2016, 2018, 2020, 2022 e 2024 e com custo de 0,3% por operação. DIVO11, IVVB11 e GOLD11
-- reinvestem os proventos. Só entram se ainda não existir uma estratégia com o mesmo nome.

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Dividendos + EUA, rebalanceamento trimestral', 'REBALANCEAMENTO', '50% DIVO11 e 50% IVVB11, volta aos 50/50 todo trimestre. Backtest B3 2016–2026: 18,7% a.a. (CDI 9,4%), pior queda -30%.'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE nome = 'Dividendos + EUA, rebalanceamento trimestral');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"alocacao":[{"ticker":"DIVO11","percentual":50},{"ticker":"IVVB11","percentual":50}],"periodicidade":"TRIMESTRAL","banda":5}'
  FROM estrategias e WHERE e.nome = 'Dividendos + EUA, rebalanceamento trimestral' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Paridade de risco Dividendos + EUA + Ouro', 'PARIDADE_RISCO', 'DIVO11, IVVB11 e GOLD11 com peso inverso à oscilação de 12 meses. Backtest 2016–2026: 17,8% a.a., pior queda -30%; desde 2022: 13,4% a.a., pior queda -13%.'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE nome = 'Paridade de risco Dividendos + EUA + Ouro');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"ativos":["DIVO11","IVVB11","GOLD11"],"janela":252,"filtroMeses":0,"seguro":[],"tolerancia":2}'
  FROM estrategias e WHERE e.nome = 'Paridade de risco Dividendos + EUA + Ouro' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Volatilidade-alvo 15% Dividendos + EUA', 'VOL_ALVO_CARTEIRA', '50% DIVO11 e 50% IVVB11, reduzindo a exposição quando a oscilação de 1 mês passa de 15% ao ano. Backtest 2016–2026: 17,0% a.a., pior queda -18%.'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE nome = 'Volatilidade-alvo 15% Dividendos + EUA');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"alocacao":[{"ticker":"DIVO11","percentual":50},{"ticker":"IVVB11","percentual":50}],"alvo":15,"janela":21,"maximo":100,"seguro":[],"tolerancia":2}'
  FROM estrategias e WHERE e.nome = 'Volatilidade-alvo 15% Dividendos + EUA' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Paridade de risco com filtro de tendência', 'PARIDADE_RISCO', 'DIVO11 e IVVB11 com peso inverso à oscilação de 6 meses; quem fecha abaixo da média de 6 meses vai para o caixa (CDI). Backtest 2016–2026: 14,8% a.a., pior queda -13%.'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE nome = 'Paridade de risco com filtro de tendência');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"ativos":["DIVO11","IVVB11"],"janela":126,"filtroMeses":6,"seguro":[],"tolerancia":2}'
  FROM estrategias e WHERE e.nome = 'Paridade de risco com filtro de tendência' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Momento acelerado Dividendos + EUA (Keller)', 'MOMENTO_ACELERADO', 'DIVO11 e IVVB11, cada um só fica enquanto o momento 1-3-6-12 meses bate o do CDI. Backtest 2016–2026: 13,7% a.a., pior queda -13%, a menor oscilação (9,9% a.a.).'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE nome = 'Momento acelerado Dividendos + EUA (Keller)');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"ativos":["DIVO11","IVVB11"],"quantos":2,"seguro":[],"tolerancia":2}'
  FROM estrategias e WHERE e.nome = 'Momento acelerado Dividendos + EUA (Keller)' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);
