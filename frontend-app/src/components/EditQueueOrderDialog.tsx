import { useState, useEffect, useMemo } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import api from '@/lib/api';
import {
    Plus,
    Minus,
    Trash2,
    Search,
    X,
    Utensils,
    Coffee,
    Save,
    ShoppingBag,
    Pencil,
    AlertTriangle,
} from 'lucide-react';

interface MenuItem {
    id: number;
    name: string;
    category: string;
    price: number;
    discount_percentage?: number;
    status?: 'ready' | 'kosong' | 'pending';
    stock?: number;
    current_stock?: number;
    variants?: Array<{
        name: string;
        price: number;
        status: 'ready' | 'kosong' | 'pending';
    }>;
}

interface EditItem {
    id?: number; // existing order_item id (undefined for new items)
    batch_id?: number | null; // batch tambahan asal item (null = pesanan awal)
    menu_item_id: number;
    menu_item_name: string;
    menu_item_category: string;
    quantity: number;
    price: number; // unit price (discounted)
    note: string;
    is_takeaway: boolean;
    additional_price: number; // variant price
    variant?: string;
    bakso_type?: string;
}

interface EditQueueOrderDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    order: any;
    onSuccess: () => void;
    /** Asal edit untuk riwayat bon: 'antrian' (default), 'kasir_bayar', dst. */
    source?: string;
    /** Wajibkan alasan edit (mis. saat edit bon di dialog Bayar). */
    requireReason?: boolean;
}

const QUICK_REASONS = ['Salah input', 'Pelanggan ganti pesanan', 'Tambah pesanan', 'Batal sebagian', 'Menu habis'];

const getDiscountedPrice = (item: MenuItem) => {
    const price = parseFloat(item.price as any);
    if (item.discount_percentage && item.discount_percentage > 0) {
        return price * (1 - item.discount_percentage / 100);
    }
    return price;
};

const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        minimumFractionDigits: 0,
    }).format(amount);
};

