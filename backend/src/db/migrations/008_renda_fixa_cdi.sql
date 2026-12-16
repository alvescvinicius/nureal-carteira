-- Títulos indexados ao CDI (RDB/CDB 100%, 120%…): a evolução vem do CDI diário da brapi, sem digitar taxa mensal.
ALTER TABLE renda_fixa_titulos
  ADD COLUMN indexador VARCHAR(10) NOT NULL DEFAULT 'MANUAL' COMMENT 'MANUAL (taxa mensal informada) ou CDI',
  ADD COLUMN percentual_cdi DECIMAL(7,3) NULL COMMENT 'ex.: 100 ou 120 (% do CDI)',
  ADD COLUMN isento_ir TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'LCI/LCA: sem IR';

-- CDI em % ao dia útil (mesma unidade da série "cdi" da brapi: 0,054267 = 0,054267% ao dia)
CREATE TABLE IF NOT EXISTS cdi_diario (
  data DATE PRIMARY KEY,
  valor DECIMAL(14,8) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
