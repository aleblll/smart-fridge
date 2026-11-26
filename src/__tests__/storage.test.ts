import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import type { ProductItem } from '@/types';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

const listeners = new Map<string, Set<(e: any) => void>>();
const mockLocalStorage = createMemoryStorage();
const mockSessionStorage = createMemoryStorage();
const fetchMock = vi.fn();

class PolyfillCustomEvent<T = unknown> {
  type: string;
  detail: T;
  constructor(type: string, init?: { detail?: T }) {
    this.type = type;
    this.detail = init?.detail as T;
  }
}

let storage: typeof import('@/lib/storage').storage;

beforeAll(async () => {
  const mockWindow = {
    location: { search: '', hash: '', reload: vi.fn() },
    localStorage: mockLocalStorage,
    sessionStorage: mockSessionStorage,
    Telegram: { WebApp: { initData: 'auth_date=1700000000&hash=abc&user=%7B%22id%22%3A1%7D' } },
    addEventListener(type: string, fn: (e: any) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (e: any) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event: { type: string }) {
      listeners.get(event.type)?.forEach((fn) => fn(event));
      return true;
    },
  };

  vi.stubGlobal('window', mockWindow);
  vi.stubGlobal('localStorage', mockLocalStorage);
  vi.stubGlobal('sessionStorage', mockSessionStorage);
  vi.stubGlobal('CustomEvent', PolyfillCustomEvent);
  vi.stubGlobal('fetch', fetchMock);

  const mod = await import('@/lib/storage');
  storage = mod.storage;
});

function makeProduct(overrides: Partial<ProductItem> = {}): ProductItem {
  return {
    id: 'prod-1',
    fridge_id: 'fridge-1',
    name: 'Молоко',
    canonical_name: 'молоко',
    category: 'Молочная продукция',
    storage_type: 'fridge',
    quantity: 3,
    unit: 'шт',
    is_discrete: 1,
    opened_at: null,
    expires_at: '2026-12-10',
    notify_before_days: 2,
    status: 'active',
    added_by: 1,
    created_at: '2026-11-26T10:00:00.000Z',
    updated_at: '2026-11-26T10:00:00.000Z',
    ...overrides,
  };
}

describe('Frontend Offline Queue & Sync Storage', () => {
  beforeEach(() => {
    mockLocalStorage.clear();
    mockSessionStorage.clear();
    listeners.delete('smart_fridge_auth_expired');
    listeners.delete('smart_fridge_toast');
    fetchMock.mockReset();
  });

  it('sends delta_consumed in online PATCH body instead of empty {} (regression test)', async () => {
    const initial = makeProduct({ quantity: 3 });
    storage.saveProductsLocally('fridge-1', [initial]);

    const serverProduct = makeProduct({ quantity: 2 });
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true, product: serverProduct }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const updated = await storage.updateProduct('fridge-1', 'prod-1', { delta_consumed: 1 });
    expect(updated?.quantity).toBe(2);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, reqInit] = fetchMock.mock.calls[0];
    expect(reqInit.method).toBe('PATCH');
    expect(JSON.parse(reqInit.body as string)).toEqual({ delta_consumed: 1 });
    expect(storage.getMutationQueue()).toEqual([]);
  });

  it.each([
    { label: '500 Internal Server Error', status: 500, body: { error: 'Server error' } },
    { label: '429 Too Many Requests', status: 429, body: { error: 'Rate limit', code: 'RATE_LIMIT_EXCEEDED' } },
    { label: '408 Request Timeout', status: 408, body: { error: 'Timeout' } },
  ])('processMutationQueue retains mutations on $label', async ({ status, body }) => {
    storage.enqueueMutation({
      id: 'mut-retry-1',
      type: 'UPDATE',
      fridgeId: 'fridge-1',
      productId: 'prod-1',
      payload: { delta_consumed: 1 },
      timestamp: Date.now(),
    });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await storage.processMutationQueue();
    const queue = storage.getMutationQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].id).toBe('mut-retry-1');
  });

  it('processMutationQueue retains mutations on NETWORK_ERROR', async () => {
    storage.enqueueMutation({
      id: 'mut-net-1',
      type: 'DELETE',
      fridgeId: 'fridge-1',
      productId: 'prod-1',
      timestamp: Date.now(),
    });

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await storage.processMutationQueue();
    const queue = storage.getMutationQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].id).toBe('mut-net-1');
  });

  it('processMutationQueue retains mutations on 401 AUTH_EXPIRED and dispatches smart_fridge_auth_expired', async () => {
    const authEvents: any[] = [];
    window.addEventListener('smart_fridge_auth_expired', (e: any) => authEvents.push(e.detail));

    storage.enqueueMutation({
      id: 'mut-auth-1',
      type: 'UPDATE',
      fridgeId: 'fridge-1',
      productId: 'prod-1',
      payload: { delta_consumed: 1 },
      timestamp: Date.now(),
    });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Unauthorized: auth date expired', code: 'AUTH_EXPIRED' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await storage.processMutationQueue();
    const queue = storage.getMutationQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].id).toBe('mut-auth-1');
    expect(authEvents.length).toBeGreaterThanOrEqual(1);
    expect(authEvents[0].code).toBe('AUTH_EXPIRED');
  });

  it.each([
    { label: '404 Not Found', status: 404, body: { error: 'Product not found', code: 'PRODUCT_NOT_FOUND' } },
    { label: '400 Bad Request', status: 400, body: { error: 'Invalid payload', code: 'INVALID_PAYLOAD' } },
  ])('processMutationQueue discards mutations on $label and dispatches smart_fridge_toast', async ({ status, body }) => {
    const toastEvents: any[] = [];
    window.addEventListener('smart_fridge_toast', (e: any) => toastEvents.push(e.detail));

    storage.enqueueMutation({
      id: `mut-${status}`,
      type: 'UPDATE',
      fridgeId: 'fridge-1',
      productId: 'prod-1',
      payload: { delta_consumed: 1 },
      timestamp: Date.now(),
    });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await storage.processMutationQueue();
    expect(storage.getMutationQueue()).toEqual([]);
    expect(toastEvents).toHaveLength(1);
    expect(toastEvents[0].message).toContain(body.error);
  });
});
