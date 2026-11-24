import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';

/** Kategori menu outlet (urutan tampil & gambar di kasir). */
export interface MenuCategory {
  id: number;
  name: string;
  sort_order: number;
  image?: string | null;
  items_count: number;
}

export function useMenuCategories(storeId?: string | number | null, enabled = true) {
  return useQuery<MenuCategory[]>({
    queryKey: ['menu-categories', storeId ?? 'mine'],
    queryFn: async () => (await api.get('/menu-categories', { params: storeId ? { store_id: storeId } : {} })).data,
    enabled,
    staleTime: 1000 * 60,
  });
}

/**
 * Urutkan item mengikuti urutan kategori lalu urutan menu (sort_order),
 * terakhir nama. Kategori yang belum terdaftar ditaruh paling akhir.
 */
export function sortByMenuOrder<T extends { category: string; name: string; sort_order?: number | null }>(
  items: T[],
  categories: MenuCategory[],
): T[] {
  const rank = new Map(categories.map((c, i) => [c.name.toLowerCase(), i]));
  const catRank = (name: string) => rank.get((name ?? '').toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
  return [...items].sort((a, b) =>
    catRank(a.category) - catRank(b.category)
    || (a.category ?? '').localeCompare(b.category ?? '')
    || (a.sort_order ?? 0) - (b.sort_order ?? 0)
    || a.name.localeCompare(b.name)
  );
}

/** Kelompokkan item (yang sudah terurut) per kategori, menjaga urutan. */
export function groupByCategory<T extends { category: string }>(items: T[], categories: MenuCategory[]) {
  const groups: Array<{ name: string; category?: MenuCategory; items: T[] }> = [];
  const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.name === item.category) {
      last.items.push(item);
    } else {
      groups.push({ name: item.category, category: byName.get((item.category ?? '').toLowerCase()), items: [item] });
    }
  }
  return groups;
}
