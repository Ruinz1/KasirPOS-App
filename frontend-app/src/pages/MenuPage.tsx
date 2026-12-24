import { useState, useEffect } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { CopyMenuDialog } from '@/components/menu/CopyMenuDialog';
import { Copy, AlertTriangle } from 'lucide-react';
import api from '@/lib/api';
import { useVisiblePolling } from '@/hooks/useVisiblePolling';
import { MainLayout } from '@/components/layout/MainLayout';
import { formatCurrency } from '@/utils/calculations';
import {
  Plus,
  Search,
  Coffee,
  Edit2,
  Trash2,
  Filter,
  Utensils,
  GlassWater,
  Cookie,
  ChevronUp,
  ChevronDown,
  CheckCircle2,
  ChefHat,
  Settings2,
  ListOrdered,
  ImagePlus
} from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import { KitchenCategoryManager } from '@/components/menu/KitchenCategoryManager';
import { MenuOrderManager, MenuThumb } from '@/components/menu/MenuOrderManager';
import { sortByMenuOrder, useMenuCategories } from '@/lib/menuCategories';
import { storageUrl } from '@/lib/utils';
import { KitchenCategory, kitchenColorClasses } from '@/lib/kitchenCategory';

interface InventoryItem {
  id: number;
  name: string;
  unit: string;
  current_stock?: number;
}

type IngredientRole = 'fixed' | 'option' | 'optional';

interface Ingredient {
  inventory_item_id: number;
  amount: number;
  role?: IngredientRole;      // fixed = selalu dipotong; option = grup Tipe (pilih satu); optional = checkbox di keranjang
  is_default?: boolean;       // option: tipe terpilih awal; optional: tercentang awal
  label?: string;             // nama tampil untuk kasir (mis. "Halus", "Mie Kuning")
  inventory_item?: InventoryItem;
}

interface MenuItem {
  current_stock?: number;
  id: number;
  name: string;
  category: string;
  kitchen_category_id?: number | null;
  kitchen_category?: KitchenCategory | null;
  store_id?: string;
  price: number;
  discount_percentage?: number;
  uses_ingredients?: boolean;
  status?: 'ready' | 'kosong' | 'pending';
  stock?: number;
  image?: string;
  sort_order?: number;
  cogs?: number;
  profit?: number;
  margin?: number;
  menu_ingredients?: Array<{
    inventory_item?: InventoryItem;
    amount: number;
    role?: IngredientRole;
    is_default?: boolean;
    label?: string;
  }>;
  variants?: Array<{
    name: string;
    price: number;
    status: 'ready' | 'kosong' | 'pending';
    stock_deduction?: number;
    linked_ingredient_key?: string;
  }>;
  parent_id?: number | null;
  portion_value?: number;
}

interface Store {
  id: number;
  name: string;
}

const categories = ['Kopi', 'Non-Kopi', 'Teh', 'Makanan', 'Snack', 'Minuman'];

