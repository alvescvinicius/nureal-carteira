-- Cenário promovido: as estratégias ativas dele mandam ordens para a carteira real (tela Ordens, selo e aviso).
-- Os demais continuam rodando no Laboratório, sem gerar ordens.
ALTER TABLE carteiras_virtuais ADD COLUMN promovido TINYINT(1) NOT NULL DEFAULT 0 AFTER arquivada;

-- Até aqui todo cenário com estratégia ativa gerava ordens: nada some no dia da troca.
UPDATE carteiras_virtuais cv
  SET cv.promovido = 1
  WHERE cv.arquivada = 0
    AND EXISTS (SELECT 1 FROM cenario_estrategias ce WHERE ce.carteira_id = cv.id AND ce.ativa = 1);
