import { describe, it, expect, beforeEach } from 'vitest';
import worker, {
  verifyTelegramInitData,
  verifyTelegramAuth,
  sanitizeProductItem,
  checkRateLimit,
  timingSafeCompare,
  resetInMemoryD1,
  getInMemoryD1,
  resetRateLimits,
} from '../../worker/src/index';

// Helper to generate valid Telegram initData signature using Web Crypto
async function generateValidTelegramInitData(
  userObj: any,
  botToken: string,
  extraParams: Record<string, string> = {}
) {
  const params: Record<string, string> = {
    auth_date: Math.floor(Date.now() / 1000).toString(),
    query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
    user: JSON.stringify(userObj),
    ...extraParams,
  };

  const sortedKeys = Object.keys(params).sort();
  const dataCheckString = sortedKeys.map((k) => `${k}=${params[k]}`).join('\n');

  const encoder = new TextEncoder();
  const secretKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode('WebAppData'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const secretKeySignature = await crypto.subtle.sign('HMAC', secretKey, encoder.encode(botToken));

  const hmacKey = await crypto.subtle.importKey(
    'raw',
    secretKeySignature,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', hmacKey, encoder.encode(dataCheckString));
  const hash = Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const searchParams = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    searchParams.set(k, v);
  }
  searchParams.set('hash', hash);

  return searchParams.toString();
}

describe('Cloudflare Worker Gateway & DTO Sanitizer', () => {
  const TEST_BOT_TOKEN = '1234567890:ABCdefGHIjklMNOpqrSTUvwxYZ';
  const CRON_SECRET = 'super-secret-cron-token-12345';

  const userA = {
    id: 99887766,
    first_name: 'Pavel',
    username: 'durov',
  };

  const userB = {
    id: 11223344,
    first_name: 'Nikolai',
    username: 'nikolai_d',
  };

  const env = {
    TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
    CRON_SECRET: CRON_SECRET,
    ENVIRONMENT: 'test',
  };

  beforeEach(() => {
    resetInMemoryD1();
    resetRateLimits();
  });

  // ========================================================
  // 1. Telegram HMAC & Timing-Safe Crypto Tests
  // ========================================================
  describe('verifyTelegramAuth & verifyTelegramInitData', () => {
    it('should successfully verify valid initData and extract user object', async () => {
      const validInitData = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const verifiedUser = await verifyTelegramInitData(validInitData, TEST_BOT_TOKEN);

      expect(verifiedUser).not.toBeNull();
      expect(verifiedUser?.id).toBe(userA.id);
      expect(verifiedUser?.first_name).toBe(userA.first_name);
      expect(verifiedUser?.username).toBe(userA.username);
    });

    it('should reject tampered initData with INVALID_SIGNATURE', async () => {
      const validInitData = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const tamperedInitData = validInitData.replace('Pavel', 'Attacker');

      const result = await verifyTelegramAuth(tamperedInitData, TEST_BOT_TOKEN);
      expect(result.user).toBeNull();
      expect(result.error).toBe('INVALID_SIGNATURE');
    });

    it('should reject expired auth_date (> 3600 seconds) with AUTH_EXPIRED', async () => {
      const expiredTimestamp = Math.floor(Date.now() / 1000) - 3700; // 3700s ago
      const expiredInitData = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN, {
        auth_date: expiredTimestamp.toString(),
      });

      const result = await verifyTelegramAuth(expiredInitData, TEST_BOT_TOKEN);
      expect(result.user).toBeNull();
      expect(result.error).toBe('AUTH_EXPIRED');

      // Backward compatible wrapper returns null
      expect(await verifyTelegramInitData(expiredInitData, TEST_BOT_TOKEN)).toBeNull();
    });

    it('should reject when hash is missing or token is wrong', async () => {
      const validInitData = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const wrongTokenResult = await verifyTelegramInitData(validInitData, 'wrong_token');
      expect(wrongTokenResult).toBeNull();

      const noHashParams = new URLSearchParams(validInitData);
      noHashParams.delete('hash');
      const noHashResult = await verifyTelegramInitData(noHashParams.toString(), TEST_BOT_TOKEN);
      expect(noHashResult).toBeNull();
    });

    it('should handle empty or null values gracefully', async () => {
      expect(await verifyTelegramInitData('', TEST_BOT_TOKEN)).toBeNull();
      expect(await verifyTelegramInitData('random=string', '')).toBeNull();
    });

    it('should perform constant-time comparison via timingSafeCompare', () => {
      expect(timingSafeCompare('a1b2c3d4', 'a1b2c3d4')).toBe(true);
      expect(timingSafeCompare('a1b2c3d4', 'a1b2c3d5')).toBe(false);
      expect(timingSafeCompare('a1b2c3d4', 'a1b2c3')).toBe(false);
      expect(timingSafeCompare('', '')).toBe(true);
    });
  });

  // ========================================================
  // 2. sanitizeProductItem (Strict Whitelist DTO Sanitizer)
  // ========================================================
  describe('sanitizeProductItem (Strict Whitelist DTO Sanitizer)', () => {
    it('should strictly sanitize and filter out unallowed fields (Mass Assignment protection)', () => {
      const rawInput = {
        id: 'prod-001',
        name: '  Молоко Домик в деревне  ',
        category: 'Молочная продукция',
        storage_type: 'fridge',
        quantity: 2,
        unit: 'l',
        expires_at: '2026-10-01',
        notify_before_days: 3,
        status: 'active',
        // Injected fields:
        is_admin: true,
        role: 'owner',
        __proto__: { backdoor: true },
        unknown_field: 'malicious',
      };

      const sanitized = sanitizeProductItem(rawInput, userA.id);
      expect(sanitized).not.toBeNull();
      expect(sanitized?.name).toBe('Молоко Домик в деревне');
      expect(sanitized?.storage_type).toBe('fridge');
      expect(sanitized?.quantity).toBe(2);
      expect(sanitized?.unit).toBe('l');
      expect(sanitized?.expires_at).toBe('2026-10-01');
      expect(sanitized?.added_by).toBe(userA.id);

      expect((sanitized as any).is_admin).toBeUndefined();
      expect((sanitized as any).role).toBeUndefined();
      expect((sanitized as any).unknown_field).toBeUndefined();
    });

    it('should fallback invalid values to safe defaults', () => {
      const badInput = {
        name: 'Сыр',
        storage_type: 'invalid_type',
        quantity: -5,
        unit: 'invalid_unit',
        expires_at: 'not-a-date',
        status: 'invalid_status',
      };

      const sanitized = sanitizeProductItem(badInput, 100);
      expect(sanitized).not.toBeNull();
      expect(sanitized?.storage_type).toBe('fridge');
      expect(sanitized?.unit).toBe('pcs');
      expect(sanitized?.quantity).toBe(1);
      expect(sanitized?.status).toBe('active');
      expect(sanitized?.expires_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('should return null for non-object inputs', () => {
      expect(sanitizeProductItem(null, 100)).toBeNull();
      expect(sanitizeProductItem(undefined, 100)).toBeNull();
      expect(sanitizeProductItem('string', 100)).toBeNull();
    });
  });

  // ========================================================
  // 3. CORS & Zero-Trust Gate Tests
  // ========================================================
  describe('CORS & Zero-Trust Authentication Gate', () => {
    it('should handle CORS OPTIONS preflight without wildcard *', async () => {
      const request = new Request('https://edge.fridge.tma/api/fridges/my', {
        method: 'OPTIONS',
        headers: { Origin: 'https://aleblll.github.io' },
      });

      const response = await worker.fetch(request, env);
      expect(response.status).toBe(204);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://aleblll.github.io');
      expect(response.headers.get('Access-Control-Allow-Origin')).not.toBe('*');
      expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST');
    });

    it('should allow local development origin in CORS', async () => {
      const request = new Request('https://edge.fridge.tma/api/fridges/my', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173' },
      });

      const response = await worker.fetch(request, env);
      expect(response.status).toBe(204);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    });

    it('1. Запрос без initData → немедленный 401 Unauthorized (MISSING_INIT_DATA)', async () => {
      const endpoints = [
        { path: '/api/fridges/my', method: 'GET' },
        { path: '/api/fridges/fridge-123/products', method: 'GET' },
        { path: '/api/fridges/fridge-123/products', method: 'POST', body: JSON.stringify({ name: 'Хлеб' }) },
        { path: '/api/invites/create', method: 'POST', body: JSON.stringify({ fridge_id: 'fridge-123' }) },
      ];

      for (const ep of endpoints) {
        const req = new Request(`https://edge.fridge.tma${ep.path}`, {
          method: ep.method,
          headers: { 'Content-Type': 'application/json' },
          body: ep.body,
        });

        const res = await worker.fetch(req, env);
        expect(res.status).toBe(401);
        const data = await res.json() as any;
        expect(data.code).toBe('MISSING_INIT_DATA');
      }
    });

    it('2. Запрос с истекшим auth_date (> 1 ч) → 401 Unauthorized (AUTH_EXPIRED)', async () => {
      const expiredTimestamp = Math.floor(Date.now() / 1000) - 4000;
      const expiredInitData = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN, {
        auth_date: expiredTimestamp.toString(),
      });

      // Тест на /api/auth/validate
      const authReq = new Request('https://edge.fridge.tma/api/auth/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: expiredInitData }),
      });
      const authRes = await worker.fetch(authReq, env);
      expect(authRes.status).toBe(401);
      const authData = await authRes.json() as any;
      expect(authData.code).toBe('AUTH_EXPIRED');

      // Тест на /api/fridges/my
      const fridgesReq = new Request('https://edge.fridge.tma/api/fridges/my', {
        method: 'GET',
        headers: {
          'Authorization': `tma ${expiredInitData}`,
        },
      });
      const fridgesRes = await worker.fetch(fridgesReq, env);
      expect(fridgesRes.status).toBe(401);
      const fridgesData = await fridgesRes.json() as any;
      expect(fridgesData.code).toBe('AUTH_EXPIRED');
    });

    it('should validate Telegram initData on POST /api/auth/validate when valid', async () => {
      const validInitData = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);

      const request = new Request('https://edge.fridge.tma/api/auth/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: validInitData }),
      });

      const response = await worker.fetch(request, env);
      expect(response.status).toBe(200);
      const data = await response.json() as any;
      expect(data.valid).toBe(true);
      expect(data.user.id).toBe(userA.id);
    });
  });

  // ========================================================
  // 4. Resource-Level Auth & Product CRUD Tests
  // ========================================================
  describe('Resource-Level Auth & Full CRUD Lifecycle', () => {
    it('should auto-create default fridge on GET /api/fridges/my and support CRUD', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);

      // 1. GET /api/fridges/my -> auto creates default fridge
      const getMyReq = new Request('https://edge.fridge.tma/api/fridges/my', {
        method: 'GET',
        headers: { 'Authorization': `tma ${initDataA}` },
      });
      const getMyRes = await worker.fetch(getMyReq, env);
      expect(getMyRes.status).toBe(200);
      const myFridgesData = await getMyRes.json() as any;
      expect(myFridgesData.success).toBe(true);
      expect(myFridgesData.fridges.length).toBe(1);

      const fridgeA = myFridgesData.fridges[0];
      expect(fridgeA.role).toBe('owner');
      const fridgeId = fridgeA.id;

      // 2. POST /api/fridges/:id/products (User A adds product)
      const postReq = new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          name: 'Творог 9%',
          category: 'Молочная продукция',
          storage_type: 'fridge',
          quantity: 2,
          unit: 'pack',
          expires_at: '2026-10-15',
          unwanted_injection: 'hack',
          user_id: 99999999, // Should be ignored in favor of HMAC authUserId
        }),
      });

      const postRes = await worker.fetch(postReq, env);
      expect(postRes.status).toBe(201);
      const postData = await postRes.json() as any;
      expect(postData.success).toBe(true);
      expect(postData.product.name).toBe('Творог 9%');
      expect(postData.product.quantity).toBe(2);
      expect(postData.product.added_by).toBe(userA.id); // HMAC authUserId, NOT 99999999
      expect((postData.product as any).unwanted_injection).toBeUndefined();

      const productId = postData.product.id;

      // 3. GET /api/fridges/:id/products
      const listReq = new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'GET',
        headers: { 'Authorization': `tma ${initDataA}` },
      });
      const listRes = await worker.fetch(listReq, env);
      expect(listRes.status).toBe(200);
      const listData = await listRes.json() as any;
      expect(listData.products.length).toBe(1);
      expect(listData.products[0].id).toBe(productId);

      // 4. PATCH /api/fridges/:id/products/:productId
      const patchReq = new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products/${productId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          quantity: 5,
          status: 'consumed',
        }),
      });
      const patchRes = await worker.fetch(patchReq, env);
      expect(patchRes.status).toBe(200);
      const patchData = await patchRes.json() as any;
      expect(patchData.product.quantity).toBe(5);
      expect(patchData.product.status).toBe('consumed');

      // 5. DELETE /api/fridges/:id/products/:productId (Soft Delete)
      const delReq = new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products/${productId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `tma ${initDataA}` },
      });
      const delRes = await worker.fetch(delReq, env);
      expect(delRes.status).toBe(200);

      // Verify product is no longer in active products list
      const listAfterDelRes = await worker.fetch(listReq, env);
      const listAfterDelData = await listAfterDelRes.json() as any;
      expect(listAfterDelData.products.length).toBe(0);
    });

    it('3. Доступ к чужому холодильнику без членства → 403 Forbidden (ACCESS_DENIED)', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const initDataB = await generateValidTelegramInitData(userB, TEST_BOT_TOKEN);

      // User A creates fridge
      const getMyReq = new Request('https://edge.fridge.tma/api/fridges/my', {
        method: 'GET',
        headers: { 'Authorization': `tma ${initDataA}` },
      });
      const getMyRes = await worker.fetch(getMyReq, env);
      const myFridgesData = await getMyRes.json() as any;
      const fridgeId = myFridgesData.fridges[0].id;

      // User B attempts to access User A's fridge products -> 403 Forbidden
      const bAccessReq = new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'GET',
        headers: { 'Authorization': `tma ${initDataB}` },
      });
      const bAccessRes = await worker.fetch(bAccessReq, env);
      expect(bAccessRes.status).toBe(403);
      const bAccessData = await bAccessRes.json() as any;
      expect(bAccessData.code).toBe('ACCESS_DENIED');

      // User B attempts to add product to User A's fridge -> 403 Forbidden
      const bPostReq = new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataB}`,
        },
        body: JSON.stringify({
          name: 'Чужой сыр',
          expires_at: '2026-10-20',
          quantity: 1,
        }),
      });
      const bPostRes = await worker.fetch(bPostReq, env);
      expect(bPostRes.status).toBe(403);

      // User B attempts to generate invite for User A's fridge -> 403 Forbidden
      const bInviteReq = new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/invites`, {
        method: 'POST',
        headers: { 'Authorization': `tma ${initDataB}` },
      });
      const bInviteRes = await worker.fetch(bInviteReq, env);
      expect(bInviteRes.status).toBe(403);
    });

    it('5. Создание и claim инвайта: User B присоединяется к холодильнику User A', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const initDataB = await generateValidTelegramInitData(userB, TEST_BOT_TOKEN);

      // 1. User A retrieves/creates their fridge
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      // 2. User A creates invite
      const inviteReq = new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/invites`, {
        method: 'POST',
        headers: { 'Authorization': `tma ${initDataA}` },
      });
      const inviteRes = await worker.fetch(inviteReq, env);
      expect(inviteRes.status).toBe(201);
      const inviteData = await inviteRes.json() as any;
      expect(inviteData.success).toBe(true);
      expect(typeof inviteData.code).toBe('string');
      expect(inviteData.code.length).toBeGreaterThanOrEqual(16);

      const inviteCode = inviteData.code;

      // 3. User B claims invite
      const claimReq = new Request(`https://edge.fridge.tma/api/invites/${inviteCode}/claim`, {
        method: 'POST',
        headers: { 'Authorization': `tma ${initDataB}` },
      });
      const claimRes = await worker.fetch(claimReq, env);
      expect(claimRes.status).toBe(200);
      const claimData = await claimRes.json() as any;
      expect(claimData.success).toBe(true);
      expect(claimData.fridge_id).toBe(fridgeId);

      // 4. User B now HAS ACCESS to the fridge!
      const bGetProductsRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        headers: { 'Authorization': `tma ${initDataB}` },
      }), env);
      expect(bGetProductsRes.status).toBe(200);

      // 5. User B can now add products to the shared fridge
      const bAddProductRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataB}`,
        },
        body: JSON.stringify({
          name: 'Яблоки',
          quantity: 1.5,
          unit: 'kg',
          expires_at: '2026-10-30',
        }),
      }), env);
      expect(bAddProductRes.status).toBe(201);
      const bAddData = await bAddProductRes.json() as any;
      expect(bAddData.product.added_by).toBe(userB.id);
    });

    it('should reject invalid product payloads (DTO strict validation)', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      // 1. Empty name
      const res1 = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ name: '   ', quantity: 1, expires_at: '2026-10-20' }),
      }), env);
      expect(res1.status).toBe(400);

      // 2. Invalid quantity (Infinity / negative / > 10000)
      const res2 = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ name: 'Вода', quantity: -10, expires_at: '2026-10-20' }),
      }), env);
      expect(res2.status).toBe(400);

      // 3. Invalid date (non-existent day Feb 31)
      const res3 = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ name: 'Сыр', quantity: 1, expires_at: '2026-02-31' }),
      }), env);
      expect(res3.status).toBe(400);

      // 4. Date > 5 years in future
      const farFutureYear = new Date().getFullYear() + 10;
      const res4 = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ name: 'Консервы', quantity: 1, expires_at: `${farFutureYear}-01-01` }),
      }), env);
      expect(res4.status).toBe(400);
    });
  });

  // ========================================================
  // 5. Cron Security Tests (Closed by Default)
  // ========================================================
  describe('6. Cron Security (/api/cron/notify Closed by Default)', () => {
    it('should reject when request has no cron secret header → 401 UNAUTHORIZED', async () => {
      const req = new Request('https://edge.fridge.tma/api/cron/notify', {
        method: 'GET',
      });
      const res = await worker.fetch(req, env);
      expect(res.status).toBe(401);
      const data = await res.json() as any;
      expect(data.code).toBe('UNAUTHORIZED');
    });

    it('should reject when request has incorrect cron secret header → 401 UNAUTHORIZED', async () => {
      const req = new Request('https://edge.fridge.tma/api/cron/notify', {
        method: 'GET',
        headers: { 'X-Cron-Secret': 'wrong-secret' },
      });
      const res = await worker.fetch(req, env);
      expect(res.status).toBe(401);
      const data = await res.json() as any;
      expect(data.code).toBe('UNAUTHORIZED');
    });

    it('should reject when CRON_SECRET is not configured on server (even if client sends header) → 401', async () => {
      const envWithoutSecret = {
        TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN,
        CRON_SECRET: undefined,
      };

      const req = new Request('https://edge.fridge.tma/api/cron/notify', {
        method: 'GET',
        headers: { 'X-Cron-Secret': 'some-secret' },
      });
      const res = await worker.fetch(req, envWithoutSecret);
      expect(res.status).toBe(401);
      const data = await res.json() as any;
      expect(data.code).toBe('UNAUTHORIZED');
    });

    it('should succeed with 200 OK when matching CRON_SECRET is provided', async () => {
      // Create a fridge with product first
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          name: 'Кефир',
          quantity: 1,
          expires_at: '2026-10-05',
        }),
      }), env);

      // Now call cron
      const req = new Request('https://edge.fridge.tma/api/cron/notify', {
        method: 'GET',
        headers: { 'X-Cron-Secret': CRON_SECRET },
      });
      const res = await worker.fetch(req, env);
      expect(res.status).toBe(200);
      const data = await res.json() as any;
      expect(data.success).toBe(true);
      expect(data.count).toBeGreaterThanOrEqual(1);
      expect(data.fridges[0].products.length).toBe(1);
      expect(data.fridges[0].products[0].name).toBe('Кефир');
    });
  });

  describe('Hotfix v1.1.1 Security & Integrity Enhancements', () => {
    it('CORS whitelist should reject arbitrary origins and allow trusted origins', async () => {
      // Untrusted Origin
      const evilReq = new Request('https://edge.fridge.tma/api/health', {
        headers: { 'Origin': 'https://evil-phishing-site.com' },
      });
      const evilRes = await worker.fetch(evilReq, env);
      expect(evilRes.headers.get('Access-Control-Allow-Origin')).toBe('https://aleblll.github.io');

      // Trusted Origin
      const trustedReq = new Request('https://edge.fridge.tma/api/health', {
        headers: { 'Origin': 'http://localhost:5173' },
      });
      const trustedRes = await worker.fetch(trustedReq, env);
      expect(trustedRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    });

    it('Webhook security: should reject /api/telegram-webhook when secret token is invalid or missing', async () => {
      const webhookEnv = {
        ...env,
        TELEGRAM_WEBHOOK_SECRET: 'webhook-secret-token-xyz',
      };

      // Missing secret token
      const reqMissing = new Request('https://edge.fridge.tma/api/telegram-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { text: '/start' } }),
      });
      const resMissing = await worker.fetch(reqMissing, webhookEnv);
      expect(resMissing.status).toBe(403);
      const dataMissing = await resMissing.json() as any;
      expect(dataMissing.code).toBe('INVALID_WEBHOOK_SECRET');

      // Valid secret token
      const reqValid = new Request('https://edge.fridge.tma/api/telegram-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'webhook-secret-token-xyz',
        },
        body: JSON.stringify({
          message: {
            chat: { id: 777111 },
            from: { id: 777111, first_name: 'Test' },
            text: '/start',
          },
        }),
      });
      const resValid = await worker.fetch(reqValid, webhookEnv);
      expect(resValid.status).toBe(200);
      const dataValid = await resValid.json() as any;
      expect(dataValid.ok).toBe(true);
    });

    it('Webhook security: should reject /api/telegram-webhook when TELEGRAM_WEBHOOK_SECRET is missing in env (fail-closed)', async () => {
      const req = new Request('https://edge.fridge.tma/api/telegram-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'any-token',
        },
        body: JSON.stringify({ message: { text: '/start' } }),
      });
      const res = await worker.fetch(req, env);
      expect(res.status).toBe(403);
      const data = await res.json() as any;
      expect(data.code).toBe('INVALID_WEBHOOK_SECRET');
    });

    it('Webhook should claim invite code from /start command and join fridge', async () => {
      const db = getInMemoryD1();
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 86400000).toISOString();
      await db.prepare('INSERT OR IGNORE INTO fridges (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').bind(
        'fridge-family-123', 'Семейный Холодильник Тест', now, now
      ).run();
      await db.prepare('INSERT OR REPLACE INTO invites (code, fridge_id, created_by, max_uses, uses_count, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
        'invite-family-code', 'fridge-family-123', 111, 5, 0, expiresAt, now
      ).run();

      const webhookEnv = {
        ...env,
        TELEGRAM_WEBHOOK_SECRET: 'webhook-secret-token-xyz',
      };

      const req = new Request('https://edge.fridge.tma/api/telegram-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Telegram-Bot-Api-Secret-Token': 'webhook-secret-token-xyz',
        },
        body: JSON.stringify({
          message: {
            chat: { id: 555666 },
            from: { id: 555666, first_name: 'InvitedMember' },
            text: '/start fridge_invite-family-code',
          },
        }),
      });

      const res = await worker.fetch(req, webhookEnv);
      expect(res.status).toBe(200);

      // Verify member is added to fridge_members
      const member = await db.prepare('SELECT role FROM fridge_members WHERE fridge_id = ? AND user_id = ?').bind(
        'fridge-family-123', 555666
      ).first<any>();
      expect(member).toBeDefined();
      expect(member?.role).toBe('member');
    });

    it('Webhook setup route should require CRON_SECRET', async () => {
      const reqNoAuth = new Request('https://edge.fridge.tma/api/webhook/setup');
      const resNoAuth = await worker.fetch(reqNoAuth, env);
      expect(resNoAuth.status).toBe(401);

      const reqWithAuth = new Request('https://edge.fridge.tma/api/webhook/setup', {
        headers: { 'X-Cron-Secret': CRON_SECRET },
      });
      // Will attempt to set webhook on Telegram API, which might fail or succeed depending on mock, but won't be 401
      const resWithAuth = await worker.fetch(reqWithAuth, env);
      expect(resWithAuth.status).not.toBe(401);
    });

    it('Deterministic default fridge ID should use default-${userId}', async () => {
      const userC = { id: 888999, first_name: 'Charlie' };
      const initDataC = await generateValidTelegramInitData(userC, TEST_BOT_TOKEN);

      const res = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataC}` },
      }), env);
      expect(res.status).toBe(200);
      const data = await res.json() as any;
      expect(data.fridges.length).toBe(1);
      expect(data.fridges[0].id).toBe('default-888999');
    });

    it('Overused invite claim should return 400 INVITE_LIMIT', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      // Create invite with max_uses = 1
      const createInviteRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/invites`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ max_uses: 1 }),
      }), env);
      const inviteData = await createInviteRes.json() as any;
      const code = inviteData.code;

      // Claim 1 (user B) -> Success
      const initDataB = await generateValidTelegramInitData(userB, TEST_BOT_TOKEN);
      const claim1 = await worker.fetch(new Request(`https://edge.fridge.tma/api/invites/${code}/claim`, {
        method: 'POST',
        headers: { 'Authorization': `tma ${initDataB}` },
      }), env);
      expect(claim1.status).toBe(200);

      // Claim 2 (user C) -> Exceeded max_uses -> 400 INVITE_LIMIT
      const userD = { id: 555666, first_name: 'Dave' };
      const initDataD = await generateValidTelegramInitData(userD, TEST_BOT_TOKEN);
      const claim2 = await worker.fetch(new Request(`https://edge.fridge.tma/api/invites/${code}/claim`, {
        method: 'POST',
        headers: { 'Authorization': `tma ${initDataD}` },
      }), env);
      expect(claim2.status).toBe(400);
      const claim2Data = await claim2.json() as any;
      expect(claim2Data.code).toBe('INVITE_LIMIT');
    });
  });

  describe('Release v1.2 New Features (Batch Products, Presets, Shopping List, Consumption)', () => {
    it('should support batch insertion of products and auto-populate fridge_presets', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      const batchRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          items: [
            { name: 'Молоко 3.2%', category: 'Молочное', storage_type: 'fridge', quantity: 2, unit: 'шт', expires_at: '2026-10-25' },
            { name: 'Сыр Российский', category: 'Молочное', storage_type: 'fridge', quantity: 300, unit: 'г', expires_at: '2026-11-01' },
          ],
        }),
      }), env);

      expect(batchRes.status).toBe(201);
      const batchData = await batchRes.json() as any;
      expect(batchData.success).toBe(true);
      expect(batchData.count).toBe(2);

      // Verify presets endpoint
      const presetsRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/presets`, {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      expect(presetsRes.status).toBe(200);
      const presetsData = await presetsRes.json() as any;
      expect(presetsData.success).toBe(true);
      expect(presetsData.presets.length).toBeGreaterThanOrEqual(2);
      expect(presetsData.presets.some((p: any) => p.canonical_name.includes('молоко'))).toBe(true);

      // Verify idempotent batch upsert with existing product IDs
      const reUploadRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          items: batchData.products,
        }),
      }), env);
      expect(reUploadRes.status).toBe(201);
      const reUploadData = await reUploadRes.json() as any;
      expect(reUploadData.success).toBe(true);
    });

    it('should handle partial product consumption via delta_consumed', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      // Add 3 packs of yogurt
      const addRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          name: 'Йогурт клубника',
          quantity: 3,
          unit: 'шт',
          expires_at: '2026-10-30',
        }),
      }), env);
      const addData = await addRes.json() as any;
      const prodId = addData.product.id;

      // Eat 1 pack
      const patch1 = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products/${prodId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ delta_consumed: 1 }),
      }), env);
      const patch1Data = await patch1.json() as any;
      expect(patch1Data.product.quantity).toBe(2);
      expect(patch1Data.product.status).toBe('active');

      // Eat remaining 2 packs -> should become status: consumed
      const patch2 = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products/${prodId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ delta_consumed: 2 }),
      }), env);
      const patch2Data = await patch2.json() as any;
      expect(patch2Data.product.quantity).toBe(0);
      expect(patch2Data.product.status).toBe('consumed');
    });

    it('should support full Shopping List cycle (add, patch, transfer to fridge)', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      // 1. Add item to shopping list
      const addShopRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          name: 'Яйца С0',
          quantity: 10,
          unit: 'шт',
          shelf_life_days: 25,
          storage_type: 'fridge',
        }),
      }), env);
      expect(addShopRes.status).toBe(201);
      const addShopData = await addShopRes.json() as any;
      const itemId = addShopData.item.id;

      // 2. Mark item as checked (bought in store)
      const patchShopRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping/${itemId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ is_checked: 1 }),
      }), env);
      expect(patchShopRes.status).toBe(200);

      // 3. Transfer bought items into fridge
      const transferRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping/transfer`, {
        method: 'POST',
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      expect(transferRes.status).toBe(200);
      const transferData = await transferRes.json() as any;
      expect(transferData.count).toBe(1);
      expect(transferData.products[0].name).toBe('Яйца С0');

      // 4. Shopping list should now be empty
      const getShopRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping`, {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const getShopData = await getShopRes.json() as any;
      expect(getShopData.items.length).toBe(0);
    });
    it('should atomically decrement quantity via delta_consumed and auto-transition to consumed when quantity <= 0', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      // Add product with quantity 2.5
      const addRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          name: 'Сыр Российский',
          quantity: 2.5,
          unit: 'кг',
          expires_at: '2026-11-20',
        }),
      }), env);
      const addData = await addRes.json() as any;
      const prodId = addData.product.id;

      // Partial decrement 0.8 -> remaining 1.7
      const patch1 = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products/${prodId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ delta_consumed: 0.8 }),
      }), env);
      const patch1Data = await patch1.json() as any;
      expect(patch1Data.product.quantity).toBe(1.7);
      expect(patch1Data.product.status).toBe('active');

      // Decrement more than remaining (2.0 > 1.7) -> should become 0 and consumed
      const patch2 = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products/${prodId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ delta_consumed: 2.0 }),
      }), env);
      const patch2Data = await patch2.json() as any;
      expect(patch2Data.product.quantity).toBe(0);
      expect(patch2Data.product.status).toBe('consumed');
    });

    it('should zero out quantity when status is updated to consumed directly without delta_consumed or quantity', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      // Add product with quantity 5
      const addRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          name: 'Яблоки Голден',
          quantity: 5,
          unit: 'кг',
          expires_at: '2026-11-15',
        }),
      }), env);
      const addData = await addRes.json() as any;
      const prodId = addData.product.id;
      expect(addData.product.quantity).toBe(5);

      // Direct status = 'consumed' without delta_consumed or explicit quantity
      const patchRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/products/${prodId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ status: 'consumed' }),
      }), env);
      const patchData = await patchRes.json() as any;
      expect(patchData.product.status).toBe('consumed');
      expect(patchData.product.quantity).toBe(0);
    });

    it('should support client-provided product_id and return all ProductItem fields during shopping transfer', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      // 1. Add shopping item
      const addRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          name: 'Бананы Эквадор',
          quantity: 2,
          unit: 'кг',
          shelf_life_days: 5,
        }),
      }), env);
      const addData = await addRes.json() as any;
      const itemId = addData.item.id;

      // 2. Mark item checked
      await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping/${itemId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ is_checked: 1 }),
      }), env);

      // 3. Transfer with explicit client product_id
      const customProdId = 'prod-client-custom-42';
      const transferRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping/transfer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          items: [{ id: itemId, product_id: customProdId }],
        }),
      }), env);
      expect(transferRes.status).toBe(200);
      const transferData = await transferRes.json() as any;
      expect(transferData.success).toBe(true);
      expect(transferData.count).toBe(1);

      const transferred = transferData.products[0];
      expect(transferred.id).toBe(customProdId);
      expect(transferred.name).toBe('Бананы Эквадор');
      expect(transferred.quantity).toBe(2);
      expect(transferred.status).toBe('active');
      expect(transferred.barcode).toBeNull();
      expect(transferred.opened_at).toBeNull();
      expect(transferred.after_opening_hours).toBeNull();
      expect(transferred.deleted_at).toBeNull();
      expect(transferred.notify_before_days).toBe(2);
    });

    it('should validate quantity > 0 and finite on shopping item create and patch', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const getMyRes = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const myFridges = await getMyRes.json() as any;
      const fridgeId = myFridges.fridges[0].id;

      // Reject quantity 0
      const resZero = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ name: 'Хлеб', quantity: 0 }),
      }), env);
      expect(resZero.status).toBe(400);

      // Reject negative quantity
      const resNeg = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ name: 'Хлеб', quantity: -3 }),
      }), env);
      expect(resNeg.status).toBe(400);

      // Reject non-finite quantity
      const resNaN = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ name: 'Хлеб', quantity: 'not-a-number' }),
      }), env);
      expect(resNaN.status).toBe(400);

      // Valid quantity create
      const validRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ name: 'Хлеб Бородинский', quantity: 2 }),
      }), env);
      expect(validRes.status).toBe(201);
      const validData = await validRes.json() as any;
      const itemId = validData.item.id;

      // Patch with invalid quantity <= 0
      const patchZero = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeId}/shopping/${itemId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({ quantity: 0 }),
      }), env);
      expect(patchZero.status).toBe(400);
    });

    it('should return simplified public health response with v1.2.1', async () => {
      const res = await worker.fetch(new Request('https://edge.fridge.tma/api/health'), env);
      expect(res.status).toBe(200);
      const data = await res.json() as any;
      expect(data).toEqual({
        ok: true,
        status: 'healthy',
        version: '1.2.1',
      });
    });

    it('Security: should block cross-tenant product overwrite via ON CONFLICT(id) in single POST and batch POST, while allowing idempotent owner update', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const initDataB = await generateValidTelegramInitData(userB, TEST_BOT_TOKEN);

      const resA = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const fridgeA = ((await resA.json()) as any).fridges[0].id;

      const resB = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataB}` },
      }), env);
      const fridgeB = ((await resB.json()) as any).fridges[0].id;

      const prodId = 'shared-collision-test-id';
      const createRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeA}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          id: prodId,
          name: 'Молоко Семьи А',
          quantity: 2,
          expires_at: '2026-12-10',
        }),
      }), env);
      expect(createRes.status).toBe(201);

      // User B tries to hijack product via single POST
      const hijackSingle = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeB}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataB}`,
        },
        body: JSON.stringify({
          id: prodId,
          name: 'Украдено Б',
          quantity: 99,
          expires_at: '2026-12-20',
        }),
      }), env);
      expect(hijackSingle.status).toBe(403);

      // User B tries to hijack product via batch POST
      const hijackBatch = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeB}/products/batch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataB}`,
        },
        body: JSON.stringify({
          items: [{
            id: prodId,
            name: 'Украдено Батч',
            quantity: 99,
            expires_at: '2026-12-20',
          }],
        }),
      }), env);
      expect(hijackBatch.status).toBe(403);

      // Verify Fridge A product is intact
      const getA = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeA}/products`, {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const listA = ((await getA.json()) as any).products;
      const intact = listA.find((p: any) => p.id === prodId);
      expect(intact).toBeDefined();
      expect(intact.fridge_id).toBe(fridgeA);
      expect(intact.name).toBe('Молоко Семьи А');

      // Owner A can still idempotently update own product
      const ownerUpdate = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeA}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: JSON.stringify({
          id: prodId,
          name: 'Молоко Семьи А Обновлено',
          quantity: 3,
          expires_at: '2026-12-10',
        }),
      }), env);
      expect(ownerUpdate.status).toBe(201);
      const updatedData = await ownerUpdate.json() as any;
      expect(updatedData.product.name).toBe('Молоко Семьи А Обновлено');
    });

    it('Error boundary: should return 400 INVALID_JSON on malformed JSON in PATCH /shopping/:itemId', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      const resA = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), env);
      const fridgeA = ((await resA.json()) as any).fridges[0].id;

      const badJsonRes = await worker.fetch(new Request(`https://edge.fridge.tma/api/fridges/${fridgeA}/shopping/item-1`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `tma ${initDataA}`,
        },
        body: '{bad json',
      }), env);
      expect(badJsonRes.status).toBe(400);
      const errData = await badJsonRes.json() as any;
      expect(errData.code).toBe('INVALID_JSON');
    });

    it('Error boundary: should catch unexpected DB errors and return masked 500 INTERNAL_ERROR', async () => {
      const initDataA = await generateValidTelegramInitData(userA, TEST_BOT_TOKEN);
      // Warm up ensureD1Schema so schemaEnsured is true
      await worker.fetch(new Request('https://edge.fridge.tma/api/health'), env);

      const throwingEnv = {
        ...env,
        DB: {
          prepare: () => {
            throw new Error('SECRET_SQLITE_INTERNAL_DETAIL');
          },
        } as any,
      };

      const res = await worker.fetch(new Request('https://edge.fridge.tma/api/fridges/my', {
        headers: { 'Authorization': `tma ${initDataA}` },
      }), throwingEnv);
      expect(res.status).toBe(500);
      const body = await res.json() as any;
      expect(body.code).toBe('INTERNAL_ERROR');
      expect(body.error).toBe('Internal Server Error');
      expect(JSON.stringify(body)).not.toContain('SECRET_SQLITE_INTERNAL_DETAIL');
    });
  });
});
