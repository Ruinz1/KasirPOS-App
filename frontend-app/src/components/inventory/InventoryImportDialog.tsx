import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatCurrency } from '@/utils/calculations';
import { useBusiness } from '@/lib/business';
import { type ImportRow, downloadInventoryTemplate, readInventoryFile } from '@/lib/inventoryImport';

type Mode = 'skip' | 'update' | 'add_stock';

const MODES: { key: Mode; label: string; desc: string }[] = [
  { key: 'skip', label: 'Lewati', desc: 'Barang yang namanya sudah ada tidak diubah' },
  { key: 'add_stock', label: 'Tambah stok', desc: 'Stok di Excel ditambahkan ke stok sekarang (barang masuk)' },
  { key: 'update', label: 'Perbarui', desc: 'Kolom yang diisi di Excel menimpa data sekarang (stok opname)' },
];

/**
 * Impor inventori (stok bahan & inventaris peralatan) dari Excel.
 * Template contoh menyesuaikan jenis usaha; Excel milik toko juga bisa dipakai.
 */
export function InventoryImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}) {
  const { type, typeLabel, store } = useBusiness();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [unknownHeaders, setUnknownHeaders] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>('skip');
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ created: number; updated: number; skipped: number; errors: { row: number; message: string }[] } | null>(null);

  const reset = () => {
    setRows([]);
    setFileName('');
    setUnknownHeaders([]);
    setResult(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const onFile = async (file?: File) => {
    if (!file) return;
    setReading(true);
    setResult(null);
    try {
      const parsed = await readInventoryFile(file);
      setRows(parsed.rows);
      setUnknownHeaders(parsed.unknownHeaders);
      setFileName(file.name);
      if (!parsed.rows.length) toast.error('Tidak ada baris yang terbaca. Pastikan ada kolom "Nama Barang".');
    } catch {
      toast.error('File tidak bisa dibaca. Gunakan .xlsx, .xls atau .csv');
    } finally {
      setReading(false);
    }
  };

  const valid = rows.filter((r) => r.problems.length === 0);
  const stockCount = valid.filter((r) => r.type === 'stock').length;
  const equipCount = valid.length - stockCount;

  const submit = async () => {
    setSaving(true);
    try {
      const payload = valid.map(({ sheet, problems, ...r }) => r);
      const { data } = await api.post('/inventory/import', { rows: payload, on_duplicate: mode });
      setResult(data);
      toast.success(`Impor selesai: ${data.created} baru, ${data.updated} diperbarui, ${data.skipped} dilewati`);
      onImported();
    } catch (e: any) {
      const errs = e.response?.data?.errors;
      toast.error(errs ? 'Ada data yang tidak valid: ' + Object.values(errs).flat().slice(0, 2).join('; ') : e.response?.data?.message || 'Impor gagal');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) reset(); onOpenChange(o); }}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileSpreadsheet className="w-5 h-5 text-success" />Impor Inventori dari Excel</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-4 min-h-0 overflow-y-auto">
          {/* Langkah 1 & 2 */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="rounded-xl border p-4 space-y-2">
              <p className="text-sm font-semibold">1. Siapkan file</p>
              <p className="text-xs text-muted-foreground">
                Pakai template (contoh isi untuk <b>{typeLabel}</b>) atau Excel Anda sendiri — kolom seperti
                "Nama Barang", "Qty", "Satuan", "Harga Beli", "Kondisi" dikenali otomatis.
              </p>
              <Button variant="outline" size="sm" onClick={() => downloadInventoryTemplate(type, typeLabel, store?.name)}>
                <Download className="w-4 h-4 mr-2" />Unduh Template
              </Button>
            </div>
            <div className="rounded-xl border p-4 space-y-2">
              <p className="text-sm font-semibold">2. Pilih file Excel</p>
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
              <Button size="sm" onClick={() => fileRef.current?.click()} disabled={reading}>
                {reading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
                {fileName ? 'Ganti file' : 'Pilih file'}
              </Button>
              {fileName && <p className="text-xs text-muted-foreground truncate">{fileName} · {rows.length} baris terbaca</p>}
            </div>
          </div>

          {rows.length > 0 && !result && (
            <>
              {unknownHeaders.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Kolom tidak dipakai: {unknownHeaders.join(', ')}
                </p>
              )}

              {/* Pratinjau */}
              <div className="rounded-xl border overflow-auto max-h-[38vh]">
                <table className="w-full text-xs">
                  <thead className="bg-secondary/60 sticky top-0">
                    <tr className="text-left">
                      <th className="px-2 py-1.5">Baris</th>
                      <th className="px-2 py-1.5">Nama</th>
                      <th className="px-2 py-1.5">Jenis</th>
                      <th className="px-2 py-1.5">Kategori</th>
                      <th className="px-2 py-1.5 text-right">Stok / Jumlah</th>
                      <th className="px-2 py-1.5 text-right">Harga Satuan</th>
                      <th className="px-2 py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={`${r.sheet}-${r.row}`} className={`border-t ${r.problems.length ? 'bg-destructive/5' : ''}`}>
                        <td className="px-2 py-1 text-muted-foreground whitespace-nowrap">{r.sheet} #{r.row}</td>
                        <td className="px-2 py-1 font-medium">{r.name || '—'}</td>
                        <td className="px-2 py-1">{r.type === 'stock' ? 'Stok' : 'Inventaris'}</td>
                        <td className="px-2 py-1">{r.category ?? <span className="text-muted-foreground">{r.type === 'stock' ? 'Bahan' : 'Peralatan'}</span>}</td>
                        <td className="px-2 py-1 text-right tabular-nums">
                          {r.type === 'stock'
                            ? `${r.current_stock ?? 0} ${r.unit ?? 'pcs'}`
                            : `${r.quantity ?? 1} unit${r.status ? ` · ${r.status}` : ''}`}
                        </td>
                        <td className="px-2 py-1 text-right tabular-nums">
                          {r.price_per_unit !== undefined ? formatCurrency(r.price_per_unit) : r.total_price !== undefined ? `total ${formatCurrency(r.total_price)}` : '—'}
                        </td>
                        <td className="px-2 py-1">
                          {r.problems.length
                            ? <span className="text-destructive">{r.problems.join(', ')}</span>
                            : <span className="text-success">OK</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Langkah 3 */}
              <div className="space-y-2">
                <p className="text-sm font-semibold">3. Jika nama barang sudah ada</p>
                <div className="grid sm:grid-cols-3 gap-2">
                  {MODES.map((m) => (
                    <button key={m.key} onClick={() => setMode(m.key)}
                      className={`rounded-lg border-2 p-2.5 text-left ${mode === m.key ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'}`}>
                      <p className="text-sm font-medium">{m.label}</p>
                      <p className="text-xs text-muted-foreground">{m.desc}</p>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {result && (
            <div className="rounded-xl border p-4 space-y-2">
              <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="w-5 h-5 text-success" />Impor selesai</p>
              <p className="text-sm">{result.created} barang baru · {result.updated} diperbarui · {result.skipped} dilewati</p>
              {result.errors.length > 0 && (
                <div className="text-sm text-destructive space-y-0.5">
                  <p className="flex items-center gap-1 font-medium"><AlertTriangle className="w-4 h-4" />{result.errors.length} baris tidak diimpor:</p>
                  {result.errors.slice(0, 10).map((e, i) => <p key={i} className="text-xs">Baris {e.row}: {e.message}</p>)}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t">
          {rows.length > 0 && !result && (
            <span className="text-sm text-muted-foreground mr-auto">
              {stockCount} stok bahan · {equipCount} inventaris{rows.length - valid.length ? ` · ${rows.length - valid.length} baris bermasalah dilewati` : ''}
            </span>
          )}
          {result ? (
            <>
              <Button variant="outline" onClick={reset}>Impor file lain</Button>
              <Button onClick={() => { reset(); onOpenChange(false); }}>Selesai</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
              <Button onClick={submit} disabled={saving || valid.length === 0}>
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Impor {valid.length} barang
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
