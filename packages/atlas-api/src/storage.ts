import { host } from "./host.js";

import { AtlasApiError } from "./errors.js";

export interface StorageListOptions {
  prefix: string;
  cursor?: string;
  limit?: number;
  includeValues?: boolean;
}

export interface StorageListItem<T = unknown> {
  key: string;
  value?: T;
  oversized: boolean;
}

export interface StorageListPage<T = unknown> {
  items: Array<StorageListItem<T>>;
  nextCursor?: string;
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit < 0x80) bytes += 1;
    else if (codeUnit < 0x800) bytes += 2;
    else if (
      codeUnit >= 0xd800
      && codeUnit <= 0xdbff
      && index + 1 < value.length
      && value.charCodeAt(index + 1) >= 0xdc00
      && value.charCodeAt(index + 1) <= 0xdfff
    ) {
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

export const LocalStorage = {
  getItem: <T = string>(key: string) => host.request<T | undefined>("storage.read", { key }),
  setItem: (key: string, value: unknown) => host.request<void>("storage.write", { key, value }),
  removeItem: (key: string) => host.request<void>("storage.write", { key, remove: true }),
  allItems: () => host.request<Record<string, string>>("storage.read", { all: true }),
  clear: () => host.request<void>("storage.write", { clear: true }),
  listItems<T = unknown>(options: StorageListOptions): Promise<StorageListPage<T>> {
    const limit = options.limit ?? 25;
    if (typeof options.prefix !== "string" || utf8Length(options.prefix) > 1_024) {
      return Promise.reject(new AtlasApiError(
        "invalid-argument",
        "prefix must be at most 1024 UTF-8 bytes",
      ));
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      return Promise.reject(new AtlasApiError(
        "invalid-argument",
        "limit must be 1 through 50",
      ));
    }
    return host.request<StorageListPage<T>>("storage.list", {
      prefix: options.prefix,
      cursor: options.cursor,
      limit,
      includeValues: options.includeValues ?? false,
    });
  },
};
export class Cache {
  constructor(readonly namespace = "default", readonly capacity = 10 * 1024 * 1024) {}
  get<T = string>(key: string) { return host.request<T | undefined>("storage.cache.read", { namespace: this.namespace, key }); }
  set(key: string, value: unknown) { return host.request<void>("storage.cache.write", { namespace: this.namespace, key, value, capacity: this.capacity }); }
  remove(key: string) { return host.request<void>("storage.cache.write", { namespace: this.namespace, key, remove: true }); }
  clear() { return host.request<void>("storage.cache.write", { namespace: this.namespace, clear: true }); }
}
