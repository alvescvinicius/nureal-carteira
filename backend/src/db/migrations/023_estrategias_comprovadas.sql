-- Estratégias com evidência publicada, já configuradas para ETFs da B3 que reinvestem os proventos.
-- Só entram se ainda não existir uma estratégia com o mesmo nome (o usuário pode renomear, editar ou apagar).

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Tendência 10 meses (Faber)', 'TENDENCIA_MESES', 'Brasil, EUA, ouro e IPCA+ em partes iguais; cada um só fica enquanto fecha o mês acima da média de 10 meses. Fora, fica no caixa (CDI).'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE nome = 'Tendência 10 meses (Faber)');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"alocacao":[{"ticker":"BOVA11","percentual":25},{"ticker":"IVVB11","percentual":25},{"ticker":"GOLD11","percentual":25},{"ticker":"IMAB11","percentual":25}],"meses":10,"seguro":[],"tolerancia":2}'
  FROM estrategias e WHERE e.nome = 'Tendência 10 meses (Faber)' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Momento duplo Brasil × EUA (Antonacci)', 'MOMENTO_DUPLO', 'Todo mês fica 100% no que rendeu mais em 12 meses entre BOVA11 e IVVB11, se ele bateu o CDI; senão, caixa (CDI).'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE nome = 'Momento duplo Brasil × EUA (Antonacci)');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"ativos":["BOVA11","IVVB11"],"meses":12,"quantos":1,"seguro":[],"tolerancia":2}'
  FROM estrategias e WHERE e.nome = 'Momento duplo Brasil × EUA (Antonacci)' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Volatilidade-alvo 12% Brasil + EUA', 'VOL_ALVO_CARTEIRA', '50% BOVA11 e 50% IVVB11, reduzindo a exposição quando a oscilação de 3 meses passa de 12% ao ano.'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE nome = 'Volatilidade-alvo 12% Brasil + EUA');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"alocacao":[{"ticker":"BOVA11","percentual":50},{"ticker":"IVVB11","percentual":50}],"alvo":12,"janela":63,"maximo":100,"seguro":[],"tolerancia":2}'
  FROM estrategias e WHERE e.nome = 'Volatilidade-alvo 12% Brasil + EUA' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Rebalanceamento 5 p.p. (referência)', 'REBALANCEAMENTO', 'Brasil, EUA, ouro e IPCA+ em partes iguais, rebalanceando quando um se afasta 5 p.p. do alvo. É a régua para comparar as outras.'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE nome = 'Rebalanceamento 5 p.p. (referência)');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"alocacao":[{"ticker":"BOVA11","percentual":25},{"ticker":"IVVB11","percentual":25},{"ticker":"GOLD11","percentual":25},{"ticker":"IMAB11","percentual":25}],"periodicidade":"BANDA","banda":5}'
  FROM estrategias e WHERE e.nome = 'Rebalanceamento 5 p.p. (referência)' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);
