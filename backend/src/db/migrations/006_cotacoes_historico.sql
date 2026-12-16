-- Fechamentos diários por ativo, usados para calcular a evolução da carteira dentro de um período
-- (valor no início × valor no fim). Alimentada pela brapi e pelas cotações que você informa/atualiza.
CREATE TABLE IF NOT EXISTS cotacoes_historico (
  ticker VARCHAR(80) NOT NULL,
  data DATE NOT NULL,
  preco DECIMAL(20,8) NOT NULL,
  fonte VARCHAR(30) NOT NULL DEFAULT 'brapi',
  PRIMARY KEY (ticker, data)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
