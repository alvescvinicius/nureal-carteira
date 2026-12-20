-- Parâmetros aplicados em um cenário passam a ser locais à associação da estratégia.
-- NULL mantém o comportamento legado: usar os parâmetros da versão compartilhada.
ALTER TABLE cenario_estrategias
  ADD COLUMN parametros JSON NULL COMMENT 'parâmetros aplicados só neste cenário; NULL usa a versão compartilhada',
  ADD COLUMN ativos_compra JSON NULL COMMENT 'lista de ativos autorizados para compras; NULL preserva a estratégia sem restrição extra';
