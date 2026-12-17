// Cabeçalhos de segurança de todas as respostas (docs/SEGURANCA.md, S2). Esta é a fonte: o
// public/_headers (páginas estáticas, servidas sem passar pelo Worker) precisa ser igual a
// headersFile(); o teste "security headers" confere os dois e os hashes dos scripts embutidos.

// sha256 de cada <script> embutido nas páginas (o conteúdo exato entre <script> e </script>).
// Mudou um script embutido? O teste mostra o hash novo: troque aqui e no public/_headers.
export const INLINE_SCRIPT_HASHES = Object.freeze([
  'Iaul7M7VMP6N0UXxMhf1VjswEBFr9x7l0wmAs7vOqrs=', // linktree.html (configuração do Tailwind)
  '2FcZwx4PuNF1X+WKWEqqfF8/qOVTBue9LKgsA2c2XIs=', // pages/admin.html (configuração do Tailwind)
  'Ahevp2BYfpyt2Ra47v+ViOp7cJXT8iP0yAQm2zJY7dg=', // pages/cardapio.html (configuração do Tailwind)
  'q8VFTe69Qm05fKctvm4vsIgVf8P7uNhkjIupfcU0BbM=', // pages/desenvolvedor.html ("Copiar e-mail")
  'LhmIjdHr4/VITQHXMISvAhrvxkP7qNWOm4auStaziW8=', // pages/loja-nao-encontrada.html (endereço digitado)
  'XzgUe5OFqmw92fRcUj4AjwYpGUNdPyxTpzMkUICgemM=', // pages/privacidade.html (ano do rodapé)
  'jzFFiqQkbnh9aJvYHJb+KJ3DtV/fmQH2zVWNALMVaHU=', // pages/stores.html (configuração do Tailwind)
]);

/**
 * Scripts: só do próprio site, os embutidos acima e o login do Google. Sem 'unsafe-inline' nem
 * 'unsafe-eval' em scripts. Estilos aceitam inline: o Tailwind gera o CSS na página.
 * connect-src libera o Google para o login e para o envio do backup ao Drive (www.googleapis.com).
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  `script-src 'self' ${INLINE_SCRIPT_HASHES.map((hash) => `'sha256-${hash}'`).join(' ')} https://accounts.google.com/gsi/client`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://accounts.google.com/gsi/ https://www.googleapis.com",
  'frame-src https://accounts.google.com/gsi/',
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Valem para toda resposta (páginas, API, PDF, fotos). */
export const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=31536000',
});

/**
 * Acrescenta os cabeçalhos que faltam (não troca os que a rota já definiu, como o Referrer-Policy
 * do PDF). A CSP vai só em HTML: PDF, JSON e fotos não precisam dela.
 */
export function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  if ((headers.get('Content-Type') || '').startsWith('text/html') && !headers.has('Content-Security-Policy')) {
    headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Conteúdo esperado do public/_headers (formato dos Static Assets da Cloudflare). */
export function headersFile() {
  const lines = [
    '# Gerado a partir de cloudflare/security-headers.mjs (docs/SEGURANCA.md, S2). Não edite só aqui:',
    '# o teste "security headers" confere que os dois estão iguais.',
    '/*',
    ...Object.entries(SECURITY_HEADERS).map(([name, value]) => `  ${name}: ${value}`),
    `  Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`,
  ];
  return `${lines.join('\n')}\n`;
}
