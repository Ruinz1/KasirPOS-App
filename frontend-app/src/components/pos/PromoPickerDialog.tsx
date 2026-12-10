import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { BadgePercent, CheckCircle2, ShieldCheck, Zap } from 'lucide-react';
import { type ActivePromo, type SelectedPromo, promoRuleText, quotaUnitLabel } from '@/lib/promo';

interface Props {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    promos: ActivePromo[];
    selected: SelectedPromo[];
    onApply: (promo: SelectedPromo) => void;
    onRemove: (promoId: number) => void;
}

/**
 * Pilih promo manual di kasir. Kasir wajib mencentang bahwa syaratnya sudah
 * dicek (mis. pelanggan menunjukkan postingan IG) sebelum promo bisa dipakai.
 */
export function PromoPickerDialog({ open, onOpenChange, promos, selected, onApply, onRemove }: Props) {
    const [checked, setChecked] = useState<Record<number, boolean>>({});
    const [refs, setRefs] = useState<Record<number, string>>({});

    useEffect(() => {
        if (!open) return;
        setChecked({});
        setRefs(Object.fromEntries(selected.map(s => [s.id, s.reference ?? ''])));
    }, [open, selected]);

    const manual = promos.filter(p => p.apply_mode === 'manual');
    const auto = promos.filter(p => p.apply_mode === 'auto');

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <BadgePercent className="w-5 h-5" /> Promo
                    </DialogTitle>
                    <DialogDescription>
                        Cek syarat promo dari pelanggan dulu, lalu pakai promonya. Harga di keranjang langsung menyesuaikan.
                    </DialogDescription>
                </DialogHeader>

                {manual.length === 0 && (
                    <p className="text-sm text-muted-foreground text-center py-4">Tidak ada promo yang perlu dicek kasir hari ini.</p>
                )}

                <div className="space-y-3">
                    {manual.map(promo => {
                        const isSelected = selected.some(s => s.id === promo.id);
                        const quotaOut = promo.remaining_today === 0;
                        return (
                            <div key={promo.id} className={`rounded-lg border p-3 space-y-2 ${isSelected ? 'border-green-500 bg-green-50/50 dark:bg-green-950/20' : ''}`}>
                                <div className="flex items-start justify-between gap-2">
                                    <div>
                                        <p className="font-semibold text-sm">{promo.name}</p>
                                        <p className="text-xs text-muted-foreground">{promoRuleText(promo)}</p>
                                        {promo.remaining_today !== null && (
                                            <p className={`text-xs mt-0.5 ${quotaOut ? 'text-destructive' : 'text-muted-foreground'}`}>
                                                Sisa kuota hari ini: {promo.remaining_today} {quotaUnitLabel(promo.quota_unit)}
                                            </p>
                                        )}
                                    </div>
                                    {isSelected && (
                                        <span className="flex items-center gap-1 text-xs font-medium text-green-700 dark:text-green-400">
                                            <CheckCircle2 className="w-4 h-4" /> Dipakai
                                        </span>
                                    )}
                                </div>

                                {promo.verification_note && (
                                    <div className="flex gap-2 text-xs rounded-md bg-amber-50 text-amber-900 border border-amber-200 px-2 py-1.5 dark:bg-amber-950/30 dark:text-amber-200 dark:border-amber-900">
                                        <ShieldCheck className="w-4 h-4 shrink-0" />
                                        <span><strong>Syarat:</strong> {promo.verification_note}</span>
                                    </div>
                                )}

                                {isSelected ? (
                                    <div className="flex items-center gap-2">
                                        {selected.find(s => s.id === promo.id)?.reference && (
                                            <span className="text-xs text-muted-foreground flex-1 truncate">
                                                Bukti: {selected.find(s => s.id === promo.id)?.reference}
                                            </span>
                                        )}
                                        <Button size="sm" variant="outline" className="ml-auto" onClick={() => onRemove(promo.id)}>
                                            Batalkan promo
                                        </Button>
                                    </div>
                                ) : (
                                    <>
                                        <label className="flex items-center gap-2 text-sm cursor-pointer">
                                            <Checkbox
                                                checked={!!checked[promo.id]}
                                                onCheckedChange={v => setChecked(prev => ({ ...prev, [promo.id]: !!v }))}
                                                disabled={quotaOut}
                                            />
                                            Syarat sudah saya cek
                                        </label>
                                        <div className="flex gap-2">
                                            <Input
                                                className="h-9 text-sm"
                                                placeholder="Catatan bukti (opsional), mis. @akunpelanggan"
                                                value={refs[promo.id] ?? ''}
                                                maxLength={100}
                                                onChange={e => setRefs(prev => ({ ...prev, [promo.id]: e.target.value }))}
                                            />
                                            <Button
                                                size="sm"
                                                className="h-9"
                                                disabled={!checked[promo.id] || quotaOut}
                                                onClick={() => onApply({ id: promo.id, reference: refs[promo.id]?.trim() || undefined })}
                                            >
                                                Pakai
                                            </Button>
                                        </div>
                                    </>
                                )}
                            </div>
                        );
                    })}
                </div>

                {auto.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t">
                        <p className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                            <Zap className="w-3.5 h-3.5" /> Berjalan otomatis
                        </p>
                        {auto.map(p => (
                            <div key={p.id} className="text-xs flex justify-between gap-2">
                                <span>{p.name}</span>
                                <span className="text-muted-foreground">
                                    {p.remaining_today !== null ? `sisa ${p.remaining_today} ${quotaUnitLabel(p.quota_unit)} hari ini` : 'tanpa batas'}
                                </span>
                            </div>
                        ))}
                    </div>
                )}

                <Button variant="outline" onClick={() => onOpenChange(false)}>Selesai</Button>
            </DialogContent>
        </Dialog>
    );
}
