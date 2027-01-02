// Ponto de entrada do Worker: roteia páginas, API pública e rotas administrativas.
import {
  authenticateGoogle,
  createProfileSelectResponse,
  getLinkedGoogleAdmin,
  GoogleAuthError,
  isSessionRevoked,
  isValidEmail,
  readSession,
  revokeSession,
  sessionSecret,
} from './auth.mjs';
import { handleBackupAdmin } from './backup.mjs';
import { handleCatalogAdmin, imageResponse, menuResponse } from './catalog.mjs';
import { handleCouriersAdmin, handleCourierStartPage } from './couriers.mjs';
import { handleCouponsAdmin } from './coupons.mjs';
import { handleDriveBackupAdmin, runScheduledBackup } from './drive-backup.mjs';
import { handleClosingDriveAdmin } from './drive-closing.mjs';
import { AUTO_CLOSING_CRON, handleClosingStatusAdmin, runAutoClosing } from './register-closing.mjs';
import { deleteExpiredProducts } from './product-expiry.mjs';
import { handleGoogleAdmin, handleGoogleCallback } from './google.mjs';
import { addCorsHeaders, allowedOrigin, responseJson } from './http.mjs';
import {
  approvalRedirectUrl, handleCouponValidate, handleCreateOrder, handleOrderCustomerAction, handleOrderReceipt, handleOrdersAdmin,
  handleOrderTracking, handleShortReceipt, handleUnitAgenda,
} from './orders.mjs';
import { completeStaleProgress } from './order-tracking.mjs';
import { handlePromotionsAdmin } from './promotions.mjs';
import { handleProfileAuth, handleProfilesAdmin, readAdminAccess, readCashierAccess } from './profiles.mjs';
import { handleSalesAdmin } from './sales.mjs';
import { handleStockAdmin } from './stock.mjs';
import { llmsTxtResponse } from './llms.mjs';
import { handleNoticeAdmin } from './notice.mjs';
import { withSecurityHeaders } from './security-headers.mjs';
import { handleUnitsAdmin, RESERVED_UNIT_SLUGS } from './units.mjs';

const NO_STORE = { 'Cache-Control': 'no-store' };
const cashierDenied = (origin) => responseJson({ error: 'Esta ação não está disponível para o caixa desta loja.' }, 403, origin);

/** A lista é fechada: nenhuma nova rota do painel fica disponível ao caixa por acidente. */
async function handleCashier(request, env, url, origin, secret, ctx, session, permissions) {
  const { pathname } = url;
  const { method } = request;
  const { unitId } = session;
  const orderAction = pathname.match(/^\/api\/admin\/orders\/([a-f0-9-]{36})\/(access|calendar|approve|reject|cancel|progress|receipt-link)$/i);
  if (orderAction) {
    const [, orderId, rawAction] = orderAction;
    const action = rawAction.toLowerCase();
    if ((action === 'access' && method === 'GET') || (action === 'calendar' && method === 'POST')) {
      const order = await env.DB.prepare('SELECT id FROM orders WHERE id = ? AND unit_id = ?').bind(orderId, unitId).first();
      if (!order) return cashierDenied(origin);
      if (action === 'access') return responseJson({ ok: true }, 200, origin, NO_STORE);
      return handleGoogleAdmin(request, env, url, origin, unitId);
    }
    if (action !== 'access' && action !== 'calendar' && method === 'POST') {
      return handleOrdersAdmin(request, env, url, origin, secret, ctx, unitId);
    }
  }
  if ((pathname === '/api/admin/orders' && ['GET', 'POST'].includes(method))
    || (method === 'POST' && ['/api/admin/orders/close', '/api/admin/orders/purge'].includes(pathname))) {
    return handleOrdersAdmin(request, env, url, origin, secret, ctx, unitId);
  }
  if ((pathname === '/api/admin/couriers' && method === 'GET')
    || (method === 'POST' && /^\/api\/admin\/couriers\/[^/]+\/(assign|unassign|reorder|optimize|dispatch|deliver)$/.test(pathname))) {
    return handleCouriersAdmin(request, env, url, origin, unitId);
  }
  if (pathname === '/api/admin/orders/close/drive' && method === 'POST') {
    return handleClosingDriveAdmin(request, env, url, origin, unitId);
  }
  if (pathname === '/api/admin/orders/closing-status' && method === 'GET') {
    return handleClosingStatusAdmin(request, env, url, origin, unitId);
  }
  if (permissions.canEditStock && pathname === '/api/admin/stock' && ['GET', 'PUT'].includes(method)) {
    return handleStockAdmin(request, env, url, origin, unitId);
  }
  if (permissions.canCloseToday && method === 'POST'
    && (pathname === `/api/admin/units/${unitId}/closed-today` || pathname === `/api/admin/units/${unitId}/manual-closed`)) {
    return handleUnitsAdmin(request, env, url, origin);
  }
  // Caixinhas de 0036: catálogo (com a loja do Caixa como limite em catalog.mjs) e Vendas só da loja dele.
  const productPath = /^\/api\/admin\/products(\/[a-f0-9-]+(\/stock-flags)?)?$/i.exec(pathname);
  const allowedCatalog = (permissions.canEditProducts && ((productPath && ['POST', 'PUT', 'PATCH'].includes(method))
      || (pathname === '/api/admin/upload' && method === 'POST')))
    || (permissions.canDeleteProducts && productPath?.[1] && !productPath[2] && method === 'DELETE')
    || (permissions.canEditCategories && /^\/api\/admin\/categories(\/[a-z0-9-]+)?$/i.test(pathname)
      && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method));
  if (allowedCatalog) return handleCatalogAdmin(request, env, url, origin, { cashierUnitId: unitId });
  if (permissions.canViewSales && pathname === '/api/admin/reports/sales' && method === 'GET') {
    const scoped = new URL(url);
    scoped.searchParams.set('unit', unitId);
    return handleSalesAdmin(request, env, scoped, origin);
  }
  return cashierDenied(origin);
}

