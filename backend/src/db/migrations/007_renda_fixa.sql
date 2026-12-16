-- Renda fixa lançada à mão (não vem das planilhas da B3): cada título tem registros de saldo com a taxa de
-- rendimento mensal e o IR descontado, e a evolução é projetada a partir do último registro.
CREATE TABLE IF NOT EXISTS renda_fixa_titulos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(120) NOT NULL,
  instituicao VARCHAR(120) NULL,
  tipo VARCHAR(20) NOT NULL DEFAULT 'CDB',
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rf_nome (nome)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS renda_fixa_registros (
  id INT AUTO_INCREMENT PRIMARY KEY,
  titulo_id INT NOT NULL,
  data DATE NOT NULL,
  saldo DECIMAL(18,2) NOT NULL,
  rendimento_mensal_pct DECIMAL(8,4) NOT NULL DEFAULT 0 COMMENT 'rendimento bruto por mês, em %',
  ir_pct DECIMAL(6,3) NOT NULL DEFAULT 0 COMMENT 'IR descontado sobre o rendimento, em %',
  aporte DECIMAL(18,2) NOT NULL DEFAULT 0 COMMENT 'aporte (+) ou resgate (-) desde o registro anterior',
  observacao VARCHAR(255) NULL,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rf_registro (titulo_id, data),
  CONSTRAINT fk_rf_titulo FOREIGN KEY (titulo_id) REFERENCES renda_fixa_titulos (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
