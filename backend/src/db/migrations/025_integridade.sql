-- Integridade referencial que faltava (revisão do banco, 2026-12).

-- 1) Operação feita por uma estratégia aponta para a estratégia do cenário que a fez. Sem chave estrangeira, uma
--    referência perdida ficava apontando para nada. Limpa as órfãs e passa a garantir: se a estratégia do cenário
--    sumir, a operação fica (é histórico do cenário) e só perde o vínculo.
UPDATE operacoes_virtuais o
  LEFT JOIN cenario_estrategias ce ON ce.id = o.cenario_estrategia_id
  SET o.cenario_estrategia_id = NULL
  WHERE o.cenario_estrategia_id IS NOT NULL AND ce.id IS NULL;
ALTER TABLE operacoes_virtuais
  ADD CONSTRAINT fk_opv_cenario_estrategia FOREIGN KEY (cenario_estrategia_id) REFERENCES cenario_estrategias (id) ON DELETE SET NULL;

-- 2) Liquidação da Movimentação coberta por uma importação de Negociação: se essa importação não existe mais, a linha
--    volta a valer (o mesmo que a aplicação faz ao excluir a importação). Depois, a chave estrangeira garante isso.
UPDATE movimentacoes m
  LEFT JOIN importacoes i ON i.id = m.supersedida_por
  SET m.ativa = 1, m.supersedida_por = NULL
  WHERE m.supersedida_por IS NOT NULL AND i.id IS NULL;
ALTER TABLE movimentacoes
  ADD CONSTRAINT fk_mov_supersedida FOREIGN KEY (supersedida_por) REFERENCES importacoes (id) ON DELETE SET NULL;

-- 3) Coluna antiga (antes de um cenário ter várias estratégias, migração 011): ninguém mais lê nem grava, mas a chave
--    estrangeira dela impedia excluir uma estratégia citada só ali. Os dados ficam; só a trava sai.
ALTER TABLE carteiras_virtuais DROP FOREIGN KEY fk_cv_versao;
