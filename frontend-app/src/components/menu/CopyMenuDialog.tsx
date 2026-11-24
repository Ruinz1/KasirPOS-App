import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, ImageOff, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { storageUrl } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatCurrency } from '@/utils/calculations';
import { useOutlets } from '@/components/layout/OutletSwitcher';

interface SourceItem {
  id: number;
  name: string;
  category: string | null;
  price: number;
  image: string | null;
  uses_ingredients: boolean;
  ingredients_count: number;
  parent_id: number | null;
  exists: boolean;
}

interface CopyResult {
  copied: number;
  skipped: number;
  skipped_names: string[];
  ingredients_created: number;
  ingredients_matched: number;
  images_copied: number;
  source: string;
  target: string;
}

/**
 * Salin menu dari outlet lain (milik owner yang sama) ke outlet aktif.
 * Resep, kategori, urutan, gambar & varian ikut; stok default tidak ikut.
 */
export function CopyMenuDialog({
  open,
  onOpenChange,
  onCopied,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCopied: () => void;
}) {
  const { data: outletsData } = useOutlets(open);
  const activeId = outletsData?.active_store_id ?? null;
  const sources = (outletsData?.outlets ?? []).filter((o) => o.id !== activeId);
  const activeName = outletsData?.outlets.find((o) => o.id === activeId)?.name;

  const [sourceId, setSourceId] = useState<string>('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [includeStock, setIncludeStock] = useState(false);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  // Default: outlet sebelumnya (paling baru selain outlet aktif)
  useEffect(() => {
    if (open && !sourceId && sources.length) setSourceId(String(sources[sources.length - 1].id));
  }, [open, sources, sourceId]);

  const { data, isLoading } = useQuery<{ items: SourceItem[] }>({
    queryKey: ['outlet-menu-items', sourceId, activeId],
    queryFn: async () => (await api.get(`/outlets/${sourceId}/menu-items`)).data,
    enabled: open && !!sourceId,
  });
  const items = data?.items ?? [];

  // Default terpilih: semua menu yang belum ada di outlet ini
  useEffect(() => {
    setSelected(new Set(items.filter((i) => !i.exists).map((i) => i.id)));
  }, [data]);

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, SourceItem[]>();
    for (const it of items) {
      if (q && !it.name.toLowerCase().includes(q)) continue;
      const k = it.category || 'Tanpa kategori';
      map.set(k, [...(map.get(k) ?? []), it]);
    }
    return [...map.entries()];
  }, [items, search]);

  const toggle = (ids: number[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return next;
    });

  const submit = async () => {
    setSaving(true);
    try {
      const { data: res } = await api.post<CopyResult>('/outlets/copy-menu', {
        source_store_id: Number(sourceId),
        menu_item_ids: [...selected],
        include_stock: includeStock,
        skip_existing: true,
      });
      const extra = [
        res.skipped ? `${res.skipped} dilewati karena sudah ada` : null,
        res.ingredients_created ? `${res.ingredients_created} bahan baru dibuat (stok 0)` : null,
      ].filter(Boolean).join(' · ');
      toast.success(`${res.copied} menu disalin dari ${res.source}${extra ? ` — ${extra}` : ''}`, { duration: 7000 });
      onCopied();
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Gagal menyalin menu');
    } finally {
      setSaving(false);
    }
  };

  const newCount = items.filter((i) => !i.exists).length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Copy className="w-5 h-5 text-primary" />Salin Menu dari Outlet Lain</DialogTitle>
        </DialogHeader>

        {sources.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">Belum ada outlet lain untuk disalin menunya.</p>
        ) : (
          <div className="flex flex-col gap-3 min-h-0">
            <div className="grid sm:grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Dari outlet</label>
                <Select value={sourceId} onValueChange={setSourceId}>
                  <SelectTrigger><SelectValue placeholder="Pilih outlet" /></SelectTrigger>
                  <SelectContent>
                    {sources.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">Ke outlet</label>
                <div className="h-10 px-3 flex items-center rounded-md border bg-secondary/40 text-sm font-medium">{activeName ?? 'Outlet aktif'}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Input className="h-9 flex-1 min-w-[160px]" placeholder="Cari menu..." value={search} onChange={(e) => setSearch(e.target.value)} />
              <Button size="sm" variant="outline" onClick={() => toggle(items.filter((i) => !i.exists).map((i) => i.id), true)}>Pilih semua baru ({newCount})</Button>
              <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Kosongkan</Button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border divide-y max-h-[45vh]">
              {isLoading ? (
                <div className="py-10 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
              ) : groups.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">Tidak ada menu.</p>
              ) : groups.map(([cat, list]) => {
                const selectable = list.filter((i) => !i.exists).map((i) => i.id);
                const allOn = selectable.length > 0 && selectable.every((id) => selected.has(id));
                return (
                  <div key={cat}>
                    <label className="flex items-center gap-2 px-3 py-2 bg-secondary/50 text-xs font-semibold uppercase tracking-wide cursor-pointer">
                      <input type="checkbox" className="h-4 w-4 accent-primary" checked={allOn} disabled={!selectable.length}
                        onChange={(e) => toggle(selectable, e.target.checked)} />
                      {cat} <span className="font-normal normal-case text-muted-foreground">({list.length})</span>
                    </label>
                    {list.map((it) => (
                      <label key={it.id} className={`flex items-center gap-3 px-3 py-2 ${it.exists ? 'opacity-50' : 'cursor-pointer hover:bg-secondary/30'}`}>
                        <input type="checkbox" className="h-4 w-4 accent-primary" disabled={it.exists}
                          checked={selected.has(it.id)} onChange={(e) => toggle([it.id], e.target.checked)} />
                        {it.image ? (
                          <img src={storageUrl(it.image)} alt="" className="w-9 h-9 rounded object-cover shrink-0" />
                        ) : (
                          <div className="w-9 h-9 rounded bg-secondary flex items-center justify-center shrink-0"><ImageOff className="w-4 h-4 text-muted-foreground" /></div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium truncate">{it.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {formatCurrency(it.price)}
                            {it.ingredients_count > 0 && ` · resep ${it.ingredients_count} bahan`}
                          </p>
                        </div>
                        {it.exists && <span className="text-[11px] font-medium text-muted-foreground shrink-0">Sudah ada</span>}
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div>
                <p className="text-sm font-medium">Ikut salin stok</p>
                <p className="text-xs text-muted-foreground">Biasanya tidak — stok fisik tiap outlet berbeda. Bahan resep yang belum ada dibuat dengan stok 0.</p>
              </div>
              <Switch checked={includeStock} onCheckedChange={setIncludeStock} />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
              <Button onClick={submit} disabled={saving || selected.size === 0}>
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Salin {selected.size} menu
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
