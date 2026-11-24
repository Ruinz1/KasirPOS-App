import { useEffect, useState, useCallback } from 'react';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Users, ChefHat, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { KitchenCategory, kitchenColorClasses } from '@/lib/kitchenCategory';

interface PositionSetting {
    position_name: string;
    restrict_to_own_orders: boolean;
    kitchen_category_ids: number[];
}

interface Props {
    categories: KitchenCategory[];
    storeId?: string | number | null;
}

/**
 * Atur visibilitas papan antrian per jabatan karyawan.
 *
 * Dua mode independen, bisa dipakai bersamaan untuk satu jabatan:
 *  - Centang kategori dapur -> jabatan itu di antrian hanya melihat ITEM dari
 *    kategori yang dicentang, lintas semua pesanan (mis. "Koki Bakso").
 *  - Toggle "Batasi ke pesanan sendiri" -> jabatan itu hanya melihat PESANAN
 *    yang dia sendiri input sebagai kasir (mis. "Pramusaji").
 *
 * Jabatan yang tidak diatur sama sekali (tidak dicentang apapun & toggle off)
 * tetap melihat semua pesanan — itu perilaku default, aman dari awal.
 */
export function PositionQueueSettingsPanel({ categories, storeId }: Props) {
    const [settings, setSettings] = useState<PositionSetting[]>([]);
    const [loading, setLoading] = useState(true);
    const [savingPosition, setSavingPosition] = useState<string | null>(null);

    const storeParam = storeId ? { store_id: storeId } : {};

    const fetchSettings = useCallback(async () => {
        setLoading(true);
        try {
            const { data } = await api.get('/position-queue-settings', { params: storeParam });
            setSettings(data || []);
        } catch {
            toast.error('Gagal memuat setelan jabatan');
        } finally {
            setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [storeId]);

    useEffect(() => {
        fetchSettings();
    }, [fetchSettings]);

    const save = async (next: PositionSetting) => {
        setSavingPosition(next.position_name);
        // Optimistic update supaya toggle/centang terasa responsif.
        setSettings(prev =>
            prev.map(s => (s.position_name === next.position_name ? next : s)),
        );
        try {
            await api.post('/position-queue-settings', {
                position_name: next.position_name,
                restrict_to_own_orders: next.restrict_to_own_orders,
                kitchen_category_ids: next.kitchen_category_ids,
                ...storeParam,
            });
        } catch (e: any) {
            toast.error(e.response?.data?.message || 'Gagal menyimpan setelan');
            fetchSettings(); // rollback ke data server
        } finally {
            setSavingPosition(null);
        }
    };

    const toggleCategory = (setting: PositionSetting, categoryId: number) => {
        const has = setting.kitchen_category_ids.includes(categoryId);
        const nextIds = has
            ? setting.kitchen_category_ids.filter(id => id !== categoryId)
            : [...setting.kitchen_category_ids, categoryId];
        save({ ...setting, kitchen_category_ids: nextIds });
    };

    const toggleRestrict = (setting: PositionSetting, value: boolean) => {
        save({ ...setting, restrict_to_own_orders: value });
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
                <Loader2 className="w-5 h-5 animate-spin mr-2" /> Memuat jabatan...
            </div>
        );
    }

    if (settings.length === 0) {
        return (
            <div className="text-center py-10 text-sm text-muted-foreground">
                <Users className="w-8 h-8 mx-auto mb-2 opacity-40" />
                Belum ada jabatan karyawan.
                <br />
                Jabatan muncul di sini setelah diberikan ke karyawan di halaman Karyawan.
            </div>
        );
    }

    return (
        <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
                Batasi apa yang terlihat di papan antrian untuk tiap jabatan. Jabatan yang
                tidak diatur (tidak dicentang apa pun) tetap melihat semua pesanan.
            </p>

            {settings.map((setting) => {
                const isSaving = savingPosition === setting.position_name;
                const isDefault = !setting.restrict_to_own_orders && setting.kitchen_category_ids.length === 0;

                return (
                    <div
                        key={setting.position_name}
                        className="rounded-xl border border-border p-3 space-y-3"
                    >
                        <div className="flex items-center justify-between">
                            <span className="font-semibold text-sm flex items-center gap-1.5">
                                <Users className="w-3.5 h-3.5 text-primary" />
                                {setting.position_name}
                            </span>
                            {isDefault ? (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-secondary text-secondary-foreground">
                                    Lihat semua
                                </span>
                            ) : isSaving ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
                            ) : (
                                <span className="text-[10px] px-2 py-0.5 rounded-full bg-primary/10 text-primary font-semibold">
                                    Dibatasi
                                </span>
                            )}
                        </div>

                        {/* Kategori dapur yang jadi tanggung jawab jabatan ini */}
                        {categories.length > 0 && (
                            <div>
                                <p className="text-[11px] text-muted-foreground mb-1.5 flex items-center gap-1">
                                    <ChefHat className="w-3 h-3" /> Hanya lihat kategori dapur:
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    {categories.map((cat) => {
                                        const checked = setting.kitchen_category_ids.includes(cat.id);
                                        const cls = kitchenColorClasses(cat.color);
                                        return (
                                            <label
                                                key={cat.id}
                                                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-xs font-semibold cursor-pointer transition-all ${
                                                    checked ? cls.badge : 'bg-secondary/40 text-muted-foreground border-transparent'
                                                }`}
                                            >
                                                <Checkbox
                                                    checked={checked}
                                                    disabled={isSaving}
                                                    onCheckedChange={() => toggleCategory(setting, cat.id)}
                                                    className="h-3.5 w-3.5"
                                                />
                                                {cat.name}
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* Batasi ke pesanan yang dia input sendiri */}
                        <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary/20 px-2.5 py-2">
                            <div>
                                <p className="text-xs font-medium">Batasi ke pesanan sendiri</p>
                                <p className="text-[10px] text-muted-foreground">
                                    Hanya lihat pesanan yang dia input sendiri sebagai kasir
                                </p>
                            </div>
                            <Switch
                                checked={setting.restrict_to_own_orders}
                                disabled={isSaving}
                                onCheckedChange={(v) => toggleRestrict(setting, v)}
                            />
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
