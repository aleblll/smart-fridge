export interface Env {
  DB?: D1Database;
  FRIDGE_KV?: KVNamespace;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  CRON_SECRET?: string;
  ENVIRONMENT?: string;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = any>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec(query: string): Promise<D1ExecResult>;
}

export interface D1PreparedStatement {
  bind(...values: any[]): D1PreparedStatement;
  first<T = any>(colName?: string): Promise<T | null>;
  all<T = any>(): Promise<D1Result<T>>;
  run<T = any>(): Promise<D1Response>;
}

export interface D1Result<T = any> {
  results: T[];
  success: boolean;
  meta?: any;
}

export interface D1Response {
  success: boolean;
  meta?: any;
}

export interface D1ExecResult {
  count: number;
  duration: number;
}

export interface ProductItem {
  id: string;
  fridge_id?: string;
  name: string;
  canonical_name?: string;
  category: string;
  barcode?: string | null;
  storage_type: 'fridge' | 'freezer' | 'pantry';
  quantity: number;
  unit: 'pcs' | 'kg' | 'g' | 'l' | 'pack' | string;
  is_discrete?: number;
  opened_at: string | null;
  expires_at: string;
  after_opening_hours?: number | null;
  notify_before_days: number;
  status: 'active' | 'consumed' | 'discarded';
  added_by: number;
  created_at?: string;
  updated_at: string;
  deleted_at?: string | null;
}

export interface FridgePresetItem {
  fridge_id: string;
  canonical_name: string;
  display_name: string;
  category?: string;
  barcode?: string | null;
  storage_type: 'fridge' | 'freezer' | 'pantry';
  unit: string;
  is_discrete: number;
  shelf_life_days: number;
  after_opening_hours?: number | null;
  usage_count: number;
  last_used_at: string;
}

export interface ShoppingItem {
  id: string;
  fridge_id: string;
  name: string;
  canonical_name?: string;
  storage_type: 'fridge' | 'freezer' | 'pantry';
  quantity: number;
  unit: string;
  shelf_life_days: number;
  is_checked: number;
  created_at: string;
}

export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
}

export interface VerifyAuthResult {
  user: TelegramUser | null;
  error?: 'MISSING_INIT_DATA' | 'AUTH_EXPIRED' | 'INVALID_SIGNATURE' | 'MALFORMED_DATA';
}

export interface ScheduledEvent {
  cron: string;
  scheduledTime: number;
  type: string;
  noRetry?: () => void;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<any>): void;
  passThroughOnException(): void;
}

export interface ExpiringProductRow {
  id: string;
  fridge_id: string;
  name: string;
  category: string;
  storage_type: string;
  quantity: number;
  unit: string;
  expires_at: string;
  notify_before_days: number;
  fridge_name: string;
  user_id: number;
  last_digest_date?: string | null;
}

export interface ExpiringProductItem {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  expires_at: string;
  fridge_name: string;
  daysDiff: number;
}

export interface UserDigest {
  userId: number;
  items: ExpiringProductItem[];
  fridgeNames: string[];
}

export interface NotificationStats {
  total: number;
  sent: number;
  blocked: number;
  failed: number;
  skipped: number;
}

