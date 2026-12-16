-- Estratégias sem versões: editar muda os parâmetros da própria estratégia (a linha mais recente de estrategia_versoes).
-- 1) Toda referência passa a apontar para a versão mais recente da estratégia.
UPDATE cenario_estrategias ce
  JOIN estrategia_versoes v ON v.id = ce.estrategia_versao_id
  JOIN (SELECT estrategia_id, MAX(id) AS ult FROM estrategia_versoes GROUP BY estrategia_id) u ON u.estrategia_id = v.estrategia_id
  SET ce.estrategia_versao_id = u.ult;

UPDATE carteiras_virtuais cv
  JOIN estrategia_versoes v ON v.id = cv.estrategia_versao_id
  JOIN (SELECT estrategia_id, MAX(id) AS ult FROM estrategia_versoes GROUP BY estrategia_id) u ON u.estrategia_id = v.estrategia_id
  SET cv.estrategia_versao_id = u.ult;

-- 2) A mesma estratégia duas vezes no cenário (versão antiga desativada + nova ativa): junta numa linha só,
--    levando as operações da antiga para a ativa (o livro continua mostrando quem fez cada uma).
UPDATE operacoes_virtuais o
  JOIN cenario_estrategias velha ON velha.id = o.cenario_estrategia_id
  JOIN cenario_estrategias nova ON nova.carteira_id = velha.carteira_id AND nova.estrategia_versao_id = velha.estrategia_versao_id
    AND nova.id <> velha.id AND nova.ativa = 1 AND velha.ativa = 0
  SET o.cenario_estrategia_id = nova.id;

DELETE velha FROM cenario_estrategias velha
  JOIN cenario_estrategias nova ON nova.carteira_id = velha.carteira_id AND nova.estrategia_versao_id = velha.estrategia_versao_id
    AND nova.id <> velha.id AND nova.ativa = 1 AND velha.ativa = 0;