export function EditQueueOrderDialog({
    open,
    onOpenChange,
    order,
    onSuccess,
    source = 'antrian',
    requireReason = false,
}: EditQueueOrderDialogProps) {
    const [editReason, setEditReason] = useState('');
    const { toast } = useToast();
    const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
    const [editItems, setEditItems] = useState<EditItem[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
    const [showMenuPicker, setShowMenuPicker] = useState(false);
    const [loading, setLoading] = useState(false);
    const [menuLoading, setMenuLoading] = useState(false);
    const [editingNoteIdx, setEditingNoteIdx] = useState<number | null>(null);
    const [customerName, setCustomerName] = useState('');

    // Load menu items and order items when dialog opens
    useEffect(() => {
        if (open && order) {
            fetchMenuItems();
            initializeEditItems();
            setCustomerName(order.customer_name || '');
            setEditReason('');
        }
    }, [open, order]);

    const fetchMenuItems = async () => {
        setMenuLoading(true);
        try {
            const response = await api.get('/menu');
            setMenuItems(response.data);
        } catch (error) {
            console.error('Failed to fetch menu:', error);
        } finally {
            setMenuLoading(false);
        }
    };

    const initializeEditItems = () => {
        if (!order?.items) return;

        const items: EditItem[] = order.items.map((item: any) => {
            // Parse note to extract variant and bakso type
            let variant: string | undefined;
            let baksoType: string | undefined;
            let userNote = item.note || '';
            let additionalPrice = 0;

            const menuItem = item.menu_item;
            const isBaksoMenu = menuItem?.name?.toLowerCase().includes('bakso');

            // 1. Extract Kuah or Variasi prefix
            const variantMatch = userNote.match(/^(?:Kuah|Variasi):\s*([^.]+)/i);
            if (variantMatch) {
                variant = variantMatch[1].trim();
                userNote = userNote.replace(/^(?:Kuah|Variasi):\s*[^.]+\.?\s*/i, '').trim();
            }

            // 2. Extract Tipe prefix for bakso spesial
            const isBaksoSpesial = isBaksoMenu && menuItem?.name?.toLowerCase().includes('spesial');
            if (isBaksoSpesial) {
                const typeMatch = userNote.match(/^Tipe:\s*([^.]+)/i);
                if (typeMatch) {
                    baksoType = typeMatch[1].trim();
                    userNote = userNote.replace(/^Tipe:\s*[^.]+\.?\s*/i, '').trim();
                } else {
                    // Default to Tenis if name has bakso spesial but no type matches in note
                    baksoType = 'Tenis';
                }
            }

            // Fallback: If no prefix found, check if it starts with any of the item's known variants
            if (!variant && menuItem?.variants && menuItem.variants.length > 0) {
                const sortedVariants = [...menuItem.variants].sort((a, b) => b.name.length - a.name.length);
                for (const v of sortedVariants) {
                    const regex = new RegExp(`^${v.name}(?:\\.\\s*|$)`, 'i');
                    if (regex.test(userNote)) {
                        variant = v.name;
                        userNote = userNote.replace(regex, '').trim();
                        break;
                    }
                }
            }

            // Calculate additional price from variant (price - base menu price)
            if (menuItem) {
                const basePrice = getDiscountedPrice(menuItem);
                const itemPrice = parseFloat(item.price as any);
                if (itemPrice > basePrice) {
                    additionalPrice = itemPrice - basePrice;
                }
            }

            return {
                id: item.id,
                batch_id: item.batch_id ?? null,
                menu_item_id: item.menu_item_id || item.menu_item?.id,
                menu_item_name: item.menu_item?.name || 'Item Dihapus',
                menu_item_category: item.menu_item?.category || '',
                quantity: item.quantity,
                price: parseFloat(item.price as any),
                note: userNote,
                is_takeaway: !!item.is_takeaway,
                additional_price: additionalPrice,
                variant: variant,
                bakso_type: baksoType,
            };
        });

        setEditItems(items);
    };

    // Categories from menu items
    const categories = useMemo(() => {
        return [...new Set(menuItems.map((m) => m.category))];
    }, [menuItems]);

    // Calculate how many of each menu item is already in the edit list
    const getUsedQuantity = (menuItemId: number) => {
        return editItems
            .filter((ei) => ei.menu_item_id === menuItemId)
            .reduce((sum, ei) => sum + ei.quantity, 0);
    };

    // Get remaining available stock for a menu item
    // Uses current_stock (calculated from ingredients, same as kasir) instead of raw stock
    const getRemainingStock = (menuItem: MenuItem) => {
        const effectiveStock = menuItem.current_stock ?? menuItem.stock;
        if (effectiveStock === undefined || effectiveStock === null) return null; // No stock tracking
        // The current_stock from API already reflects orders that have been placed.
        // But items currently in editItems that are NEW (no id) haven't been deducted yet.
        // Items that already existed (have id) were already deducted from stock when originally ordered.
        const newItemsQty = editItems
            .filter((ei) => ei.menu_item_id === menuItem.id && !ei.id)
            .reduce((sum, ei) => sum + ei.quantity, 0);
        return effectiveStock - newItemsQty;
    };

    // Filtered menu items for the picker
    const filteredMenuItems = useMemo(() => {
        return menuItems
            .filter((item) => {
                const matchesSearch = item.name
                    .toLowerCase()
                    .includes(searchQuery.toLowerCase());
                const matchesCategory =
                    !selectedCategory || item.category === selectedCategory;
                const isAvailable = item.status !== 'kosong';
                return matchesSearch && matchesCategory && isAvailable;
            })
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [menuItems, searchQuery, selectedCategory]);

    // Total baru = item + pajak (tarif yang di-snapshot di pesanan) + ongkir,
    // supaya bisa dibandingkan langsung dengan total pesanan sebelumnya.
    const total = useMemo(() => {
        const itemsTotal = editItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
        const taxPct = Number(order?.tax_percentage ?? 0);
        const taxInclusive = !!order?.tax_inclusive;
        const tax = taxPct > 0 && !taxInclusive ? Math.round(itemsTotal * taxPct / 100) : 0;
        const deliveryFee = Number(order?.delivery_fee ?? 0);
        return itemsTotal + tax + deliveryFee;
    }, [editItems, order]);

    // Original total
    const originalTotal = order?.total || 0;
    const totalDifference = total - originalTotal;

    // Update item quantity
    const updateQuantity = (index: number, newQty: number) => {
        if (newQty <= 0) {
            removeItem(index);
            return;
        }
        setEditItems((prev) =>
            prev.map((item, i) => (i === index ? { ...item, quantity: newQty } : item))
        );
    };

    // Update item note
    const updateNote = (index: number, note: string) => {
        setEditItems((prev) =>
            prev.map((item, i) => (i === index ? { ...item, note } : item))
        );
    };

    // Remove item
    const removeItem = (index: number) => {
        setEditItems((prev) => prev.filter((_, i) => i !== index));
    };

    // Add menu item to order. `variantName` = kuah/varian yang dipilih langsung
    // dari daftar menu (kosong = varian bawaan).
    const addMenuItem = (menuItem: MenuItem, variantName?: string) => {
        const discountedPrice = getDiscountedPrice(menuItem);
        const variants = menuItem.variants || [];
        const chosenVariant = variantName
            ? variants.find(v => v.name === variantName)
            : variants.find(v => v.status === 'ready');
        const variantVal: string | undefined = chosenVariant?.name;
        const vPrice = chosenVariant ? Number(chosenVariant.price) || 0 : 0;
        const isBaksoSpesial = menuItem.name.toLowerCase().includes('bakso') && menuItem.name.toLowerCase().includes('spesial');
        const defaultBaksoType = isBaksoSpesial ? 'Tenis' : undefined;

        // Check stock availability
        const remaining = getRemainingStock(menuItem);
        if (remaining !== null && remaining <= 0) {
            toast({
                title: '⚠️ Stok Habis',
                description: `${menuItem.name} tidak memiliki stok tersisa`,
                variant: 'destructive',
            });
            return;
        }

        // Baris yang sama PERSIS (menu, kuah/varian, tipe, tanpa catatan, tidak dibungkus)
        // cukup ditambah jumlahnya. Kuah/varian berbeda = baris baru.
        const existingIdx = editItems.findIndex(
            (ei) => ei.menu_item_id === menuItem.id
                && (ei.variant || '') === (variantVal || '')
                && (ei.bakso_type || '') === (defaultBaksoType || '')
                && !(ei.note || '').trim()
                && !ei.is_takeaway
        );

        if (existingIdx >= 0) {
            // Check if incrementing would exceed stock
            if (remaining !== null && editItems[existingIdx].quantity >= remaining + (editItems[existingIdx].id ? editItems[existingIdx].quantity : 0)) {
                toast({
                    title: '⚠️ Stok Tidak Cukup',
                    description: `Stok ${menuItem.name} tersisa: ${remaining}`,
                    variant: 'destructive',
                });
                return;
            }
            // Increment quantity
            updateQuantity(existingIdx, editItems[existingIdx].quantity + 1);
        } else {
            // Add new item
            const newItem: EditItem = {
                menu_item_id: menuItem.id,
                menu_item_name: menuItem.name,
                menu_item_category: menuItem.category || '',
                quantity: 1,
                price: discountedPrice + vPrice,
                note: '',
                is_takeaway: false,
                additional_price: vPrice,
                variant: variantVal,
                bakso_type: defaultBaksoType,
            };
            setEditItems((prev) => [...prev, newItem]);
        }

        toast({
            title: '✅ Item Ditambahkan',
            description: `${menuItem.name}${variantVal ? ` (${variantVal})` : ''} ditambahkan ke pesanan`,
            className: 'bg-green-600 text-white border-none',
        });
    };

    // Replace menu item in order
    const replaceMenuItem = (index: number, newMenuItem: MenuItem) => {
        const discountedPrice = getDiscountedPrice(newMenuItem);
        
        // Find default variant
        const variants = newMenuItem.variants || [];
        let variantVal: string | undefined;
        let vPrice = 0;
        if (variants.length > 0) {
            const defaultVariant = variants.find(v => v.status === 'ready');
            if (defaultVariant) {
                variantVal = defaultVariant.name;
                vPrice = defaultVariant.price;
            }
        }

        const isBaksoSpesial = newMenuItem.name.toLowerCase().includes('bakso') && newMenuItem.name.toLowerCase().includes('spesial');
        const defaultBaksoType = isBaksoSpesial ? 'Tenis' : undefined;

        setEditItems((prev) =>
            prev.map((item, i) =>
                i === index
                    ? {
                        ...item,
                        menu_item_id: newMenuItem.id,
                        menu_item_name: newMenuItem.name,
                        menu_item_category: newMenuItem.category || '',
                        price: discountedPrice + vPrice,
                        additional_price: vPrice,
                        variant: variantVal,
                        bakso_type: defaultBaksoType,
                    }
                    : item
            )
        );
        setReplacingIndex(null);
    };

    const [replacingIndex, setReplacingIndex] = useState<number | null>(null);

    // Handle save
    const handleSave = async () => {
        if (editItems.length === 0) {
            toast({
                title: 'Error',
                description: 'Pesanan harus memiliki minimal 1 item',
                variant: 'destructive',
            });
            return;
        }

        setLoading(true);
        try {
            const payload = {
                items: editItems.map((item) => {
                    const isBaksoMenu = item.menu_item_name?.toLowerCase().includes('bakso');
                    
                    // Reconstruct note with variant
                    let variantNote = '';
                    if (item.variant) {
                        variantNote = isBaksoMenu ? `Kuah: ${item.variant}` : `Variasi: ${item.variant}`;
                    }
                    
                    // Reconstruct note with bakso type
                    let typeNote = '';
                    const isBaksoSpesial = isBaksoMenu && item.menu_item_name?.toLowerCase().includes('spesial');
                    if (isBaksoSpesial && item.bakso_type) {
                        typeNote = `Tipe: ${item.bakso_type}`;
                    }
                    
                    const userNote = item.note || '';
                    const fullNote = [variantNote, typeNote, userNote].filter(Boolean).join('. ');

                    return {
                        menu_item_id: item.menu_item_id,
                        quantity: item.quantity,
                        note: fullNote || null,
                        is_takeaway: item.is_takeaway,
                        additional_price: item.additional_price || 0,
                        batch_id: item.batch_id ?? null,
                    };
                }),
                order_type: order.order_type || 'dine_in',
                customer_name: customerName,
                edit_source: source,
                edit_reason: editReason.trim() || null,
            };

            await api.put(`/orders/${order.id}/items`, payload);

            toast({
                title: '✅ Pesanan Diperbarui',
                description: `Pesanan #${order.daily_number} berhasil diupdate. Total: ${formatCurrency(total)}`,
                className: 'bg-green-600 text-white border-none shadow-lg',
            });

            onSuccess();
            onOpenChange(false);
        } catch (error: any) {
            console.error('Failed to update order:', error);
            toast({
                title: 'Gagal Update',
                description:
                    error.response?.data?.error ||
                    error.response?.data?.message ||
                    'Gagal memperbarui pesanan',
                variant: 'destructive',
            });
        } finally {
            setLoading(false);
        }
    };

    if (!order) return null;

    const getCategoryIcon = (category: string) => {
        const cat = category?.toLowerCase() || '';
        if (['minuman', 'drink', 'beverage', 'drinks'].includes(cat)) {
            return <Coffee className="h-3 w-3" />;
        }
        return <Utensils className="h-3 w-3" />;
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
                <DialogHeader className="pb-2 border-b">
                    <DialogTitle className="flex items-center gap-2 text-lg">
                        <Pencil className="h-5 w-5 text-primary" />
                        Edit Pesanan #{order.daily_number}
                        <Badge
                            variant={
                                order.order_type === 'takeaway' ? 'destructive' : 'secondary'
                            }
                            className="text-xs"
                        >
                            {order.order_type === 'takeaway' ? 'Dibungkus' : 'Makan Sini'}
                        </Badge>
                    </DialogTitle>
                    <div className="flex items-center gap-2 mt-1">
                        <Input 
                            value={customerName}
                            onChange={(e) => setCustomerName(e.target.value)}
                            placeholder="Nama Pelanggan"
                            className="h-7 text-xs w-48"
                        />
                        <span className="text-xs text-muted-foreground">
                            · Kasir: {order.user?.name}
                        </span>
                    </div>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto space-y-3 py-3 pr-1">
                    {/* Current Items */}
                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-semibold text-foreground">
                                Item Pesanan ({editItems.length})
                            </h3>
                            <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs gap-1 border-primary text-primary hover:bg-primary hover:text-white"
                                onClick={() => {
                                    setShowMenuPicker(true);
                                    setReplacingIndex(null);
                                    // Re-fetch menu items to get latest stock from kasir
                                    fetchMenuItems();
                                }}
                            >
                                <Plus className="h-3 w-3" />
                                Tambah Item
                            </Button>
                        </div>

                        {editItems.length === 0 ? (
                            <div className="text-center py-6 text-muted-foreground text-sm border rounded-lg bg-muted/30">
                                <ShoppingBag className="h-8 w-8 mx-auto mb-2 opacity-50" />
                                Belum ada item. Tambahkan menu di atas.
                            </div>
                        ) : (
                            <div className="space-y-1.5">
                                {editItems.map((item, index) => (
                                    <div
                                        key={`${item.menu_item_id}-${index}`}
                                        className="group rounded-lg border bg-card p-2.5 hover:border-primary/30 transition-all"
                                    >
                                        <div className="flex items-start gap-2">
                                            {/* Category Icon */}
                                            <div className="mt-0.5 p-1 rounded bg-muted">
                                                {getCategoryIcon(item.menu_item_category)}
                                            </div>

                                            {/* Item Info */}
                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-sm font-medium truncate">
                                                        {item.menu_item_name}
                                                    </span>
                                                    {item.variant && (
                                                        <Badge
                                                            variant="outline"
                                                            className="text-[10px] px-1 py-0 h-4"
                                                        >
                                                            {item.variant}
                                                        </Badge>
                                                    )}
                                                </div>
                                                <div className="text-xs text-muted-foreground mb-1.5">
                                                    {formatCurrency(item.price)} / item
                                                </div>

                                                {/* Variant & Tipe Selectors */}
                                                <div className="flex flex-wrap gap-2 mb-2">
                                                    {/* Variant Selector */}
                                                    {(() => {
                                                        const mItem = menuItems.find(m => m.id === item.menu_item_id);
                                                        const mVariants = mItem?.variants || [];
                                                        if (mVariants.length === 0) return null;
                                                        return (
                                                            <div className="w-36">
                                                                <Select
                                                                    value={item.variant || ''}
                                                                    onValueChange={(val) => {
                                                                        setEditItems(prev => prev.map((ei, idx) => {
                                                                            if (idx === index) {
                                                                                const foundVariant = mVariants.find(v => v.name === val);
                                                                                const vPrice = foundVariant?.price || 0;
                                                                                const basePrice = getDiscountedPrice(mItem!);
                                                                                return {
                                                                                    ...ei,
                                                                                    variant: val,
                                                                                    additional_price: vPrice,
                                                                                    price: basePrice + vPrice
                                                                                };
                                                                            }
                                                                            return ei;
                                                                        }));
                                                                    }}
                                                                >
                                                                    <SelectTrigger className="h-7 text-[10px] bg-background border-border">
                                                                        <SelectValue placeholder="Pilih Variasi" />
                                                                    </SelectTrigger>
                                                                    <SelectContent>
                                                                        {mVariants.map(v => (
                                                                            <SelectItem key={v.name} value={v.name} className="text-xs">
                                                                                {v.name} {v.price > 0 ? `(+${formatCurrency(v.price)})` : ''}
                                                                            </SelectItem>
                                                                        ))}
                                                                    </SelectContent>
                                                                </Select>
                                                            </div>
                                                        );
                                                    })()}

                                                    {/* Bakso Type Selector */}
                                                    {item.menu_item_name.toLowerCase().includes('bakso') && item.menu_item_name.toLowerCase().includes('spesial') && (
                                                        <div className="w-32">
                                                            <Select
                                                                value={item.bakso_type || 'Tenis'}
                                                                onValueChange={(val) => {
                                                                    setEditItems(prev => prev.map((ei, idx) => 
                                                                        idx === index ? { ...ei, bakso_type: val } : ei
                                                                    ));
                                                                }}
                                                            >
                                                                <SelectTrigger className="h-7 text-[10px] bg-background border-border">
                                                                    <SelectValue placeholder="Tipe" />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    <SelectItem value="Tenis" className="text-xs">Tenis</SelectItem>
                                                                    <SelectItem value="Urat" className="text-xs">Urat</SelectItem>
                                                                    <SelectItem value="Halus" className="text-xs">Halus</SelectItem>
                                                                </SelectContent>
                                                            </Select>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Note */}
                                                {editingNoteIdx === index ? (
                                                    <div className="mt-1 flex gap-1">
                                                        <Input
                                                            value={item.note}
                                                            onChange={(e) =>
                                                                updateNote(index, e.target.value)
                                                            }
                                                            placeholder="Catatan item..."
                                                            className="h-6 text-xs flex-1"
                                                            autoFocus
                                                            onKeyDown={(e) => {
                                                                if (e.key === 'Enter') setEditingNoteIdx(null);
                                                            }}
                                                        />
                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            className="h-6 w-6 p-0"
                                                            onClick={() => setEditingNoteIdx(null)}
                                                        >
                                                            <X className="h-3 w-3" />
                                                        </Button>
                                                    </div>
                                                ) : (
                                                    <button
                                                        className="mt-0.5 text-[10px] text-muted-foreground hover:text-primary cursor-pointer truncate max-w-full text-left"
                                                        onClick={() => setEditingNoteIdx(index)}
                                                    >
                                                        {item.note ? (
                                                            <span className="italic">📝 {item.note}</span>
                                                        ) : (
                                                            <span className="opacity-60">
                                                                + Tambah catatan
                                                            </span>
                                                        )}
                                                    </button>
                                                )}
                                            </div>

                                            {/* Quantity Controls */}
                                            <div className="flex items-center gap-1">
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    className="h-6 w-6 p-0 rounded-full"
                                                    onClick={() =>
                                                        updateQuantity(index, item.quantity - 1)
                                                    }
                                                >
                                                    <Minus className="h-3 w-3" />
                                                </Button>
                                                <span className="w-6 text-center text-sm font-bold">
                                                    {item.quantity}
                                                </span>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    className="h-6 w-6 p-0 rounded-full"
                                                    onClick={() =>
                                                        updateQuantity(index, item.quantity + 1)
                                                    }
                                                >
                                                    <Plus className="h-3 w-3" />
                                                </Button>
                                            </div>

                                            {/* Subtotal */}
                                            <div className="text-right min-w-[70px]">
                                                <div className="text-sm font-semibold text-primary">
                                                    {formatCurrency(item.price * item.quantity)}
                                                </div>
                                            </div>

                                            {/* Actions */}
                                            <div className="flex flex-col gap-0.5">
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-6 w-6 p-0 text-muted-foreground hover:text-blue-600"
                                                    title="Ganti menu"
                                                    onClick={() => {
                                                        setReplacingIndex(index);
                                                        setShowMenuPicker(true);
                                                        fetchMenuItems(); // Re-fetch latest stock
                                                    }}
                                                >
                                                    <Pencil className="h-3 w-3" />
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                                                    title="Hapus item"
                                                    onClick={() => removeItem(index)}
                                                >
                                                    <Trash2 className="h-3 w-3" />
                                                </Button>
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/* Footer - Totals & Actions */}
                <div className="border-t pt-3 space-y-3">
                    {/* Total Summary */}
                    <div className="bg-muted/50 rounded-lg p-3 space-y-1.5">
                        <div className="flex justify-between items-center text-xs text-muted-foreground">
                            <span>Total Sebelumnya:</span>
                            <span>{formatCurrency(originalTotal)}</span>
                        </div>
                        {totalDifference !== 0 && (
                            <div
                                className={`flex justify-between items-center text-xs font-medium ${totalDifference > 0 ? 'text-destructive' : 'text-green-600'
                                    }`}
                            >
                                <span className="flex items-center gap-1">
                                    <AlertTriangle className="h-3 w-3" />
                                    Selisih:
                                </span>
                                <span>
                                    {totalDifference > 0 ? '+' : ''}
                                    {formatCurrency(totalDifference)}
                                </span>
                            </div>
                        )}
                        <div className="flex justify-between items-center text-base font-bold pt-1 border-t">
                            <span>Total Baru:</span>
                            <span className="text-primary text-lg">
                                {formatCurrency(total)}
                            </span>
                        </div>
                    </div>

                    {/* Alasan edit — tercatat di riwayat bon & laporan */}
                    <div className="space-y-1.5">
                        <label htmlFor="edit-reason" className="text-xs font-medium text-muted-foreground">
                            Alasan edit {requireReason ? '*' : '(opsional)'}
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                            {QUICK_REASONS.map((r) => (
                                <button
                                    key={r}
                                    type="button"
                                    onClick={() => setEditReason(r)}
                                    className={`px-2 py-0.5 rounded-full text-[11px] border transition-colors ${editReason === r ? 'bg-primary text-primary-foreground border-primary' : 'border-border hover:bg-secondary'}`}
                                >
                                    {r}
                                </button>
                            ))}
                        </div>
                        <Input
                            id="edit-reason"
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            placeholder="Tulis alasan perubahan bon"
                            className="h-9 text-sm"
                            maxLength={255}
                        />
                    </div>

                    {/* Action Buttons */}
                    <div className="flex gap-2">
                        <Button
                            variant="outline"
                            className="flex-1"
                            onClick={() => onOpenChange(false)}
                            disabled={loading}
                        >
                            Batal
                        </Button>
                        <Button
                            className="flex-1 gap-1.5 bg-primary hover:bg-primary/90"
                            onClick={handleSave}
                            disabled={loading || editItems.length === 0 || (requireReason && !editReason.trim())}
                        >
                            <Save className="h-4 w-4" />
                            {loading ? 'Menyimpan...' : 'Simpan Perubahan'}
                        </Button>
                    </div>
                </div>

                {/* Menu Picker Sheet */}
                {showMenuPicker && (
                    <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center">
                        <div className="bg-background rounded-t-2xl sm:rounded-2xl w-full sm:max-w-lg max-h-[80vh] flex flex-col shadow-2xl animate-in slide-in-from-bottom-4 duration-200">
                            {/* Picker Header */}
                            <div className="p-4 border-b flex items-center justify-between">
                                <div>
                                    <h3 className="font-semibold text-sm">
                                        {replacingIndex !== null
                                            ? `Ganti: ${editItems[replacingIndex]?.menu_item_name}`
                                            : 'Tambah Item Menu'}
                                    </h3>
                                    <p className="text-xs text-muted-foreground">
                                        {replacingIndex !== null
                                            ? 'Pilih menu pengganti'
                                            : 'Pilih menu untuk ditambahkan'}
                                    </p>
                                </div>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 w-8 p-0"
                                    onClick={() => {
                                        setShowMenuPicker(false);
                                        setReplacingIndex(null);
                                        setSearchQuery('');
                                        setSelectedCategory(null);
                                    }}
                                >
                                    <X className="h-4 w-4" />
                                </Button>
                            </div>

                            {/* Search */}
                            <div className="p-3 border-b space-y-2">
                                <div className="relative">
                                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                                    <Input
                                        placeholder="Cari menu..."
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        className="pl-8 h-8 text-sm"
                                        autoFocus
                                    />
                                </div>

                                {/* Category Filter */}
                                <div className="flex gap-1 overflow-x-auto pb-1">
                                    <Button
                                        size="sm"
                                        variant={selectedCategory === null ? 'default' : 'ghost'}
                                        className="h-6 text-[10px] px-2 whitespace-nowrap rounded-full"
                                        onClick={() => setSelectedCategory(null)}
                                    >
                                        Semua
                                    </Button>
                                    {categories.map((cat) => (
                                        <Button
                                            key={cat}
                                            size="sm"
                                            variant={
                                                selectedCategory === cat ? 'default' : 'ghost'
                                            }
                                            className="h-6 text-[10px] px-2 whitespace-nowrap rounded-full"
                                            onClick={() => setSelectedCategory(cat)}
                                        >
                                            {cat}
                                        </Button>
                                    ))}
                                </div>
                            </div>

                            {/* Menu List */}
                            <div className="flex-1 overflow-y-auto p-2">
                                {menuLoading ? (
                                    <div className="text-center py-8">
                                        <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary mx-auto"></div>
                                        <p className="text-xs text-muted-foreground mt-2">
                                            Memuat menu...
                                        </p>
                                    </div>
                                ) : filteredMenuItems.length === 0 ? (
                                    <div className="text-center py-8 text-muted-foreground text-sm">
                                        Tidak ada menu ditemukan
                                    </div>
                                ) : (
                                    <div className="grid grid-cols-1 gap-1">
                                        {filteredMenuItems.map((menuItem) => {
                                            const discountedPrice = getDiscountedPrice(menuItem);
                                            const hasDiscount =
                                                menuItem.discount_percentage &&
                                                menuItem.discount_percentage > 0;
                                            const remainingStock = getRemainingStock(menuItem);
                                            const isOutOfStock = remainingStock !== null && remainingStock <= 0;
                                            const isLowStock = remainingStock !== null && remainingStock > 0 && remainingStock <= 5;

                                            const readyVariants = (menuItem.variants || []).filter(v => v.status === 'ready');
                                            const showVariantChips = replacingIndex === null && !isOutOfStock && readyVariants.length > 1;
                                            const variantLabel = menuItem.name.toLowerCase().includes('bakso') ? 'Kuah' : 'Varian';

                                            return (
                                                <div key={menuItem.id} className="rounded-lg">
                                                <button
                                                    className={`flex items-center gap-3 p-2.5 rounded-lg border border-transparent transition-all text-left w-full group ${
                                                        isOutOfStock
                                                            ? 'opacity-50 cursor-not-allowed bg-muted/30'
                                                            : 'hover:bg-primary/5 hover:border-primary/20'
                                                    }`}
                                                    onClick={() => {
                                                        if (isOutOfStock) {
                                                            toast({
                                                                title: '⚠️ Stok Habis',
                                                                description: `${menuItem.name} tidak memiliki stok tersisa`,
                                                                variant: 'destructive',
                                                            });
                                                            return;
                                                        }
                                                        if (replacingIndex !== null) {
                                                            replaceMenuItem(replacingIndex, menuItem);
                                                            setShowMenuPicker(false);
                                                            setSearchQuery('');
                                                            setSelectedCategory(null);
                                                            toast({
                                                                title: '🔄 Menu Diganti',
                                                                description: `Diganti menjadi ${menuItem.name}`,
                                                                className:
                                                                    'bg-blue-600 text-white border-none',
                                                            });
                                                        } else {
                                                            addMenuItem(menuItem);
                                                        }
                                                    }}
                                                >
                                                    <div className="p-1.5 rounded bg-muted group-hover:bg-primary/10">
                                                        {getCategoryIcon(menuItem.category)}
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <div className="text-sm font-medium truncate">
                                                            {menuItem.name}
                                                        </div>
                                                        <div className="text-[10px] text-muted-foreground flex items-center gap-1">
                                                            {menuItem.category}
                                                            {remainingStock !== null && (
                                                                <span className={`ml-1 font-semibold ${
                                                                    isOutOfStock
                                                                        ? 'text-destructive'
                                                                        : isLowStock
                                                                            ? 'text-orange-500'
                                                                            : 'text-muted-foreground'
                                                                }`}>
                                                                    · Stok: {remainingStock}
                                                                    {isOutOfStock && ' (Habis)'}
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <div className="text-right">
                                                        {hasDiscount ? (
                                                            <div>
                                                                <div className="text-[10px] line-through text-muted-foreground">
                                                                    {formatCurrency(menuItem.price)}
                                                                </div>
                                                                <div className="text-sm font-semibold text-primary">
                                                                    {formatCurrency(discountedPrice)}
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <div className="text-sm font-semibold text-primary">
                                                                {formatCurrency(discountedPrice)}
                                                            </div>
                                                        )}
                                                    </div>
                                                    {isOutOfStock ? (
                                                        <X className="h-4 w-4 text-destructive" />
                                                    ) : (
                                                        <Plus className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors" />
                                                    )}
                                                </button>
                                                {showVariantChips && (
                                                    <div className="flex flex-wrap items-center gap-1.5 pl-11 pr-2 pb-2 -mt-1">
                                                        <span className="text-[10px] text-muted-foreground">Tambah dengan {variantLabel.toLowerCase()}:</span>
                                                        {readyVariants.map((v) => (
                                                            <button
                                                                key={v.name}
                                                                type="button"
                                                                onClick={() => addMenuItem(menuItem, v.name)}
                                                                className="px-2 py-0.5 rounded-full border border-primary/30 text-[11px] font-medium text-primary hover:bg-primary hover:text-primary-foreground transition-colors"
                                                            >
                                                                {v.name}{Number(v.price) > 0 ? ` +${formatCurrency(Number(v.price))}` : ''}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