export default function MenuPage() {
  const { user, isAdmin, isOwner, hasPermission, canEdit } = useAuth();
  const [showCopyMenu, setShowCopyMenu] = useState(false);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('');

  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string | null>(null);
  // Kategori dapur (Bakso, Nasi Goreng, dst) — pengelompokan nota dapur & antrian
  const [kitchenCategories, setKitchenCategories] = useState<KitchenCategory[]>([]);
  const [showKitchenManager, setShowKitchenManager] = useState(false);
  // Urutan & gambar menu di kasir
  const [showOrderManager, setShowOrderManager] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [kitchenFilter, setKitchenFilter] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [loading, setLoading] = useState(true);

  const getCategoryIcon = (category: string) => {
    const className = "w-6 h-6 text-primary";
    const lowerCat = category?.toLowerCase() || '';
    if (lowerCat === 'makanan') return <Utensils className={className} />;
    if (lowerCat === 'snack') return <Cookie className={className} />;
    if (['minuman', 'non-kopi', 'teh'].includes(lowerCat)) return <GlassWater className={className} />;
    return <Coffee className={className} />;
  };

  const [formData, setFormData] = useState({
    name: '',
    category: 'Kopi',
    kitchen_category_id: '' as string,
    price: '',
    discount_percentage: '0',
    uses_ingredients: true,
    status: 'ready' as 'ready' | 'kosong' | 'pending',
    stock: '0',
    store_id: '',
    parent_id: null as string | null,
    portion_value: '1',
  });

  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [newIngredient, setNewIngredient] = useState({ inventory_item_id: 0, amount: '' });
  const [newCustom, setNewCustom] = useState({ label: '', role: 'optional' as IngredientRole });
  const [menuVariants, setMenuVariants] = useState<Array<{ name: string; price: number; status: 'ready' | 'kosong' | 'pending'; stock_deduction: number; linked_ingredient_key?: string }>>([]);
  const [newVariant, setNewVariant] = useState({ name: '', price: '', status: 'ready' as 'ready' | 'kosong' | 'pending', stock_deduction: '1', linked_ingredient_key: '' });

  // Kunci stabil untuk sebuah bahan Tipe (option), dipakai untuk mengaitkan Variasi Menu ke bahan tsb.
  // Pakai inventory_item_id bila berstok, atau label bila custom (tanpa stok).
  const ingredientKey = (ing: Ingredient) =>
    ing.inventory_item_id ? `inv:${ing.inventory_item_id}` : `label:${ing.label ?? ''}`;

  // Bahan bertipe "Tipe" (role=option) yang tersedia untuk dikaitkan ke Variasi Menu.
  const typeIngredientOptions = ingredients.filter(ing => (ing.role ?? 'fixed') === 'option');

  useEffect(() => {
    if (isAdmin()) {
      fetchStores();
    } else {
      fetchData();
    }
  }, []);

  useEffect(() => {
    if (isAdmin() && stores.length > 0) {
      fetchData();
    }
  }, [selectedStoreId]);

  // Auto-refresh stok/menu. Berhenti saat tab tidak terlihat, dan jedanya 30 detik:
  // ini halaman pengaturan, bukan papan antrian — 10 detik x 3 endpoint dulu
  // menghabiskan ~1.080 request/jam per tab tanpa ada yang melihat.
  useVisiblePolling(() => fetchData(true), 30000);

  const fetchStores = async () => {
    try {
      const response = await api.get('/stores-management');
      const storesData = response.data.data || [];
      setStores(storesData);
      if (storesData.length > 0) {
        // Optional: select first store by default or keep empty for all
        // setSelectedStoreId(storesData[0].id.toString());
      }
      fetchData(); // Fetch initial data (all stores or none)
    } catch (error) {
      console.error('Failed to fetch stores:', error);
    }
  };

  const fetchData = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const params: any = {};
      if (isAdmin() && selectedStoreId && selectedStoreId !== 'all') {
        params.store_id = selectedStoreId;
      }

      const [menuRes, inventoryRes, kitchenRes] = await Promise.all([
        api.get('/menu', { params }),
        api.get('/inventory', { params: { ...params, type: 'stock' } }),
        api.get('/kitchen-categories', { params }),
      ]);
      setMenuItems(menuRes.data);
      setInventoryItems(inventoryRes.data);
      setKitchenCategories(kitchenRes.data || []);
    } catch (error) {
      console.error('Failed to fetch data:', error);
      toast.error('Gagal memuat data');
    } finally {
      setLoading(false);
    }
  };

  const menuStoreId = isAdmin() && selectedStoreId && selectedStoreId !== 'all' ? selectedStoreId : null;
  const { data: menuCategories = [] } = useMenuCategories(menuStoreId, !isAdmin() || !!menuStoreId);
  const filteredItems = sortByMenuOrder(menuItems, menuCategories).filter((item) => {
    const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory = !selectedCategoryFilter || item.category === selectedCategoryFilter;
    // Filter kategori dapur: 'none' = menu yang belum dikelompokkan
    const matchesKitchen = !kitchenFilter
      || (kitchenFilter === 'none'
        ? !item.kitchen_category_id
        : String(item.kitchen_category_id ?? '') === kitchenFilter);
    return matchesSearch && matchesCategory && matchesKitchen;
  });

  /**
   * Menu MAKANAN yang belum punya kategori dapur.
   *
   * Papan Antrian Dapur hanya menampilkan item yang punya kategori dapur, jadi
   * menu di daftar ini tidak akan pernah muncul di layar dapur. Minuman &
   * snack sengaja tidak dihitung: minuman ditangani papan Bar, dan snack
   * kemasan memang tidak perlu dimasak.
   */
  const uncategorizedKitchenItems = menuItems.filter(
    (i) => !i.kitchen_category_id && (i.category || '').toLowerCase() === 'makanan',
  );

  const handleAddIngredient = () => {
    if (newIngredient.inventory_item_id && newIngredient.amount) {
      setIngredients([...ingredients, {
        inventory_item_id: newIngredient.inventory_item_id,
        amount: parseFloat(newIngredient.amount),
        role: 'fixed',
        is_default: true,
        label: '',
      }]);
      setNewIngredient({ inventory_item_id: 0, amount: '' });
    }
  };

  // Tambah opsi custom TANPA stok (tanpa inventory) — mis. "Mie", "Bihun".
  const handleAddCustom = () => {
    const label = newCustom.label.trim();
    if (!label) return;
    setIngredients([...ingredients, {
      inventory_item_id: 0,   // 0 = custom (dikirim null ke server)
      amount: 0,
      role: newCustom.role,
      is_default: true,
      label,
    }]);
    setNewCustom({ label: '', role: 'optional' });
  };

  const handleRemoveIngredient = (index: number) => {
    setIngredients(ingredients.filter((_, i) => i !== index));
  };

  // Ubah peran bahan. Jika jadikan 'option' & belum ada default di grup, jadikan default.
  const handleIngredientRoleChange = (index: number, role: IngredientRole) => {
    setIngredients(prev => {
      const next = prev.map((ing, i) => i === index ? { ...ing, role } : ing);
      if (role === 'option') {
        const hasDefault = next.some((ing, i) => i !== index && ing.role === 'option' && ing.is_default);
        next[index] = { ...next[index], is_default: !hasDefault };
      }
      return next;
    });
  };

  // Set satu opsi Tipe sebagai default (radio: hanya satu default per grup option).
  const handleSetDefaultOption = (index: number) => {
    setIngredients(prev => prev.map((ing, i) => {
      if (ing.role !== 'option') return ing;
      return { ...ing, is_default: i === index };
    }));
  };

  const handleIngredientLabelChange = (index: number, label: string) => {
    setIngredients(prev => prev.map((ing, i) => i === index ? { ...ing, label } : ing));
  };

  const handleSubmit = async () => {
    try {
      const payload: any = {
        name: formData.name,
        category: formData.category,
        // Kosong = menu belum dikelompokkan ke bagian dapur mana pun
        kitchen_category_id: formData.kitchen_category_id
          ? parseInt(formData.kitchen_category_id)
          : null,
        price: parseFloat(formData.price),
        discount_percentage: parseFloat(formData.discount_percentage) || 0,
        uses_ingredients: formData.uses_ingredients,
        status: formData.status,
        stock: parseInt(formData.stock) || 0,
        variants: menuVariants,
        parent_id: formData.parent_id && formData.parent_id !== 'pending_select' ? parseInt(formData.parent_id) : null,
        portion_value: parseFloat(formData.portion_value) || 1,
      };

      // Validate ingredients if uses_ingredients is true
      if (formData.uses_ingredients) {
        if (ingredients.length === 0) {
          if (newIngredient.inventory_item_id && newIngredient.amount) {
            toast.error("Silakan klik tombol (+) untuk menambahkan bahan baku ke daftar");
            return;
          }
          toast.error("Harap tambahkan minimal satu bahan baku");
          return;
        }
        payload.ingredients = ingredients.map(ing => ({
          ...ing,
          inventory_item_id: ing.inventory_item_id || null, // 0 = custom → null
          amount: ing.amount || 0,
        }));
      }

      if (isAdmin()) {
        if (!formData.store_id) {
          toast.error('Pilih toko terlebih dahulu');
          return;
        }
        payload.store_id = formData.store_id;
      }

      let savedId: number | undefined;
      if (editingItem) {
        await api.put(`/menu/${editingItem.id}`, payload);
        savedId = editingItem.id;
        toast.success('Menu berhasil diupdate');
      } else {
        const res = await api.post('/menu', payload);
        savedId = res.data?.id;
        toast.success('Menu berhasil ditambahkan');
      }

      // Foto menu diunggah terpisah (multipart) setelah data menu tersimpan
      if (savedId && imageFile) {
        const form = new FormData();
        form.append('image', imageFile);
        try {
          await api.post(`/menu/${savedId}/image`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
        } catch (err: any) {
          toast.error(err.response?.data?.message || 'Menu tersimpan, tapi foto gagal diunggah');
        }
      } else if (savedId && removeImage && editingItem?.image) {
        await api.delete(`/menu/${savedId}/image`).catch(() => toast.error('Gagal menghapus foto'));
      }

      resetForm();
      fetchData();
    } catch (error: any) {
      console.error('Failed to save menu:', error);
      toast.error(error.response?.data?.message || 'Gagal menyimpan menu');
    }
  };

  const handleEdit = (item: MenuItem) => {
    setFormData({
      name: item.name,
      category: item.category,
      kitchen_category_id: item.kitchen_category_id ? String(item.kitchen_category_id) : '',
      price: item.price.toString(),
      discount_percentage: (item.discount_percentage || 0).toString(),
      uses_ingredients: item.uses_ingredients ?? true,
      status: item.status || 'ready',
      stock: (item.stock || 0).toString(),
      store_id: item.store_id ? item.store_id.toString() : selectedStoreId,
      parent_id: item.parent_id ? item.parent_id.toString() : null,
      portion_value: (item.portion_value || 1).toString(),
    });

    const formattedIngredients = item.menu_ingredients
      // Simpan bahan berstok (punya inventory) ATAU opsi custom (punya label).
      ?.filter(ing => (ing.inventory_item && ing.inventory_item.id) || ing.label)
      .map(ing => ({
        inventory_item_id: ing.inventory_item?.id ?? 0, // 0 = custom
        amount: ing.amount,
        role: (ing.role ?? 'fixed') as IngredientRole,
        is_default: ing.is_default ?? true,
        label: ing.label ?? '',
      })) || [];

    setIngredients(formattedIngredients);
    // Map variants, ensuring stock_deduction field is set (default 1 for legacy data)
    setMenuVariants((item.variants || []).map(v => ({ ...v, stock_deduction: v.stock_deduction ?? 1 })));
    setImageFile(null);
    setRemoveImage(false);
    setImagePreview(item.image ? storageUrl(item.image) : null);
    setEditingItem(item);
    setIsAddDialogOpen(true);
  };

  const handleDelete = async (id: number) => {
    if (!confirm('Yakin ingin menghapus menu ini?')) return;

    try {
      await api.delete(`/menu/${id}`);
      toast.success('Menu berhasil dihapus');
      fetchData();
    } catch (error) {
      console.error('Failed to delete menu:', error);
      toast.error('Gagal menghapus menu');
    }
  };

  const resetForm = () => {
    setFormData({
      name: '',
      category: 'Kopi',
      kitchen_category_id: '',
      price: '',
      discount_percentage: '0',
      uses_ingredients: true,
      status: 'ready',
      stock: '0',
      store_id: isAdmin() ? selectedStoreId : '',
      parent_id: null,
      portion_value: '1'
    });
    setIngredients([]);
    setNewIngredient({ inventory_item_id: 0, amount: '' });
    setNewCustom({ label: '', role: 'optional' });
    setMenuVariants([]);
    setNewVariant({ name: '', price: '', status: 'ready', stock_deduction: '1', linked_ingredient_key: '' });
    setImageFile(null);
    setImagePreview(null);
    setRemoveImage(false);
    setEditingItem(null);
    setIsAddDialogOpen(false);
  };

  if (loading && menuItems.length === 0) {
    return (
      <MainLayout>
        <div className="p-8">
          <div className="flex items-center justify-center py-12">
            <div className="text-center">
              <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
              <p>Loading...</p>
            </div>
          </div>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="p-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold">Menu & Resep</h1>
            <p className="text-muted-foreground mt-1">
              Kelola menu dan tentukan bahan per minuman untuk menghitung HPP
            </p>
          </div>

          <div className="flex gap-4">
            {/* Store Filter for Admin */}
            {isAdmin() && (
              <div className="w-[200px]">
                <Select
                  value={selectedStoreId}
                  onValueChange={(val) => setSelectedStoreId(val)}
                >
                  <SelectTrigger className="bg-background">
                    <SelectValue placeholder="Semua Toko" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua Toko</SelectItem>
                    {stores.map(store => (
                      <SelectItem key={store.id} value={store.id.toString()}>
                        {store.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {isOwner() && !(user as any)?.view_all_stores && (
              <Button variant="outline" onClick={() => setShowCopyMenu(true)} title="Salin menu, resep & gambar dari outlet lain">
                <Copy className="w-4 h-4 mr-2" />
                Salin dari Outlet
              </Button>
            )}
            <CopyMenuDialog open={showCopyMenu} onOpenChange={setShowCopyMenu} onCopied={() => fetchData()} />

            {hasPermission('manage_menu') && (!isAdmin() || menuStoreId) && (
              <Button variant="outline" onClick={() => setShowOrderManager(true)}>
                <ListOrdered className="w-4 h-4 mr-2" />
                Urutan & Gambar
              </Button>
            )}

            {hasPermission('manage_menu') && (
              <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
                <DialogTrigger asChild>
                  <Button
                    className="btn-primary"
                    onClick={() => {
                      resetForm();
                      // Pre-select store in form if filtered
                      if (isAdmin() && selectedStoreId && selectedStoreId !== 'all') {
                        setFormData(prev => ({ ...prev, store_id: selectedStoreId }));
                      }
                    }}
                  >
                    <Plus className="w-4 h-4 mr-2" />
                    Tambah Menu
                  </Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-lg">
                  <DialogHeader>
                    <DialogTitle className="font-display">
                      {editingItem ? 'Edit Menu' : 'Tambah Menu Baru'}
                    </DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4 mt-4 max-h-[70vh] overflow-y-auto">
                    {/* Foto menu — tampil di kartu Kasir */}
                    <div className="flex items-center gap-4">
                      <label className="relative w-20 h-20 rounded-xl border-2 border-dashed border-border hover:border-primary cursor-pointer overflow-hidden flex items-center justify-center bg-secondary/40 shrink-0">
                        {imagePreview ? (
                          <img src={imagePreview} alt="Foto menu" className="w-full h-full object-cover" />
                        ) : (
                          <ImagePlus className="w-6 h-6 text-muted-foreground" />
                        )}
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          aria-label="Foto menu"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            if (file.size > 2 * 1024 * 1024) { toast.error('Ukuran foto maksimal 2MB'); return; }
                            setImageFile(file);
                            setRemoveImage(false);
                            setImagePreview(URL.createObjectURL(file));
                          }}
                        />
                      </label>
                      <div className="text-sm">
                        <p className="font-medium">Foto menu</p>
                        <p className="text-xs text-muted-foreground">Tampil di kasir agar menu mudah dikenali. JPG/PNG, maks 2MB.</p>
                        {imagePreview && (
                          <button type="button" className="text-xs text-destructive mt-1" onClick={() => { setImageFile(null); setImagePreview(null); setRemoveImage(true); }}>
                            Hapus foto
                          </button>
                        )}
                      </div>
                    </div>
                    {isAdmin() && !editingItem && (
                      <div>
                        <Label>Pilih Toko</Label>
                        <Select
                          value={formData.store_id}
                          onValueChange={(v) => setFormData({ ...formData, store_id: v })}
                        >
                          <SelectTrigger className="input-coffee mt-1">
                            <SelectValue placeholder="Pilih Toko" />
                          </SelectTrigger>
                          <SelectContent>
                            {stores.map((store) => (
                              <SelectItem key={store.id} value={store.id.toString()}>
                                {store.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    <div>
                      <Label>Nama Menu</Label>
                      <Input
                        className="input-coffee mt-1"
                        placeholder="Contoh: Es Kopi Susu"
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label>Kategori</Label>
                        <Select
                          value={formData.category}
                          onValueChange={(v) => setFormData({ ...formData, category: v })}
                        >
                          <SelectTrigger className="input-coffee mt-1">
                            <SelectValue placeholder="Pilih kategori" />
                          </SelectTrigger>
                          <SelectContent>
                            {categories.map((cat) => (
                              <SelectItem key={cat} value={cat}>
                                {cat}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <p className="text-[10px] text-muted-foreground mt-1">
                          Menentukan menu masuk antrian makanan atau minuman
                        </p>
                      </div>
                      <div>
                        <Label>Harga Jual</Label>
                        <Input
                          className="input-coffee mt-1"
                          type="number"
                          placeholder="0"
                          value={formData.price}
                          onChange={(e) => setFormData({ ...formData, price: e.target.value })}
                        />
                      </div>
                    </div>

                    {/* Kategori Dapur: pengelompokan di nota dapur & papan antrian */}
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <Label className="flex items-center gap-1.5">
                          <ChefHat className="w-3.5 h-3.5 text-primary" />
                          Kategori Dapur
                        </Label>
                        <button
                          type="button"
                          className="text-[11px] text-primary hover:underline flex items-center gap-1"
                          onClick={() => setShowKitchenManager(true)}
                        >
                          <Settings2 className="w-3 h-3" /> Kelola
                        </button>
                      </div>
                      <Select
                        value={formData.kitchen_category_id || 'none'}
                        onValueChange={(v) =>
                          setFormData({ ...formData, kitchen_category_id: v === 'none' ? '' : v })
                        }
                      >
                        <SelectTrigger className="input-coffee">
                          <SelectValue placeholder="Pilih kategori dapur" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Tanpa kategori dapur</SelectItem>
                          {kitchenCategories.map((kc) => (
                            <SelectItem key={kc.id} value={String(kc.id)}>
                              <span className="flex items-center gap-2">
                                <span className={`w-2.5 h-2.5 rounded-full ${kitchenColorClasses(kc.color).dot}`} />
                                {kc.name}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-[10px] text-muted-foreground mt-1">
                        Mengelompokkan pesanan di nota dapur &amp; papan antrian (mis. Bakso, Nasi Goreng)
                      </p>
                    </div>

                    <div>
                      <Label>Discount (%)</Label>
                      <Input
                        className="input-coffee mt-1"
                        type="number"
                        min="0"
                        max="100"
                        placeholder="0"
                        value={formData.discount_percentage}
                        onChange={(e) => setFormData({ ...formData, discount_percentage: e.target.value })}
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        Harga setelah discount: {formData.price && formData.discount_percentage ?
                          formatCurrency(parseFloat(formData.price) * (1 - parseFloat(formData.discount_percentage) / 100)) :
                          formatCurrency(parseFloat(formData.price) || 0)}
                      </p>
                    </div>

                    {/* Uses Ingredients Toggle */}
                    <div className="flex items-center space-x-2 p-4 bg-secondary/20 rounded-lg">
                      <Checkbox
                        id="uses_ingredients"
                        checked={formData.uses_ingredients}
                        onCheckedChange={(checked) => setFormData({ ...formData, uses_ingredients: checked as boolean })}
                      />
                      <div className="flex-1">
                        <Label htmlFor="uses_ingredients" className="cursor-pointer font-medium">
                          Menggunakan Bahan Baku
                        </Label>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Centang jika menu ini memerlukan bahan dari inventory untuk menghitung HPP
                        </p>
                      </div>
                    </div>

                    {/* Status & Stock Logic - Modified: Hidden if uses_ingredients */}
                    {!formData.uses_ingredients ? (
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <Label>Status Menu</Label>
                          <Select
                            value={formData.status}
                            onValueChange={(v) => setFormData({ ...formData, status: v as 'ready' | 'kosong' | 'pending' })}
                          >
                            <SelectTrigger className="input-coffee mt-1">
                              <SelectValue placeholder="Pilih status" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ready">Ready - Siap dipesan</SelectItem>
                              <SelectItem value="kosong">Kosong - Tidak tersedia</SelectItem>
                              <SelectItem value="pending">Pending - Perlu waktu tunggu</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="col-span-2 space-y-3 border p-4 rounded-lg bg-secondary/10">
                          <div className="flex items-center space-x-2">
                            <Checkbox
                              id="use_shared_stock"
                              checked={formData.parent_id !== null}
                              onCheckedChange={(checked) => {
                                if (checked) {
                                  setFormData({ ...formData, parent_id: 'pending_select', stock: '0' });
                                } else {
                                  setFormData({ ...formData, parent_id: null, portion_value: '1' });
                                }
                              }}
                            />
                            <Label htmlFor="use_shared_stock" className="cursor-pointer">Gunakan Stock dari Menu Lain (Shared Stock)</Label>
                          </div>

                          {formData.parent_id !== null ? (
                            <div className="grid grid-cols-2 gap-4 animate-in slide-in-from-top-2">
                              <div>
                                <Label>Pilih Menu Induk</Label>
                                <Select
                                  value={formData.parent_id === 'pending_select' ? '' : formData.parent_id || ''}
                                  onValueChange={(val) => setFormData({ ...formData, parent_id: val })}
                                >
                                  <SelectTrigger className="input-coffee mt-1">
                                    <SelectValue placeholder="Pilih Menu" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {menuItems
                                      .filter(i => i.id !== editingItem?.id && !i.parent_id && (!formData.store_id || i.store_id?.toString() == formData.store_id))
                                      .map(i => (
                                        <SelectItem key={i.id} value={i.id.toString()}>{i.name} (Stock: {i.stock})</SelectItem>
                                      ))
                                    }
                                  </SelectContent>
                                </Select>
                              </div>
                              <div>
                                <Label>Nilai Porsi (Portion)</Label>
                                <Input
                                  className="input-coffee mt-1"
                                  type="number"
                                  step="0.1"
                                  value={formData.portion_value}
                                  onChange={(e) => setFormData({ ...formData, portion_value: e.target.value })}
                                  placeholder="1.0"
                                />
                                <p className="text-xs text-muted-foreground mt-1">Contoh: 0.5 untuk 1/2 porsi</p>
                              </div>
                            </div>
                          ) : (
                            <div>
                              <Label>Stock / Porsi Harian</Label>
                              <Input
                                className="input-coffee mt-1"
                                type="number"
                                min="0"
                                placeholder="0"
                                value={formData.stock}
                                onChange={(e) => setFormData({ ...formData, stock: e.target.value })}
                              />
                            </div>
                          )}
                        </div>
                        <div className="col-span-2">
                          <p className="text-xs text-muted-foreground">
                            Stock akan berkurang saat dipesan. Untuk menu dengan resep, stock ini berfungsi sebagai batas porsi harian.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="p-4 bg-secondary/30 rounded-lg text-sm flex items-center gap-2">
                        <div className="w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center text-primary">
                          <CheckCircle2 className="w-4 h-4" />
                        </div>
                        <div className="flex-1">
                          <p className="font-medium">Dikontrol Inventory</p>
                          <p className="text-muted-foreground">Stock dan Status menu ini akan otomatis mengikuti ketersediaan bahan baku di inventory.</p>
                        </div>
                      </div>
                    )}

                    {/* Ingredients Section - Only show if uses_ingredients is true */}
                    {formData.uses_ingredients && (
                      <div className="p-4 bg-secondary/30 rounded-lg space-y-3">
                        <div className="flex justify-between items-center">
                          <Label>Resep & Bahan</Label>
                        </div>

                        <p className="text-xs text-muted-foreground -mt-1">
                          Atur peran tiap bahan: <strong>Tetap</strong> (selalu dipotong),{' '}
                          <strong>Tipe</strong> (kasir pilih satu, mis. Halus/Urat/Tenis), atau{' '}
                          <strong>Opsional</strong> (checkbox di keranjang, default aktif, mis. Mie/Bihun).
                        </p>

                        {ingredients.length > 0 && (
                          <div className="space-y-2 mb-4">
                            {ingredients.map((ing, idx) => {
                              const role = ing.role ?? 'fixed';
                              const inv = inventoryItems.find(i => i.id === ing.inventory_item_id);
                              const isCustom = !ing.inventory_item_id;
                              return (
                                <div key={idx} className="p-3 bg-secondary rounded-lg space-y-2">
                                  <div className="flex items-center gap-2">
                                    <span className="flex-1 font-medium">
                                      {inv?.name || ing.label || 'Custom'}
                                      {isCustom && (
                                        <span className="ml-2 text-[10px] font-normal px-1.5 py-0.5 rounded bg-muted text-muted-foreground align-middle">
                                          tanpa stok
                                        </span>
                                      )}
                                    </span>
                                    {!isCustom && (
                                      <span className="text-muted-foreground text-sm">
                                        {ing.amount} {inv?.unit || ''}
                                      </span>
                                    )}
                                    <button
                                      className="p-1 hover:bg-destructive/10 rounded"
                                      onClick={() => handleRemoveIngredient(idx)}
                                    >
                                      <Trash2 className="w-4 h-4 text-destructive" />
                                    </button>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Select
                                      value={role}
                                      onValueChange={(v) => handleIngredientRoleChange(idx, v as IngredientRole)}
                                    >
                                      <SelectTrigger className="h-8 w-32 text-xs bg-background">
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {!isCustom && <SelectItem value="fixed" className="text-xs">Tetap</SelectItem>}
                                        <SelectItem value="option" className="text-xs">Tipe (pilih satu)</SelectItem>
                                        <SelectItem value="optional" className="text-xs">Opsional (checkbox)</SelectItem>
                                      </SelectContent>
                                    </Select>

                                    {role === 'option' && (
                                      <Button
                                        type="button"
                                        variant={ing.is_default ? 'default' : 'outline'}
                                        size="sm"
                                        className="h-8 text-xs"
                                        onClick={() => handleSetDefaultOption(idx)}
                                      >
                                        {ing.is_default ? '★ Tipe default' : 'Jadikan default'}
                                      </Button>
                                    )}

                                    {(role === 'option' || role === 'optional') && (
                                      <Input
                                        className="h-8 w-32 text-xs bg-background"
                                        placeholder="Nama tampil"
                                        value={ing.label ?? ''}
                                        onChange={(e) => handleIngredientLabelChange(idx, e.target.value)}
                                      />
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        <div className="flex gap-2">
                          <Select
                            value={newIngredient.inventory_item_id.toString()}
                            onValueChange={(v) => setNewIngredient({ ...newIngredient, inventory_item_id: Number(v) })}
                          >
                            <SelectTrigger className="flex-1 input-coffee">
                              <SelectValue placeholder="Pilih bahan baku" />
                            </SelectTrigger>
                            <SelectContent>
                              {inventoryItems.map((item) => (
                                <SelectItem key={item.id} value={item.id.toString()}>
                                  {item.name} ({item.current_stock} {item.unit})
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <Input
                            className="w-24 input-coffee"
                            type="number"
                            placeholder="Jumlah"
                            value={newIngredient.amount}
                            onChange={(e) => setNewIngredient({ ...newIngredient, amount: e.target.value })}
                          />
                          <Button variant="outline" onClick={handleAddIngredient}>
                            <Plus className="w-4 h-4" />
                          </Button>
                        </div>

                        {/* Tambah opsi TANPA stok (mis. Mie, Bihun) */}
                        <div className="pt-2 border-t border-border/60 space-y-1.5">
                          <p className="text-xs text-muted-foreground">
                            Atau tambah opsi <strong>tanpa stok</strong> (hanya info dapur, tak memotong bahan baku):
                          </p>
                          <div className="flex gap-2">
                            <Input
                              className="flex-1 input-coffee"
                              placeholder="Nama opsi (mis. Mie, Bihun)"
                              value={newCustom.label}
                              onChange={(e) => setNewCustom({ ...newCustom, label: e.target.value })}
                              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddCustom(); } }}
                            />
                            <Select
                              value={newCustom.role}
                              onValueChange={(v) => setNewCustom({ ...newCustom, role: v as IngredientRole })}
                            >
                              <SelectTrigger className="w-36 input-coffee">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="optional">Opsional</SelectItem>
                                <SelectItem value="option">Tipe</SelectItem>
                              </SelectContent>
                            </Select>
                            <Button variant="outline" onClick={handleAddCustom}>
                              <Plus className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Variants Section */}
                    <div className="p-4 bg-secondary/30 rounded-lg space-y-3">
                      <div className="flex justify-between items-center">
                        <Label>Variasi Menu (Opsional)</Label>
                      </div>
                      <p className="text-xs text-muted-foreground -mt-1">
                        Setiap variasi bisa punya harga tambahan dan jumlah potongan stok yang berbeda.
                      </p>

                      {menuVariants.length > 0 && (
                        <div className="space-y-2 mb-4">
                          {menuVariants.map((variant, idx) => (
                            <div key={idx} className="flex items-center gap-2 p-3 bg-secondary rounded-lg group">
                              <div className="flex flex-col gap-0.5 mr-1">
                                <button
                                  className="p-0.5 hover:bg-black/10 dark:hover:bg-white/10 rounded disabled:opacity-30"
                                  disabled={idx === 0}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (idx === 0) return;
                                    const updated = [...menuVariants];
                                    [updated[idx - 1], updated[idx]] = [updated[idx], updated[idx - 1]];
                                    setMenuVariants(updated);
                                  }}
                                  title="Geser ke atas"
                                >
                                  <ChevronUp className="w-3 h-3" />
                                </button>
                                <button
                                  className="p-0.5 hover:bg-black/10 dark:hover:bg-white/10 rounded disabled:opacity-30"
                                  disabled={idx === menuVariants.length - 1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (idx === menuVariants.length - 1) return;
                                    const updated = [...menuVariants];
                                    [updated[idx + 1], updated[idx]] = [updated[idx], updated[idx + 1]];
                                    setMenuVariants(updated);
                                  }}
                                  title="Geser ke bawah"
                                >
                                  <ChevronDown className="w-3 h-3" />
                                </button>
                              </div>

                              <div className="flex-1 min-w-0">
                                <span className="font-medium text-sm block truncate">
                                  {variant.name} ({variant.price > 0 ? `+${formatCurrency(variant.price)}` : 'Free'})
                                </span>
                                {variant.linked_ingredient_key ? (
                                  (() => {
                                    const linked = typeIngredientOptions.find(ing => ingredientKey(ing) === variant.linked_ingredient_key);
                                    const linkedInv = linked ? inventoryItems.find(i => i.id === linked.inventory_item_id) : undefined;
                                    const linkedName = linked ? (linked.label || linkedInv?.name || '') : null;
                                    return linkedName ? (
                                      <span className="text-xs text-muted-foreground">
                                        Bahan: <strong>{linkedName}</strong>
                                        {linked && (linked.inventory_item_id ? ` (${linked.amount} ${linkedInv?.unit || ''} otomatis dipotong)` : '')}
                                      </span>
                                    ) : (
                                      <span className="text-xs text-destructive">
                                        Bahan Tipe terkait tidak ditemukan (dihapus?)
                                      </span>
                                    );
                                  })()
                                ) : (
                                  <span className="text-xs text-muted-foreground">
                                    Potong stok: <strong>{variant.stock_deduction ?? 1}</strong> porsi
                                  </span>
                                )}
                              </div>
                              <span
                                className={`text-xs px-2 py-1 rounded cursor-pointer hover:opacity-80 select-none ${variant.status === 'ready' ? 'bg-green-100 text-green-700' :
                                  variant.status === 'kosong' ? 'bg-red-100 text-red-700' : 'bg-yellow-100 text-yellow-700'
                                  }`}
                                onClick={() => {
                                  const nextStatus = variant.status === 'ready' ? 'pending' : variant.status === 'pending' ? 'kosong' : 'ready';
                                  const updated = [...menuVariants];
                                  updated[idx].status = nextStatus;
                                  setMenuVariants(updated);
                                }}
                                title="Klik untuk ubah status"
                              >
                                {variant.status}
                              </span>
                              <button
                                className="p-1 hover:bg-destructive/10 rounded"
                                onClick={() => setMenuVariants(menuVariants.filter((_, i) => i !== idx))}
                              >
                                <Trash2 className="w-4 h-4 text-destructive" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-col gap-2">
                        <div className="flex gap-2">
                          <Input
                            className="flex-1 input-coffee"
                            placeholder="Nama Variasi (misal: Kuah Coto)"
                            value={newVariant.name}
                            onChange={(e) => setNewVariant({ ...newVariant, name: e.target.value })}
                          />
                          <Input
                            className="w-28 input-coffee"
                            type="number"
                            placeholder="Harga +"
                            value={newVariant.price}
                            onChange={(e) => setNewVariant({ ...newVariant, price: e.target.value })}
                          />
                        </div>
                        {typeIngredientOptions.length > 0 && (
                          <div>
                            <Select
                              value={newVariant.linked_ingredient_key || 'none'}
                              onValueChange={(v) => setNewVariant({ ...newVariant, linked_ingredient_key: v === 'none' ? '' : v })}
                            >
                              <SelectTrigger className="input-coffee">
                                <SelectValue placeholder="Kaitkan ke bahan Tipe (opsional)" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">Tidak dikaitkan (potong stok manual)</SelectItem>
                                {typeIngredientOptions.map((ing) => {
                                  const inv = inventoryItems.find(i => i.id === ing.inventory_item_id);
                                  const name = ing.label || inv?.name || 'Bahan';
                                  return (
                                    <SelectItem key={ingredientKey(ing)} value={ingredientKey(ing)}>
                                      {name}{ing.inventory_item_id ? ` (${ing.amount} ${inv?.unit || ''})` : ' (tanpa stok)'}
                                    </SelectItem>
                                  );
                                })}
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground mt-1">
                              Jika dikaitkan, saat kasir pilih variasi ini bahan Tipe tsb otomatis terpilih & stoknya otomatis terpotong sesuai jumlah yang diatur di Bahan &mdash; tak perlu isi potong stok manual.
                            </p>
                          </div>
                        )}
                        <div className="flex gap-2">
                          <Select
                            value={newVariant.status}
                            onValueChange={(v) => setNewVariant({ ...newVariant, status: v as any })}
                          >
                            <SelectTrigger className="w-[110px] input-coffee">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ready">Ready</SelectItem>
                              <SelectItem value="pending">Pending</SelectItem>
                              <SelectItem value="kosong">Kosong</SelectItem>
                            </SelectContent>
                          </Select>
                          {!newVariant.linked_ingredient_key && (
                            <div className="flex items-center gap-1 flex-1">
                              <Input
                                className="w-20 input-coffee"
                                type="number"
                                step="0.5"
                                min="0"
                                placeholder="1"
                                value={newVariant.stock_deduction}
                                onChange={(e) => setNewVariant({ ...newVariant, stock_deduction: e.target.value })}
                                title="Potong stok (porsi)"
                              />
                              <span className="text-xs text-muted-foreground whitespace-nowrap">porsi dipotong</span>
                            </div>
                          )}
                          <Button
                            variant="outline"
                            onClick={() => {
                              if (newVariant.name) {
                                setMenuVariants([...menuVariants, {
                                  name: newVariant.name,
                                  price: parseFloat(newVariant.price) || 0,
                                  status: newVariant.status,
                                  stock_deduction: parseFloat(newVariant.stock_deduction) || 1,
                                  linked_ingredient_key: newVariant.linked_ingredient_key || undefined,
                                }]);
                                setNewVariant({ name: '', price: '', status: 'ready', stock_deduction: '1', linked_ingredient_key: '' });
                              } else {
                                toast.error("Nama variasi harus diisi");
                              }
                            }}
                          >
                            <Plus className="w-4 h-4 mr-2" /> Tambah Variasi
                          </Button>
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons - Always visible */}
                    <div className="flex gap-3 pt-4">
                      <Button variant="outline" className="flex-1" onClick={resetForm}>
                        Batal
                      </Button>
                      <button className="btn-primary flex-1" onClick={handleSubmit}>
                        {editingItem ? 'Simpan' : 'Tambah'}
                      </button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </div>

        {/* Peringatan: menu makanan yang belum punya kategori dapur TIDAK akan
            muncul di papan antrian dapur. Tanpa peringatan ini, pesanan bisa
            terbayar tapi tidak pernah sampai ke dapur. */}
        {uncategorizedKitchenItems.length > 0 && (
          <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold text-amber-600 dark:text-amber-400">
                  {uncategorizedKitchenItems.length} menu makanan belum punya kategori dapur
                </p>
                <p className="text-sm text-muted-foreground mt-1">
                  Menu tanpa kategori dapur <strong>tidak muncul di papan Antrian Dapur</strong>,
                  jadi pesanannya bisa terlewat tidak dimasak. Lengkapi kategori dapurnya:
                </p>
                <p className="text-sm mt-2 break-words">
                  {uncategorizedKitchenItems.map(i => i.name).join(', ')}
                </p>
                <button
                  type="button"
                  onClick={() => { setSelectedCategoryFilter(null); setKitchenFilter('none'); }}
                  className="mt-3 text-sm font-medium text-amber-600 dark:text-amber-400 underline underline-offset-4"
                >
                  Tampilkan menu yang belum dikelompokkan
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Category Filters */}
        <div className="flex gap-2 overflow-x-auto pb-4 mb-2 no-scrollbar">
          <button
            onClick={() => setSelectedCategoryFilter(null)}
            className={`px-4 py-2 rounded-full text-sm font-medium transition-all whitespace-nowrap ${selectedCategoryFilter === null
              ? 'bg-primary text-primary-foreground shadow-md'
              : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
              }`}
          >
            Semua
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setSelectedCategoryFilter(cat)}
              className={`px-4 py-2 rounded-full text-sm font-medium transition-all whitespace-nowrap ${selectedCategoryFilter === cat
                ? 'bg-primary text-primary-foreground shadow-md'
                : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
                }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Filter Kategori Dapur — hanya tampil bila tokonya sudah punya kategori */}
        {kitchenCategories.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-4 mb-2 no-scrollbar">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium shrink-0 pr-1">
              <ChefHat className="w-3.5 h-3.5" /> Dapur:
            </span>
            <button
              onClick={() => setKitchenFilter(null)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all whitespace-nowrap border ${
                kitchenFilter === null
                  ? 'bg-foreground text-background border-foreground shadow-sm'
                  : 'bg-secondary text-secondary-foreground border-transparent hover:bg-secondary/80'
              }`}
            >
              Semua
            </button>
            {kitchenCategories.map((kc) => {
              const cls = kitchenColorClasses(kc.color);
              const active = kitchenFilter === String(kc.id);
              return (
                <button
                  key={kc.id}
                  onClick={() => setKitchenFilter(active ? null : String(kc.id))}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all whitespace-nowrap border flex items-center gap-1.5 ${
                    active ? cls.header + ' border-transparent shadow-sm' : cls.badge
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${active ? 'bg-white/80' : cls.dot}`} />
                  {kc.name}
                  <span className="opacity-70">({kc.menu_items_count ?? 0})</span>
                </button>
              );
            })}
            <button
              onClick={() => setKitchenFilter(kitchenFilter === 'none' ? null : 'none')}
              className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all whitespace-nowrap border ${
                kitchenFilter === 'none'
                  ? 'bg-foreground text-background border-foreground shadow-sm'
                  : 'bg-secondary text-secondary-foreground border-transparent hover:bg-secondary/80'
              }`}
            >
              Tanpa kategori
            </button>
            {hasPermission('manage_menu') && (
              <button
                onClick={() => setShowKitchenManager(true)}
                className="px-3 py-1.5 rounded-full text-xs font-medium border border-dashed border-border text-muted-foreground hover:text-foreground hover:border-foreground transition-all whitespace-nowrap flex items-center gap-1 shrink-0"
              >
                <Settings2 className="w-3 h-3" /> Kelola
              </button>
            )}
          </div>
        )}

        {/* Search */}
        <div className="relative mb-6">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <Input
            className="input-coffee pl-12"
            placeholder="Cari menu..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        {/* Menu Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredItems.map((item) => (
            <div key={item.id} className="card-elevated p-5 animate-fade-in">
              <div className="flex items-start justify-between mb-4">
                {item.image ? (
                  <MenuThumb src={item.image} alt={item.name} className="w-16 h-16" />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                    {getCategoryIcon(item.category)}
                  </div>
                )}
                {hasPermission('manage_menu') && (
                  <div className="flex gap-1">
                    <button
                      className="p-2 rounded-lg hover:bg-secondary"
                      onClick={() => handleEdit(item)}
                    >
                      <Edit2 className="w-4 h-4 text-muted-foreground" />
                    </button>
                    <button
                      className="p-2 rounded-lg hover:bg-destructive/10"
                      onClick={() => handleDelete(item.id)}
                    >
                      <Trash2 className="w-4 h-4 text-destructive" />
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-start justify-between mb-2">
                <h3 className="font-display font-semibold text-lg">{item.name}</h3>
                {item.discount_percentage && item.discount_percentage > 0 && (
                  <span className="px-2 py-1 bg-destructive/10 text-destructive text-xs font-semibold rounded">
                    -{item.discount_percentage}%
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 mb-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm text-muted-foreground">{item.category}</p>
                  {item.kitchen_category && (
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border ${kitchenColorClasses(item.kitchen_category.color).badge}`}
                      title="Kategori dapur — pengelompokan di nota dapur & antrian"
                    >
                      <ChefHat className="w-2.5 h-2.5" />
                      {item.kitchen_category.name}
                    </span>
                  )}
                </div>
                <>
                  {item.status && (
                    <span className={`px-2 py-0.5 text-xs font-semibold rounded ${item.status === 'ready' ? 'bg-success/10 text-success' :
                      item.status === 'kosong' ? 'bg-destructive/10 text-destructive' :
                        'bg-warning/10 text-warning'
                      }`}>
                      {item.status === 'ready' ? 'Ready' : item.status === 'kosong' ? 'Kosong' : 'Pending'}
                    </span>
                  )}
                  <span className="px-2 py-0.5 text-xs font-semibold rounded bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
                    Stock: {item.current_stock ?? item.stock ?? 0}
                  </span>
                </>
              </div>

              <div className="flex justify-between items-center mb-3">
                <div className="flex flex-col">
                  {item.discount_percentage && item.discount_percentage > 0 ? (
                    <>
                      <span className="text-sm text-muted-foreground line-through">{formatCurrency(item.price)}</span>
                      <span className="text-xl font-bold text-destructive">
                        {formatCurrency(item.price * (1 - item.discount_percentage / 100))}
                      </span>
                    </>
                  ) : (
                    <span className="text-xl font-bold">{formatCurrency(item.price)}</span>
                  )}
                </div>
                <span className={`text-sm font-medium ${(item.margin || 0) >= 60 ? 'text-success' : 'text-warning'}`}>
                  {item.margin?.toFixed(0)}% margin
                </span>
              </div>

              <div className="border-t border-border pt-3 space-y-2">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">HPP:</span>
                  <span className="text-warning">{formatCurrency(item.cogs || 0)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Profit:</span>
                  <span className="text-success font-semibold">{formatCurrency(item.profit || 0)}</span>
                </div>
              </div>

              {/* Ingredients preview */}
              <div className="mt-3 pt-3 border-t border-border">
                <p className="text-xs text-muted-foreground mb-2">
                  Bahan ({item.menu_ingredients?.length || 0}):
                </p>
                {item.uses_ingredients === false ? (
                  <p className="text-xs text-muted-foreground italic">
                    Menu ini tidak menggunakan bahan baku
                  </p>
                ) : (item.menu_ingredients?.length || 0) > 0 ? (
                  <div className="flex flex-wrap gap-1">
                    {item.menu_ingredients?.slice(0, 3).map((ing, idx) => (
                      <span key={idx} className="text-xs px-2 py-1 bg-secondary rounded-full">
                        {ing.inventory_item?.name || 'Unknown'} {ing.amount}{ing.inventory_item?.unit || ''}
                      </span>
                    ))}
                    {(item.menu_ingredients?.length || 0) > 3 && (
                      <span className="text-xs px-2 py-1 bg-secondary rounded-full">
                        +{(item.menu_ingredients?.length || 0) - 3} lainnya
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic">
                    Belum ada bahan ditambahkan
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>

        {filteredItems.length === 0 && (
          <div className="text-center py-12">
            <Coffee className="w-12 h-12 mx-auto mb-3 opacity-50" />
            <p className="text-muted-foreground">Tidak ada menu ditemukan</p>
            {isAdmin() && !selectedStoreId && (
              <p className="text-sm text-muted-foreground mt-1">Simpan filter Toko ke 'Semua' atau pilih toko spesifik</p>
            )}
          </div>
        )}

        <MenuOrderManager
          open={showOrderManager}
          onOpenChange={setShowOrderManager}
          items={menuItems}
          storeId={menuStoreId}
          onChanged={() => fetchData(true)}
        />

        {/* Kelola kategori dapur */}
        <KitchenCategoryManager
          open={showKitchenManager}
          onOpenChange={setShowKitchenManager}
          categories={kitchenCategories}
          onChanged={fetchData}
          storeId={isAdmin() && selectedStoreId && selectedStoreId !== 'all' ? selectedStoreId : null}
        />
      </div>
    </MainLayout >
  );
}
