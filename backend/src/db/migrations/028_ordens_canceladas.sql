-- Ordens confirmadas para o próximo pregão que deixaram de valer antes de executar
-- (estratégia desligada ou pausada, cenário arquivado ou que parou de mandar ordens). Aparecem em Ordens › Executadas.
CREATE TABLE IF NOT EXISTS ordens_canceladas (
  id INT AUTO_INCREMENT PRIMARY KEY,
  carteira_id INT NOT NULL,
  cenario_estrategia_id INT NULL,
  data DATE NOT NULL COMMENT 'dia em que a ordem foi cancelada',
  tipo ENUM('APORTE','COMPRA','VENDA') NOT NULL,
  ticker VARCHAR(80) NULL,
  quantidade DECIMAL(20,8) NOT NULL DEFAULT 0,
  valor DECIMAL(20,2) NULL,
  motivo VARCHAR(255) NULL COMMENT 'por que a estratégia tinha decidido',
  causa VARCHAR(255) NOT NULL COMMENT 'por que deixou de valer',
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_oc_data (data),
  CONSTRAINT fk_oc_carteira FOREIGN KEY (carteira_id) REFERENCES carteiras_virtuais (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
