import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, ImagePlus, Pencil, Trash2, UtensilsCrossed, X } from 'lucide-react';
import api from '@/lib/api';
import { storageUrl } from '@/lib/utils';
import { MenuCategory, sortByMenuOrder, useMenuCategories } from '@/lib/menuCategories';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';

export interface OrderableMenuItem {
  id: number;
  name: string;
  category: string;
  sort_order?: number | null;
  image?: string | null;
  price: number;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: OrderableMenuItem[];
  storeId?: string | null;
  onChanged: () => void;
}

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Thumbnail bulat-kotak dengan fallback ikon. */
export function MenuThumb({ src, alt, className = 'w-10 h-10' }: { src?: string | null; alt: string; className?: string }) {
  return src ? (
    <img src={storageUrl(src)} alt={alt} className={`${className} rounded-lg object-cover bg-secondary shrink-0`} loading="lazy" />
  ) : (
    <span className={`${className} rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0`} aria-hidden>
      <UtensilsCrossed className="w-1/2 h-1/2" />
    </span>
  );
}

function move<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const target = index + dir;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/**
 * Atur urutan kategori & menu di kasir, plus gambar kategori dan foto menu.
 * Setiap perubahan langsung tersimpan.
 */
export function MenuOrderManager({ open, onOpenChange, items, storeId, onChanged }: Props) {
  const queryClient = useQueryClient();
  const { data: serverCategories = [], refetch } = useMenuCategories(storeId, open);
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [menuList, setMenuList] = useState<OrderableMenuItem[]>([]);
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileTarget = useRef<{ kind: 'category' | 'item'; id: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const params = storeId ? { store_id: storeId } : {};

  useEffect(() => { setCategories(serverCategories.filter((c) => c.items_count > 0)); }, [serverCategories]);
  useEffect(() => {
    if (!selected && categories.length) setSelected(categories[0].name);
  }, [categories, selected]);
  useEffect(() => {
    setMenuList(sortByMenuOrder(items.filter((i) => i.category === selected), categories));
  }, [items, selected, categories]);

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['menu-categories'] });
    refetch();
    onChanged();
  };
  const fail = (e: any, msg: string) => toast.error(e?.response?.data?.message || msg);

  const moveCategory = async (index: number, dir: -1 | 1) => {
    const next = move(categories, index, dir);
    if (next === categories) return;
    setCategories(next);
    try {
      // Kategori tanpa menu tetap disertakan di akhir agar urutannya tidak hilang
      const rest = serverCategories.filter((c) => !next.some((n) => n.id === c.id));
      await api.post('/menu-categories/reorder', { ids: [...next, ...rest].map((c) => c.id), ...params });
      queryClient.invalidateQueries({ queryKey: ['menu-categories'] });
    } catch (e) {
      fail(e, 'Gagal menyimpan urutan kategori');
      setCategories(categories);
    }
  };

  const moveItem = async (index: number, dir: -1 | 1) => {
    const next = move(menuList, index, dir);
    if (next === menuList) return;
    setMenuList(next);
    try {
      await api.post('/menu/reorder', { ids: next.map((i) => i.id) });
      onChanged();
    } catch (e) {
      fail(e, 'Gagal menyimpan urutan menu');
      setMenuList(menuList);
    }
  };

  const pickImage = (kind: 'category' | 'item', id: number) => {
    fileTarget.current = { kind, id };
    fileInput.current?.click();
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = fileTarget.current;
    if (!file || !target) return;
    if (!file.type.startsWith('image/')) return toast.error('Pilih file gambar (JPG/PNG/WebP)');
    if (file.size > MAX_IMAGE_BYTES) return toast.error('Ukuran gambar maksimal 2MB');

    const form = new FormData();
    form.append('image', file);
    Object.entries(params).forEach(([k, v]) => form.append(k, String(v)));
    setBusy(true);
    try {
      const url = target.kind === 'category' ? `/menu-categories/${target.id}/image` : `/menu/${target.id}/image`;
      await api.post(url, form, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success('Gambar disimpan');
      refreshAll();
    } catch (err) {
      fail(err, 'Gagal mengunggah gambar');
    } finally {
      setBusy(false);
    }
  };

  const removeImage = async (kind: 'category' | 'item', id: number) => {
    setBusy(true);
    try {
      await api.delete(kind === 'category' ? `/menu-categories/${id}/image` : `/menu/${id}/image`, { params });
      refreshAll();
    } catch (e) {
      fail(e, 'Gagal menghapus gambar');
    } finally {
      setBusy(false);
    }
  };

  const saveRename = async () => {
    if (!renaming || !renaming.name.trim()) return;
    try {
      await api.put(`/menu-categories/${renaming.id}`, { name: renaming.name.trim(), ...params });
      if (categories.find((c) => c.id === renaming.id)?.name === selected) setSelected(renaming.name.trim());
      setRenaming(null);
      refreshAll();
    } catch (e) {
      fail(e, 'Gagal mengganti nama kategori');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display">Urutan & Gambar Menu</DialogTitle>
          <DialogDescription>
            Urutan ini dipakai di halaman Kasir: kategori dari atas ke bawah, lalu menu di dalam tiap kategori.
          </DialogDescription>
        </DialogHeader>
        <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={onFile} />

        <div className="grid md:grid-cols-[280px_1fr] gap-5">
          {/* Kategori */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">1. Urutan kategori</p>
            {categories.length === 0 && <p className="text-sm text-muted-foreground">Belum ada kategori.</p>}
            {categories.map((cat, i) => {
              const active = cat.name === selected;
              return (
                <div
                  key={cat.id}
                  className={`rounded-lg border-2 p-2 flex items-center gap-2 cursor-pointer ${active ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'}`}
                  onClick={() => setSelected(cat.name)}
                >
                  <span className="w-5 text-center text-xs font-bold text-muted-foreground tabular-nums">{i + 1}</span>
                  <button
                    type="button"
                    className="relative group"
                    onClick={(e) => { e.stopPropagation(); pickImage('category', cat.id); }}
                    aria-label={`Ganti gambar kategori ${cat.name}`}
                    disabled={busy}
                  >
                    <MenuThumb src={cat.image} alt={cat.name} />
                    <span className="absolute inset-0 rounded-lg bg-black/40 text-white opacity-0 group-hover:opacity-100 flex items-center justify-center">
                      <ImagePlus className="w-4 h-4" />
                    </span>
                  </button>
                  <div className="flex-1 min-w-0">
                    {renaming?.id === cat.id ? (
                      <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                        <Input className="h-7 text-sm" autoFocus value={renaming.name}
                          onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                          onKeyDown={(e) => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setRenaming(null); }} />
                        <button type="button" onClick={saveRename} aria-label="Simpan nama"><Check className="w-4 h-4 text-success" /></button>
                        <button type="button" onClick={() => setRenaming(null)} aria-label="Batal"><X className="w-4 h-4" /></button>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm font-medium truncate">{cat.name}</p>
                        <p className="text-[11px] text-muted-foreground">{cat.items_count} menu</p>
                      </>
                    )}
                  </div>
                  <div className="flex flex-col" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="p-0.5 rounded hover:bg-secondary disabled:opacity-30" disabled={i === 0} onClick={() => moveCategory(i, -1)} aria-label={`Naikkan ${cat.name}`}>
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" className="p-0.5 rounded hover:bg-secondary disabled:opacity-30" disabled={i === categories.length - 1} onClick={() => moveCategory(i, 1)} aria-label={`Turunkan ${cat.name}`}>
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {renaming?.id !== cat.id && (
                    <div className="flex flex-col" onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="p-0.5 rounded hover:bg-secondary" onClick={() => setRenaming({ id: cat.id, name: cat.name })} aria-label={`Ganti nama ${cat.name}`}>
                        <Pencil className="w-3.5 h-3.5 text-muted-foreground" />
                      </button>
                      {cat.image && (
                        <button type="button" className="p-0.5 rounded hover:bg-secondary" onClick={() => removeImage('category', cat.id)} aria-label={`Hapus gambar ${cat.name}`}>
                          <Trash2 className="w-3.5 h-3.5 text-destructive" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Menu di kategori terpilih */}
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">2. Urutan menu {selected ? `— ${selected}` : ''}</p>
            {menuList.map((item, i) => (
              <div key={item.id} className="rounded-lg border p-2 flex items-center gap-3">
                <span className="w-5 text-center text-xs font-bold text-muted-foreground tabular-nums">{i + 1}</span>
                <button type="button" className="relative group" onClick={() => pickImage('item', item.id)} disabled={busy} aria-label={`Ganti foto ${item.name}`}>
                  <MenuThumb src={item.image} alt={item.name} className="w-14 h-14" />
                  <span className="absolute inset-0 rounded-lg bg-black/40 text-white opacity-0 group-hover:opacity-100 flex items-center justify-center">
                    <ImagePlus className="w-5 h-5" />
                  </span>
                </button>
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{item.name}</p>
                  <p className="text-xs text-muted-foreground">{item.image ? 'Klik foto untuk mengganti' : 'Klik kotak untuk menambah foto'}</p>
                </div>
                {item.image && (
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => removeImage('item', item.id)} aria-label={`Hapus foto ${item.name}`}>
                    <Trash2 className="w-4 h-4 text-destructive" />
                  </Button>
                )}
                <div className="flex gap-1">
                  <Button size="icon" variant="outline" className="h-8 w-8" disabled={i === 0} onClick={() => moveItem(i, -1)} aria-label={`Naikkan ${item.name}`}>
                    <ArrowUp className="w-4 h-4" />
                  </Button>
                  <Button size="icon" variant="outline" className="h-8 w-8" disabled={i === menuList.length - 1} onClick={() => moveItem(i, 1)} aria-label={`Turunkan ${item.name}`}>
                    <ArrowDown className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            ))}
            {selected && menuList.length === 0 && <p className="text-sm text-muted-foreground">Tidak ada menu di kategori ini.</p>}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