export interface TelegramSendResult {
  success: boolean;
  messageId?: number;
  userId: number;
  blocked?: boolean;
  error?: string;
}

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS fridges (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fridge_members (
  fridge_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TEXT NOT NULL,
  PRIMARY KEY (fridge_id, user_id)
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  fridge_id TEXT NOT NULL,
  name TEXT NOT NULL,
  canonical_name TEXT NOT NULL COLLATE NOCASE DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Другое',
  barcode TEXT,
  storage_type TEXT NOT NULL CHECK (storage_type IN ('fridge', 'freezer', 'pantry')),
  quantity REAL NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  unit TEXT NOT NULL DEFAULT 'pcs',
  is_discrete INTEGER NOT NULL DEFAULT 1 CHECK (is_discrete IN (0, 1)),
  opened_at TEXT,
  expires_at TEXT NOT NULL,
  after_opening_hours INTEGER,
  notify_before_days INTEGER NOT NULL DEFAULT 2,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'consumed', 'discarded')),
  added_by INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY (fridge_id) REFERENCES fridges(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_products_fridge ON products(fridge_id);
CREATE INDEX IF NOT EXISTS idx_products_expires ON products(expires_at);
CREATE INDEX IF NOT EXISTS idx_products_active_lookup ON products (fridge_id, status, storage_type, expires_at ASC);

CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  fridge_id TEXT NOT NULL,
  created_by INTEGER NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 10,
  uses_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_notifications (
  user_id INTEGER PRIMARY KEY,
  last_digest_date TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fridge_presets (
  fridge_id TEXT NOT NULL,
  canonical_name TEXT NOT NULL COLLATE NOCASE,
  display_name TEXT NOT NULL,
  category TEXT,
  barcode TEXT,
  storage_type TEXT NOT NULL CHECK (storage_type IN ('fridge', 'freezer', 'pantry')),
  unit TEXT NOT NULL,
  is_discrete INTEGER NOT NULL DEFAULT 1,
  shelf_life_days INTEGER NOT NULL,
  after_opening_hours INTEGER,
  usage_count INTEGER NOT NULL DEFAULT 1,
  last_used_at TEXT NOT NULL,
  PRIMARY KEY (fridge_id, canonical_name, storage_type),
  FOREIGN KEY (fridge_id) REFERENCES fridges(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fridge_presets_top ON fridge_presets (fridge_id, usage_count DESC, last_used_at DESC);
CREATE INDEX IF NOT EXISTS idx_fridge_presets_barcode ON fridge_presets (fridge_id, barcode) WHERE barcode IS NOT NULL;

CREATE TABLE IF NOT EXISTS shopping_items (
  id TEXT PRIMARY KEY,
  fridge_id TEXT NOT NULL,
  name TEXT NOT NULL,
  canonical_name TEXT NOT NULL COLLATE NOCASE,
  storage_type TEXT NOT NULL DEFAULT 'fridge',
  quantity REAL NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit TEXT NOT NULL DEFAULT 'шт',
  shelf_life_days INTEGER NOT NULL DEFAULT 7,
  is_checked INTEGER NOT NULL DEFAULT 0 CHECK (is_checked IN (0, 1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (fridge_id) REFERENCES fridges(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_shopping_fridge ON shopping_items (fridge_id, is_checked, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_members_user ON fridge_members(user_id);
CREATE INDEX IF NOT EXISTS idx_user_notifications_date ON user_notifications(last_digest_date);
`;

// In-memory rate limiting store: key -> timestamps array
const rateLimitMap = new Map<string, number[]>();

export function resetRateLimits(): void {
  rateLimitMap.clear();
}

export function checkRateLimit(key: string, limit = 60, windowMs = 60000): boolean {
  const now = Date.now();
  const timestamps = (rateLimitMap.get(key) || []).filter(ts => now - ts < windowMs);
  if (timestamps.length >= limit) {
    rateLimitMap.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  rateLimitMap.set(key, timestamps);
  return true;
}

/**
 * Constant-time byte-by-byte comparison to prevent timing attacks
 */
export function timingSafeCompare(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const aLen = a.length;
  const bLen = b.length;
  let mismatch = aLen ^ bLen;
  const maxLen = Math.max(aLen, bLen);
  for (let i = 0; i < maxLen; i++) {
    const charA = i < aLen ? a.charCodeAt(i) : 0;
    const charB = i < bLen ? b.charCodeAt(i) : 0;
    mismatch |= charA ^ charB;
  }
  return mismatch === 0;
}

/**
 * DTO Sanitizer: Whitelist-фильтрация полей для защиты от Mass Assignment
 */
export function sanitizeProductItem(item: any, userId: number | string): ProductItem | null {
  if (!item || typeof item !== 'object') return null;

  const validStorageTypes: Array<'fridge' | 'freezer' | 'pantry'> = ['fridge', 'freezer', 'pantry'];
  const validUnits: string[] = ['pcs', 'kg', 'g', 'l', 'pack', 'шт', 'уп', 'мл', 'г', 'кг', 'л'];
  const validStatuses: Array<'active' | 'consumed' | 'discarded'> = ['active', 'consumed', 'discarded'];

  const storageType = validStorageTypes.includes(item.storage_type) ? item.storage_type : 'fridge';
  const unit = validUnits.includes(item.unit) ? item.unit : 'pcs';
  const status = validStatuses.includes(item.status) ? item.status : 'active';
  const quantity = typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity >= 0 && item.quantity <= 10000
    ? item.quantity
    : 1;

  // Регулярное выражение для формата даты YYYY-MM-DD
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  const expiresAt = typeof item.expires_at === 'string' && dateRegex.test(item.expires_at)
    ? item.expires_at
    : new Date().toISOString().slice(0, 10);

  const createdAt = typeof item.created_at === 'string' ? item.created_at : new Date().toISOString();
  const rawName = String(item.name || '').trim().slice(0, 128);
  const canonicalName = typeof item.canonical_name === 'string' && item.canonical_name.trim()
    ? item.canonical_name.trim().toLowerCase().slice(0, 128)
    : rawName.toLowerCase();

  return {
    id: String(item.id || `prod-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`),
    name: rawName,
    canonical_name: canonicalName,
    category: String(item.category || 'Другое').slice(0, 64),
    barcode: item.barcode ? String(item.barcode).trim().slice(0, 32) : null,
    storage_type: storageType,
    quantity: Number(quantity),
    unit: unit,
    is_discrete: item.is_discrete === 0 ? 0 : 1,
    opened_at: item.opened_at ? String(item.opened_at).slice(0, 30) : null,
    expires_at: expiresAt,
    after_opening_hours: typeof item.after_opening_hours === 'number' && item.after_opening_hours > 0
      ? Math.round(item.after_opening_hours)
      : null,
    notify_before_days: typeof item.notify_before_days === 'number' && item.notify_before_days >= 0 && item.notify_before_days <= 14
      ? item.notify_before_days
      : 2,
    status: status,
    added_by: Number(userId) || 0,
    created_at: createdAt,
    updated_at: new Date().toISOString()
  };
}

export async function upsertFridgePreset(db: D1Database, fridgeId: string, item: ProductItem): Promise<void> {
  try {
    const now = new Date().toISOString();
    const [y, m, d] = item.expires_at.split('-').map(Number);
    const expUtc = Date.UTC(y, m - 1, d);
    const today = new Date();
    const todayUtc = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    const shelfLifeDays = Math.max(1, Math.round((expUtc - todayUtc) / 86400000));
    const canonical = item.canonical_name || item.name.toLowerCase().trim();

    await db.prepare(`
      INSERT INTO fridge_presets (
        fridge_id, canonical_name, display_name, category, barcode,
        storage_type, unit, is_discrete, shelf_life_days, after_opening_hours,
        usage_count, last_used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(fridge_id, canonical_name, storage_type) DO UPDATE SET
        usage_count = fridge_presets.usage_count + 1,
        last_used_at = excluded.last_used_at,
        display_name = excluded.display_name,
        barcode = COALESCE(excluded.barcode, fridge_presets.barcode),
        shelf_life_days = excluded.shelf_life_days,
        after_opening_hours = COALESCE(excluded.after_opening_hours, fridge_presets.after_opening_hours)
    `).bind(
      fridgeId, canonical, item.name, item.category, item.barcode || null,
      item.storage_type, item.unit, item.is_discrete ?? 1, shelfLifeDays, item.after_opening_hours || null,
      now
    ).run();
  } catch (err) {
    console.warn('[Worker Presets] Upsert preset error:', err);
  }
}

/**
 * Верификация Telegram initData на Edge через Web Crypto API (HMAC-SHA256)
 * с проверкой auth_date (макс 3600 сек) и timing-safe сравнением хэша.
 */
export async function verifyTelegramAuth(initDataRaw: string, botToken: string, maxAgeSec = 3600): Promise<VerifyAuthResult> {
  const cleanToken = (botToken || '').trim();
  if (!initDataRaw || !cleanToken) return { user: null, error: 'MISSING_INIT_DATA' };

  try {
    let cleanRaw = initDataRaw.trim();
    if (cleanRaw.startsWith('tma ')) {
      cleanRaw = cleanRaw.slice(4).trim();
    }
    if (cleanRaw.startsWith('#')) {
      cleanRaw = cleanRaw.slice(1).trim();
    }
    if (!cleanRaw.includes('hash=') && (cleanRaw.includes('%3D') || cleanRaw.includes('%26'))) {
      try {
        cleanRaw = decodeURIComponent(cleanRaw);
      } catch {}
    }
    // Handle %25 from encodeURI
    if (cleanRaw.includes('%25')) {
      try {
        cleanRaw = decodeURIComponent(cleanRaw);
      } catch {}
    }

    let urlParams = new URLSearchParams(cleanRaw);
    let hash = urlParams.get('hash');
    if (!hash && cleanRaw.includes('%3D')) {
      try {
        cleanRaw = decodeURIComponent(cleanRaw);
        urlParams = new URLSearchParams(cleanRaw);
        hash = urlParams.get('hash');
      } catch {}
    }
    if (!hash) return { user: null, error: 'INVALID_SIGNATURE' };

    // Prepare Web Crypto HMAC keys
    const encoder = new TextEncoder();
    const secretKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode('WebAppData'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const secretKeySignature = await crypto.subtle.sign('HMAC', secretKey, encoder.encode(cleanToken));

    const hmacKey = await crypto.subtle.importKey(
      'raw',
      secretKeySignature,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );

    const computeHexHash = async (checkString: string) => {
      const sig = await crypto.subtle.sign('HMAC', hmacKey, encoder.encode(checkString));
      return Array.from(new Uint8Array(sig))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
    };

    // Candidate 1: Standard Telegram WebApp with decoded JSON parameters
    const params1: string[] = [];
    for (const [key, value] of urlParams.entries()) {
      if (key !== 'hash' && key !== 'signature') {
        let val = value;
        if (val.includes('%7B') || val.includes('%22') || val.includes('%3A')) {
          try {
            val = decodeURIComponent(val);
          } catch {}
        }
        params1.push(`${key}=${val}`);
      }
    }
    params1.sort();
    const checkString1 = params1.join('\n');
    const hash1 = await computeHexHash(checkString1);

    let isValid = timingSafeCompare(hash1.toLowerCase(), hash.toLowerCase());

    // Candidate 2: Raw urlParams values without secondary decode
    let hash2 = '';
    if (!isValid) {
      const params2: string[] = [];
      for (const [key, value] of urlParams.entries()) {
        if (key !== 'hash' && key !== 'signature') {
          params2.push(`${key}=${value}`);
        }
      }
      params2.sort();
      const checkString2 = params2.join('\n');
      hash2 = await computeHexHash(checkString2);
      isValid = timingSafeCompare(hash2.toLowerCase(), hash.toLowerCase());
    }

    // Candidate 3: With signature included
    if (!isValid && urlParams.has('signature')) {
      const params3: string[] = [];
      for (const [key, value] of urlParams.entries()) {
        if (key !== 'hash') {
          let val = value;
          if (val.includes('%7B') || val.includes('%22')) {
            try {
              val = decodeURIComponent(val);
            } catch {}
          }
          params3.push(`${key}=${val}`);
        }
      }
      params3.sort();
      const checkString3 = params3.join('\n');
      const hash3 = await computeHexHash(checkString3);
      isValid = timingSafeCompare(hash3.toLowerCase(), hash.toLowerCase());
    }

    if (!isValid) {
      console.warn('[Worker Auth] 401 INVALID_SIGNATURE', {
        tokenLen: cleanToken.length,
        receivedHash: hash.slice(0, 8),
        computedHash1: hash1.slice(0, 8),
        computedHash2: hash2 ? hash2.slice(0, 8) : undefined,
        paramKeys: params1.map(p => p.split('=')[0])
      });
      return { user: null, error: 'INVALID_SIGNATURE' };
    }

    // Проверка возраста подписи auth_date
    const authDateStr = urlParams.get('auth_date');
    if (!authDateStr) {
      return { user: null, error: 'INVALID_SIGNATURE' };
    }
    const authDate = parseInt(authDateStr, 10);
    const now = Math.floor(Date.now() / 1000);
    if (isNaN(authDate) || (now - authDate > maxAgeSec) || (authDate > now + 3600)) {
      return { user: null, error: 'AUTH_EXPIRED' };
    }

    // Извлекаем объект user
    const userJson = urlParams.get('user');
    if (!userJson) return { user: null, error: 'MALFORMED_DATA' };
    const user = JSON.parse(userJson) as TelegramUser;
    if (!user || typeof user.id !== 'number') return { user: null, error: 'MALFORMED_DATA' };

    return { user, error: undefined };
  } catch (err) {
    console.warn('[Worker Auth] Verification exception:', err);
    return { user: null, error: 'INVALID_SIGNATURE' };
  }
}

/**
 * Обертка обратной совместимости для существующих тестов и вызовов
 */
export async function verifyTelegramInitData(initDataRaw: string, botToken: string): Promise<TelegramUser | null> {
  const result = await verifyTelegramAuth(initDataRaw, botToken);
  return result.user;
}

// In-Memory SQLite wrapper for D1 API
class SqliteD1PreparedStatement implements D1PreparedStatement {
  private db: any;
  private query: string;
  private params: any[];

  constructor(db: any, query: string, params: any[] = []) {
    this.db = db;
    this.query = query;
    this.params = params;
  }

  bind(...values: any[]): D1PreparedStatement {
    return new SqliteD1PreparedStatement(this.db, this.query, values);
  }

  async first<T = any>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.query);
    const row = stmt.get(...this.params) as any;
    if (!row) return null;
    if (colName) return (row[colName] ?? null) as T;
    return row as T;
  }

  async all<T = any>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.query);
    const rows = stmt.all(...this.params) as T[];
    return {
      results: rows || [],
      success: true,
      meta: { changes: 0 }
    };
  }

  async run<T = any>(): Promise<D1Response> {
    const stmt = this.db.prepare(this.query);
    const res = stmt.run(...this.params);
    return {
      success: true,
      meta: { changes: res.changes, last_row_id: Number(res.lastInsertRowid) }
    };
  }
}

class SqliteD1Database implements D1Database {
  private db: any;

  constructor(db: any) {
    this.db = db;
  }

  prepare(query: string): D1PreparedStatement {
    return new SqliteD1PreparedStatement(this.db, query);
  }

  async batch<T = any>(statements: D1PreparedStatement[]): Promise<any[]> {
    const res: any[] = [];
    for (const s of statements) {
      const q = ((s as any).query || '').trim().toUpperCase();
      if (q.startsWith('INSERT') || q.startsWith('UPDATE') || q.startsWith('DELETE')) {
        res.push(await s.run());
      } else {
        res.push(await s.all<T>());
      }
    }
    return res;
  }

  async exec(query: string): Promise<D1ExecResult> {
    this.db.exec(query);
    return { count: 1, duration: 0 };
  }
}

export function createInMemoryD1(): D1Database {
  let sqliteDb: any = null;
  try {
    const proc = (globalThis as any).process;
    const mod = proc && typeof proc.getBuiltinModule === 'function'
      ? proc.getBuiltinModule('node:sqlite')
      : null;
    if (mod && mod.DatabaseSync) {
      sqliteDb = new mod.DatabaseSync(':memory:');
    }
  } catch {}

  if (sqliteDb) {
    sqliteDb.exec(SCHEMA_SQL);
    return new SqliteD1Database(sqliteDb);
  }

  throw new Error('No D1 Database binding provided and node:sqlite is unavailable.');
}

let _inMemoryDb: D1Database | null = null;

export function getInMemoryD1(): D1Database {
  if (!_inMemoryDb) {
    _inMemoryDb = createInMemoryD1();
  }
  return _inMemoryDb;
}

export function resetInMemoryD1(): void {
  _inMemoryDb = createInMemoryD1();
}

export function getDb(env: Env): D1Database {
  if (env.DB) return env.DB;
  return getInMemoryD1();
}

let schemaEnsured = false;
export async function ensureD1Schema(db: D1Database): Promise<void> {
  if (schemaEnsured) return;
  try {
    const colInfo = await db.prepare('PRAGMA table_info(products)').all<any>();
    const existingCols = new Set((colInfo.results || []).map((c: any) => c.name));

    if (!existingCols.has('canonical_name')) {
      try {
        await db.exec("ALTER TABLE products ADD COLUMN canonical_name TEXT NOT NULL COLLATE NOCASE DEFAULT '';");
        await db.exec("UPDATE products SET canonical_name = LOWER(name) WHERE canonical_name = '';");
      } catch (e) {
        console.warn('[D1 Migration] canonical_name alter error:', e);
      }
    }
    if (!existingCols.has('barcode')) {
      try {
        await db.exec("ALTER TABLE products ADD COLUMN barcode TEXT;");
      } catch (e) {
        console.warn('[D1 Migration] barcode alter error:', e);
      }
    }
    if (!existingCols.has('is_discrete')) {
      try {
        await db.exec("ALTER TABLE products ADD COLUMN is_discrete INTEGER NOT NULL DEFAULT 1;");
      } catch (e) {
        console.warn('[D1 Migration] is_discrete alter error:', e);
      }
    }
    if (!existingCols.has('after_opening_hours')) {
      try {
        await db.exec("ALTER TABLE products ADD COLUMN after_opening_hours INTEGER;");
      } catch (e) {
        console.warn('[D1 Migration] after_opening_hours alter error:', e);
      }
    }

    schemaEnsured = true;
    console.log('[Worker D1] Schema columns validated and migrated successfully.');
  } catch (err) {
    console.error('[Worker D1] ensureD1Schema error:', err);
  }
}

// CORS Whitelist
const ALLOWED_ORIGINS = new Set([
  'https://aleblll.github.io',
  'https://web.telegram.org',
  'https://webk.telegram.org',
  'https://webz.telegram.org',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://localhost:3000'
]);

export function getCorsHeaders(request?: Request): Record<string, string> {
  const origin = request?.headers?.get('Origin') || '';
  let allowedOrigin = 'https://aleblll.github.io';
  if (ALLOWED_ORIGINS.has(origin)) {
    allowedOrigin = origin;
  } else if (!origin || origin === 'null') {
    allowedOrigin = '*';
  }
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Telegram-Init-Data, X-Cron-Secret',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function jsonResponse(data: any, status = 200, cors: Record<string, string> = {}, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...cors,
      ...extraHeaders,
    },
  });
}

// ==========================================
// Morning Notification Digest Functions (TASK-005 & Phase 4)
// ==========================================

export function escapeHtml(str: any): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function getDaysUntilExpiry(expiresAtStr: string, referenceDate: Date = new Date()): number {
  const [year, month, day] = expiresAtStr.split('-').map(Number);
  const expiryDate = new Date(Date.UTC(year, month - 1, day));

  const refUTC = new Date(Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  ));

  const diffMs = expiryDate.getTime() - refUTC.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export function formatMoreProducts(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod100 >= 11 && mod100 <= 19) {
    return `и еще ${count} продуктов`;
  }
  if (mod10 === 1) {
    return `и еще ${count} продукт`;
  }
  if (mod10 >= 2 && mod10 <= 4) {
    return `и еще ${count} продукта`;
  }
  return `и еще ${count} продуктов`;
}

export function formatUnitRu(unit: string): string {
  if (!unit) return '';
  switch (unit.toLowerCase()) {
    case 'pcs': return 'шт';
    case 'kg': return 'кг';
    case 'g': return 'г';
    case 'l': return 'л';
    case 'ml': return 'мл';
    case 'pack': return 'уп';
    default: return unit;
  }
}

export function formatDigestHtml(
  userDigest: UserDigest,
  appUrl = 'https://aleblll.github.io/smart-fridge/'
): { html: string; replyMarkup: any } {
  const lines: string[] = ['<b>🌿 Свежесть: вечерний дайджест (18:30)</b>', ''];

  // Sort items by urgency (daysDiff ASC)
  const sortedItems = [...userDigest.items].sort((a, b) => a.daysDiff - b.daysDiff);
  const totalCount = sortedItems.length;
  const displayedItems = sortedItems.slice(0, 10);
  const remainingCount = totalCount - displayedItems.length;

  const expiredOrToday = displayedItems.filter(item => item.daysDiff <= 0);
  const tomorrow = displayedItems.filter(item => item.daysDiff === 1);
  const soon = displayedItems.filter(item => item.daysDiff > 1);

  if (expiredOrToday.length > 0) {
    lines.push('🔴 <b>Истекает сегодня / просрочено:</b>');
    for (const item of expiredOrToday) {
      const isExpired = item.daysDiff < 0;
      const statusSuffix = isExpired ? ` (просрочено на ${Math.abs(item.daysDiff)} дн.)` : ' (сегодня)';
      lines.push(`• <b>${escapeHtml(item.name)}</b> — ${item.quantity} ${escapeHtml(formatUnitRu(item.unit))}${statusSuffix}`);
    }
    lines.push('');
  }

  if (tomorrow.length > 0) {
    lines.push('🟡 <b>Истекает завтра:</b>');
    for (const item of tomorrow) {
      lines.push(`• <b>${escapeHtml(item.name)}</b> — ${item.quantity} ${escapeHtml(formatUnitRu(item.unit))}`);
    }
    lines.push('');
  }

  if (soon.length > 0) {
    lines.push('🟠 <b>Истекает в ближайшие дни:</b>');
    for (const item of soon) {
      lines.push(`• ${escapeHtml(item.name)} (${item.quantity} ${escapeHtml(formatUnitRu(item.unit))}) — до ${item.expires_at}`);
    }
    lines.push('');
  }

  if (remainingCount > 0) {
    lines.push(`<i>...${formatMoreProducts(remainingCount)}</i>`);
    lines.push('');
  }

  lines.push('<i>💡 Проверьте запасы и используйте продукты вовремя!</i>');

  const replyMarkup = {
    inline_keyboard: [
      [
        {
          text: 'Открыть Холодильник 🌿',
          web_app: { url: appUrl }
        }
      ]
    ]
  };

  return {
    html: lines.join('\n'),
    replyMarkup
  };
}

export class RateLimiter {
  private minIntervalMs: number;
  public lastRequestTime: number;

  constructor(maxPerSecond = 25) {
    this.minIntervalMs = Math.ceil(1000 / maxPerSecond);
    this.lastRequestTime = 0;
  }

  async throttle(sleepFn: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<void> {
    const now = Date.now();
    const elapsed = now - this.lastRequestTime;
    if (elapsed < this.minIntervalMs) {
      const waitMs = this.minIntervalMs - elapsed;
      await sleepFn(waitMs);
    }
    this.lastRequestTime = Date.now();
  }
}

export async function sendTelegramMessage({
  botToken,
  chatId,
  html,
  replyMarkup,
  fetchFn = fetch,
  sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  maxRetries = 3
}: {
  botToken: string;
  chatId: number;
  html: string;
  replyMarkup?: any;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  maxRetries?: number;
}): Promise<TelegramSendResult> {
  const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
  const body = {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    reply_markup: replyMarkup
  };

  let attempt = 0;

  while (attempt <= maxRetries) {
    attempt++;
    try {
      const response = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      // Handle 429 Too Many Requests
      if (response.status === 429) {
        const errorData = await response.json().catch(() => ({})) as any;
        const retryAfterSec = errorData?.parameters?.retry_after || Math.pow(2, attempt);
        console.warn(`[Telegram API] 429 Rate Limit for chat ${chatId}. Retrying after ${retryAfterSec}s...`);
        await sleepFn((retryAfterSec * 1000) + 100);
        continue;
      }

      // Handle 403 Forbidden (Bot blocked or deactivated) or 400 (chat not found)
      if (response.status === 403 || response.status === 400) {
        const errorData = await response.json().catch(() => ({})) as any;
        const description = errorData?.description || '';
        if (
          response.status === 403 ||
          description.includes('bot was blocked by the user') ||
          description.includes('user is deactivated') ||
          description.includes('chat not found')
        ) {
          console.warn(`[Telegram API] User ${chatId} blocked the bot or chat unavailable: ${description || 'Forbidden'}`);
          return { success: false, blocked: true, userId: chatId, error: description || 'Forbidden' };
        }
      }

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(`Telegram API HTTP ${response.status}: ${errText}`);
      }

      const data = await response.json() as any;
      return { success: true, messageId: data?.result?.message_id, userId: chatId };
    } catch (err: any) {
      if (attempt > maxRetries) {
        console.error(`[Telegram API] Failed to send to chat ${chatId} after ${maxRetries} attempts:`, err.message);
        return { success: false, error: err.message, userId: chatId };
      }
      await sleepFn(500 * attempt);
    }
  }

  return { success: false, error: 'Max retries exceeded', userId: chatId };
}

export async function runDailyDigestNotifications(
  env: Env,
  options?: {
    referenceDate?: Date | string;
    fetchFn?: typeof fetch;
    sleepFn?: (ms: number) => Promise<void>;
    appUrl?: string;
  }
): Promise<NotificationStats> {
  const botToken = env.TELEGRAM_BOT_TOKEN;
  if (!botToken) {
    console.warn('⚠️ [Worker Cron] TELEGRAM_BOT_TOKEN is not configured. Skipping notifications.');
    return { total: 0, sent: 0, blocked: 0, failed: 0, skipped: 0 };
  }

  const db = getDb(env);
  const fetchFn = options?.fetchFn || fetch;
  const sleepFn = options?.sleepFn || ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
  const appUrl = options?.appUrl || 'https://aleblll.github.io/smart-fridge/';

  const refDate = options?.referenceDate
    ? (options.referenceDate instanceof Date ? options.referenceDate : new Date(options.referenceDate))
    : new Date();
  const todayStr = refDate.toISOString().slice(0, 10);

  // Ensure user_notifications table exists
  try {
    await db.prepare(`
      CREATE TABLE IF NOT EXISTS user_notifications (
        user_id INTEGER PRIMARY KEY,
        last_digest_date TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `).run();
  } catch {}

  // Auto-cleanup stale archive & deleted records to protect D1 storage/reads
  try {
    await db.prepare(
      "DELETE FROM products WHERE deleted_at IS NOT NULL OR (status IN ('consumed', 'discarded') AND updated_at < datetime('now', '-30 days'))"
    ).run();
  } catch (cleanErr) {
    console.warn('[Worker Cron] Archive cleanup warning:', cleanErr);
  }

  // D1 query: select active products expiring on or before now + notify_before_days
  // Joined with fridges and fridge_members to get recipient user_id and last_digest_date
  let query: string;
  let params: any[];

  if (options?.referenceDate) {
    query = `
      SELECT
        p.id,
        p.fridge_id,
        p.name,
        p.category,
        p.storage_type,
        p.quantity,
        p.unit,
        p.expires_at,
        p.notify_before_days,
        f.name AS fridge_name,
        m.user_id,
        un.last_digest_date
      FROM products p
      JOIN fridges f ON p.fridge_id = f.id
      JOIN fridge_members m ON f.id = m.fridge_id
      LEFT JOIN user_notifications un ON m.user_id = un.user_id
      WHERE p.status = 'active'
        AND p.deleted_at IS NULL
        AND p.expires_at <= date(?, '+' || p.notify_before_days || ' days')
      ORDER BY m.user_id ASC, p.expires_at ASC, p.name ASC
    `;
    params = [todayStr];
  } else {
    query = `
      SELECT
        p.id,
        p.fridge_id,
        p.name,
        p.category,
        p.storage_type,
        p.quantity,
        p.unit,
        p.expires_at,
        p.notify_before_days,
        f.name AS fridge_name,
        m.user_id,
        un.last_digest_date
      FROM products p
      JOIN fridges f ON p.fridge_id = f.id
      JOIN fridge_members m ON f.id = m.fridge_id
      LEFT JOIN user_notifications un ON m.user_id = un.user_id
      WHERE p.status = 'active'
        AND p.deleted_at IS NULL
        AND p.expires_at <= date('now', '+' || p.notify_before_days || ' days')
      ORDER BY m.user_id ASC, p.expires_at ASC, p.name ASC
    `;
    params = [];
  }

  const stmt = params.length > 0 ? db.prepare(query).bind(...params) : db.prepare(query);
  const rowsRes = await stmt.all<ExpiringProductRow>();
  const rows = rowsRes.results || [];

  // Group by user_id with idempotency check
  const userDigestsMap = new Map<number, { items: ExpiringProductItem[]; fridgeNames: Set<string> }>();
  let skippedCount = 0;
  const skippedUsers = new Set<number>();

  for (const row of rows) {
    const userId = Number(row.user_id);
    if (!userId) continue;

    // Idempotency: check if user already received digest today
    if (row.last_digest_date === todayStr) {
      if (!skippedUsers.has(userId)) {
        skippedUsers.add(userId);
        skippedCount++;
      }
      continue;
    }

    const daysDiff = getDaysUntilExpiry(row.expires_at, refDate);
    const notifyBefore = typeof row.notify_before_days === 'number' ? row.notify_before_days : 2;

    // Filter to ensure it falls within notify window or already expired
    if (daysDiff <= notifyBefore) {
      if (!userDigestsMap.has(userId)) {
        userDigestsMap.set(userId, {
          items: [],
          fridgeNames: new Set()
        });
      }

      const userGroup = userDigestsMap.get(userId)!;
      userGroup.fridgeNames.add(row.fridge_name || 'Мой холодильник');
      userGroup.items.push({
        id: row.id,
        name: row.name || 'Без названия',
        quantity: row.quantity ?? 1,
        unit: row.unit || 'pcs',
        expires_at: row.expires_at,
        fridge_name: row.fridge_name,
        daysDiff
      });
    }
  }

  // Anti-spam: filter out users with 0 expiring items
  const userDigests: UserDigest[] = [];
  for (const [userId, group] of userDigestsMap.entries()) {
    if (group.items.length > 0) {
      userDigests.push({
        userId,
        items: group.items,
        fridgeNames: Array.from(group.fridgeNames)
      });
    }
  }

  if (userDigests.length === 0) {
    console.log('✨ [Worker Cron] No users require notification today.');
    return { total: 0, sent: 0, blocked: 0, failed: 0, skipped: skippedCount };
  }

  const rateLimiter = new RateLimiter(25);
  let sentCount = 0;
  let blockedCount = 0;
  let failedCount = 0;

  for (const digest of userDigests) {
    await rateLimiter.throttle(sleepFn);

    const { html, replyMarkup } = formatDigestHtml(digest, appUrl);
    const result = await sendTelegramMessage({
      botToken,
      chatId: digest.userId,
      html,
      replyMarkup,
      fetchFn,
      sleepFn
    });

    const nowIso = new Date().toISOString();

    if (result.success) {
      sentCount++;
      // Record idempotency to prevent duplicate sends on same day
      await db.prepare(`
        INSERT INTO user_notifications (user_id, last_digest_date, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET last_digest_date = excluded.last_digest_date, updated_at = excluded.updated_at
      `).bind(digest.userId, todayStr, nowIso).run();
    } else if (result.blocked) {
      blockedCount++;
      // Mark as processed today so we don't repeatedly hit Telegram for blocked users
      await db.prepare(`
        INSERT INTO user_notifications (user_id, last_digest_date, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET last_digest_date = excluded.last_digest_date, updated_at = excluded.updated_at
      `).bind(digest.userId, todayStr, nowIso).run();
    } else {
      failedCount++;
    }
  }

  console.log(`📊 [Worker Cron] Notification sequence completed: sent=${sentCount}, blocked=${blockedCount}, failed=${failedCount}, skipped=${skippedCount}`);

  return {
    total: userDigests.length,
    sent: sentCount,
    blocked: blockedCount,
    failed: failedCount,
    skipped: skippedCount
  };
}

async function parseJsonBody(
  request: Request,
  allowEmpty = false
): Promise<{ ok: true; data: any } | { ok: false }> {
  try {
    const raw = await request.text();
    if (!raw.trim()) {
      return allowEmpty ? { ok: true, data: {} } : { ok: false };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false };
  }
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const corsHeaders = getCorsHeaders(request);

    try {
      const clientIP = request.headers.get('CF-Connecting-IP') || '127.0.0.1';

    // Normalize pathname to support routes both with and without /api prefix
    let normalizedPath = url.pathname;
    if (!normalizedPath.startsWith('/api')) {
      normalizedPath = `/api${normalizedPath.startsWith('/') ? '' : '/'}${normalizedPath}`;
    }

    // Handle OPTIONS Preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: corsHeaders,
      });
    }

    // Rate Limiting (60 requests/min per IP)
    if (!checkRateLimit(clientIP, 60, 60000)) {
      return jsonResponse({ error: 'Too Many Requests', code: 'RATE_LIMIT_EXCEEDED' }, 429, corsHeaders);
    }

    const db = getDb(env);
    await ensureD1Schema(db);
    const botToken = (env.TELEGRAM_BOT_TOKEN || (env as any).BOT_TOKEN || '').trim();

    // ==========================================
    // Health Check & Automatic Webhook Setup
    // ==========================================
    if (normalizedPath === '/api/health' || normalizedPath === '/health') {
      return jsonResponse({
        ok: true,
        status: 'healthy',
        version: '1.2.1'
      }, 200, corsHeaders);
    }

    if (normalizedPath === '/api/webhook/setup' || normalizedPath === '/webhook/setup') {
      const cronSecret = env.CRON_SECRET;
      const provided = request.headers.get('X-Cron-Secret') ||
        (request.headers.get('Authorization')?.startsWith('Bearer ') ? request.headers.get('Authorization')?.slice(7) : null);
      if (!cronSecret || !provided || !timingSafeCompare(provided, cronSecret)) {
        return jsonResponse({ error: 'Unauthorized: missing or invalid cron secret', code: 'UNAUTHORIZED' }, 401, corsHeaders);
      }
      if (!botToken) {
        return jsonResponse({ error: 'Bot token missing on server' }, 500, corsHeaders);
      }
      const webhookUrl = `https://${url.host}/api/telegram-webhook`;
      const secretTokenParam = env.TELEGRAM_WEBHOOK_SECRET ? `&secret_token=${encodeURIComponent(env.TELEGRAM_WEBHOOK_SECRET)}` : '';
      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook?url=${encodeURIComponent(webhookUrl)}${secretTokenParam}`);
        const tgData = await tgRes.json();
        return jsonResponse({
          success: true,
          webhookUrl,
          telegramResponse: tgData
        }, 200, corsHeaders);
      } catch (err: any) {
        console.error('[Worker Webhook Setup] error:', err);
        return jsonResponse({ error: 'Failed to configure Telegram webhook', code: 'UPSTREAM_ERROR', webhookUrl }, 502, corsHeaders);
      }
    }

    // ==========================================
    // 1. Route: GET/POST /api/cron/notify (Closed by default)
    // ==========================================
    if (normalizedPath === '/api/cron/notify') {
      const cronSecret = env.CRON_SECRET;
      const providedSecret = request.headers.get('X-Cron-Secret') ||
        (request.headers.get('Authorization')?.startsWith('Bearer ') ? request.headers.get('Authorization')?.slice(7) : null);

      if (!cronSecret || !providedSecret || !timingSafeCompare(providedSecret, cronSecret)) {
        return jsonResponse({ error: 'Unauthorized: invalid or missing cron secret', code: 'UNAUTHORIZED' }, 401, corsHeaders);
      }

      const fridgesRes = await db.prepare('SELECT id, name, created_at, updated_at FROM fridges').all<any>();
      const fridgesList = fridgesRes.results || [];
      const fridgesPayload: any[] = [];

      for (const fridge of fridgesList) {
        const membersRes = await db.prepare('SELECT user_id, role FROM fridge_members WHERE fridge_id = ?').bind(fridge.id).all<any>();
        const members = membersRes.results || [];
        const membersMap: Record<string, string> = {};
        let ownerId = 0;
        for (const m of members) {
          membersMap[m.user_id] = m.role;
          if (m.role === 'owner') ownerId = m.user_id;
        }

        const productsRes = await db.prepare(
          "SELECT id, fridge_id, name, category, storage_type, quantity, unit, opened_at, expires_at, notify_before_days, status, added_by, created_at, updated_at FROM products WHERE fridge_id = ? AND deleted_at IS NULL AND status = 'active'"
        ).bind(fridge.id).all<any>();
        const products = productsRes.results || [];

        const productsMap: Record<string, any> = {};
        for (const p of products) {
          productsMap[p.id] = p;
        }

        fridgesPayload.push({
          id: fridge.id,
          name: fridge.name,
          owner_id: ownerId,
          members: membersMap,
          products: products,
          productsMap: productsMap
        });
      }

      return jsonResponse({
        success: true,
        count: fridgesPayload.length,
        fridges: fridgesPayload,
        server_time: new Date().toISOString()
      }, 200, corsHeaders);
    }

    // ==========================================
    // Telegram Bot Webhook (handles /start & chat messages)
    // ==========================================
    if (request.method === 'POST' && (normalizedPath === '/api/telegram-webhook' || normalizedPath === '/telegram-webhook')) {
      const expectedSecret = env.TELEGRAM_WEBHOOK_SECRET;
      const receivedSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
      if (!expectedSecret || !receivedSecret || !timingSafeCompare(receivedSecret, expectedSecret)) {
        return jsonResponse({ error: 'Forbidden: invalid or missing webhook secret', code: 'INVALID_WEBHOOK_SECRET' }, 403, corsHeaders);
      }

      try {
        const update = await request.json() as any;
        const message = update?.message;
        if (message && message.chat && message.chat.id) {
          const chatId = message.chat.id;
          const fromUser = message.from;
          const token = (env.TELEGRAM_BOT_TOKEN || (env as any).BOT_TOKEN || '').trim();

          const text = (message.text || '').trim();
          let inviteCode: string | null = null;
          // Matches: "/start fridge_code", "/start code", "/start join_code"
          const startMatch = text.match(/^\/start(?:@\w+)?(?:\s+(?:fridge_|join_)?([a-zA-Z0-9_-]+))?$/i);
          if (startMatch && startMatch[1]) {
            inviteCode = startMatch[1];
          }

          let joinedFridgeName: string | null = null;
          let targetFridgeId: string | null = null;

          if (inviteCode && fromUser?.id && db) {
            try {
              const invite = await db.prepare('SELECT * FROM invites WHERE code = ?').bind(inviteCode).first<any>();
              if (invite) {
                const isExpired = new Date(invite.expires_at).getTime() < Date.now();
                const isLimitReached = invite.uses_count >= invite.max_uses;
                if (!isExpired && !isLimitReached) {
                  targetFridgeId = invite.fridge_id;

                  // Add user to fridge_members atomically
                  const now = new Date().toISOString();
                  const insertRes = await db.prepare('INSERT OR IGNORE INTO fridge_members (fridge_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').bind(
                    invite.fridge_id,
                    fromUser.id,
                    'member',
                    now
                  ).run();

                  // Increment uses_count ONLY if newly joined
                  if ((insertRes.meta?.changes ?? 0) > 0) {
                    await db.prepare('UPDATE invites SET uses_count = uses_count + 1 WHERE code = ? AND uses_count < max_uses AND expires_at > ?').bind(inviteCode, now).run();
                  }

                  // Fetch fridge name
                  const fRes = await db.prepare('SELECT name FROM fridges WHERE id = ?').bind(invite.fridge_id).first<any>();
                  joinedFridgeName = fRes?.name || 'Семейный холодильник';
                }
              }
            } catch (invErr) {
              console.warn('[Webhook] Invite claiming error:', invErr);
            }
          }

          // If user interacted and was NOT joining another fridge, pre-create default fridge in D1 if not existing
          if (!targetFridgeId && fromUser?.id && db) {
            try {
              const existingMember = await db.prepare(
                'SELECT fridge_id FROM fridge_members WHERE user_id = ?'
              ).bind(fromUser.id).first<any>();
              if (!existingMember) {
                const newFridgeId = `default-${fromUser.id}`;
                const now = new Date().toISOString();
                await db.batch([
                  db.prepare('INSERT OR IGNORE INTO fridges (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').bind(
                    newFridgeId,
                    'Мой холодильник',
                    now,
                    now
                  ),
                  db.prepare('INSERT OR IGNORE INTO fridge_members (fridge_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').bind(
                    newFridgeId,
                    fromUser.id,
                    'owner',
                    now
                  ),
                ]);
              }
            } catch (dbErr) {
              console.warn('[Webhook] DB pre-init error:', dbErr);
            }
          }

          if (token) {
            let welcomeText = '';
            let appUrl = 'https://aleblll.github.io/smart-fridge/?v=1.2.1';
            let buttonText = '🌿 Открыть Холодильник';

            if (joinedFridgeName && targetFridgeId) {
              welcomeText = `🎉 <b>Вас успешно подключили к холодильнику «${escapeHtml(joinedFridgeName)}»!</b>\n\nТеперь вы и ваша семья можете вместе вести учет продуктов, следить за сроками годности и общим списком покупок 🌿\n\nНажмите кнопку ниже, чтобы открыть общий холодильник:`;
              appUrl = `https://aleblll.github.io/smart-fridge/?v=1.2.1&fridge_id=${encodeURIComponent(targetFridgeId)}#tgWebAppStartParam=fridge_${inviteCode}`;
              buttonText = `🌿 Открыть «${joinedFridgeName}»`;
            } else if (inviteCode) {
              welcomeText = `⚠️ <b>Приглашение недействительно</b> или срок его действия истек.\n\nВы можете открыть свой личный холодильник кнопкой ниже:`;
            } else {
              welcomeText = 'Привет! Я «Свежесть» — умный контроль продуктов и срока годности 🌿\n\nНажми кнопку ниже, чтобы открыть холодильник и синхронизировать продукты:';
            }

            await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: chatId,
                text: welcomeText,
                parse_mode: 'HTML',
                reply_markup: {
                  inline_keyboard: [
                    [
                      {
                        text: buttonText,
                        web_app: { url: appUrl }
                      }
                    ]
                  ]
                }
              })
            });
          }
        }
      } catch (e) {
        console.error('Webhook error:', e);
      }
      return jsonResponse({ ok: true }, 200, corsHeaders);
    }

    // ==========================================
    // 2. Route: POST /api/auth/validate
    // ==========================================
    if (request.method === 'POST' && normalizedPath === '/api/auth/validate') {
      let initDataRaw = request.headers.get('X-Telegram-Init-Data') ||
        (request.headers.get('Authorization')?.startsWith('tma ') ? request.headers.get('Authorization')?.slice(4) : null);

      if (!initDataRaw) {
        try {
          const clonedReq = request.clone();
          const body = await clonedReq.json() as any;
          if (body?.initData) initDataRaw = body.initData;
        } catch {}
      }

      if (!initDataRaw) {
        return jsonResponse({ error: 'Missing initData', code: 'MISSING_INIT_DATA' }, 401, corsHeaders);
      }

      if (!botToken) {
        return jsonResponse({ error: 'Bot token not configured on server', code: 'SERVER_MISCONFIG' }, 500, corsHeaders);
      }

      const maxAuthAge = env.ENVIRONMENT === 'test' ? 3600 : 86400;
      const authResult = await verifyTelegramAuth(initDataRaw, botToken, maxAuthAge);
      if (authResult.error === 'AUTH_EXPIRED') {
        return jsonResponse({ error: 'Auth date expired', code: 'AUTH_EXPIRED' }, 401, corsHeaders);
      }
      if (!authResult.user) {
        return jsonResponse({ error: 'Invalid HMAC signature or malformed initData', code: 'INVALID_SIGNATURE' }, 401, corsHeaders);
      }

      return jsonResponse({
        valid: true,
        user: authResult.user,
        server_time: new Date().toISOString()
      }, 200, corsHeaders);
    }

    // ==========================================
    // Zero-Trust Auth Gate for all other /api/* routes
    // ==========================================
    if (!normalizedPath.startsWith('/api/')) {
      return jsonResponse({ error: 'Not Found', path: url.pathname }, 404, corsHeaders);
    }

    const initDataHeader = request.headers.get('X-Telegram-Init-Data') ||
      (request.headers.get('Authorization')?.startsWith('tma ') ? request.headers.get('Authorization')?.slice(4) : null);

    if (!initDataHeader) {
      return jsonResponse({ error: 'Unauthorized: missing Telegram initData header', code: 'MISSING_INIT_DATA' }, 401, corsHeaders);
    }

    if (!botToken) {
      return jsonResponse({ error: 'Bot token not configured on server', code: 'SERVER_MISCONFIG' }, 500, corsHeaders);
    }

    const maxAuthAge = env.ENVIRONMENT === 'test' ? 3600 : 86400;
    const authResult = await verifyTelegramAuth(initDataHeader, botToken, maxAuthAge);
    if (authResult.error === 'AUTH_EXPIRED') {
      console.warn('[Worker Auth] 401 AUTH_EXPIRED for user request');
      return jsonResponse({ error: 'Unauthorized: auth date expired', code: 'AUTH_EXPIRED' }, 401, corsHeaders);
    }
    if (!authResult.user || typeof authResult.user.id !== 'number') {
      console.warn('[Worker Auth] 401 INVALID_SIGNATURE for user request');
      return jsonResponse({ error: 'Unauthorized: invalid HMAC signature', code: 'INVALID_SIGNATURE' }, 401, corsHeaders);
    }

    const authUserId = authResult.user.id;

    // ==========================================
    // Test Notification: POST /api/notify/test
    // ==========================================
    if (request.method === 'POST' && (normalizedPath === '/api/notify/test' || normalizedPath === '/notify/test')) {
      if (!botToken) {
        return jsonResponse({ error: 'Bot token not configured', code: 'SERVER_MISCONFIG' }, 500, corsHeaders);
      }

      // Collect user's expiring products from all fridges they belong to
      const memberFridges = await db.prepare(
        'SELECT fridge_id FROM fridge_members WHERE user_id = ?'
      ).bind(authUserId).all<any>();
      const fridgeIds = (memberFridges.results || []).map((m: any) => m.fridge_id);

      const items: ExpiringProductItem[] = [];
      const fridgeNames = new Set<string>();

      for (const fid of fridgeIds) {
        const fridgeInfo = await db.prepare('SELECT name FROM fridges WHERE id = ?').bind(fid).first<any>();
        if (fridgeInfo?.name) fridgeNames.add(fridgeInfo.name);

        const prods = await db.prepare(
          "SELECT id, name, expires_at, notify_before_days, quantity, unit, storage_type, category FROM products WHERE fridge_id = ? AND deleted_at IS NULL AND status = 'active'"
        ).bind(fid).all<any>();

        for (const p of prods.results || []) {
          const daysLeft = getDaysUntilExpiry(p.expires_at, new Date());
          if (daysLeft <= p.notify_before_days) {
            items.push({
              id: p.id,
              name: p.name,
              expires_at: p.expires_at,
              daysDiff: daysLeft,
              quantity: p.quantity,
              unit: p.unit,
              fridge_name: fridgeInfo?.name || 'Мой холодильник',
            });
          }
        }
      }

      const appUrl = 'https://aleblll.github.io/smart-fridge/?v=1.2.1';
      let messageHtml = '';

      if (items.length > 0) {
        const digest: UserDigest = {
          userId: authUserId,
          items,
          fridgeNames: Array.from(fridgeNames),
        };
        const formatted = formatDigestHtml(digest, appUrl);
        messageHtml = formatted.html;
      } else {
        messageHtml = `🌿 <b>Умный Холодильник «Свежесть»</b>\n\n🔔 <b>Тест уведомлений пройден успешно!</b>\n\nВ вашем холодильнике сейчас нет продуктов с истекающим сроком — все позиции в безопасности.\n\nБот присылает регулярный дайджест каждый вечер в 18:30 только тогда, когда до окончания срока годности продукта остается 1–2 дня. ✨`;
      }

      const sendRes = await sendTelegramMessage({
        botToken,
        chatId: authUserId,
        html: messageHtml,
        replyMarkup: {
          inline_keyboard: [
            [{ text: '🌿 Открыть Холодильник', web_app: { url: appUrl } }]
          ]
        }
      });

      return jsonResponse({
        success: sendRes.success,
        error: sendRes.error,
        delivered: sendRes.success,
        itemsCount: items.length
      }, sendRes.success ? 200 : 502, corsHeaders);
    }

    // ==========================================
    // 3. Route: GET /api/fridges/my
    // ==========================================
    if (request.method === 'GET' && normalizedPath === '/api/fridges/my') {
      const myFridgesRes = await db.prepare(
        `SELECT f.id, f.name, f.created_at, f.updated_at, m.role
         FROM fridges f
         JOIN fridge_members m ON f.id = m.fridge_id
         WHERE m.user_id = ?
         ORDER BY f.created_at DESC`
      ).bind(authUserId).all<any>();

      let fridges = myFridgesRes.results || [];
      if (fridges.length === 0) {
        const newId = `default-${authUserId}`;
        const now = new Date().toISOString();
        await db.batch([
          db.prepare('INSERT OR IGNORE INTO fridges (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').bind(
            newId,
            'Мой холодильник',
            now,
            now
          ),
          db.prepare('INSERT OR IGNORE INTO fridge_members (fridge_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').bind(
            newId,
            authUserId,
            'owner',
            now
          ),
        ]);

        fridges = [{
          id: newId,
          name: 'Мой холодильник',
          role: 'owner',
          created_at: now,
          updated_at: now
        }];
      }

      return jsonResponse({ success: true, fridges }, 200, corsHeaders);
    }

    // ==========================================
    // 4. Invites Claim: POST /api/invites/:code/claim OR POST /api/invites/claim
    // ==========================================
    const claimMatch = normalizedPath.match(/^\/api\/invites\/([a-zA-Z0-9_-]+)\/claim$/);
    const isLegacyClaim = request.method === 'POST' && normalizedPath === '/api/invites/claim';

    if (request.method === 'POST' && (claimMatch || isLegacyClaim)) {
      let inviteCode = claimMatch ? claimMatch[1] : '';
      if (isLegacyClaim) {
        const parsed = await parseJsonBody(request, true);
        if (!parsed.ok) {
          return jsonResponse({ error: 'Invalid JSON payload', code: 'INVALID_JSON' }, 400, corsHeaders);
        }
        inviteCode = parsed.data?.code || '';
      }

      if (!inviteCode) {
        return jsonResponse({ error: 'Missing invite code', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
      }

      const invite = await db.prepare('SELECT * FROM invites WHERE code = ?').bind(inviteCode).first<any>();
      if (!invite) {
        return jsonResponse({ error: 'Invite code not found', code: 'INVITE_NOT_FOUND' }, 404, corsHeaders);
      }

      if (new Date(invite.expires_at).getTime() < Date.now()) {
        return jsonResponse({ error: 'Invite code expired', code: 'INVITE_EXPIRED' }, 400, corsHeaders);
      }

      if (invite.uses_count >= invite.max_uses) {
        return jsonResponse({ error: 'Invite limit reached', code: 'INVITE_LIMIT' }, 400, corsHeaders);
      }

      // Check if user is already a member
      const existingMember = await db.prepare(
        'SELECT role FROM fridge_members WHERE fridge_id = ? AND user_id = ?'
      ).bind(invite.fridge_id, authUserId).first<any>();

      if (!existingMember) {
        const updateRes = await db.prepare(
          'UPDATE invites SET uses_count = uses_count + 1 WHERE code = ? AND uses_count < max_uses AND expires_at > ?'
        ).bind(inviteCode, new Date().toISOString()).run();

        if (!updateRes.meta?.changes || updateRes.meta.changes === 0) {
          return jsonResponse({ error: 'Invite limit reached or expired', code: 'INVITE_LIMIT' }, 400, corsHeaders);
        }

        const now = new Date().toISOString();
        await db.prepare('INSERT OR IGNORE INTO fridge_members (fridge_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').bind(
          invite.fridge_id,
          authUserId,
          'member',
          now
        ).run();
      }

      return jsonResponse({ success: true, fridge_id: invite.fridge_id }, 200, corsHeaders);
    }

    // ==========================================
    // 5. Invites Create: POST /api/fridges/:id/invites OR POST /api/invites/create
    // ==========================================
    const inviteCreateMatch = normalizedPath.match(/^\/api\/fridges\/([a-zA-Z0-9_-]+)\/invites$/);
    const isLegacyInviteCreate = request.method === 'POST' && normalizedPath === '/api/invites/create';

    if (request.method === 'POST' && (inviteCreateMatch || isLegacyInviteCreate)) {
      let fridgeId = inviteCreateMatch ? inviteCreateMatch[1] : '';
      let maxUses = 10;
      const parsedInviteCreate = await parseJsonBody(request, true);
      if (!parsedInviteCreate.ok) {
        return jsonResponse({ error: 'Invalid JSON payload', code: 'INVALID_JSON' }, 400, corsHeaders);
      }
      const inviteCreateBody = parsedInviteCreate.data;
      if (inviteCreateBody?.max_uses) maxUses = Math.max(1, Math.min(100, Number(inviteCreateBody.max_uses) || 10));
      if (isLegacyInviteCreate && inviteCreateBody?.fridge_id) fridgeId = inviteCreateBody.fridge_id;

      if (!fridgeId) {
        return jsonResponse({ error: 'Missing fridge_id', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
      }

      // Verify membership
      const membership = await db.prepare(
        'SELECT role FROM fridge_members WHERE fridge_id = ? AND user_id = ?'
      ).bind(fridgeId, authUserId).first<any>();

      if (!membership) {
        return jsonResponse({ error: 'Access denied: not a member of this fridge', code: 'ACCESS_DENIED' }, 403, corsHeaders);
      }

      const code = crypto.randomUUID().replace(/-/g, '');
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();

      await db.prepare(
        'INSERT INTO invites (code, fridge_id, created_by, max_uses, uses_count, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(code, fridgeId, authUserId, maxUses, 0, expiresAt, now).run();

      return jsonResponse({ success: true, code, invite_code: code, expires_at: expiresAt }, 201, corsHeaders);
    }

    // ==========================================
    // 6. Fridge Routes (Products, Presets, Shopping)
    // ==========================================
    const fridgeSubrouteMatch = normalizedPath.match(/^\/api\/fridges\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9_-]+))?)?$/);

    if (fridgeSubrouteMatch) {
      const fridgeId = fridgeSubrouteMatch[1];
      const subresource = fridgeSubrouteMatch[2]; // 'products' | 'presets' | 'shopping' | undefined
      const subId = fridgeSubrouteMatch[3]; // productId | itemId | 'batch' | 'transfer' | undefined

      // Resource-Level Auth: Check membership in fridge_members
      const membership = await db.prepare(
        'SELECT role FROM fridge_members WHERE fridge_id = ? AND user_id = ?'
      ).bind(fridgeId, authUserId).first<any>();

      if (!membership) {
        return jsonResponse({ error: 'Access denied: not a member of this fridge', code: 'ACCESS_DENIED' }, 403, corsHeaders);
      }

      // Route: GET /api/fridges/:id
      if (request.method === 'GET' && !subresource) {
        const fridge = await db.prepare('SELECT id, name, created_at, updated_at FROM fridges WHERE id = ?').bind(fridgeId).first<any>();
        if (!fridge) {
          return jsonResponse({ error: 'Fridge not found', code: 'FRIDGE_NOT_FOUND' }, 404, corsHeaders);
        }

        const membersRes = await db.prepare('SELECT user_id, role FROM fridge_members WHERE fridge_id = ?').bind(fridgeId).all<any>();
        const members = membersRes.results || [];
        const ownerMember = members.find((m: any) => m.role === 'owner');
        const ownerId = ownerMember ? ownerMember.user_id : 0;
        const memberIds = members.map((m: any) => m.user_id);

        const productsRes = await db.prepare(`
          SELECT * FROM (
            SELECT id, fridge_id, name, canonical_name, category, barcode, storage_type, quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours, notify_before_days, status, added_by, created_at, updated_at
            FROM products
            WHERE fridge_id = ? AND status = 'active' AND deleted_at IS NULL
            UNION ALL
            SELECT id, fridge_id, name, canonical_name, category, barcode, storage_type, quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours, notify_before_days, status, added_by, created_at, updated_at
            FROM (
              SELECT id, fridge_id, name, canonical_name, category, barcode, storage_type, quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours, notify_before_days, status, added_by, created_at, updated_at
              FROM products
              WHERE fridge_id = ? AND status IN ('consumed', 'discarded') AND deleted_at IS NULL
              ORDER BY updated_at DESC
              LIMIT 50
            )
          ) ORDER BY expires_at ASC
        `).bind(fridgeId, fridgeId).all<any>();
        const products = productsRes.results || [];

        return jsonResponse({
          id: fridge.id,
          name: fridge.name,
          owner_id: ownerId,
          members: memberIds,
          products,
          created_at: fridge.created_at,
          updated_at: fridge.updated_at
        }, 200, corsHeaders);
      }

      // ==========================================
      // Subresource: Presets (GET /api/fridges/:id/presets)
      // ==========================================
      if (request.method === 'GET' && subresource === 'presets') {
        const presetsRes = await db.prepare(
          `SELECT canonical_name, display_name, category, barcode, storage_type, unit, is_discrete, shelf_life_days, after_opening_hours, usage_count, last_used_at
           FROM fridge_presets
           WHERE fridge_id = ?
           ORDER BY usage_count DESC, last_used_at DESC
           LIMIT 15`
        ).bind(fridgeId).all<any>();
        return jsonResponse({ success: true, presets: presetsRes.results || [] }, 200, corsHeaders);
      }

      // ==========================================
      // Subresource: Shopping List
      // ==========================================
      if (subresource === 'shopping') {
        // GET /api/fridges/:id/shopping
        if (request.method === 'GET' && !subId) {
          const itemsRes = await db.prepare(
            `SELECT id, fridge_id, name, canonical_name, storage_type, quantity, unit, shelf_life_days, is_checked, created_at
             FROM shopping_items
             WHERE fridge_id = ?
             ORDER BY is_checked ASC, created_at DESC`
          ).bind(fridgeId).all<any>();
          return jsonResponse({ success: true, items: itemsRes.results || [] }, 200, corsHeaders);
        }

        // POST /api/fridges/:id/shopping
        if (request.method === 'POST' && !subId) {
          const parsedBody = await parseJsonBody(request, false);
          if (!parsedBody.ok) {
            return jsonResponse({ error: 'Invalid JSON payload', code: 'INVALID_JSON' }, 400, corsHeaders);
          }
          try {
            const body = parsedBody.data;
            const payload = body?.item || body;
            const name = String(payload?.name || '').trim();
            if (!name) {
              return jsonResponse({ error: 'Missing name', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
            }
            if (payload?.quantity !== undefined) {
              const q = Number(payload.quantity);
              if (!Number.isFinite(q) || q <= 0) {
                return jsonResponse({ error: 'Quantity must be a positive finite number', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
              }
            }
            const id = typeof payload.id === 'string' && payload.id ? payload.id : `shop-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
            const canonical = (payload.canonical_name || name).toLowerCase().trim();
            const storageType = ['fridge', 'freezer', 'pantry'].includes(payload.storage_type) ? payload.storage_type : 'fridge';
            const quantity = Number(payload.quantity) > 0 ? Number(payload.quantity) : 1;
            const unit = String(payload.unit || 'шт');
            const shelfLifeDays = Number(payload.shelf_life_days) > 0 ? Number(payload.shelf_life_days) : 7;
            const isChecked = payload.is_checked ? 1 : 0;
            const now = new Date().toISOString();

            await db.prepare(`
              INSERT INTO shopping_items (id, fridge_id, name, canonical_name, storage_type, quantity, unit, shelf_life_days, is_checked, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(id, fridgeId, name, canonical, storageType, quantity, unit, shelfLifeDays, isChecked, now).run();

            return jsonResponse({
              success: true,
              item: { id, fridge_id: fridgeId, name, canonical_name: canonical, storage_type: storageType, quantity, unit, shelf_life_days: shelfLifeDays, is_checked: isChecked, created_at: now }
            }, 201, corsHeaders);
          } catch (e: any) {
            console.error('[Worker Shopping] POST error:', e);
            return jsonResponse({ error: 'Internal Server Error', code: 'INTERNAL_ERROR' }, 500, corsHeaders);
          }
        }

        // POST /api/fridges/:id/shopping/transfer
        if (request.method === 'POST' && subId === 'transfer') {
          const parsedTransfer = await parseJsonBody(request, true);
          if (!parsedTransfer.ok) {
            return jsonResponse({ error: 'Invalid JSON payload', code: 'INVALID_JSON' }, 400, corsHeaders);
          }
          const body = parsedTransfer.data;

          const clientProductIdMap = new Map<string, string>();
          if (body) {
            const itemsArr = Array.isArray(body) ? body : (Array.isArray(body.items) ? body.items : null);
            if (itemsArr) {
              for (const it of itemsArr) {
                if (it && typeof it === 'object') {
                  const shopId = it.id || it.shopping_item_id || it.itemId;
                  const prodId = it.product_id || it.target_product_id || it.productId || it.targetProductId;
                  if (shopId && prodId) {
                    clientProductIdMap.set(String(shopId), String(prodId));
                  }
                }
              }
            } else if (typeof body === 'object') {
              for (const [key, val] of Object.entries(body)) {
                if (key === 'items') continue;
                if (typeof val === 'string') {
                  clientProductIdMap.set(key, val);
                } else if (val && typeof val === 'object') {
                  const prodId = (val as any).product_id || (val as any).target_product_id || (val as any).productId || (val as any).targetProductId;
                  if (prodId) {
                    clientProductIdMap.set(key, String(prodId));
                  }
                }
              }
            }
          }

          const checkedRes = await db.prepare('SELECT * FROM shopping_items WHERE fridge_id = ? AND is_checked = 1').bind(fridgeId).all<any>();
          const checkedItems = checkedRes.results || [];
          if (checkedItems.length === 0) {
            return jsonResponse({ success: true, count: 0, products: [] }, 200, corsHeaders);
          }
          const now = new Date();
          const nowIso = now.toISOString();
          const stmts: D1PreparedStatement[] = [];
          const transferredProducts: ProductItem[] = [];

          for (const item of checkedItems) {
            const clientProdId = clientProductIdMap.get(item.id);
            const prodId = clientProdId || `prod-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
            const expDate = new Date(now.getTime() + (item.shelf_life_days || 7) * 86400000);
            const expiresAt = expDate.toISOString().slice(0, 10);
            const storageType = item.storage_type || 'fridge';
            const unit = item.unit || 'шт';
            const qty = item.quantity || 1;
            const canonical = item.canonical_name || item.name.toLowerCase();

            stmts.push(
              db.prepare(`
                INSERT INTO products (
                  id, fridge_id, name, canonical_name, category, barcode, storage_type,
                  quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours,
                  notify_before_days, status, added_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, 'Другое', NULL, ?, ?, ?, 1, NULL, ?, NULL, 2, 'active', ?, ?, ?)
              `).bind(prodId, fridgeId, item.name, canonical, storageType, qty, unit, expiresAt, authUserId, nowIso, nowIso)
            );

            stmts.push(
              db.prepare(`
                INSERT INTO fridge_presets (
                  fridge_id, canonical_name, display_name, category, barcode,
                  storage_type, unit, is_discrete, shelf_life_days, after_opening_hours,
                  usage_count, last_used_at
                ) VALUES (?, ?, ?, 'Другое', NULL, ?, ?, 1, ?, NULL, 1, ?)
                ON CONFLICT(fridge_id, canonical_name, storage_type) DO UPDATE SET
                  usage_count = fridge_presets.usage_count + 1,
                  last_used_at = excluded.last_used_at,
                  display_name = excluded.display_name
              `).bind(fridgeId, canonical, item.name, storageType, unit, item.shelf_life_days || 7, nowIso)
            );

            stmts.push(
              db.prepare('DELETE FROM shopping_items WHERE id = ? AND fridge_id = ?').bind(item.id, fridgeId)
            );

            transferredProducts.push({
              id: prodId,
              fridge_id: fridgeId,
              name: item.name,
              canonical_name: canonical,
              category: 'Другое',
              barcode: null,
              storage_type: storageType,
              quantity: qty,
              unit: unit,
              is_discrete: 1,
              opened_at: null,
              expires_at: expiresAt,
              after_opening_hours: null,
              notify_before_days: 2,
              status: 'active',
              added_by: authUserId,
              created_at: nowIso,
              updated_at: nowIso,
              deleted_at: null
            });
          }

          await db.batch(stmts);
          return jsonResponse({ success: true, count: checkedItems.length, products: transferredProducts }, 200, corsHeaders);
        }

        // PATCH /api/fridges/:id/shopping/:itemId
        if (request.method === 'PATCH' && subId && subId !== 'transfer') {
          const parsedBody = await parseJsonBody(request, false);
          if (!parsedBody.ok) {
            return jsonResponse({ error: 'Invalid JSON payload', code: 'INVALID_JSON' }, 400, corsHeaders);
          }
          const body = parsedBody.data;
          const payload = body?.item || body;
          const existing = await db.prepare('SELECT * FROM shopping_items WHERE id = ? AND fridge_id = ?').bind(subId, fridgeId).first<any>();
          if (!existing) {
            return jsonResponse({ error: 'Item not found', code: 'ITEM_NOT_FOUND' }, 404, corsHeaders);
          }
          if (payload?.quantity !== undefined) {
            const q = Number(payload.quantity);
            if (!Number.isFinite(q) || q <= 0) {
              return jsonResponse({ error: 'Quantity must be a positive finite number', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
            }
          }
          const isChecked = payload.is_checked !== undefined ? (payload.is_checked ? 1 : 0) : existing.is_checked;
          const name = payload.name !== undefined ? String(payload.name).trim() : existing.name;
          const quantity = payload.quantity !== undefined ? Number(payload.quantity) : existing.quantity;
          const unit = payload.unit !== undefined ? String(payload.unit) : existing.unit;
          const storageType = payload.storage_type !== undefined ? payload.storage_type : existing.storage_type;
          const shelfLifeDays = payload.shelf_life_days !== undefined ? Number(payload.shelf_life_days) : existing.shelf_life_days;

          await db.prepare(`
            UPDATE shopping_items SET
              name = ?, canonical_name = ?, storage_type = ?, quantity = ?, unit = ?, shelf_life_days = ?, is_checked = ?
            WHERE id = ? AND fridge_id = ?
          `).bind(name, name.toLowerCase(), storageType, quantity, unit, shelfLifeDays, isChecked, subId, fridgeId).run();

          return jsonResponse({
            success: true,
            item: { ...existing, name, canonical_name: name.toLowerCase(), storage_type: storageType, quantity, unit, shelf_life_days: shelfLifeDays, is_checked: isChecked }
          }, 200, corsHeaders);
        }

        // DELETE /api/fridges/:id/shopping/:itemId
        if (request.method === 'DELETE' && subId && subId !== 'transfer') {
          await db.prepare('DELETE FROM shopping_items WHERE id = ? AND fridge_id = ?').bind(subId, fridgeId).run();
          return jsonResponse({ success: true, id: subId }, 200, corsHeaders);
        }
      }

      // ==========================================
      // Subresource: Products
      // ==========================================
      if (subresource === 'products') {
        const productId = subId;

        // Route: GET /api/fridges/:id/products
        if (request.method === 'GET' && !productId) {
          try {
            const productsRes = await db.prepare(`
              SELECT * FROM (
                SELECT id, fridge_id, name, canonical_name, category, barcode, storage_type, quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours, notify_before_days, status, added_by, created_at, updated_at
                FROM products
                WHERE fridge_id = ? AND status = 'active' AND deleted_at IS NULL
                UNION ALL
                SELECT id, fridge_id, name, canonical_name, category, barcode, storage_type, quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours, notify_before_days, status, added_by, created_at, updated_at
                FROM (
                  SELECT id, fridge_id, name, canonical_name, category, barcode, storage_type, quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours, notify_before_days, status, added_by, created_at, updated_at
                  FROM products
                  WHERE fridge_id = ? AND status IN ('consumed', 'discarded') AND deleted_at IS NULL
                  ORDER BY updated_at DESC
                  LIMIT 50
                )
              ) ORDER BY expires_at ASC
            `).bind(fridgeId, fridgeId).all<any>();
            const products = productsRes.results || [];
            return jsonResponse({ success: true, products }, 200, corsHeaders);
          } catch (e: any) {
            console.error('[Worker Products] GET products error, falling back:', e);
            try {
              const fallbackRes = await db.prepare(`
                SELECT * FROM (
                  SELECT id, fridge_id, name, category, storage_type, quantity, unit, opened_at, expires_at, notify_before_days, status, added_by, created_at, updated_at
                  FROM products
                  WHERE fridge_id = ? AND status = 'active' AND deleted_at IS NULL
                  UNION ALL
                  SELECT id, fridge_id, name, category, storage_type, quantity, unit, opened_at, expires_at, notify_before_days, status, added_by, created_at, updated_at
                  FROM (
                    SELECT id, fridge_id, name, category, storage_type, quantity, unit, opened_at, expires_at, notify_before_days, status, added_by, created_at, updated_at
                    FROM products
                    WHERE fridge_id = ? AND status IN ('consumed', 'discarded') AND deleted_at IS NULL
                    ORDER BY updated_at DESC
                    LIMIT 50
                  )
                ) ORDER BY expires_at ASC
              `).bind(fridgeId, fridgeId).all<any>();
              const products = (fallbackRes.results || []).map((p: any) => ({
                ...p,
                canonical_name: p.name ? p.name.toLowerCase() : '',
                is_discrete: 1,
                barcode: null,
                after_opening_hours: null
              }));
              return jsonResponse({ success: true, products }, 200, corsHeaders);
            } catch (err2: any) {
              console.error('[Worker Products] Fallback GET products error:', err2);
              return jsonResponse({ error: 'Failed to fetch products', code: 'DATABASE_ERROR' }, 500, corsHeaders);
            }
          }
        }

        // Route: POST /api/fridges/:id/products/batch
        if (request.method === 'POST' && productId === 'batch') {
          const parsedBatch = await parseJsonBody(request, false);
          if (!parsedBatch.ok) {
            return jsonResponse({ error: 'Invalid JSON payload', code: 'INVALID_JSON' }, 400, corsHeaders);
          }
          try {
            const body = parsedBatch.data;
            const items = Array.isArray(body?.items) ? body.items : [];
            if (items.length === 0) {
              return jsonResponse({ error: 'Items array must not be empty', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
            }
            if (items.length > 50) {
              return jsonResponse({ error: 'Batch limit exceeded: max 50 items', code: 'BATCH_LIMIT_EXCEEDED' }, 400, corsHeaders);
            }

            const now = new Date().toISOString();
            const createdProducts: ProductItem[] = [];
            const stmts: D1PreparedStatement[] = [];

            for (const rawItem of items) {
              const sanitized = sanitizeProductItem(rawItem, authUserId);
              if (!sanitized) continue;

              sanitized.fridge_id = fridgeId;
              createdProducts.push(sanitized);

              stmts.push(
                db.prepare(`
                  INSERT INTO products (
                    id, fridge_id, name, canonical_name, category, barcode, storage_type,
                    quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours,
                    notify_before_days, status, added_by, created_at, updated_at, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
                  ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    canonical_name = excluded.canonical_name,
                    category = excluded.category,
                    barcode = excluded.barcode,
                    storage_type = excluded.storage_type,
                    quantity = excluded.quantity,
                    unit = excluded.unit,
                    is_discrete = excluded.is_discrete,
                    opened_at = excluded.opened_at,
                    expires_at = excluded.expires_at,
                    after_opening_hours = excluded.after_opening_hours,
                    notify_before_days = excluded.notify_before_days,
                    status = excluded.status,
                    updated_at = excluded.updated_at
                  WHERE products.fridge_id = excluded.fridge_id
                `).bind(
                  sanitized.id, fridgeId, sanitized.name, sanitized.canonical_name, sanitized.category,
                  sanitized.barcode || null, sanitized.storage_type, sanitized.quantity, sanitized.unit,
                  sanitized.is_discrete ?? 1, sanitized.opened_at, sanitized.expires_at, sanitized.after_opening_hours || null,
                  sanitized.notify_before_days, sanitized.status, authUserId, now, now
                )
              );

              const [y, m, d] = sanitized.expires_at.split('-').map(Number);
              const expUtc = Date.UTC(y, m - 1, d);
              const todayUtc = Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
              const shelfLife = Math.max(1, Math.round((expUtc - todayUtc) / 86400000));

              stmts.push(
                db.prepare(`
                  INSERT INTO fridge_presets (
                    fridge_id, canonical_name, display_name, category, barcode,
                    storage_type, unit, is_discrete, shelf_life_days, after_opening_hours,
                    usage_count, last_used_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                  ON CONFLICT(fridge_id, canonical_name, storage_type) DO UPDATE SET
                    usage_count = fridge_presets.usage_count + 1,
                    last_used_at = excluded.last_used_at,
                    display_name = excluded.display_name,
                    barcode = COALESCE(excluded.barcode, fridge_presets.barcode),
                    shelf_life_days = excluded.shelf_life_days,
                    after_opening_hours = COALESCE(excluded.after_opening_hours, fridge_presets.after_opening_hours)
                `).bind(
                  fridgeId, sanitized.canonical_name, sanitized.name, sanitized.category,
                  sanitized.barcode || null, sanitized.storage_type, sanitized.unit, sanitized.is_discrete ?? 1,
                  shelfLife, sanitized.after_opening_hours || null, now
                )
              );
            }

            if (createdProducts.length > 0) {
              const placeholders = createdProducts.map(() => '?').join(', ');
              const foreignProduct = await db.prepare(
                `SELECT id FROM products WHERE id IN (${placeholders}) AND fridge_id != ? LIMIT 1`
              ).bind(...createdProducts.map((p) => p.id), fridgeId).first<any>();
              if (foreignProduct) {
                return jsonResponse({ error: 'Access denied: one or more product IDs belong to another fridge', code: 'ACCESS_DENIED' }, 403, corsHeaders);
              }
            }

            if (stmts.length > 0) {
              try {
                await db.batch(stmts);
              } catch (batchErr: any) {
                console.warn('[Worker Batch] Primary batch failed, attempting legacy fallback:', batchErr);
                const fallbackStmts: D1PreparedStatement[] = [];
                for (const p of createdProducts) {
                  fallbackStmts.push(
                    db.prepare(`
                      INSERT INTO products (
                        id, fridge_id, name, category, storage_type,
                        quantity, unit, opened_at, expires_at,
                        notify_before_days, status, added_by, created_at, updated_at, deleted_at
                      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
                      ON CONFLICT(id) DO UPDATE SET
                        name = excluded.name,
                        category = excluded.category,
                        storage_type = excluded.storage_type,
                        quantity = excluded.quantity,
                        unit = excluded.unit,
                        opened_at = excluded.opened_at,
                        expires_at = excluded.expires_at,
                        notify_before_days = excluded.notify_before_days,
                        status = excluded.status,
                        updated_at = excluded.updated_at
                      WHERE products.fridge_id = excluded.fridge_id
                    `).bind(
                      p.id, fridgeId, p.name, p.category, p.storage_type,
                      p.quantity, p.unit, p.opened_at, p.expires_at,
                      p.notify_before_days, p.status, authUserId, now, now
                    )
                  );
                }
                await db.batch(fallbackStmts);
              }
            }

            return jsonResponse({ success: true, count: createdProducts.length, products: createdProducts }, 201, corsHeaders);
          } catch (e: any) {
            console.error('[Worker Products] Batch POST error:', e);
            return jsonResponse({ error: 'Internal Server Error', code: 'INTERNAL_ERROR' }, 500, corsHeaders);
          }
        }

        // Route: POST /api/fridges/:id/products (Single)
        if (request.method === 'POST' && !productId) {
          const parsedSingle = await parseJsonBody(request, false);
          if (!parsedSingle.ok) {
            return jsonResponse({ error: 'Invalid JSON payload', code: 'INVALID_JSON' }, 400, corsHeaders);
          }
          try {
            const body = parsedSingle.data;
            const payload = body?.item || body;

            // 1. Validate name
            const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
            if (!name || name.length > 128) {
              return jsonResponse({ error: 'Invalid product name: must be 1-128 characters', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
            }

            // 2. Validate quantity
            const quantity = Number(payload?.quantity);
            if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10000) {
              return jsonResponse({ error: 'Invalid quantity: must be finite number > 0 and <= 10000', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
            }

            // 3. Validate expires_at
            const dateRegex = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
            if (typeof payload?.expires_at !== 'string' || !dateRegex.test(payload.expires_at)) {
              return jsonResponse({ error: 'Invalid expires_at format: must be YYYY-MM-DD', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
            }
            const [year, month, day] = payload.expires_at.split('-').map(Number);
            const parsedDate = new Date(Date.UTC(year, month - 1, day));
            if (
              parsedDate.getUTCFullYear() !== year ||
              parsedDate.getUTCMonth() !== month - 1 ||
              parsedDate.getUTCDate() !== day
            ) {
              return jsonResponse({ error: 'Invalid calendar date for expires_at', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
            }
            const currentYear = new Date().getUTCFullYear();
            if (year > currentYear + 5) {
              return jsonResponse({ error: 'expires_at cannot be more than 5 years in the future', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
            }

            // 4. Active products limit check (max 300)
            const countRes = await db.prepare(
              "SELECT COUNT(*) as count FROM products WHERE fridge_id = ? AND deleted_at IS NULL AND status = 'active'"
            ).bind(fridgeId).first<any>();
            const count = countRes?.count || 0;
            if (count >= 300) {
              return jsonResponse({ error: 'Product limit reached: max 300 active products per fridge', code: 'PRODUCT_LIMIT_EXCEEDED' }, 400, corsHeaders);
            }

            const category = typeof payload.category === 'string' ? payload.category.slice(0, 64) : 'Другое';
            const canonicalName = typeof payload.canonical_name === 'string' && payload.canonical_name.trim()
              ? payload.canonical_name.trim().toLowerCase().slice(0, 128)
              : name.toLowerCase();
            const barcode = payload.barcode ? String(payload.barcode).trim().slice(0, 32) : null;
            const storageType = ['fridge', 'freezer', 'pantry'].includes(payload.storage_type) ? payload.storage_type : 'fridge';
            const unit = ['pcs', 'kg', 'g', 'l', 'pack', 'шт', 'уп', 'мл', 'г', 'кг', 'л'].includes(payload.unit) ? payload.unit : 'pcs';
            const isDiscrete = payload.is_discrete === 0 ? 0 : 1;
            const status = ['active', 'consumed', 'discarded'].includes(payload.status) ? payload.status : 'active';
            const notifyBeforeDays = typeof payload.notify_before_days === 'number' && payload.notify_before_days >= 0 && payload.notify_before_days <= 14
              ? payload.notify_before_days
              : 2;
            const openedAt = payload.opened_at ? String(payload.opened_at).slice(0, 30) : null;
            const afterOpeningHours = typeof payload.after_opening_hours === 'number' && payload.after_opening_hours > 0
              ? Math.round(payload.after_opening_hours)
              : null;

            const prodId = typeof payload.id === 'string' && payload.id.trim()
              ? payload.id.trim()
              : `prod-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

            const existingById = await db.prepare(
              'SELECT fridge_id FROM products WHERE id = ?'
            ).bind(prodId).first<{ fridge_id: string }>();
            if (existingById && existingById.fridge_id !== fridgeId) {
              return jsonResponse({ error: 'Access denied: product ID belongs to another fridge', code: 'ACCESS_DENIED' }, 403, corsHeaders);
            }

            const now = new Date().toISOString();

            try {
              await db.prepare(`
                INSERT INTO products (
                  id, fridge_id, name, canonical_name, category, barcode, storage_type,
                  quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours,
                  notify_before_days, status, added_by, created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
                ON CONFLICT(id) DO UPDATE SET
                  name = excluded.name,
                  canonical_name = excluded.canonical_name,
                  category = excluded.category,
                  barcode = excluded.barcode,
                  storage_type = excluded.storage_type,
                  quantity = excluded.quantity,
                  unit = excluded.unit,
                  is_discrete = excluded.is_discrete,
                  opened_at = excluded.opened_at,
                  expires_at = excluded.expires_at,
                  after_opening_hours = excluded.after_opening_hours,
                  notify_before_days = excluded.notify_before_days,
                  status = excluded.status,
                  updated_at = excluded.updated_at
                WHERE products.fridge_id = excluded.fridge_id
              `).bind(
                prodId, fridgeId, name, canonicalName, category, barcode, storageType,
                quantity, unit, isDiscrete, openedAt, payload.expires_at, afterOpeningHours,
                notifyBeforeDays, status, authUserId, now, now
              ).run();
            } catch (insErr: any) {
              console.warn('[Worker Single Insert] Primary insert failed, attempting legacy fallback:', insErr);
              await db.prepare(`
                INSERT INTO products (
                  id, fridge_id, name, category, storage_type,
                  quantity, unit, opened_at, expires_at,
                  notify_before_days, status, added_by, created_at, updated_at, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
                ON CONFLICT(id) DO UPDATE SET
                  name = excluded.name,
                  category = excluded.category,
                  storage_type = excluded.storage_type,
                  quantity = excluded.quantity,
                  unit = excluded.unit,
                  opened_at = excluded.opened_at,
                  expires_at = excluded.expires_at,
                  notify_before_days = excluded.notify_before_days,
                  status = excluded.status,
                  updated_at = excluded.updated_at
                WHERE products.fridge_id = excluded.fridge_id
              `).bind(
                prodId, fridgeId, name, category, storageType,
                quantity, unit, openedAt, payload.expires_at,
                notifyBeforeDays, status, authUserId, now, now
              ).run();
            }

            const createdProduct: ProductItem = {
              id: prodId,
              fridge_id: fridgeId,
              name,
              canonical_name: canonicalName,
              category,
              barcode,
              storage_type: storageType,
              quantity,
              unit,
              is_discrete: isDiscrete,
              opened_at: openedAt,
              expires_at: payload.expires_at,
              after_opening_hours: afterOpeningHours,
              notify_before_days: notifyBeforeDays,
              status,
              added_by: authUserId,
              created_at: now,
              updated_at: now
            };

            await upsertFridgePreset(db, fridgeId, createdProduct);

            return jsonResponse({ success: true, product: createdProduct }, 201, corsHeaders);
          } catch (e: any) {
            console.error('[Worker Products] Single POST error:', e);
            return jsonResponse({ error: 'Internal Server Error', code: 'INTERNAL_ERROR' }, 500, corsHeaders);
          }
        }

        // Route: PATCH /api/fridges/:id/products/:productId
        if (request.method === 'PATCH' && productId && productId !== 'batch') {
          const parsedPatch = await parseJsonBody(request, false);
          if (!parsedPatch.ok) {
            return jsonResponse({ error: 'Invalid JSON payload', code: 'INVALID_JSON' }, 400, corsHeaders);
          }
          try {
            const existingProduct = await db.prepare(
              'SELECT * FROM products WHERE id = ? AND fridge_id = ? AND deleted_at IS NULL'
            ).bind(productId, fridgeId).first<any>();

            if (!existingProduct) {
              return jsonResponse({ error: 'Product not found', code: 'PRODUCT_NOT_FOUND' }, 404, corsHeaders);
            }

            const body = parsedPatch.data;
            const payload = body?.item || body;

            let name = existingProduct.name;
            if (payload?.name !== undefined) {
              name = String(payload.name).trim();
              if (!name || name.length > 128) {
                return jsonResponse({ error: 'Invalid product name', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
              }
            }

            let expiresAt = existingProduct.expires_at;
            if (payload?.expires_at !== undefined) {
              const dateRegex = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
              if (typeof payload.expires_at !== 'string' || !dateRegex.test(payload.expires_at)) {
                return jsonResponse({ error: 'Invalid expires_at format: must be YYYY-MM-DD', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
              }
              const [year, month, day] = payload.expires_at.split('-').map(Number);
              const parsedDate = new Date(Date.UTC(year, month - 1, day));
              if (
                parsedDate.getUTCFullYear() !== year ||
                parsedDate.getUTCMonth() !== month - 1 ||
                parsedDate.getUTCDate() !== day
              ) {
                return jsonResponse({ error: 'Invalid calendar date for expires_at', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
              }
              const currentYear = new Date().getUTCFullYear();
              if (year > currentYear + 5) {
                return jsonResponse({ error: 'expires_at cannot be more than 5 years in the future', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
              }
              expiresAt = payload.expires_at;
            }

            const category = payload?.category !== undefined ? String(payload.category).slice(0, 64) : existingProduct.category;
            const storageType = payload?.storage_type !== undefined && ['fridge', 'freezer', 'pantry'].includes(payload.storage_type)
              ? payload.storage_type
              : existingProduct.storage_type;
            const unit = payload?.unit !== undefined && ['pcs', 'kg', 'g', 'l', 'pack', 'шт', 'уп', 'мл', 'г', 'кг', 'л'].includes(payload.unit)
              ? payload.unit
              : existingProduct.unit;
            const notifyBeforeDays = payload?.notify_before_days !== undefined && typeof payload.notify_before_days === 'number' && payload.notify_before_days >= 0 && payload.notify_before_days <= 14
              ? payload.notify_before_days
              : existingProduct.notify_before_days;

            let openedAt = existingProduct.opened_at;
            if (payload?.opened_at !== undefined) {
              openedAt = payload.opened_at ? String(payload.opened_at).slice(0, 30) : null;
              if (openedAt && !existingProduct.opened_at && existingProduct.after_opening_hours) {
                const openingLimitDate = new Date(Date.now() + existingProduct.after_opening_hours * 3600000).toISOString().slice(0, 10);
                if (openingLimitDate < expiresAt) {
                  expiresAt = openingLimitDate;
                }
              }
            }

            const now = new Date().toISOString();

            if (payload?.delta_consumed !== undefined && typeof payload.delta_consumed === 'number' && payload.delta_consumed > 0) {
              // Atomic consumption decrement in SQL:
              // quantity = ROUND(MAX(0, quantity - ?), 3),
              // status = CASE WHEN ROUND(quantity - ?, 3) <= 0 THEN 'consumed' ELSE status END
              const delta = payload.delta_consumed;
              await db.prepare(`
                UPDATE products SET
                  name = ?, category = ?, storage_type = ?,
                  quantity = ROUND(MAX(0, quantity - ?), 3),
                  unit = ?, opened_at = ?, expires_at = ?, notify_before_days = ?,
                  status = CASE WHEN ROUND(quantity - ?, 3) <= 0 THEN 'consumed' ELSE status END,
                  updated_at = ?
                WHERE id = ? AND fridge_id = ?
              `).bind(
                name, category, storageType,
                delta,
                unit, openedAt, expiresAt, notifyBeforeDays,
                delta,
                now, productId, fridgeId
              ).run();
            } else {
              let quantity = existingProduct.quantity;
              let status = existingProduct.status;

              if (payload?.status !== undefined && ['active', 'consumed', 'discarded'].includes(payload.status)) {
                status = payload.status;
              }

              if (payload?.quantity !== undefined) {
                quantity = Number(payload.quantity);
                if (!Number.isFinite(quantity) || quantity < 0 || quantity > 10000) {
                  return jsonResponse({ error: 'Invalid quantity', code: 'INVALID_PAYLOAD' }, 400, corsHeaders);
                }
              } else if (status === 'consumed') {
                // If status = 'consumed' directly (full consumption) without delta_consumed and without explicit quantity:
                // set quantity = 0!
                quantity = 0;
              }

              await db.prepare(`
                UPDATE products SET
                  name = ?, category = ?, storage_type = ?, quantity = ?, unit = ?,
                  opened_at = ?, expires_at = ?, notify_before_days = ?, status = ?,
                  updated_at = ?
                WHERE id = ? AND fridge_id = ?
              `).bind(
                name, category, storageType, quantity, unit,
                openedAt, expiresAt, notifyBeforeDays, status,
                now, productId, fridgeId
              ).run();
            }

            const updatedRow = await db.prepare(
              'SELECT id, fridge_id, name, canonical_name, category, barcode, storage_type, quantity, unit, is_discrete, opened_at, expires_at, after_opening_hours, notify_before_days, status, added_by, created_at, updated_at FROM products WHERE id = ? AND fridge_id = ?'
            ).bind(productId, fridgeId).first<any>();

            return jsonResponse({ success: true, product: updatedRow }, 200, corsHeaders);
          } catch (e: any) {
            console.error('[Worker Products] PATCH error:', e);
            return jsonResponse({ error: 'Internal Server Error', code: 'INTERNAL_ERROR' }, 500, corsHeaders);
          }
        }

        // Route: DELETE /api/fridges/:id/products/:productId
        if (request.method === 'DELETE' && productId && productId !== 'batch') {
          const existingProduct = await db.prepare(
            'SELECT id FROM products WHERE id = ? AND fridge_id = ? AND deleted_at IS NULL'
          ).bind(productId, fridgeId).first<any>();

          if (!existingProduct) {
            return jsonResponse({ error: 'Product not found', code: 'PRODUCT_NOT_FOUND' }, 404, corsHeaders);
          }

          const now = new Date().toISOString();
          await db.prepare(
            'UPDATE products SET deleted_at = ?, updated_at = ? WHERE id = ? AND fridge_id = ?'
          ).bind(now, now, productId, fridgeId).run();

          return jsonResponse({ success: true, message: 'Product deleted', id: productId }, 200, corsHeaders);
        }
      }
    }

      // Default 404
      return jsonResponse({ error: 'Not Found', path: url.pathname }, 404, corsHeaders);
    } catch (err) {
      console.error('[Worker Unhandled Error]', err);
      return jsonResponse({ error: 'Internal Server Error', code: 'INTERNAL_ERROR' }, 500, corsHeaders);
    }
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx?: ExecutionContext): Promise<void> {
    console.log(`⏰ [Worker Cron] Scheduled event triggered: cron=${event?.cron}, scheduledTime=${event?.scheduledTime}`);
    const promise = runDailyDigestNotifications(env);
    if (ctx?.waitUntil) {
      ctx.waitUntil(promise);
    }
    await promise;
  }
};

