-- Faixa de aviso editável no painel (cloudflare/notice.mjs): fica em admin_settings, chave site_notice.
-- Sem tabela nova. Esta migration só leva para lá o aviso de inauguração da Hauer, que até aqui
-- estava escrito em public/script/aviso.js. Em bancos sem a loja "hauer", não grava nada.
INSERT INTO admin_settings (key, value)
SELECT 'site_notice', json_object(
  'text', '🎉 Inauguração da La Bolaria Hauer em 16 de janeiro! Venha nos visitar.',
  'enabled', json('true'),
  'until', '2027-01-16',
  'unitId', id
)
FROM units WHERE slug = 'hauer'
ON CONFLICT(key) DO NOTHING;
