-- Estratégia desativada na tela de Estratégias: para de decidir em todos os cenários que a usam.
-- `pausada_pela_estrategia` marca quem foi pausado assim, para reativar só esses (e não os desligados à mão no cenário).
ALTER TABLE estrategias ADD COLUMN ativa TINYINT(1) NOT NULL DEFAULT 1;
ALTER TABLE cenario_estrategias ADD COLUMN pausada_pela_estrategia TINYINT(1) NOT NULL DEFAULT 0;