/** Rotas administrativas: só sessões finais, vinculadas à conta Google e ao perfil ativo. */
async function handleAdmin(request, env, url, origin, ctx) {
  const secret = sessionSecret(env, url);
  const session = await readSession(request, secret);
  if (!session || session.stage || !['admin', 'cashier'].includes(session.role)) {
    return responseJson({ error: 'Sessão inválida ou expirada. Entre novamente.' }, 401, origin);
  }
  const cashier = session.role === 'cashier';
  const [revoked, linkedAccount, access] = await Promise.all([
    isSessionRevoked(env, session),
    getLinkedGoogleAdmin(env),
    cashier ? readCashierAccess(env, session) : readAdminAccess(env, session),
  ]);
  if (revoked) {
    return responseJson({ error: 'Sessão inválida ou expirada. Entre novamente.' }, 401, origin);
  }
  if (!linkedAccount || session.sub !== linkedAccount.google_sub) {
    return responseJson({ error: 'A conta Google vinculada mudou. Entre novamente.' }, 401, origin);
  }
  const permissions = cashier ? access : null;
  if (cashier ? !permissions : !access) {
    return responseJson({ error: 'O acesso deste perfil mudou. Entre novamente.' }, 401, origin);
  }

  if (url.pathname === '/api/admin/session' && request.method === 'GET') {
    return responseJson({
      username: cashier ? 'caixa' : 'admin', role: session.role, email: linkedAccount.email,
      ...(cashier ? { unitId: session.unitId, permissions } : {}),
    }, 200, origin, NO_STORE);
  }
  // "Sair": encerra esta sessão também no servidor (docs/SEGURANCA.md, S4).
  if (url.pathname === '/api/admin/logout' && request.method === 'POST') {
    await revokeSession(env, session);
    return responseJson({ ok: true }, 200, origin);
  }
  // "Trocar perfil": abre a seleção de perfis sem deslogar do Google nem revogar a sessão atual.
  if (url.pathname === '/api/admin/switch-profile' && request.method === 'POST') {
    return createProfileSelectResponse(env, secret, session.sub, linkedAccount.email, origin);
  }
  if (cashier) return await handleCashier(request, env, url, origin, secret, ctx, session, permissions) || cashierDenied(origin);

  const profileResponse = await handleProfilesAdmin(request, env, url, origin, session);
  if (profileResponse) return profileResponse;

  for (const handle of [
    handleGoogleAdmin, handleDriveBackupAdmin, handleClosingDriveAdmin, handleClosingStatusAdmin, handleCouriersAdmin, handleCouponsAdmin, handlePromotionsAdmin, handleSalesAdmin, handleStockAdmin, handleBackupAdmin, handleUnitsAdmin, handleCatalogAdmin, handleNoticeAdmin,
  ]) {
    const response = await handle(request, env, url, origin);
    if (response) return response;
  }
  const ordersResponse = await handleOrdersAdmin(request, env, url, origin, secret, ctx);
  if (ordersResponse) return ordersResponse;
  return responseJson({ error: 'Rota administrativa não encontrada.' }, 404, origin);
}

