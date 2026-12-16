-- Um cenário pode ter várias estratégias ao mesmo tempo (dividem o mesmo caixa e as mesmas posições).
-- Cada operação feita por uma estratégia guarda qual foi (cenario_estrategia_id).
CREATE TABLE IF NOT EXISTS cenario_estrategias (
  id INT AUTO_INCREMENT PRIMARY KEY,
  carteira_id INT NOT NULL,
  estrategia_versao_id INT NOT NULL,
  desde DATE NOT NULL COMMENT 'primeiro pregão em que a estratégia decide',
  ativa TINYINT(1) NOT NULL DEFAULT 1,
  memoria JSON NULL COMMENT 'estado interno + ordens pendentes desta estratégia',
  ordem INT NOT NULL DEFAULT 0,
  criado_em DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ix_ce_carteira (carteira_id),
  CONSTRAINT fk_ce_carteira FOREIGN KEY (carteira_id) REFERENCES carteiras_virtuais (id) ON DELETE CASCADE,
  CONSTRAINT fk_ce_versao FOREIGN KEY (estrategia_versao_id) REFERENCES estrategia_versoes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE operacoes_virtuais
  ADD COLUMN cenario_estrategia_id INT NULL COMMENT 'estratégia (do cenário) que gerou a operação' AFTER origem,
  ADD KEY ix_opv_estrategia (cenario_estrategia_id);

-- Migra o modelo antigo (uma estratégia por cenário)
INSERT INTO cenario_estrategias (carteira_id, estrategia_versao_id, desde, memoria)
  SELECT id, estrategia_versao_id, data_inicio, estrategia_memoria FROM carteiras_virtuais WHERE estrategia_versao_id IS NOT NULL;

UPDATE operacoes_virtuais o JOIN cenario_estrategias ce ON ce.carteira_id = o.carteira_id
  SET o.cenario_estrategia_id = ce.id
  WHERE o.origem = 'ESTRATEGIA';
