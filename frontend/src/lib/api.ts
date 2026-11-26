import type {
  ApiResponse,
  FridgeSpace,
  FridgeSummary,
  InviteResult,
  ClaimResult,
  ProductItem,
  FridgePresetItem,
  ShoppingItem,
} from '@/types';
import { logger } from '@/lib/logger';

const CACHED_INIT_DATA_KEY = 'smart_fridge_cached_init_data';

/**
 * Retrieves raw Telegram initData string for authorization with session persistence
 */
export function getTelegramInitData(): string {
  if (typeof window === 'undefined') return '';

  // Security: Narrow replay window and avoid eternal storage in localStorage
  try {
    localStorage.removeItem(CACHED_INIT_DATA_KEY);
  } catch {
    // ignore storage removal errors
  }

  let found = '';

  // 1. Native Telegram.WebApp
  if (window.Telegram?.WebApp?.initData) {
    found = window.Telegram.WebApp.initData;
  }

  // 2. Query / Hash parameters
  if (!found) {
    try {
      const searchRaw = window.location.search.startsWith('?')
        ? window.location.search.slice(1)
        : window.location.search;
      const hashRaw = window.location.hash.startsWith('#')
        ? window.location.hash.slice(1)
        : window.location.hash;

      const sources = [searchRaw, hashRaw];
      for (const raw of sources) {
        if (!raw) continue;
        // Direct tgWebAppData parameter extraction
        const match = raw.match(/tgWebAppData=([^&]+)/);
        if (match && match[1]) {
          try {
            const decoded = decodeURIComponent(match[1]);
            if (decoded.includes('hash=')) {
              found = decoded;
              break;
            }
          } catch {
            // Ignore URI malformed errors
          }
        }
        // Direct hash containing initData fields
        if (raw.includes('hash=') && raw.includes('auth_date=')) {
          const parts = raw.split('&').filter((p) => !p.startsWith('tgWebApp'));
          if (parts.length > 0) {
            found = parts.join('&');
            break;
          }
        }
      }
    } catch {
      // ignore URL parsing errors
    }
  }

  // Clean trailing or leading #, ?
  if (found) {
    found = found.replace(/^[#?]/, '').trim();
  }

  // 3. Cache persistence (sessionStorage ONLY to narrow replay window)
  if (found && found.includes('hash=')) {
    try {
      sessionStorage.setItem(CACHED_INIT_DATA_KEY, found);
    } catch {
      // ignore storage write errors
    }
    return found;
  }

  // 4. Fallback to cached value from current session
  try {
    const sessionCached = sessionStorage.getItem(CACHED_INIT_DATA_KEY);
    if (sessionCached && sessionCached.includes('hash=')) return sessionCached;
  } catch {
    // ignore storage read errors
  }

  return found || '';
}

export const PRIMARY_WORKER_API = 'https://smart-fridge-edge-gateway.aghaskdbbb.workers.dev/api';

const activeBaseUrl = (import.meta.env.VITE_API_BASE_URL || PRIMARY_WORKER_API).replace(/\/+$/, '');

export function getApiBaseUrl(): string {
  return activeBaseUrl;
}

export function buildUrl(base: string, endpoint: string): string {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  if (base.endsWith('/api') && cleanEndpoint.startsWith('/api')) {
    return `${base}${cleanEndpoint.slice(4)}`;
  }
  if (!base.endsWith('/api') && !cleanEndpoint.startsWith('/api')) {
    return `${base}/api${cleanEndpoint}`;
  }
  return `${base}${cleanEndpoint}`;
}

/**
 * Normalizes API endpoint URL ensuring /api prefix is always present.
 */
export function getApiUrl(endpoint: string): string {
  return buildUrl(activeBaseUrl, endpoint);
}

/**
 * Base fetch wrapper with Telegram WebApp Authorization headers
 */
async function request<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<ApiResponse<T>> {
  const initData = getTelegramInitData();
  const hasNonAscii = initData ? Array.from(initData).some((c) => c.charCodeAt(0) > 127) : false;
  const safeInitData = hasNonAscii ? encodeURI(initData) : initData;
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...(safeInitData
      ? {
          'X-Telegram-Init-Data': safeInitData,
          Authorization: `tma ${safeInitData}`,
        }
      : {}),
    ...options.headers,
  };

  const url = buildUrl(activeBaseUrl, endpoint);
  logger.info('API', `--> ${options.method || 'GET'} ${url} (hasInitData: ${Boolean(initData)})`);

  try {
    const response = await fetch(url, {
      ...options,
      headers,
    });
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      const errMsg = data?.error || `HTTP error ${response.status}: ${response.statusText}`;
      const errCode = data?.code || `HTTP_${response.status}`;
      logger.error('API', `<-- ${response.status} ${url}: ${errMsg}`);
      if (typeof window !== 'undefined' && (response.status === 401 || errCode === 'AUTH_EXPIRED')) {
        window.dispatchEvent(
          new CustomEvent('smart_fridge_auth_expired', {
            detail: { code: errCode, error: errMsg },
          })
        );
      }
      return {
        success: false,
        error: errMsg,
        code: errCode,
        status: response.status,
      };
    }

    logger.info('API', `<-- ${response.status} ${url}`);
    return {
      success: true,
      data: data as T,
    };
  } catch (error) {
    const netErr = error instanceof Error ? error.message : 'Network request failed';
    logger.error('API', `<-- Network Exception for ${url}: ${netErr}`);
    return {
      success: false,
      error: netErr,
      code: 'NETWORK_ERROR',
    };
  }
}

