-- "Carneiro d'água" já salva com os parâmetros padrão, para aparecer em Estratégias e no Combinador (que só listam as
-- salvas). Não entra em nenhum cenário. Só é criada se ainda não houver uma desse tipo.

INSERT INTO estrategias (nome, tipo, descricao)
  SELECT 'Carneiro d''água', 'CARNEIRO', 'Compra na queda com uma parte do caixa, vende na alta só o que devolve o dinheiro gasto e guarda as cotas que sobram. Precisa de caixa.'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM estrategias WHERE tipo = 'CARNEIRO' OR nome = 'Carneiro d''água');
INSERT INTO estrategia_versoes (estrategia_id, versao, parametros)
  SELECT e.id, 1, '{"ativos":[],"queda":5,"subida":10,"agua":5,"abertas":3}'
  FROM estrategias e WHERE e.nome = 'Carneiro d''água' AND e.tipo = 'CARNEIRO' AND NOT EXISTS (SELECT 1 FROM estrategia_versoes v WHERE v.estrategia_id = e.id);
