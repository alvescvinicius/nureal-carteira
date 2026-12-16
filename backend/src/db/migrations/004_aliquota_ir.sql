-- Alíquota de IR definida pelo usuário por ativo (fração: 0.15 = 15%). Usada em renda fixa/Tesouro/OUTRO,
-- onde a alíquota depende do título (tabela regressiva, isenção LCI/LCA etc.). Em ações/ETF/FII vale a regra do tipo.
ALTER TABLE ativos
  ADD COLUMN aliquota_ir DECIMAL(6,4) NULL COMMENT 'fração; NULL = não informada';
