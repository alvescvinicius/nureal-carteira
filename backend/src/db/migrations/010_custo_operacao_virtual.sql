-- Custo contábil da operação quando ele difere do valor pago em caixa. Usado no clone da carteira real: o cenário
-- "compra" pelo preço de mercado do dia (caixa e rentabilidade partem do valor de mercado), mas cada posição carrega
-- o preço médio REAL da carteira (preço médio, resultado e lucro nas vendas iguais aos da carteira real).
ALTER TABLE operacoes_virtuais
  ADD COLUMN custo DECIMAL(20,2) NULL COMMENT 'custo contábil; NULL = valor + taxas' AFTER taxas;
