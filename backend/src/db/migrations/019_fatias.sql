-- Fatia do patrimônio do cenário por estratégia: a estratégia opera só com a parte dela (caixa e posições próprios).
-- NULL = sem fatia (divide a parte livre com as outras estratégias sem fatia, como antes).
ALTER TABLE cenario_estrategias
  ADD COLUMN fatia_tipo ENUM('PCT','VALOR') NULL COMMENT 'PCT = % do patrimônio; VALOR = R$ fixo' AFTER ordem,
  ADD COLUMN fatia_valor DECIMAL(20,4) NULL AFTER fatia_tipo;
