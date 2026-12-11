import { useEffect, useMemo, useState } from 'react';
import api from '@/lib/api';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CheckCircle2, Download, Loader2, Printer, Receipt, RefreshCw, ShieldCheck, Users, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
    type KitchenCategory,
    kitchenColorClasses,
    kitchenColorLabel,
    UNGROUPED_LABEL,
} from '@/lib/kitchenCategory';
import {
    type KitchenPrinterConfig,
    loadKitchenPrinterConfig,
    saveKitchenPrinterConfig,
} from '@/lib/kitchenPrinterMap';
import { listPrinters, printRaw, qzErrorMessage, tryConnectQz } from '@/lib/qzPrinter';
import { buildTestTicket } from '@/lib/escposKitchenTicket';
import { buildCustomerTestReceipt } from '@/lib/escposCustomerReceipt';

interface Props {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Kunci penyimpanan pengaturan (id toko). */
    storeKey: string;
    /** Admin melihat kategori dapur milik toko tertentu. */
    storeIdParam?: string | null;
    onSaved?: (config: KitchenPrinterConfig) => void;
}

/** Nilai Select untuk "tidak dipilih" (Radix Select tidak menerima string kosong). */
const NONE = '__none__';

/** Label nota uji saat mode gabung. */
const SINGLE_LABEL = 'Semua menu';

interface GroupRow {
    key: string;
    label: string;
    color: string;
    categoryNames: string[];
}

/**
 * Atur printer tujuan tiap bagian dapur di laptop ini.
 *
 * Bagian = warna kategori dapur (sama seperti pemecahan "Cetak Terpisah"),
 * karena kategori berwarna sama memang dicetak di satu nota.
 */
