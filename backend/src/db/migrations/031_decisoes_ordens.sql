-- O que a pessoa decidiu sobre cada ordem gerada pelas estratégias (acatar ou ignorar). É só um registro para
-- acompanhar: não envia nada à corretora nem muda a carteira real ou o cenário.
CREATE TABLE IF NOT EXISTS ordens_decisoes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  carteira_id INT NOT NULL,
  cenario_estrategia_id INT NOT NULL,
  pregao DATE NOT NULL COMMENT 'pregão em que a ordem valia',
  tipo ENUM('APORTE','COMPRA','VENDA') NOT NULL,
  ticker VARCHAR(80) NOT NULL DEFAULT '',
  quantidade DECIMAL(20,8) NOT NULL DEFAULT 0,
  valor DECIMAL(20,2) NULL,
  preco_referencia DECIMAL(20,8) NULL COMMENT 'cotação vista na hora da decisão',
  decisao ENUM('ACATADA','IGNORADA') NOT NULL,
  decidido_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_od (carteira_id, cenario_estrategia_id, pregao, tipo, ticker),
  CONSTRAINT fk_od_carteira FOREIGN KEY (carteira_id) REFERENCES carteiras_virtuais (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
