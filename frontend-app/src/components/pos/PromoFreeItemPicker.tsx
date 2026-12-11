import { Gift, Minus, Plus, RotateCcw } from 'lucide-react';
import { formatCurrency } from '@/utils/calculations';
import type { FreeChoices, PromoFreeChoice } from '@/lib/promo';

interface Props {
    /** Jatah porsi gratis per promo, dari hasil hitungan server. */
    choices: PromoFreeChoice[];
    value: FreeChoices;
    onChange: (next: FreeChoices) => void;
}

/**
 * Pilih porsi mana yang digratiskan pada promo "beli X gratis Y" — muncul hanya
 * kalau ada lebih dari satu menu promo di keranjang, jadi pilihannya memang ada.
 *
 * Tanpa dipilih, server menggratiskan porsi termurah. Kasir bisa menggesernya ke
 * menu lain (mis. pelanggan minta yang lebih mahal yang gratis); harga keranjang
 * langsung dihitung ulang server, sehingga angka kasir = angka nota.
 */
export function PromoFreeItemPicker({ choices, value, onChange }: Props) {
    if (choices.length === 0) return null;

    /**
     * Ubah jumlah porsi gratis satu menu. Kalau jatah sudah penuh, porsi menu
     * LAIN yang dilepas (yang terakhir dipilih) — jadi menekan + selalu terasa
     * bekerja, bukan diam karena jatah habis.
     */
    const setQty = (promoId: number, menuItemId: number, qty: number, slots: number, current: number[]) => {
        qty = Math.min(Math.max(0, qty), slots);
        // Porsi menu lain, urutan dipertahankan; yang paling lama dipilih di depan.
        const others = current.filter(id => id !== menuItemId);
        // Sisakan tempat untuk porsi menu ini dengan melepas porsi menu lain
        // dari yang paling baru dipilih.
        const keepOthers = others.slice(0, Math.max(0, slots - qty));
        onChange({ ...value, [promoId]: [...keepOthers, ...Array<number>(qty).fill(menuItemId)] });
    };

    return (
        <div className="space-y-2">
            {choices.map(choice => {
                // Tanpa pilihan kasir, tampilkan apa yang server gratiskan (porsi termurah).
                const picked = value[choice.promo_id];
                const isAuto = !picked || picked.length === 0;
                const counts = new Map<number, number>();
                if (isAuto) {
                    choice.options.forEach(o => counts.set(o.menu_item_id, o.chosen));
                } else {
                    picked.forEach(id => counts.set(id, (counts.get(id) ?? 0) + 1));
                }
                const used = [...counts.values()].reduce((a, b) => a + b, 0);
                const left = choice.free_slots - used;
                const saving = choice.options.reduce((sum, o) => sum + o.price * (counts.get(o.menu_item_id) ?? 0), 0);

                return (
                    <div key={choice.promo_id} className="rounded-lg border border-green-300 bg-green-50/60 p-2.5 dark:border-green-900 dark:bg-green-950/20">
                        <div className="flex items-start justify-between gap-2 mb-2">
                            <div className="min-w-0">
                                <p className="text-xs font-semibold text-green-800 dark:text-green-300 flex items-start gap-1">
                                    <Gift className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                    <span>{choice.name}</span>
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                    Beli {choice.buy_qty} gratis {choice.free_qty}
                                    {choice.sets > 1 && ` · berlaku ${choice.sets}×`}
                                </p>
                            </div>
                            {!isAuto && (
                                <button
                                    type="button"
                                    className="shrink-0 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                                    onClick={() => onChange({ ...value, [choice.promo_id]: [] })}
                                >
                                    <RotateCcw className="w-3 h-3" /> Otomatis
                                </button>
                            )}
                        </div>

                        {/* Perintahnya ditegaskan: berapa porsi gratis & apa yang harus dilakukan. */}
                        <div className={`rounded-md px-2 py-1.5 mb-2 text-[11px] font-medium ${
                            left > 0
                                ? 'bg-amber-100 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                                : 'bg-green-600 text-white dark:bg-green-700'
                        }`}>
                            {left > 0
                                ? `Pilih ${left} porsi lagi yang digratiskan (dari ${choice.free_slots} jatah)`
                                : `${choice.free_slots} porsi gratis — tekan +/- untuk memindahkannya`}
                        </div>

                        <div className="space-y-1">
                            {choice.options.map(opt => {
                                const qty = counts.get(opt.menu_item_id) ?? 0;
                                // Dibatasi porsi menu ini di keranjang saja. Kalau jatah
                                // sudah penuh, setQty melepas porsi menu lain.
                                const canAdd = qty < opt.max && choice.free_slots > 0;
                                return (
                                    <div
                                        key={opt.menu_item_id}
                                        className={`flex items-center gap-2 rounded-md px-1.5 py-1 ${
                                            qty > 0 ? 'bg-green-100 dark:bg-green-900/40' : ''
                                        }`}
                                    >
                                        <span className="flex-1 min-w-0 text-xs leading-tight">
                                            <span className="block">{opt.name}</span>
                                            {qty > 0 ? (
                                                <span className="text-green-800 dark:text-green-300 font-semibold">
                                                    {qty}x GRATIS · hemat {formatCurrency(opt.price * qty)}
                                                </span>
                                            ) : (
                                                <span className="text-muted-foreground">
                                                    {formatCurrency(opt.price)} · dibayar
                                                </span>
                                            )}
                                        </span>
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button
                                                type="button"
                                                className="w-8 h-8 rounded-md border bg-background flex items-center justify-center disabled:opacity-30 hover:bg-muted active:scale-95 transition"
                                                disabled={qty === 0}
                                                aria-label={`Batalkan gratis untuk ${opt.name}`}
                                                onClick={() => setQty(choice.promo_id, opt.menu_item_id, qty - 1, choice.free_slots, isAuto ? expand(counts) : picked!)}
                                            >
                                                <Minus className="w-4 h-4" />
                                            </button>
                                            <span className={`w-9 text-center text-sm font-bold ${qty > 0 ? 'text-green-700 dark:text-green-400' : 'text-muted-foreground'}`}>
                                                {qty}/{opt.max}
                                            </span>
                                            <button
                                                type="button"
                                                className={`w-8 h-8 rounded-md border flex items-center justify-center disabled:opacity-30 active:scale-95 transition ${
                                                    qty > 0
                                                        ? 'bg-background hover:bg-muted'
                                                        : 'border-green-600 bg-green-600 text-white hover:bg-green-700'
                                                }`}
                                                disabled={!canAdd}
                                                aria-label={`Gratiskan ${opt.name}`}
                                                onClick={() => setQty(choice.promo_id, opt.menu_item_id, qty + 1, choice.free_slots, isAuto ? expand(counts) : picked!)}
                                            >
                                                <Plus className="w-4 h-4" />
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        <p className="text-[11px] mt-1.5 pt-1.5 border-t border-green-200 dark:border-green-900">
                            <span className="font-semibold text-green-700 dark:text-green-400">
                                Potongan promo ini: -{formatCurrency(saving)}
                            </span>
                            <span className="block text-muted-foreground">
                                Promo lain (mis. harga khusus) dihitung terpisah di Hemat promo.
                            </span>
                        </p>
                    </div>
                );
            })}
        </div>
    );
}

/** Jumlah porsi per menu menjadi daftar id (satu id per porsi). */
function expand(counts: Map<number, number>): number[] {
    const ids: number[] = [];
    counts.forEach((n, id) => {
        for (let i = 0; i < n; i++) ids.push(id);
    });
    return ids;
}