export function KitchenPrinterSettings({ open, onOpenChange, storeKey, storeIdParam, onSaved }: Props) {
    const [config, setConfig] = useState<KitchenPrinterConfig>(() => loadKitchenPrinterConfig(storeKey));
    const [categories, setCategories] = useState<KitchenCategory[]>([]);
    const [printers, setPrinters] = useState<string[]>([]);
    const [status, setStatus] = useState<'idle' | 'connecting' | 'connected' | 'failed'>('idle');
    const [testing, setTesting] = useState<string | null>(null);
    /** Sertifikat penandatangan QZ dari server ('' = belum dibuat, null = belum dicek). */
    const [certificate, setCertificate] = useState<string | null>(null);

    const connect = async () => {
        setStatus('connecting');
        const ok = await tryConnectQz();
        if (!ok) {
            setStatus('failed');
            setPrinters([]);
            return;
        }
        try {
            setPrinters(await listPrinters());
            setStatus('connected');
        } catch (err) {
            setStatus('failed');
            toast.error(`Gagal membaca daftar printer: ${qzErrorMessage(err)}`);
        }
    };

    useEffect(() => {
        if (!open) return;
        setConfig(loadKitchenPrinterConfig(storeKey));
        api.get('/qz/certificate', { responseType: 'text', transformResponse: [(d) => d] })
            .then(res => setCertificate(typeof res.data === 'string' ? res.data.trim() : ''))
            .catch(() => setCertificate(''));
        api.get('/kitchen-categories', { params: storeIdParam ? { store_id: storeIdParam } : {} })
            .then(res => setCategories(Array.isArray(res.data) ? res.data : []))
            .catch(() => setCategories([]));
        connect();
    }, [open, storeKey, storeIdParam]);

    /** Satu baris per warna kategori + "Lain-lain" untuk menu tanpa kategori. */
    const rows: GroupRow[] = useMemo(() => {
        const byColor = new Map<string, GroupRow & { sort: number }>();
        categories.forEach(c => {
            const key = `color-${c.color}`;
            const row = byColor.get(key) ?? {
                key, label: kitchenColorLabel(c.color), color: c.color, categoryNames: [], sort: Number(c.sort_order ?? 0),
            };
            row.categoryNames.push(c.name);
            row.sort = Math.min(row.sort, Number(c.sort_order ?? 0));
            byColor.set(key, row);
        });
        const list = Array.from(byColor.values()).sort((a, b) => a.sort - b.sort);
        return [
            ...list,
            { key: 'ungrouped', label: UNGROUPED_LABEL, color: 'slate', categoryNames: ['Menu tanpa kategori dapur'], sort: 0 },
        ];
    }, [categories]);

    // Printer yang tersimpan tapi tidak terdeteksi (mis. Bluetooth belum nyala)
    // tetap ditampilkan supaya pilihannya tidak hilang diam-diam.
    const printerOptions = useMemo(() => {
        const saved = [
            ...Object.values(config.groups),
            config.fallback,
            config.kitchenPrinter,
            config.customerPrinter,
        ].filter(Boolean);
        return Array.from(new Set([...printers, ...saved]));
    }, [printers, config]);

    const setGroupPrinter = (key: string, value: string) => {
        setConfig(prev => {
            const groups = { ...prev.groups };
            if (value === NONE) delete groups[key];
            else groups[key] = value;
            return { ...prev, groups };
        });
    };

    const testPrint = async (printer: string, label: string) => {
        setTesting(printer + label);
        try {
            await printRaw(printer, buildTestTicket(printer, label, config.paperWidth));
            toast.success(`Nota uji dikirim ke ${printer}`);
        } catch (err) {
            toast.error(`${printer}: ${qzErrorMessage(err)}`);
        } finally {
            setTesting(null);
        }
    };

    const testCustomerPrint = async (printer: string) => {
        setTesting(`${printer}customer`);
        try {
            await printRaw(printer, buildCustomerTestReceipt(printer, config.customerPaperWidth));
            toast.success(`Struk uji dikirim ke ${printer}`);
        } catch (err) {
            toast.error(`${printer}: ${qzErrorMessage(err)}`);
        } finally {
            setTesting(null);
        }
    };

    /** Unduh sertifikat sebagai override.crt untuk dipasang di folder QZ Tray. */
    const downloadCertificate = () => {
        if (!certificate) return;
        const url = URL.createObjectURL(new Blob([`${certificate}\n`], { type: 'application/x-x509-ca-cert' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'override.crt';
        a.click();
        URL.revokeObjectURL(url);
    };

    const save = () => {
        saveKitchenPrinterConfig(storeKey, config);
        onSaved?.(config);
        toast.success('Pengaturan printer disimpan di laptop ini');
        onOpenChange(false);
    };

    const printerSelect = (value: string, onChange: (v: string) => void, emptyLabel: string) => (
        <Select value={value || NONE} onValueChange={onChange}>
            <SelectTrigger className="h-9 text-sm">
                <SelectValue placeholder={emptyLabel} />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={NONE}>{emptyLabel}</SelectItem>
                {printerOptions.map(p => (
                    <SelectItem key={p} value={p}>
                        {p}{!printers.includes(p) && status === 'connected' ? ' (tidak terdeteksi)' : ''}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <Printer className="w-5 h-5" /> Pengaturan Printer
                    </DialogTitle>
                    <DialogDescription>
                        Atur printer dapur dan printer struk pelanggan. Nota dikirim langsung ke
                        printernya tanpa dialog print. Pengaturan ini tersimpan di laptop ini saja.
                    </DialogDescription>
                </DialogHeader>

                {/* Status QZ Tray */}
                <div className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
                    status === 'connected' ? 'border-green-300 bg-green-50 dark:border-green-800 dark:bg-green-950/30'
                    : status === 'failed' ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30'
                    : 'bg-muted/40'
                }`}>
                    {status === 'connecting' && <Loader2 className="w-4 h-4 mt-0.5 animate-spin" />}
                    {status === 'connected' && <CheckCircle2 className="w-4 h-4 mt-0.5 text-green-600" />}
                    {status === 'failed' && <XCircle className="w-4 h-4 mt-0.5 text-amber-600" />}
                    <div className="flex-1">
                        {status === 'connecting' && 'Menghubungkan ke QZ Tray…'}
                        {status === 'connected' && `QZ Tray terhubung · ${printers.length} printer terdeteksi`}
                        {status === 'failed' && (
                            <>
                                <p className="font-medium">QZ Tray tidak terhubung</p>
                                <p className="text-xs text-muted-foreground mt-0.5">
                                    Pasang & jalankan QZ Tray (qz.io) di laptop ini, lalu klik Hubungkan ulang.
                                    Selama tidak terhubung, nota dapur tetap dicetak lewat dialog print browser.
                                </p>
                            </>
                        )}
                        {status === 'idle' && 'Belum terhubung'}
                    </div>
                    <Button size="sm" variant="outline" className="h-7 gap-1" onClick={connect} disabled={status === 'connecting'}>
                        <RefreshCw className="w-3 h-3" /> Hubungkan ulang
                    </Button>
                </div>

                {/* Sertifikat: tanpa ini QZ Tray menampilkan popup "Allow" setiap kali. */}
                {certificate !== null && (
                    certificate ? (
                        <div className="rounded-lg border p-3 text-xs space-y-2">
                            <p className="flex items-start gap-2">
                                <ShieldCheck className="w-4 h-4 text-green-600 shrink-0" />
                                <span>
                                    Supaya popup izin QZ Tray tidak muncul terus: unduh sertifikat ini, salin ke
                                    {' '}<code className="px-1 rounded bg-muted">C:\Program Files\QZ Tray\override.crt</code>,
                                    restart QZ Tray, lalu saat popup terakhir centang <strong>Remember this decision</strong> → Allow.
                                </span>
                            </p>
                            <Button size="sm" variant="outline" className="h-7 gap-1" onClick={downloadCertificate}>
                                <Download className="w-3 h-3" /> Unduh override.crt
                            </Button>
                        </div>
                    ) : (
                        <p className="text-xs text-muted-foreground rounded-lg border border-dashed p-2.5">
                            Server belum punya sertifikat QZ, jadi popup izin akan muncul setiap kali.
                            Jalankan <code className="px-1 rounded bg-muted">php artisan qz:certificate</code> di server (lihat PRINTER.md).
                        </p>
                    )
                )}

                <div className="flex items-center gap-2 pt-1 border-t">
                    <Printer className="w-4 h-4 text-muted-foreground" />
                    <p className="text-sm font-semibold">Nota dapur</p>
                </div>

                <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="kp-enabled" className="text-sm">
                        Cetak nota dapur lewat QZ Tray
                        <span className="block text-xs text-muted-foreground font-normal">
                            Matikan untuk kembali ke dialog print browser.
                        </span>
                    </Label>
                    <Switch
                        id="kp-enabled"
                        checked={config.enabled}
                        onCheckedChange={(v) => setConfig(prev => ({ ...prev, enabled: v }))}
                    />
                </div>

                <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="kp-auto" className="text-sm">
                        Cetak otomatis saat pesanan baru disimpan
                        <span className="block text-xs text-muted-foreground font-normal">
                            Nota dapur langsung keluar di tiap bagian begitu kasir menyimpan pesanan.
                        </span>
                    </Label>
                    <Switch
                        id="kp-auto"
                        checked={config.autoPrintNewOrder}
                        disabled={!config.enabled}
                        onCheckedChange={(v) => setConfig(prev => ({ ...prev, autoPrintNewOrder: v }))}
                    />
                </div>

                {/* Dapur satu tempat vs dapur terpisah per bagian. */}
                <div className="space-y-1.5">
                    <Label className="text-sm">Cara memecah nota dapur</Label>
                    <div className="grid grid-cols-2 gap-2">
                        <button
                            type="button"
                            disabled={!config.enabled}
                            onClick={() => setConfig(prev => ({ ...prev, mode: 'single' }))}
                            className={`rounded-lg border p-2.5 text-left transition-colors disabled:opacity-50 ${
                                config.mode === 'single' ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
                            }`}
                        >
                            <span className="block text-xs font-semibold">Satu nota, semua menu</span>
                            <span className="block text-[11px] text-muted-foreground mt-0.5">
                                Semua pesanan jadi 1 nota ke 1 printer dapur.
                            </span>
                        </button>
                        <button
                            type="button"
                            disabled={!config.enabled}
                            onClick={() => setConfig(prev => ({ ...prev, mode: 'group' }))}
                            className={`rounded-lg border p-2.5 text-left transition-colors disabled:opacity-50 ${
                                config.mode === 'group' ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
                            }`}
                        >
                            <span className="block text-xs font-semibold">Pisah per bagian</span>
                            <span className="block text-[11px] text-muted-foreground mt-0.5">
                                Tiap warna kategori punya printer sendiri.
                            </span>
                        </button>
                    </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                    <Label className="text-sm">Lebar kertas</Label>
                    <div className="flex gap-1">
                        {([58, 80] as const).map(w => (
                            <Button
                                key={w}
                                size="sm"
                                variant={config.paperWidth === w ? 'default' : 'outline'}
                                className="h-8"
                                onClick={() => setConfig(prev => ({ ...prev, paperWidth: w }))}
                            >
                                {w} mm
                            </Button>
                        ))}
                    </div>
                </div>

                {config.mode === 'single' ? (
                    <div className="space-y-1.5">
                        <p className="text-sm font-medium">Printer dapur</p>
                        <p className="text-xs text-muted-foreground">
                            Semua menu dicetak di satu nota ke printer ini.
                        </p>
                        <div className="flex gap-2">
                            <div className="flex-1">
                                {printerSelect(
                                    config.kitchenPrinter,
                                    (v) => setConfig(prev => ({ ...prev, kitchenPrinter: v === NONE ? '' : v })),
                                    'Dialog print browser',
                                )}
                            </div>
                            <Button
                                size="sm"
                                variant="outline"
                                className="h-9"
                                disabled={!config.kitchenPrinter || status !== 'connected' || testing !== null}
                                onClick={() => testPrint(config.kitchenPrinter, SINGLE_LABEL)}
                            >
                                {testing === config.kitchenPrinter + SINGLE_LABEL ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Tes'}
                            </Button>
                        </div>
                    </div>
                ) : (
                <>
                <div className="space-y-2">
                    <p className="text-sm font-medium">Printer per bagian dapur</p>
                    {rows.map(row => {
                        const cls = kitchenColorClasses(row.color);
                        const chosen = config.groups[row.key] ?? '';
                        const effective = chosen || config.fallback;
                        return (
                            <div key={row.key} className="rounded-lg border p-2.5 space-y-2">
                                <div className="flex items-center gap-2">
                                    <span className={`w-3 h-3 rounded-full ${row.key === 'ungrouped' ? 'bg-muted-foreground/40' : cls.dot}`} />
                                    <span className="text-sm font-semibold">{row.label}</span>
                                    <span className="text-xs text-muted-foreground truncate">{row.categoryNames.join(' · ')}</span>
                                </div>
                                <div className="flex gap-2">
                                    <div className="flex-1">
                                        {printerSelect(chosen, (v) => setGroupPrinter(row.key, v),
                                            config.fallback ? `Ikut printer cadangan (${config.fallback})` : 'Dialog print browser')}
                                    </div>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-9"
                                        disabled={!effective || status !== 'connected' || testing !== null}
                                        onClick={() => testPrint(effective, row.label)}
                                    >
                                        {testing === effective + row.label ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Tes'}
                                    </Button>
                                </div>
                            </div>
                        );
                    })}
                </div>

                <div className="space-y-1.5">
                    <p className="text-sm font-medium">Printer cadangan</p>
                    <p className="text-xs text-muted-foreground">
                        Dipakai bagian yang belum diberi printer. Kosongkan agar bagian itu dicetak lewat dialog browser.
                    </p>
                    {printerSelect(config.fallback, (v) => setConfig(prev => ({ ...prev, fallback: v === NONE ? '' : v })), 'Tidak ada (dialog print browser)')}
                </div>
                </>
                )}

                {/* Nota pelanggan */}
                <div className="flex items-center gap-2 pt-2 border-t">
                    <Users className="w-4 h-4 text-muted-foreground" />
                    <p className="text-sm font-semibold">Nota pelanggan (struk)</p>
                </div>

                <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="cp-enabled" className="text-sm">
                        Cetak struk lewat QZ Tray
                        <span className="block text-xs text-muted-foreground font-normal">
                            Matikan untuk kembali ke dialog print browser.
                        </span>
                    </Label>
                    <Switch
                        id="cp-enabled"
                        checked={config.customerEnabled}
                        onCheckedChange={(v) => setConfig(prev => ({ ...prev, customerEnabled: v }))}
                    />
                </div>

                <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="cp-auto" className="text-sm">
                        Cetak otomatis saat pesanan baru disimpan
                        <span className="block text-xs text-muted-foreground font-normal">
                            Struk langsung keluar di printer kasir untuk diberikan ke pelanggan.
                        </span>
                    </Label>
                    <Switch
                        id="cp-auto"
                        checked={config.customerAutoPrint}
                        disabled={!config.customerEnabled}
                        onCheckedChange={(v) => setConfig(prev => ({ ...prev, customerAutoPrint: v }))}
                    />
                </div>

                <div className="flex items-center justify-between gap-3">
                    <Label className="text-sm">Lebar kertas struk</Label>
                    <div className="flex gap-1">
                        {([58, 80] as const).map(w => (
                            <Button
                                key={w}
                                size="sm"
                                variant={config.customerPaperWidth === w ? 'default' : 'outline'}
                                className="h-8"
                                onClick={() => setConfig(prev => ({ ...prev, customerPaperWidth: w }))}
                            >
                                {w} mm
                            </Button>
                        ))}
                    </div>
                </div>

                <div className="space-y-1.5">
                    <p className="text-sm font-medium flex items-center gap-1.5">
                        <Receipt className="w-3.5 h-3.5" /> Printer struk pelanggan
                    </p>
                    <p className="text-xs text-muted-foreground">
                        Biasanya printer di meja kasir, beda dari printer dapur.
                    </p>
                    <div className="flex gap-2">
                        <div className="flex-1">
                            {printerSelect(
                                config.customerPrinter,
                                (v) => setConfig(prev => ({ ...prev, customerPrinter: v === NONE ? '' : v })),
                                'Dialog print browser',
                            )}
                        </div>
                        <Button
                            size="sm"
                            variant="outline"
                            className="h-9"
                            disabled={!config.customerPrinter || status !== 'connected' || testing !== null}
                            onClick={() => testCustomerPrint(config.customerPrinter)}
                        >
                            {testing === config.customerPrinter + 'customer' ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Tes'}
                        </Button>
                    </div>
                </div>

                {/* Peringatan kalau dapur dan pelanggan memakai printer yang sama. */}
                {config.customerPrinter && config.customerPrinter === (
                    config.mode === 'single' ? config.kitchenPrinter : config.fallback
                ) && (
                    <p className="text-xs rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                        Printer dapur dan printer struk pelanggan sama, jadi kedua nota keluar di
                        tempat yang sama. Pilih printer berbeda agar nota dapur dan struk terpisah.
                    </p>
                )}

                <div className="flex gap-2 pt-2">
                    <Button variant="outline" className="flex-1" onClick={() => onOpenChange(false)}>Batal</Button>
                    <Button className="flex-1" onClick={save}>Simpan</Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
