ALTER TABLE carteiras_virtuais
  ADD COLUMN ultima_execucao_em DATETIME NULL COMMENT 'último processamento que avançou o cenário',
  ADD COLUMN historico_recalculado_em DATETIME NULL COMMENT 'última vez que o histórico da estratégia foi apagado para recalcular';