/** /<slug> sem loja cadastrada: a página estilizada pages/loja-nao-encontrada.html, com status 404. */
async function storeNotFound(env, url) {
  const fallback = () => new Response('Loja não encontrada.', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  if (!env.ASSETS) return fallback();
  const page = await env.ASSETS.fetch(new Request(new URL('/pages/loja-nao-encontrada', url)));
  if (!page.ok) return fallback();
  const headers = new Headers(page.headers);
  headers.set('Cache-Control', 'no-store'); // a loja pode ser criada a qualquer momento
  return new Response(page.body, { status: 404, headers });
}

export default {
  // Cron do wrangler.toml: backup no Google Drive nos dias escolhidos no painel (se conectado).
  // Também dá baixa nos pedidos parados há 4 h em "Saiu para entrega" ou "Pronto para retirar".
  // AUTO_CLOSING_CRON (3h05 a 3h55): fechamento de caixa automático, uma loja por execução (I21).
  async scheduled(controller, env, ctx) {
    if (controller.cron === AUTO_CLOSING_CRON) {
      // Produtos vencidos (0038) primeiro: poucas subrequisições, e o que sobrar vai na execução seguinte.
      ctx.waitUntil(deleteExpiredProducts(env, controller.scheduledTime)
        .catch((error) => console.error('Expired products cleanup failed', error))
        .then(() => runAutoClosing(env, controller.scheduledTime))
        .catch((error) => console.error('Automatic register closing failed', error)));
      return;
    }
    ctx.waitUntil(completeStaleProgress(env, controller.scheduledTime)
      .catch((error) => console.error('Stale order progress failed', error)));
    ctx.waitUntil(runScheduledBackup(env, controller.scheduledTime));
  },

  // Toda resposta sai com os cabeçalhos de segurança (docs/SEGURANCA.md, S2).
  async fetch(request, env, ctx) {
    return withSecurityHeaders(await route(request, env, ctx));
  },
};

async function route(request, env, ctx) {
  const origin = request.headers.get('Origin');
  const url = new URL(request.url);
  if (!allowedOrigin(origin, env, url)) return responseJson({ error: 'Origem não autorizada.' }, 403, null);
  if (request.method === 'OPTIONS') {
    const headers = new Headers();
    addCorsHeaders(headers, origin);
    return new Response(null, { status: 204, headers });
  }

  try {
    if (url.pathname.startsWith('/media/') && request.method === 'GET') {
      let key;
      try {
        key = decodeURIComponent(url.pathname.slice('/media/'.length));
      } catch {
        // `%` malformado: era erro 500 (docs/SEGURANCA.md, B1).
        return responseJson({ error: 'Imagem não encontrada.' }, 404, origin);
      }
      return await imageResponse(request, env, key, origin, ctx);
    }

    if (url.pathname === '/api/menu' && request.method === 'GET') {
      return await menuResponse(request, env, url.origin, origin, ctx);
    }

    if ((url.pathname === '/llms.txt' || url.pathname === '/llm.txt') && request.method === 'GET') {
      return await llmsTxtResponse(request, env, url.origin, ctx);
    }

    if (url.pathname === '/api/coupons/validate' && request.method === 'POST') {
      return await handleCouponValidate(request, env, origin, url);
    }
    if (url.pathname === '/api/orders' && request.method === 'POST') {
      return await handleCreateOrder(request, env, origin, url);
    }
    const unitAgendaMatch = url.pathname.match(/^\/api\/units\/([a-z0-9-]+)\/agenda$/i);
    if (unitAgendaMatch && request.method === 'GET') {
      return await handleUnitAgenda(env, url, origin, unitAgendaMatch[1]);
    }
    const orderReceiptMatch = url.pathname.match(/^\/api\/order-receipts\/([a-f0-9-]{36})\.pdf$/i);
    if (orderReceiptMatch && request.method === 'GET') {
      return await handleOrderReceipt(env, url, origin, orderReceiptMatch[1]);
    }
    // Acompanhamento do pedido (página /p/<código>). O código é conferido em handleOrderTracking.
    const orderTrackingMatch = url.pathname.match(/^\/api\/orders\/by-code\/([^/]{1,40})$/);
    if (orderTrackingMatch && request.method === 'GET') {
      return await handleOrderTracking(request, env, url, origin, orderTrackingMatch[1]);
    }
    const orderCustomerActionMatch = url.pathname.match(/^\/api\/orders\/by-code\/([^/]{1,40})\/(confirm-received|hurry|cancel)$/);
    if (orderCustomerActionMatch && request.method === 'POST') {
      return await handleOrderCustomerAction(request, env, url, origin, ctx, orderCustomerActionMatch[1], orderCustomerActionMatch[2]);
    }

    if (url.pathname === '/api/auth/google/config' && request.method === 'GET') {
      if (!env.GOOGLE_CLIENT_ID || !isValidEmail(env.ADMIN_GOOGLE_EMAIL)) {
        return responseJson({ error: 'O login Google ainda não foi configurado.' }, 503, origin);
      }
      return responseJson({ clientId: env.GOOGLE_CLIENT_ID }, 200, origin);
    }

    if (url.pathname === '/api/auth/google' && request.method === 'POST') {
      return await authenticateGoogle(request, env, origin, url);
    }
    if (request.method === 'POST' && ['/api/auth/totp/confirm', '/api/auth/totp/login', '/api/auth/cashier/login'].includes(url.pathname)) {
      return await handleProfileAuth(request, env, url, origin);
    }

    // Volta do Google ao conectar Drive e Agenda (navegação, sem a sessão do painel; o `state` é assinado).
    if (url.pathname === '/api/google/callback' && request.method === 'GET') {
      return await handleGoogleCallback(env, url);
    }

    if (url.pathname.startsWith('/api/admin/')) return await handleAdmin(request, env, url, origin, ctx);
    if (url.pathname.startsWith('/api/')) {
      return responseJson({ error: 'Rota da API não encontrada.' }, 404, origin);
    }

    // Link assinado do motoboy (/m/<token>): GET exibe botão, POST inicia entrega e ativa timer de 1h.
    const courierStartMatch = url.pathname.match(/^\/m\/([^/]{10,120})$/);
    if (courierStartMatch && ['GET', 'POST'].includes(request.method)) {
      return await handleCourierStartPage(request, env, url, courierStartMatch[1]);
    }

    if (request.method === 'GET') {
      if (url.pathname === '/') {
        if (!env.ASSETS) return responseJson({ error: 'O serviço de páginas está indisponível.' }, 503, origin);
        // Caminho sem `.html`: com `.html` o serviço de páginas redireciona e a barra mostraria /pages/stores.
        return env.ASSETS.fetch(new Request(new URL('/pages/stores', url), request));
      }

      // Links curtos do pedido: /p/ acompanhar, /a/ aprovar (painel), /r/ PDF.
      const shortLinkMatch = url.pathname.match(/^\/([par])\/([^/]{1,60})$/);
      if (shortLinkMatch) {
        const [, kind, value] = shortLinkMatch;
        if (kind === 'p') {
          if (!env.ASSETS) return responseJson({ error: 'O serviço de páginas está indisponível.' }, 503, origin);
          // A página lê o código do endereço e consulta /api/orders/by-code/<código>.
          const page = await env.ASSETS.fetch(new Request(new URL('/pages/pedido', url), request));
          if (!page.ok) return page;
          // Prévia do WhatsApp: a imagem do og:image precisa do endereço completo.
          const html = (await page.text()).replaceAll('content="/', `content="${url.origin}/`);
          const headers = new Headers(page.headers);
          headers.delete('Content-Length');
          headers.delete('ETag');
          return new Response(html, { status: page.status, headers });
        }
        if (kind === 'a') return Response.redirect(await approvalRedirectUrl(env, url, value), 302);
        const receipt = value.match(/^([0-9A-Za-z]{10})\.([A-Za-z0-9_-]{16})$/);
        if (!receipt) return responseJson({ error: 'O link do PDF é inválido.' }, 404, origin);
        return await handleShortReceipt(env, url, origin, receipt[1], receipt[2]);
      }

      // Central de ajuda (pública): perguntas frequentes e passo a passo do painel.
      if (url.pathname === '/ajuda') {
        if (!env.ASSETS) return responseJson({ error: 'O serviço de páginas está indisponível.' }, 503, origin);
        return env.ASSETS.fetch(new Request(new URL('/pages/ajuda', url), request));
      }

      // Política de privacidade (o Google Cloud pede o link na tela de consentimento).
      if (url.pathname === '/privacidade') {
        if (!env.ASSETS) return responseJson({ error: 'O serviço de páginas está indisponível.' }, 503, origin);
        return env.ASSETS.fetch(new Request(new URL('/pages/privacidade', url), request));
      }

      const storeMatch = url.pathname.match(/^\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/);
      if (storeMatch) {
        const [, slug] = storeMatch;
        if (RESERVED_UNIT_SLUGS.has(slug)) {
          if (env.ASSETS) return await env.ASSETS.fetch(request);
          return responseJson({ error: 'Rota não encontrada.' }, 404, origin);
        }
        if (url.pathname.endsWith('/')) {
          return Response.redirect(new URL(`/${slug}${url.search}`, url.origin), 301);
        }
        const unit = await env.DB.prepare('SELECT id FROM units WHERE slug = ?').bind(slug).first();
        if (!unit) return await storeNotFound(env, url);
        if (!env.ASSETS) return responseJson({ error: 'O serviço de páginas está indisponível.' }, 503, origin);
        return env.ASSETS.fetch(new Request(new URL('/linktree', url), request));
      }
    }

    if (env.ASSETS) return await env.ASSETS.fetch(request);
    return responseJson({ error: 'Rota não encontrada.' }, 404, origin);
  } catch (error) {
    console.error('Cloudflare Worker request failed', error);
    if (error instanceof GoogleAuthError) {
      return responseJson({ error: error.message }, error.status, origin);
    }
    return responseJson({ error: 'Não foi possível concluir a operação. Tente novamente.' }, 500, origin);
  }
}
