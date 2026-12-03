import { DefaultPageSize } from "./validation.js";

export interface PageRequest {
  page?: number | undefined;
  pageSize?: number | undefined;
}

export interface Paged<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
}

export interface PageWindow {
  page: number;
  size: number;
  offset: number;
}

export function pageWindow(request: PageRequest): PageWindow {
  const page = request.page ?? 1;
  const size = request.pageSize ?? DefaultPageSize;
  return { page, size, offset: (page - 1) * size };
}

export function paged<T>(items: T[], page: number, pageSize: number, totalCount: number): Paged<T> {
  const totalPages = totalCount === 0 ? 0 : Math.ceil(totalCount / pageSize);
  return {
    items,
    page,
    pageSize,
    totalCount,
    totalPages,
    hasPreviousPage: page > 1,
    hasNextPage: page < totalPages,
  };
}

export function pageOf<T>(source: readonly T[], request: PageRequest): Paged<T> {
  const { page, size, offset } = pageWindow(request);
  return paged(source.slice(offset, offset + size), page, size, source.length);
}

export function mapPage<T, R>(page: Paged<T>, map: (item: T) => R): Paged<R> {
  return { ...page, items: page.items.map(map) };
}