export const api = {
  /**
   * Check Cloudflare Worker health status
   */
  async checkHealth(): Promise<ApiResponse<{ status: string; timestamp?: string }>> {
    return request<{ status: string; timestamp?: string }>('/health', {
      method: 'GET',
    });
  },

  /**
   * Validate Telegram initData HMAC hash and obtain session info
   */
  async validateAuth(): Promise<ApiResponse<{ user: unknown; valid: boolean }>> {
    return request<{ user: unknown; valid: boolean }>('/auth/validate', {
      method: 'POST',
      body: JSON.stringify({ initData: getTelegramInitData() }),
    });
  },

  /**
   * Get all fridges accessible to current Telegram user (creates default if none)
   * GET /api/fridges/my
   */
  async getMyFridges(): Promise<ApiResponse<{ fridges: FridgeSummary[] }>> {
    return request<{ fridges: FridgeSummary[] }>('/fridges/my', {
      method: 'GET',
    });
  },

  /**
   * Fetch full fridge space details
   * GET /api/fridges/:id
   */
  async getFridge(fridgeId: string): Promise<ApiResponse<FridgeSpace>> {
    return request<FridgeSpace>(`/fridges/${encodeURIComponent(fridgeId)}`, {
      method: 'GET',
    });
  },

  /**
   * Fetch product inventory for a specific fridge
   * GET /api/fridges/:id/products
   */
  async getFridgeProducts(fridgeId: string): Promise<ApiResponse<{ products: ProductItem[] }>> {
    return request<{ products: ProductItem[] }>(
      `/fridges/${encodeURIComponent(fridgeId)}/products`,
      {
        method: 'GET',
      }
    );
  },

  /**
   * Add a product to the fridge
   * POST /api/fridges/:id/products
   */
  async addProduct(
    fridgeId: string,
    product: Partial<ProductItem>
  ): Promise<ApiResponse<{ product: ProductItem }>> {
    return request<{ product: ProductItem }>(
      `/fridges/${encodeURIComponent(fridgeId)}/products`,
      {
        method: 'POST',
        body: JSON.stringify(product),
      }
    );
  },

  /**
   * Update product (status, quantity, opened_at, expires_at, etc.)
   * PATCH /api/fridges/:id/products/:productId
   */
  async updateProduct(
    fridgeId: string,
    productId: string,
    updates: Partial<ProductItem> & { delta_consumed?: number }
  ): Promise<ApiResponse<{ product: ProductItem }>> {
    return request<{ product: ProductItem }>(
      `/fridges/${encodeURIComponent(fridgeId)}/products/${encodeURIComponent(productId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }
    );
  },

  /**
   * Soft-delete product
   * DELETE /api/fridges/:id/products/:productId
   */
  async deleteProduct(
    fridgeId: string,
    productId: string
  ): Promise<ApiResponse<{ message: string; id: string }>> {
    return request<{ message: string; id: string }>(
      `/fridges/${encodeURIComponent(fridgeId)}/products/${encodeURIComponent(productId)}`,
      {
        method: 'DELETE',
      }
    );
  },

  /**
   * Create invitation link for family members
   * POST /api/fridges/:id/invites
   */
  async createInvite(fridgeId: string): Promise<ApiResponse<InviteResult>> {
    return request<InviteResult>(`/fridges/${encodeURIComponent(fridgeId)}/invites`, {
      method: 'POST',
    });
  },

  /**
   * Claim invitation code and join fridge
   * POST /api/invites/:code/claim
   */
  async claimInvite(code: string): Promise<ApiResponse<ClaimResult>> {
    return request<ClaimResult>(`/invites/${encodeURIComponent(code)}/claim`, {
      method: 'POST',
    });
  },

  /**
   * Send test morning notification to user's Telegram chat
   * POST /api/notify/test
   */
  async sendTestNotification(): Promise<ApiResponse<{ delivered: boolean; itemsCount: number }>> {
    return request<{ delivered: boolean; itemsCount: number }>('/notify/test', {
      method: 'POST',
    });
  },

  /**
   * Get frequent family presets
   * GET /api/fridges/:id/presets
   */
  async getFridgePresets(fridgeId: string): Promise<ApiResponse<{ presets: FridgePresetItem[] }>> {
    return request<{ presets: FridgePresetItem[] }>(`/fridges/${encodeURIComponent(fridgeId)}/presets`, {
      method: 'GET',
    });
  },

  /**
   * Batch insert products
   * POST /api/fridges/:id/products/batch
   */
  async addProductsBatch(
    fridgeId: string,
    items: Partial<ProductItem>[]
  ): Promise<ApiResponse<{ count: number; products: ProductItem[] }>> {
    return request<{ count: number; products: ProductItem[] }>(
      `/fridges/${encodeURIComponent(fridgeId)}/products/batch`,
      {
        method: 'POST',
        body: JSON.stringify({ items }),
      }
    );
  },

  /**
   * Get shopping list items
   * GET /api/fridges/:id/shopping
   */
  async getShoppingItems(fridgeId: string): Promise<ApiResponse<{ items: ShoppingItem[] }>> {
    return request<{ items: ShoppingItem[] }>(`/fridges/${encodeURIComponent(fridgeId)}/shopping`, {
      method: 'GET',
    });
  },

  /**
   * Add item to shopping list
   * POST /api/fridges/:id/shopping
   */
  async addShoppingItem(
    fridgeId: string,
    item: Partial<ShoppingItem>
  ): Promise<ApiResponse<{ item: ShoppingItem }>> {
    return request<{ item: ShoppingItem }>(`/fridges/${encodeURIComponent(fridgeId)}/shopping`, {
      method: 'POST',
      body: JSON.stringify(item),
    });
  },

  /**
   * Update shopping list item (check/uncheck, rename, etc.)
   * PATCH /api/fridges/:id/shopping/:itemId
   */
  async updateShoppingItem(
    fridgeId: string,
    itemId: string,
    updates: Partial<ShoppingItem>
  ): Promise<ApiResponse<{ item: ShoppingItem }>> {
    return request<{ item: ShoppingItem }>(
      `/fridges/${encodeURIComponent(fridgeId)}/shopping/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(updates),
      }
    );
  },

  /**
   * Delete item from shopping list
   * DELETE /api/fridges/:id/shopping/:itemId
   */
  async deleteShoppingItem(fridgeId: string, itemId: string): Promise<ApiResponse<{ id: string }>> {
    return request<{ id: string }>(
      `/fridges/${encodeURIComponent(fridgeId)}/shopping/${encodeURIComponent(itemId)}`,
      {
        method: 'DELETE',
      }
    );
  },

  /**
   * Transfer checked shopping items into fridge inventory
   * POST /api/fridges/:id/shopping/transfer
   */
  async transferShoppingItems(
    fridgeId: string,
    body?: { items?: Array<{ id: string; target_product_id?: string }> }
  ): Promise<ApiResponse<{ count: number; products: ProductItem[] }>> {
    return request<{ count: number; products: ProductItem[] }>(
      `/fridges/${encodeURIComponent(fridgeId)}/shopping/transfer`,
      {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      }
    );
  },
};
