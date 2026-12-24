import { useState, useEffect, useRef, Fragment } from 'react';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { useVisiblePolling } from '@/hooks/useVisiblePolling';
import { MainLayout } from '@/components/layout/MainLayout';
import { formatCurrency, receiptTaxLabel } from '@/utils/calculations';
import { groupByKitchenCategory, groupByKitchenCategoryName, shouldShowGroups, kitchenColorClasses, generateKitchenCode } from '@/lib/kitchenCategory';
import { useLocation } from 'react-router-dom';
import { useBusiness } from '@/lib/business';
import { getPosProfile, daysToExpiry } from '@/lib/posProfile';
import { EditQueueOrderDialog } from '@/components/EditQueueOrderDialog';
import { EditedBadge, OrderEditHistoryDialog } from '@/components/OrderEditHistoryDialog';
import { EntrySourceBadge } from '@/components/EntrySourceBadge';
import { useShift } from '@/lib/shift';
import { ShiftOpenGate } from '@/components/shift/ShiftOpenGate';
import { ShiftPanel, type ShiftTab } from '@/components/shift/ShiftPanel';
import { ShiftChip, ShiftChangeoverBanner } from '@/components/shift/ShiftBanner';
import { ParkingPicker } from '@/components/pos/ParkingPicker';
import { OrderParkingDialog } from '@/components/pos/OrderParkingDialog';
import { SplitPerItemDialog } from '@/components/pos/SplitPerItemDialog';
import { ReceiptParking, ReceiptPayers, ReceiptItemPromo, ReceiptPromoSavings } from '@/components/pos/ReceiptExtras';
import { type ParkingVehicle, parkingTotal, summarizeVehiclesText } from '@/lib/parking';
import { SquareParking, Users } from 'lucide-react';
import { NotebookPen } from 'lucide-react';
import { History as HistoryIcon, Pencil } from 'lucide-react';
import { groupByCategory, sortByMenuOrder, useMenuCategories } from '@/lib/menuCategories';
import {
  Search,
  Coffee,
  Plus,
  Minus,
  Trash2,
  CreditCard,
  Banknote,
  QrCode,
  Check,
  Clock,
  Printer,
  Store as StoreIcon,
  ShoppingBag,
  Utensils,
  GlassWater,
  Cookie,
  MessageSquare,
  ArrowUpAZ,
  ArrowDownAZ,
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  MessageCircle
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from 'sonner';
import Swal from 'sweetalert2';
import { formatItemNote, storageUrl } from '@/lib/utils';
import { MemberSearch } from '@/components/pos/MemberSearch';
import type { Member, PointReward } from '@/types/member';
import { queueOfflineOrder, isNetworkError } from '@/lib/offlineOrders';
import { pollWaStatus } from '@/lib/pollWaStatus';
import { useOfflineSync } from '@/hooks/useOfflineSync';
import { WifiOff, RefreshCw, Truck, Receipt, ChefHat, BadgePercent, X } from 'lucide-react';
import { DeliveryLocationPicker } from '@/components/pos/DeliveryLocationPicker';
import { KitchenPrinterSettings } from '@/components/pos/KitchenPrinterSettings';
import { PromoPickerDialog } from '@/components/pos/PromoPickerDialog';
import { PromoFreeItemPicker } from '@/components/pos/PromoFreeItemPicker';
import { usePromoCart } from '@/hooks/usePromoCart';
import { quotaUnitLabel, type FreeChoices, type SelectedPromo } from '@/lib/promo';
import { loadKitchenPrinterConfig, type KitchenPrinterConfig } from '@/lib/kitchenPrinterMap';
import { kitchenOrderInfo, printKitchenViaQz as printKitchenTicketsViaQz } from '@/lib/kitchenQzPrint';
import { printCustomerViaQz as printCustomerReceiptViaQz } from '@/lib/customerQzPrint';





interface MenuItem {
  id: number;
  name: string;
  category: string;
  /** Kategori dapur (Bakso, Nasi Goreng, dst) — pengelompokan nota dapur & antrian. */
  kitchen_category?: { id: number; name: string; color: string; sort_order: number } | null;
  price: number;
  discount_percentage?: number;
  uses_ingredients?: boolean;
  status?: 'ready' | 'kosong' | 'pending';
  stock?: number;
  current_stock?: number | null;
  cogs?: number;
  sku?: string | null;
  barcode?: string | null;
  unit?: string | null;
  track_stock?: boolean;
  expired_at?: string | null;
  image?: string | null;
  sort_order?: number | null;
  menu_ingredients?: Array<{
    id: number;                 // id baris menu_ingredient (identitas pilihan Tipe/opsional)
    inventory_item?: {          // null untuk opsi custom (tanpa stok)
      id: number;
      name: string;
      current_stock: number;
    } | null;
    amount: number;
    role?: 'fixed' | 'option' | 'optional';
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
}

interface CartItem {
  menuItem: MenuItem;
  quantity: number;
  note?: string;
  is_takeaway?: boolean;
  variant?: string;
  variant_price?: number;
  bakso_type?: string;                    // legacy Tipe hardcoded (menu tanpa bahan Tipe terkonfigurasi)
  selected_type_id?: number;              // inventory_item_id tipe terpilih (dari bahan role=option)
  selected_type_name?: string;            // label tampil tipe terpilih
  removed_ingredient_ids?: number[];      // inventory_item_id bahan opsional yang dihilangkan
  is_bonus?: boolean;                     // item gratis hasil tukar poin reward (harga 0)
  bonus_points?: number;                  // jumlah poin yang ditukar untuk item bonus ini
}

// Deteksi item bonus tukar poin dari note tersimpan (untuk mode edit pesanan)
const BONUS_NOTE_REGEX = /\bBonus Tukar\s*(\d+)?\s*Poin\b/i;

const BAKSO_VARIANTS = [
  { name: 'Kuah Coto', price: 0 },
  { name: 'Kuah Mercon', price: 0 },
  { name: 'Kuah Bening', price: 0 },
  { name: 'Kuah Rawon', price: 10000 },
  { name: 'Kuah Kaledo', price: 10000 },
];

interface Order {
  id: number;
  daily_number?: number;
  customer_name: string;
  member_id?: number | null;
  total: number;
  /** Nilai sebelum pajak (item + ongkir). */
  subtotal?: number;
  tax_percentage?: number;
  tax_amount?: number;
  cogs: number;
  profit: number;
  payment_method: string;
  status?: string;
  payment_status?: 'paid' | 'pending';
  order_type?: 'dine_in' | 'takeaway' | 'delivery';
  table_id?: number | null;
  table?: { id: number; table_number: string } | null;
  paid_amount?: number;
  second_paid_amount?: number;
  change_amount?: number;
  initial_cash?: number;
  created_at: string;
  items: Array<{
    menu_item: MenuItem;
    quantity: number;
    price: number;
    note?: string;
    is_takeaway?: boolean;
  }>;
}

interface Store {
  id: number;
  name: string;
  location?: string;
}

export default function POSPage() {
  const { user, hasPermission, loading: authLoading, isAdmin, isOwner, isKaryawan } = useAuth();
  const { isOnline, pendingCount: offlineOrderCount, syncNow: syncOfflineNow } = useOfflineSync();
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false); // Mobile: keranjang tampil ringkas dulu, buka untuk lihat total & Bayar
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc' | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [selectedMember, setSelectedMember] = useState<Member | null>(null);
  const [selectedReward, setSelectedReward] = useState<PointReward | null>(null);
  const [showPayment, setShowPayment] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const [currentOrder, setCurrentOrder] = useState<Order | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'card' | 'qris'>('cash');
  // Jenis usaha: non-F&B tidak punya Dine In / meja, default langsung bawa pulang.
  const { has: hasFeature, isFnb, itemLabel, loaded: businessLoaded, type: businessType, features: businessFeatures, typeLabel, store: businessStore } = useBusiness();
  // Parkir langsung dari kasir: kendaraan pelanggan ikut ditagih di bon
  const canPark = hasFeature('parking');
  const parkingFees = {
    motor: Number((businessStore as any)?.parking_fee_motor ?? 2000),
    mobil: Number((businessStore as any)?.parking_fee_mobil ?? 5000),
  };
  const [parkingVehicles, setParkingVehicles] = useState<ParkingVehicle[]>([]);
  // Bayar per orang (per menu) & parkir untuk bon yang sudah ada
  const [splitOrder, setSplitOrder] = useState<{ id: number; label: string } | null>(null);
  const [parkingOrder, setParkingOrder] = useState<any | null>(null);
  const pos = getPosProfile(businessType, businessFeatures, itemLabel);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // Apotek: data resep dokter (disimpan di catatan transaksi)
  const [usePrescription, setUsePrescription] = useState(false);
  const [prescriptionNo, setPrescriptionNo] = useState('');
  const [doctorName, setDoctorName] = useState('');
  // Klinik/apotek/jasa: tagihan diambil dari nomor Antrian Layanan
  const [queueTicketId, setQueueTicketId] = useState<number | null>(null);
  const [queueTicketCode, setQueueTicketCode] = useState<string | null>(null);
  const dineInAvailable = hasFeature('dine_in');
  const deliveryAvailable = hasFeature('delivery');
  const defaultOrderType: 'dine_in' | 'takeaway' = dineInAvailable ? 'dine_in' : 'takeaway';
  const [orderType, setOrderType] = useState<'dine_in' | 'takeaway' | 'delivery'>('dine_in');
  useEffect(() => {
    if (businessLoaded && !dineInAvailable) {
      setOrderType(prev => (prev === 'dine_in' ? 'takeaway' : prev));
    }
  }, [businessLoaded, dineInAvailable]);
  const [paidAmount, setPaidAmount] = useState<string>('');
  const [sendPointsWa, setSendPointsWa] = useState(true); // kirim info poin via WhatsApp setelah bayar
  const [loading, setLoading] = useState(true);

  const [showPendingList, setShowPendingList] = useState(false);
  const [settlingOrder, setSettlingOrder] = useState<Order | null>(null);
  // Edit bon langsung dari dialog Bayar / Lunasi
  const [showSettleEdit, setShowSettleEdit] = useState(false);
  const [historyOrderId, setHistoryOrderId] = useState<number | null>(null);
  const [listEditOrder, setListEditOrder] = useState<Order | null>(null);
  // Input bon manual: pesanan yang dicatat di kertas saat sistem down, diinput belakangan
  const nowLocal = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  };
  const [manualMode, setManualMode] = useState<{ occurredAt: string; reference: string; reason: string } | null>(null);
  const [showManualDialog, setShowManualDialog] = useState(false);
  const [manualDraft, setManualDraft] = useState({ occurredAt: '', reference: '', reason: 'Sistem down' });

  // Admin Store Selection
  const [stores, setStores] = useState<Store[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('');


  const location = useLocation();
  // Shift kasir terpadu di halaman Kasir (wajib dibuka sebelum transaksi)
  const shiftQ = useShift(!isAdmin());
  const shiftStatus = shiftQ.data;
  const [shiftPanel, setShiftPanel] = useState<ShiftTab | null>(() =>
    new URLSearchParams(window.location.search).get('shift') === 'riwayat' ? 'riwayat' : null);
  const [editingOrderId, setEditingOrderId] = useState<number | null>(null);
  const [addToOrderId, setAddToOrderId] = useState<number | null>(null);
  const [receiptMode, setReceiptMode] = useState<'customer' | 'kitchen'>('customer');
  // Nota dapur bisa dicetak per bagian: 'all' = semua, 'kc-<id>' = satu kategori,
  // 'ungrouped' = item tanpa kategori. Dipakai bersama oleh preview & hasil cetak.
  const [kitchenPrintFilter, setKitchenPrintFilter] = useState<string>('all');
  const [addedItemsForPrint, setAddedItemsForPrint] = useState<any[]>([]); // For printing only added items
  // Printer dapur via QZ Tray: tiap bagian dapur dikirim ke printernya sendiri.
  // Pengaturannya per laptop (localStorage), dikunci per toko.
  const printerStoreKey = isAdmin() ? selectedStoreId : String(user?.store_id ?? '');
  const [kitchenPrinterConfig, setKitchenPrinterConfig] = useState<KitchenPrinterConfig>(() =>
    loadKitchenPrinterConfig(printerStoreKey));
  const [showKitchenPrinterSettings, setShowKitchenPrinterSettings] = useState(false);
  useEffect(() => {
    setKitchenPrinterConfig(loadKitchenPrinterConfig(printerStoreKey));
  }, [printerStoreKey]);
  const [currentTime, setCurrentTime] = useState(new Date());

  // Table Management States
  const [availableTables, setAvailableTables] = useState<any[]>([]);
  const [selectedTableId, setSelectedTableId] = useState<number | null>(null); // Meja dipilih langsung di form kasir
  const [useTableSystem, setUseTableSystem] = useState(true); // Toggle untuk menggunakan sistem meja atau tidak

  // Split Bill States
  const [isSplitBill, setIsSplitBill] = useState(false);
  const [splitPayment1Method, setSplitPayment1Method] = useState<'cash' | 'card' | 'qris'>('cash');
  const [splitPayment1Amount, setSplitPayment1Amount] = useState<string>('');
  const [splitPayment2Method, setSplitPayment2Method] = useState<'cash' | 'card' | 'qris'>('qris');
  const [splitPayment2Amount, setSplitPayment2Amount] = useState<string>('');

  // Delivery state
  const [deliveryInfo, setDeliveryInfo] = useState<{
    customer_lat: number;
    customer_lng: number;
    customer_address: string;
    distance_km: number;
    delivery_fee: number;
  } | null>(null);

  useEffect(() => {
    if (location.state?.editOrder) {
      const order = location.state.editOrder;
      setEditingOrderId(order.id);
      const customer = order.customer_name === 'Pelanggan Umum' ? '' : (order.customer_name || '');
      setCustomerName(customer);
      setOrderType(order.order_type || 'dine_in');
      setPaymentMethod(order.payment_method || 'cash');
      setPaidAmount(order.paid_amount ? String(order.paid_amount) : '');
      setSelectedTableId(order.table_id || null);

      // Map items — restore variant/kuah, Tipe & bahan opsional dari note
      const cartItems: CartItem[] = order.items.map((item: any) => {
        const noteText = item.note || '';

        // Gunakan menu lengkap (dengan role bahan) dari daftar menu bila tersedia.
        const fullMenu = menuItems.find(m => m.id === item.menu_item?.id) || item.menu_item;
        const menuIngs: any[] = (fullMenu?.menu_ingredients || []) as any[];
        const optionIngs = menuIngs.filter(mi => mi.role === 'option');
        const optionalIngs = menuIngs.filter(mi => mi.role === 'optional');
        const nameOf = (mi: any) => mi.label || mi.inventory_item?.name || '';

        // Extract variant from note (Kuah or Variasi prefix)
        const variantMatch = noteText.match(/(?:Kuah|Variasi):\s*([^.]+)/i);
        const variantName = variantMatch ? variantMatch[1].trim() : undefined;

        // Extract Tipe from note
        const isBaksoSpesial = item.menu_item?.name?.toLowerCase().includes('bakso') && item.menu_item?.name?.toLowerCase().includes('spesial');
        const typeMatch = noteText.match(/Tipe:\s*([^.]+)/i);
        const typeNameFromNote = typeMatch ? typeMatch[1].trim() : undefined;

        // Tipe berbasis bahan (role=option) → petakan ke inventory_item_id
        let selectedTypeId: number | undefined;
        let selectedTypeName: string | undefined;
        let baksoType: string | undefined;
        if (optionIngs.length > 0) {
          const matched = typeNameFromNote
            ? optionIngs.find(mi => nameOf(mi) === typeNameFromNote)
            : undefined;
          const chosen = matched || optionIngs.find(mi => mi.is_default) || optionIngs[0];
          if (chosen) {
            selectedTypeId = chosen.id;
            selectedTypeName = nameOf(chosen);
          }
        } else {
          baksoType = typeNameFromNote;
          if (isBaksoSpesial && !baksoType) baksoType = 'Tenis';
        }

        // Bahan opsional yang dihilangkan (dari "Tanpa: ...")
        let removedIds: number[] = [];
        const removedMatch = noteText.match(/Tanpa:\s*([^.]+)/i);
        if (removedMatch && optionalIngs.length > 0) {
          const removedNames = removedMatch[1].split(',').map((s: string) => s.trim().toLowerCase());
          removedIds = optionalIngs
            .filter(mi => removedNames.includes(nameOf(mi).toLowerCase()))
            .map(mi => mi.id);
        }

        // Deteksi item bonus tukar poin dari note tersimpan
        const bonusMatch = noteText.match(BONUS_NOTE_REGEX);
        const isBonus = !!bonusMatch;
        const bonusPoints = bonusMatch?.[1] ? Number(bonusMatch[1]) : undefined;

        // Separate user note from prefixes
        const userNote = noteText
          .replace(/^(?:Kuah|Variasi):\s*[^.]+\.?\s*/i, '')
          .replace(/Tipe:\s*[^.]+\.?\s*/i, '')
          .replace(/Tanpa:\s*[^.]+\.?\s*/i, '')
          .replace(BONUS_NOTE_REGEX, '')
          .replace(/^[.\s]+|[.\s]+$/g, '')
          .trim() || undefined;

        // Try to find variant price from menu item variants
        let variantPrice = 0;
        if (variantName && item.menu_item?.variants?.length > 0) {
          const foundVariant = item.menu_item.variants.find(
            (v: any) => v.name === variantName
          );
          if (foundVariant) {
            variantPrice = Number(foundVariant.price) || 0;
            // Legacy: Bakso Iga variants always price 0
            if (item.menu_item.name?.toLowerCase().includes('iga') && !item.menu_item.variants?.length) {
              variantPrice = 0;
            }
          }
        }

        return {
          menuItem: fullMenu,
          quantity: item.quantity,
          note: userNote,
          is_takeaway: !!item.is_takeaway,
          variant: variantName,
          variant_price: variantPrice,
          bakso_type: baksoType,
          selected_type_id: selectedTypeId,
          selected_type_name: selectedTypeName,
          removed_ingredient_ids: removedIds,
          is_bonus: isBonus,
          bonus_points: bonusPoints,
        };
      });
      setCart(cartItems);

      // Clear location state
      window.history.replaceState({}, '');
      toast.info(`Mengedit pesanan #${order.daily_number || order.id}`);
    }

    // Datang dari tab Pembayaran lewat tombol "Tambah": masuk ke mode tambah
    // pesanan untuk order yang sudah ada. Item yang dipilih nanti menjadi BATCH
    // BARU (POST /orders/{id}/items), bukan mengubah pesanan aslinya — itulah
    // yang membuat tambahan masuk sebagai kartu tersendiri di belakang antrian.
    if (location.state?.addToOrder) {
      const order = location.state.addToOrder;
      setAddToOrderId(order.id);
      setCustomerName(order.customer_name && order.customer_name !== 'Pelanggan Umum' ? order.customer_name : '');
      setOrderType(order.order_type || 'dine_in');
      setSelectedTableId(order.table_id ?? order.table?.id ?? null);
      setCart([]);
      window.history.replaceState({}, '');
      toast.info(`Menambahkan pesanan untuk #${order.daily_number}`);
    }

    // Datang dari halaman Meja lewat tombol "Tambah Pesanan": langsung set dine-in dengan
    // nomor meja tsb terpilih. Keranjang dibiarkan kosong — pesanan tambahan jadi nota baru.
    if (location.state?.presetTable) {
      const preset = location.state.presetTable;
      setOrderType('dine_in');
      setUseTableSystem(true);
      setSelectedTableId(preset.id);
      if (preset.customer_name && preset.customer_name !== 'Pelanggan Umum') {
        setCustomerName(preset.customer_name);
      }
      setCartOpen(true);
      window.history.replaceState({}, '');
      toast.info(`Tambah pesanan untuk Meja ${preset.table_number}`);
    }
  }, [location.state]);
  const [storeInfo, setStoreInfo] = useState<{
    name: string,
    address: string,
    image?: string,
    tax_enabled?: boolean,
    tax_percentage?: number,
    tax_name?: string,
    tax_inclusive?: boolean,
  }>({ name: 'KedaiPOS', address: '' });

  const getCategoryIcon = (category: string) => {
    const className = "w-6 h-6 text-primary";
    if (!isFnb) {
      const Icon = pos.icon;
      return <Icon className={className} />;
    }
    const lowerCat = category?.toLowerCase() || '';
    if (lowerCat === 'makanan') return <Utensils className={className} />;
    if (lowerCat === 'snack') return <Cookie className={className} />;
    if (['minuman', 'non-kopi', 'teh'].includes(lowerCat)) return <GlassWater className={className} />;
    return <Coffee className={className} />;
  };

  useEffect(() => {
    if (!authLoading && user) {
      if (isAdmin()) {
        fetchStores();
      } else {
        fetchMenuItems();
        // Fetch store info for Owner/Karyawan
        fetchMyStore();
      }
    }
  }, [user, authLoading]);

  // Fetch menu when store selection changes for Admin
  useEffect(() => {
    if (isAdmin() && selectedStoreId) {
      const selected = stores.find(s => s.id.toString() === selectedStoreId);
      if (selected) {
        setStoreInfo({
          name: selected.name,
          address: selected.location || '',
          image: (selected as any).image ? (selected as any).image : undefined,
          tax_enabled: (selected as any).tax_enabled ?? false,
          tax_percentage: Number((selected as any).tax_percentage ?? 0),
          tax_name: (selected as any).tax_name || 'Pajak',
          tax_inclusive: (selected as any).tax_inclusive ?? false,
        });
      }
      fetchMenuItems();
      clearCart(); // Clear cart when switching stores
    }
  }, [selectedStoreId, stores]);

  const fetchMyStore = async () => {
    try {
      const res = await api.get('/store');
      setStoreInfo({
        name: res.data.name,
        address: res.data.location || '',
        image: res.data.image ? res.data.image : undefined,
        tax_enabled: res.data.tax_enabled ?? false,
        tax_percentage: Number(res.data.tax_percentage ?? 0),
        tax_name: res.data.tax_name || 'Pajak',
        tax_inclusive: res.data.tax_inclusive ?? false,
      });
    } catch (err) {
      console.error("Failed to fetch store info", err);
    }
  };

  const fetchStores = async () => {
    try {
      const response = await api.get('/stores-management');
      setStores(response.data.data || []);
      // Don't auto-select to force conscious choice? Or auto-select first?
      // Let's not auto-select to avoid accidental transactions on wrong store.
    } catch (error) {
      console.error('Failed to fetch stores:', error);
    } finally {
      setLoading(false);
    }
  };

  const [activeOrdersList, setActiveOrdersList] = useState<Order[]>([]);
  const [listFilter, setListFilter] = useState<'pending' | 'paid'>('pending');
  // PendingOrders legacy state kept for compatibility or just use activeOrders filtr
  const [pendingOrders, setPendingOrders] = useState<Order[]>([]); // Kept to avoid breaking references if any remain

  const fetchActiveOrders = async () => {
    try {
      const params: any = {};
      if (isAdmin() && selectedStoreId) {
        params.store_id = selectedStoreId;
      }

      const date = new Date();
      const today = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      params.start_date = today;

      const response = await api.get('/orders', { params });
      const allOrders = response.data;
      setActiveOrdersList(allOrders);

      // Update legacy state just in case
      const pending = allOrders.filter((o: Order) => o.payment_status === 'pending');
      setPendingOrders(pending);

      if (pending.length > 0 && !showPendingList) {
        // Toast managed elsewhere or removed to avoid spam
      }
    } catch (error) {
      console.error('Failed to fetch orders:', error);
    }
  };

  const fetchPendingOrders = fetchActiveOrders; // Alias for compatibility

  // Fetch pending orders when component mounts or store changes
  useEffect(() => {
    if (!authLoading && user) {
      if (isAdmin()) {
        if (selectedStoreId) {
          fetchPendingOrders();
          fetchAvailableTables();
        }
      } else {
        fetchPendingOrders();
        fetchAvailableTables();
      }
    }
  }, [user, authLoading, selectedStoreId]);

  // Update current time every second
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // Live polling pesanan + stok. Berhenti saat tab tidak terlihat supaya layar
  // kasir yang ditinggal (mis. semalaman) tidak terus menembak 3 endpoint.
  const livePollEnabled = !authLoading && !!user && !(isAdmin() && !selectedStoreId);

  useVisiblePolling(() => {
    fetchMenuItems(true); // Silent update
    fetchActiveOrders();
    fetchAvailableTables();
  }, 15000, livePollEnabled);

  const fetchMenuItems = async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const params: any = {};
      if (isAdmin() && selectedStoreId) {
        params.store_id = selectedStoreId;
      }

      const response = await api.get('/menu', { params });
      setMenuItems(response.data);
    } catch (error) {
      console.error('Failed to fetch menu:', error);
      if (!silent) toast.error('Gagal memuat menu');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  // Ambil semua meja (bukan hanya yang available) supaya kasir bisa memilih meja yang
  // sedang terisi juga — pesanan tambahan di meja yang sama dibuat sebagai nota baru.
  const fetchAvailableTables = async () => {
    try {
      const params: any = {};
      if (isAdmin() && selectedStoreId) {
        params.store_id = selectedStoreId;
      }
      const response = await api.get('/tables', { params });
      const sorted = [...response.data].sort((a: any, b: any) => Number(a.table_number) - Number(b.table_number));
      setAvailableTables(sorted);
    } catch (error) {
      console.error('Failed to fetch tables:', error);
      toast.error('Gagal memuat data meja');
    }
  };

  // Meja yang menunggu dikembalikan: terisi oleh pesanan yang SUDAH lunas.
  // Pesanan bayar nanti tidak masuk sini karena mejanya otomatis kosong saat dilunasi.
  const tablesAwaitingReturn = availableTables.filter(
    (t: any) => t.status === 'occupied' && t.current_order?.payment_status === 'paid'
  );

  // Nomor meja sebuah pesanan. Pakai relasi `table` dari API; kalau belum tersedia,
  // jatuh kembali ke daftar meja yang sudah di-fetch lewat table_id.
  const orderTableNumber = (order: any): string | null => {
    if (order?.table?.table_number) return String(order.table.table_number);
    if (order?.table_id) {
      const tbl = availableTables.find((t: any) => t.id === order.table_id);
      if (tbl) return String(tbl.table_number);
    }
    return null;
  };

  // Kasir menekan tombol ini saat nomor meja fisik dikembalikan oleh pelanggan.
  const handleReleaseTable = async (table: any) => {
    const result = await Swal.fire({
      title: `Meja ${table.table_number} selesai?`,
      text: 'Nomor meja akan kembali kosong dan bisa dipakai pelanggan berikutnya.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Ya, Selesai',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#16a34a',
    });
    if (!result.isConfirmed) return;

    try {
      await api.post(`/tables/${table.id}/release`);
      toast.success(`Meja ${table.table_number} sudah kosong`);
      if (selectedTableId === table.id) setSelectedTableId(null);
      fetchAvailableTables();
    } catch (error: any) {
      console.error('Failed to release table:', error);
      toast.error(error.response?.data?.message || 'Gagal mengosongkan meja');
    }
  };

  // Urutan kategori & menu mengikuti pengaturan "Urutan & Gambar" di halaman Menu
  const { data: menuCategories = [] } = useMenuCategories(
    isAdmin() ? selectedStoreId : null,
    !isAdmin() || !!selectedStoreId,
  );
  const orderedMenu = sortByMenuOrder(menuItems, menuCategories);
  const categories = [...new Set(orderedMenu.map((m) => m.category))];
  const categoryInfo = (name: string) => menuCategories.find((c) => c.name.toLowerCase() === (name ?? '').toLowerCase());
  const categoryCount = (name: string) => menuItems.filter((m) => m.category === name).length;

  const filteredItems = orderedMenu
    .filter((item) => {
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch = !q
        || item.name.toLowerCase().includes(q)
        || (item.sku ?? '').toLowerCase().includes(q)
        || (item.barcode ?? '') === searchQuery.trim();
      const matchesCategory = !selectedCategory || item.category === selectedCategory;
      return matchesSearch && matchesCategory;
    })
    .sort((a, b) => {
      if (!sortOrder) return 0;
      const comparison = a.name.localeCompare(b.name);
      return sortOrder === 'asc' ? comparison : -comparison;
    });

  // Helper to generate unique cart item key (kustomisasi berbeda = baris keranjang berbeda)
  const getCartItemKey = (c: CartItem) => {
    const removed = (c.removed_ingredient_ids || []).slice().sort((a, b) => a - b).join('-');
    return [
      c.menuItem.id,
      c.is_takeaway ? 'takeaway' : 'dinein',
      c.variant || 'none',
      c.bakso_type || 'none',
      c.selected_type_id ?? 'none',
      removed || 'none',
      c.is_bonus ? 'bonus' : 'normal',
    ].join('_');
  };

  // Helper to get variants (strictly from DB)
  const getItemVariants = (item: MenuItem) => {
    if (item.variants && item.variants.length > 0) {
      return item.variants;
    }
    return []; // No implicit legacy variants
  };

  // Bahan role=option (grup "Tipe") sebuah menu — kasir pilih satu. Termasuk opsi custom (tanpa stok).
  const getTypeOptions = (item: MenuItem) =>
    (item.menu_ingredients || []).filter(ing => ing.role === 'option');

  // Bahan role=optional (checkbox di keranjang, default tercentang). Termasuk opsi custom.
  const getOptionalIngredients = (item: MenuItem) =>
    (item.menu_ingredients || []).filter(ing => ing.role === 'optional');

  // Nama tampil sebuah bahan/opsi (label custom, atau nama inventory).
  const ingredientDisplayName = (ing: { label?: string; inventory_item?: { name: string } | null }) =>
    ing.label || ing.inventory_item?.name || '';

  // Tipe default awal untuk sebuah menu (bahan option is_default, atau option pertama).
  const getDefaultTypeOption = (item: MenuItem) => {
    const options = getTypeOptions(item);
    if (options.length === 0) return undefined;
    return options.find(o => o.is_default) || options[0];
  };

  // Kunci stabil bahan Tipe (sama seperti di MenuPage), dipakai mencocokkan variant.linked_ingredient_key.
  const ingredientKey = (ing: { inventory_item?: { id: number } | null; label?: string }) =>
    ing.inventory_item ? `inv:${ing.inventory_item.id}` : `label:${ing.label ?? ''}`;

  // Cari bahan Tipe yang dikaitkan dengan sebuah variant (mis. "Rawon" -> bahan "Kuah Rawon").
  const getLinkedTypeOption = (item: MenuItem, variant?: { linked_ingredient_key?: string }) => {
    if (!variant?.linked_ingredient_key) return undefined;
    return getTypeOptions(item).find(o => ingredientKey(o) === variant.linked_ingredient_key);
  };

  // Variasi dianggap habis bila ditandai manual 'kosong' ATAU bahan Tipe yang dikaitkan sudah habis stok.
  const isVariantOutOfStock = (item: MenuItem, variant: { status: 'ready' | 'kosong' | 'pending'; linked_ingredient_key?: string }) => {
    if (variant.status === 'kosong') return true;
    const linkedType = getLinkedTypeOption(item, variant);
    return !!linkedType?.inventory_item && linkedType.inventory_item.current_stock <= 0;
  };

  // Bangun baris keranjang baru dengan default variasi/Tipe sebuah menu.
  const buildCartItem = (item: MenuItem): CartItem => {
    const variants = getItemVariants(item);
    // Find default variant (first 'ready' one that's actually in stock)
    const defaultVariant = variants.find(v => v.status === 'ready' && !isVariantOutOfStock(item, v));
    const variantPayload: { variant?: string; variant_price?: number; variant_stock_deduction?: number } = defaultVariant
      ? {
          variant: defaultVariant.name,
          variant_price: defaultVariant.price,
          variant_stock_deduction: (defaultVariant as any).stock_deduction ?? 1,
        }
      : {};

    // Variasi terpilih bisa dikaitkan ke bahan Tipe (potong stok otomatis sesuai bahan tsb).
    // Jika tidak dikaitkan, pakai Tipe default menu seperti biasa.
    const linkedType = getLinkedTypeOption(item, defaultVariant);
    const defaultType = linkedType || getDefaultTypeOption(item);
    const typePayload = defaultType
      ? {
          selected_type_id: defaultType.id,
          selected_type_name: ingredientDisplayName(defaultType),
        }
      : {};

    // Legacy Tipe hardcoded: hanya bila menu tak punya bahan Tipe terkonfigurasi.
    const isBaksoSpesial = item.name.toLowerCase().includes('bakso') && item.name.toLowerCase().includes('spesial');
    const defaultBaksoType = (!defaultType && isBaksoSpesial) ? 'Tenis' : undefined;

    return {
      menuItem: item,
      quantity: 1,
      is_takeaway: false,
      bakso_type: defaultBaksoType,
      removed_ingredient_ids: [],
      ...typePayload,
      ...variantPayload,
    };
  };

  const addToCart = (item: MenuItem) => {
    const newItem = buildCartItem(item);

    // Gabungkan dengan baris keranjang identik (kustomisasi sama).
    const newKey = getCartItemKey(newItem);
    const existing = cart.find((c) => getCartItemKey(c) === newKey);

    if (existing) {
      updateCartQuantity(newKey, existing.quantity + 1);
    } else {
      setCart([...cart, newItem]);
    }
  };

  // Sinkronkan reward tukar poin dengan keranjang:
  // menu bonus otomatis masuk sebagai item gratis (harga 0) dengan keterangan potongan poin.
  const handleRewardSelect = (reward: PointReward | null) => {
    // Penukaran poin hanya diproses saat membuat pesanan baru (bukan edit/tambah item)
    if (reward && (editingOrderId || addToOrderId)) {
      toast.error('Tukar poin hanya bisa untuk pesanan baru');
      return;
    }
    setSelectedReward(reward);
    setCart(prev => {
      const withoutBonus = prev.filter(c => !c.is_bonus);
      if (reward?.menu_item) {
        const fullMenu = menuItems.find(m => m.id === reward.menu_item!.id);
        const menuForBonus: MenuItem = fullMenu || {
          id: reward.menu_item.id,
          name: reward.menu_item.name,
          category: '',
          price: reward.menu_item.price,
        };
        const bonusItem: CartItem = {
          ...buildCartItem(menuForBonus),
          is_bonus: true,
          bonus_points: reward.points_required,
        };
        return [...withoutBonus, bonusItem];
      }
      return withoutBonus;
    });
  };

  const removeFromCart = (cartKey: string) => {
    // Menghapus item bonus dari keranjang = membatalkan reward tukar poin.
    const target = cart.find((c) => getCartItemKey(c) === cartKey);
    if (target?.is_bonus) {
      setSelectedReward(null);
      toast.info('Reward tukar poin dibatalkan');
    }
    setCart(cart.filter((c) => {
      const key = getCartItemKey(c);
      return key !== cartKey;
    }));
  };

  const updateCartQuantity = (cartKey: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(cartKey);
    } else {
      setCart(cart.map((c) => {
        const key = getCartItemKey(c);
        return key === cartKey ? { ...c, quantity } : c;
      }));
    }
  };

  const updateCartNote = (cartKey: string, note: string) => {
    setCart(cart.map((c) => {
      const key = getCartItemKey(c);
      return key === cartKey ? { ...c, note } : c;
    }));
  };

  const updateCartVariant = (cartKey: string, variantName: string) => {
    setCart(prevCart => prevCart.map((c) => {
      const key = getCartItemKey(c);
      if (key === cartKey) {
        const variants = getItemVariants(c.menuItem);
        const variantObj = variants.find(v => v.name === variantName);

        if (!variantObj) return c; // Invalid variant for this item

        // Logic (e.g. Bakso Iga exception) can be applied here too if needed, 
        // but if data is correct in DB/Legacy, we should trust variantObj.price directly?
        // Legacy Bakso Iga exception was: "price always 0".
        // If we move to DB variants, we can specify price 0 there.
        // For legacy text match, we can keep the exception or rely on BAKSO_VARIANTS config?
        // Let's keep the Iga exception for safety if using legacy variants, but strictly speaking 
        // if user configured variants in DB, they should set price 0.
        // I'll keep it simple: use variantObj.price.
        // Wait, legacy code had: `const isBaksoIga = c.menuItem.name.toLowerCase().includes('iga'); const finalPrice = isBaksoIga ? 0 : Number(variantObj.price);`
        // If I rely on `getItemVariants`, for legacy items, it returns `BAKSO_VARIANTS` which has prices.
        // So for "Bakso Iga" using legacy variants, it would get price 10000 for Rawon.
        // So I should keep the exception for now to avoid regression on hardcoded logic.

        let finalPrice = Number(variantObj.price);
        if (c.menuItem.name.toLowerCase().includes('iga') && !c.menuItem.variants?.length) {
          finalPrice = 0;
        }

        // Jika variasi ini dikaitkan ke bahan Tipe, ganti Tipe terpilih otomatis
        // supaya stok yang terpotong sesuai bahan yang dikaitkan (mis. Rawon -> Kuah Rawon).
        const linkedType = getLinkedTypeOption(c.menuItem, variantObj);
        const typePayload = linkedType
          ? { selected_type_id: linkedType.id, selected_type_name: ingredientDisplayName(linkedType) }
          : {};

        return {
          ...c,
          variant: variantName,
          variant_price: finalPrice,
          variant_stock_deduction: (variantObj as any).stock_deduction ?? 1,
          ...typePayload,
        };
      }
      return c;
    }));
  };

  // Pilih Tipe (bahan role=option) untuk sebuah baris keranjang. ingredientId = id menu_ingredient.
  const updateCartType = (cartKey: string, ingredientId: number) => {
    setCart(prevCart => prevCart.map((c) => {
      if (getCartItemKey(c) !== cartKey) return c;
      const opt = getTypeOptions(c.menuItem).find(o => o.id === ingredientId);
      if (!opt) return c;
      return {
        ...c,
        selected_type_id: opt.id,
        selected_type_name: ingredientDisplayName(opt),
      };
    }));
  };

  // Centang/hilangkan bahan opsional (mie/bihun). checked=true berarti disertakan (dipotong).
  const toggleCartOptional = (cartKey: string, inventoryId: number, checked: boolean) => {
    setCart(prevCart => prevCart.map((c) => {
      if (getCartItemKey(c) !== cartKey) return c;
      const set = new Set(c.removed_ingredient_ids || []);
      if (checked) set.delete(inventoryId); else set.add(inventoryId);
      return { ...c, removed_ingredient_ids: Array.from(set) };
    }));
  };

  const toggleCartTakeaway = (cartKey: string) => {
    setCart(cart.map((c) => {
      const key = getCartItemKey(c);
      return key === cartKey ? { ...c, is_takeaway: !c.is_takeaway } : c;
    }));
  };

  /** Catatan transaksi: nomor antrian & data resep (tercetak di nota). */
  const buildCustomerNotes = () => {
    const parts: string[] = [];
    if (queueTicketCode) parts.push(`Antrian ${queueTicketCode}`);
    if (pos.prescription && usePrescription) {
      parts.push(`Resep${prescriptionNo ? ` No. ${prescriptionNo}` : ''}${doctorName ? ` — dr. ${doctorName}` : ''}`);
    }
    return parts.length ? parts.join(' · ') : null;
  };

  const clearCart = () => {
    setUsePrescription(false);
    setPrescriptionNo('');
    setDoctorName('');
    setQueueTicketId(null);
    setQueueTicketCode(null);
    setCart([]);
    setCartOpen(false); // Mobile: kembali ke tampilan menu setelah keranjang dikosongkan
    setSelectedPromos([]);
    setFreeChoices({});
    setCustomerName('');
    setSelectedMember(null);
    setSelectedReward(null);
    setOrderType(defaultOrderType);
    setPaidAmount('');
    setDeliveryInfo(null);
    setSelectedTableId(null);
    setParkingVehicles([]);
  };

  // Helper function to get discounted price
  const getDiscountedPrice = (item: MenuItem) => {
    const price = parseFloat(item.price as any);
    if (item.discount_percentage && item.discount_percentage > 0) {
      return price * (1 - item.discount_percentage / 100);
    }
    return price;
  };

  // ── Promo ──
  // Harga promo dihitung server (PromoEngine) lewat /promos/preview supaya angka
  // keranjang = angka nota. Promo manual (mis. Beli 2 Gratis 1 setelah cek IG)
  // dipilih kasir; edit pesanan memakai promo yang sudah dipakai pesanan itu.
  const [selectedPromos, setSelectedPromos] = useState<SelectedPromo[]>([]);
  const [showPromoPicker, setShowPromoPicker] = useState(false);
  // Porsi gratis "beli X gratis Y" yang ditunjuk kasir; kosong = server pilih
  // porsi termurah.
  const [freeChoices, setFreeChoices] = useState<FreeChoices>({});
  const promo = usePromoCart({
    storeId: isAdmin() ? (selectedStoreId || null) : null,
    ready: !authLoading && !!user && (!isAdmin() || !!selectedStoreId),
    items: cart.map(c => ({
      menu_item_id: c.menuItem.id,
      quantity: c.quantity,
      additional_price: c.is_bonus ? 0 : Number(c.variant_price || 0),
      is_bonus: !!c.is_bonus,
    })),
    orderId: editingOrderId ?? addToOrderId ?? null,
    autoOnly: !!addToOrderId,
    promoIds: editingOrderId ? undefined : (addToOrderId ? [] : selectedPromos.map(p => p.id)),
    freeChoices,
  });

  // Keranjang berubah setelah kasir memilih porsi gratis: buang pilihan yang
  // sudah tidak mungkin (menu dihapus, porsi dikurangi, jatah gratis menyusut)
  // supaya angka di layar = angka yang dihitung server.
  useEffect(() => {
    // Selama preview baru belum datang, pilihan dibiarkan apa adanya — jangan
    // dihapus hanya karena hasil hitungan sedang dimuat.
    if (!promo.preview) return;
    const valid = promo.freeChoiceOptions;
    setFreeChoices(prev => {
      if (Object.keys(prev).length === 0) return prev;
      const next: FreeChoices = {};
      let changed = false;
      for (const [key, ids] of Object.entries(prev)) {
        const promoId = Number(key);
        const choice = valid.find(c => c.promo_id === promoId);
        if (!choice || ids.length === 0) {
          changed = changed || ids.length > 0;
          continue;
        }
        // Batasi tiap menu sampai porsi yang ada, dan totalnya sampai jatah gratis.
        const perMenu = new Map<number, number>();
        const kept = ids.filter(id => {
          const opt = choice.options.find(o => o.menu_item_id === id);
          if (!opt) return false;
          const used = perMenu.get(id) ?? 0;
          if (used >= opt.max) return false;
          perMenu.set(id, used + 1);
          return true;
        }).slice(0, choice.free_slots);
        if (kept.length !== ids.length) changed = true;
        if (kept.length > 0) next[promoId] = kept;
      }
      return changed ? next : prev;
    });
  }, [promo.preview, promo.freeChoiceOptions]);

  /** Total satu baris keranjang, memakai harga promo bila ada. */
  const cartLineTotal = (item: CartItem, index: number) => {
    if (item.is_bonus) return 0; // bonus tukar poin = gratis, tidak menambah tagihan
    const splits = promo.splitsFor(index, item.menuItem.id, item.quantity);
    if (splits) return splits.reduce((n, sp) => n + sp.price * sp.quantity, 0);
    return (getDiscountedPrice(item.menuItem) + Number(item.variant_price || 0)) * item.quantity;
  };

  const cartItemsTotal = cart.reduce((sum, item, index) => sum + cartLineTotal(item, index), 0);
  /** Potongan promo di keranjang (untuk ditampilkan). */
  const cartPromoDiscount = cart.reduce((sum, item, index) => {
    if (item.is_bonus) return sum;
    const splits = promo.splitsFor(index, item.menuItem.id, item.quantity);
    return sum + (splits ?? []).reduce((n, sp) => n + (sp.original_price - sp.price) * sp.quantity, 0);
  }, 0);
  // Nilai kotor keranjang = sejumlah harga menu (+ongkir), apa adanya.
  const cartGross = cartItemsTotal + (orderType === 'delivery' && deliveryInfo ? deliveryInfo.delivery_fee : 0);
  const taxPercentage = storeInfo.tax_enabled ? Number(storeInfo.tax_percentage || 0) : 0;
  const taxInclusive = !!storeInfo.tax_inclusive;
  const taxLabel = `${storeInfo.tax_name || 'Pajak'}${taxPercentage > 0 ? ` ${parseFloat(taxPercentage.toFixed(2))}%` : ''}`;

  // Rumusnya harus sama persis dengan backend agar angka di kasir = angka di nota.
  //  - inclusive : harga menu sudah termasuk pajak -> pajak dikeluarkan dari dalamnya
  //  - exclusive : pajak ditambahkan di atas harga menu
  const cartTax = taxPercentage > 0
    ? (taxInclusive
        ? Math.round(cartGross * taxPercentage / (100 + taxPercentage))
        : Math.round(cartGross * taxPercentage / 100))
    : 0;

  // cartTotal = nilai sebelum pajak (DPP). Dipakai untuk HPP/laba.
  const cartTotal = taxInclusive ? cartGross - cartTax : cartGross;
  // cartGrandTotal = yang ditagih ke pelanggan.
  // Parkir ditagih di atas total (tidak kena pajak); hanya untuk bon baru.
  const cartParkingFee = canPark && orderType !== 'delivery' && !editingOrderId && !addToOrderId
    ? parkingTotal(parkingVehicles, parkingFees)
    : 0;
  const cartParkingActive = canPark && orderType !== 'delivery' && !editingOrderId && !addToOrderId && parkingVehicles.length > 0;
  const cartGrandTotal = (taxInclusive ? cartGross : cartGross + cartTax) + cartParkingFee;
  const cartCogs = cart.reduce((sum, item) => sum + ((item.menuItem.cogs || 0) * item.quantity), 0);
  // Pajak bukan pendapatan toko, jadi laba tetap dihitung dari nilai sebelum pajak.
  const cartProfit = cartTotal - cartCogs;

  const pollOrderWaPointsStatus = (orderId: number) => {
    pollWaStatus(
      async () => {
        const res = await api.get(`/orders/${orderId}/wa-points-status`);
        return { status: res.data.wa_points_status as string | null };
      },
      (result) => {
        if (result.status === 'sent') {
          toast.success('Info poin & reward terkirim ke WhatsApp member');
        } else if (result.status === 'failed') {
          toast.warning('Info poin gagal terkirim ke WhatsApp member — cek koneksi/template WA');
        }
      }
    );
  };

  const handleCheckout = async (paymentStatusOrEvent: 'paid' | 'pending' | React.MouseEvent | any = 'paid', opts: { splitPerPerson?: boolean } = {}) => {
    // Handle if called directly from onClick (event object) or with specific status
    const paymentStatus = typeof paymentStatusOrEvent === 'string' ? paymentStatusOrEvent : 'paid';

    if (cart.length === 0) {
      toast.error('Keranjang kosong');
      return;
    }

    if (isAdmin() && !selectedStoreId) {
      toast.error('Pilih toko terlebih dahulu');
      return;
    }

    // Sweet Alert Confirmation
    let confirmTitle = paymentStatus === 'paid' ? 'Konfirmasi Pembayaran' : 'Simpan Pesanan?';
    let confirmBtnText = paymentStatus === 'paid' ? 'Ya, Proses' : 'Ya, Simpan';

    if (editingOrderId) {
      confirmTitle = 'Konfirmasi Update Pesanan';
      confirmBtnText = 'Update Pesanan';
    } else if (addToOrderId) {
      confirmTitle = 'Konfirmasi Tambahan Pesanan';
      confirmBtnText = 'Simpan Tambahan';
    }

    const result = await Swal.fire({
      title: confirmTitle,
      html: `
        <div class="text-left font-sans">
          <div class="mb-4 p-3 rounded-lg border flex-col items-center justify-center ${isFnb ? 'flex' : 'hidden'} ${orderType === 'takeaway' ? 'bg-yellow-100 dark:bg-yellow-900/30 border-yellow-200 dark:border-yellow-700/50' : 'bg-blue-100 dark:bg-blue-900/30 border-blue-200 dark:border-blue-700/50'}">
             <span class="text-xs font-bold tracking-wider uppercase mb-1 ${orderType === 'takeaway' ? 'text-yellow-600 dark:text-yellow-400' : 'text-blue-600 dark:text-blue-400'}">Tipe Pesanan</span>
             <span class="text-xl font-extrabold ${orderType === 'takeaway' ? 'text-yellow-700 dark:text-yellow-300' : 'text-blue-700 dark:text-blue-300'}">
               ${orderType === 'takeaway' ? '📦 TAKE AWAY (BUNGKUS)' : '🍽️ DINE IN (MAKAN SINI)'}
             </span>
          </div>
          <p class="mb-3 font-semibold text-gray-700 dark:text-gray-300">Mohon cek kembali pesanan:</p>
          <div class="max-h-[40vh] overflow-y-auto mb-4 border rounded-md p-2 bg-gray-50 dark:bg-gray-800">
            <ul class="space-y-2 text-sm text-gray-700 dark:text-gray-300">
              ${cart.map((item, index) => {
        const itemPrice = cartLineTotal(item, index);
        return `
                <li class="flex justify-between border-b border-dashed border-gray-300 dark:border-gray-600 pb-1 last:border-0">
                  <div class="pr-2">
                    <span class="font-bold text-primary">${item.quantity}x</span>
                    ${item.menuItem.name}
                    ${item.is_bonus ? `<span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-green-100 text-green-700">BONUS -${item.bonus_points || 0} poin</span>` : ''}
                    ${item.variant ? `<br/><span class="text-xs text-muted-foreground ml-4">(${item.variant})</span>` : ''}
                    ${item.note ? `<br/><span class="text-xs text-muted-foreground ml-4 italic">"${item.note}"</span>` : ''}
                  </div>
                  <span class="font-medium whitespace-nowrap ${item.is_bonus ? 'text-green-600 font-bold' : ''}">${item.is_bonus ? 'GRATIS' : formatCurrency(itemPrice)}</span>
                </li>
                `
      }).join('')}
            </ul>
          </div>
          ${cartParkingActive ? `
            <div class="flex justify-between items-center text-sm mb-1">
              <span>Parkir (${summarizeVehiclesText(parkingVehicles)})</span>
              <span>${cartParkingFee ? formatCurrency(cartParkingFee) : 'Gratis'}</span>
            </div>` : ''}
          <div class="flex justify-between items-center text-lg font-bold border-t border-gray-300 dark:border-gray-600 pt-2 mt-2">
            <span>Total Tagihan:</span>
            <span class="text-primary">${formatCurrency(cartGrandTotal)}</span>
          </div>
          ${paymentStatus === 'paid' && !editingOrderId && !addToOrderId ? `
            <div class="bg-gray-100 dark:bg-gray-800 p-3 rounded-lg mt-3 text-sm">
               <div class="flex justify-between items-center mb-1">
                 <span class="text-muted-foreground">Metode Pembayaran:</span>
                 <span class="font-bold uppercase">${paymentMethod}</span>
               </div>
               ${paymentMethod === 'cash' && paidAmount ? `
               <div class="flex justify-between items-center text-muted-foreground">
                 <span>Uang Diterima:</span>
                 <span>${formatCurrency(parseFloat(paidAmount))}</span>
               </div>
               ` : ''}
            </div>
          ` : ''}
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: confirmBtnText,
      cancelButtonText: 'Batal',
      buttonsStyling: false,
      customClass: {
        popup: 'rounded-xl border border-border bg-card text-card-foreground shadow-lg font-sans',
        title: 'text-2xl font-bold text-foreground',
        htmlContainer: 'text-left text-foreground',
        confirmButton: 'btn-primary mx-1',
        cancelButton: 'btn-outline border-destructive/50 text-destructive hover:bg-destructive/10 mx-1'
      },
      focusConfirm: true,
      reverseButtons: true
    });

    if (!result.isConfirmed) {
      return;
    }


    const formatOrderItemsPayload = (cartItems: CartItem[]) => {
      return cartItems.map(c => {
        const isBaksoMenu = c.menuItem.name.toLowerCase().includes('bakso');
        
        // Construct note with variant info
        let variantNote = '';
        if (c.variant) {
          variantNote = isBaksoMenu ? `Kuah: ${c.variant}` : `Variasi: ${c.variant}`;
        }
        
        // Construct note with Tipe info (dari bahan role=option, atau legacy hardcoded)
        let typeNote = '';
        const typeOptions = getTypeOptions(c.menuItem);
        if (typeOptions.length > 0 && c.selected_type_id) {
          const opt = typeOptions.find(o => o.id === c.selected_type_id);
          const typeName = c.selected_type_name || (opt ? ingredientDisplayName(opt) : undefined);
          if (typeName) typeNote = `Tipe: ${typeName}`;
        } else {
          const isBaksoSpesial = isBaksoMenu && c.menuItem.name.toLowerCase().includes('spesial');
          if (isBaksoSpesial && c.bakso_type) {
            typeNote = `Tipe: ${c.bakso_type}`;
          }
        }

        // Construct note with removed optional ingredients (jelas untuk antrian)
        let removedNote = '';
        const removedIds = c.removed_ingredient_ids || [];
        if (removedIds.length > 0) {
          const names = getOptionalIngredients(c.menuItem)
            .filter(ing => removedIds.includes(ing.id))
            .map(ing => ingredientDisplayName(ing));
          if (names.length > 0) removedNote = `Tanpa: ${names.join(', ')}`;
        }

        const userNote = c.note || '';
        // Keterangan bonus masuk ke note supaya tampil di antrian (makanan/minuman) & struk
        const bonusNote = c.is_bonus ? `Bonus Tukar ${c.bonus_points || 0} Poin` : '';
        const combinedNote = [variantNote, typeNote, removedNote, userNote, bonusNote].filter(Boolean).join('. ');

        return {
          menu_item_id: c.menuItem.id,
          quantity: c.quantity,
          note: combinedNote || null,
          is_takeaway: Boolean(c.is_takeaway),
          is_bonus: Boolean(c.is_bonus),
          additional_price: c.is_bonus ? 0 : Number(c.variant_price || 0),
          variant_stock_deduction: Number((c as any).variant_stock_deduction ?? 1),
          selected_type_id: c.selected_type_id ?? null,
          removed_ingredient_ids: removedIds,
        };
      });
    };

    try {
      // Check if we're editing an existing order
      if (editingOrderId) {
        // Update existing order
        const updatePayload = {
          customer_name: customerName || null,
          order_type: orderType,
          items: formatOrderItemsPayload(cart),
          edit_source: 'kasir',
        };

        const response = await api.put(`/orders/${editingOrderId}/items`, updatePayload);
        setCurrentOrder(response.data);
        setShowPayment(false);
        setShowReceipt(true);
        setReceiptMode('customer');
        clearCart();
        setEditingOrderId(null);

        fetchPendingOrders();

        toast.success('Pesanan berhasil diupdate');

        // Auto print after short delay
        setTimeout(() => {
          printReceipt();
        }, 500);
      } else if (addToOrderId) {
        // ADDING ITEMS TO EXISTING ORDER
        const itemsPayload = formatOrderItemsPayload(cart);
        // Check for kitchen items (Non-Snack)
        const addedKitchenItems = cart.filter(c => {
          const cat = c.menuItem.category.toLowerCase();
          // Rule: Only non-snacks (Makanan, maybe others?) go to Queue
          // User said: "jika hanya snack tidak perlu" -> Only Queue if NOT just snack.
          // Implies: If it is Snack, don't queue. If it is Drink? Usually drinks go to bar.
          // Let's assume "Makanan" is the main kitchen item. 
          // "cukup pesanan bungkus saja" might mean "Just print the new batch".
          return cat === 'makanan' || c.menuItem.uses_ingredients;
        });

        // Prepare payload
        const payload = {
          items: itemsPayload
        };

        const response = await api.post(`/orders/${addToOrderId}/items`, payload);
        // Response contains { order, added_items }
        const updatedOrder = response.data.order;

        setCurrentOrder(updatedOrder);

        // Print Logic
        // 1. Kitchen Receipt (If needed) - Print First
        // 2. Then Open Payment Dialog (Langsung Bayar)

        const needsKitchenPrint = pos.kitchenReceipt && addedKitchenItems.length > 0;

        if (needsKitchenPrint) {
          setAddedItemsForPrint(cart); // Use current cart content as "Added Items" representation
          setReceiptMode('kitchen'); // Show kitchen receipt first for the NEW items
          toast.info('Pesanan tambahan dikirim ke dapur');

          // Wait for render then print, then open settle
          const addedForKitchen = cart.map((c: any) => ({ ...c, menu_item: c.menuItem }));
          setTimeout(async () => {
            // QZ Tray: tiap bagian langsung ke printernya; selain itu dialog browser.
            const viaQz = await printKitchenViaQz(addedForKitchen, updatedOrder, true);
            if (!viaQz) printReceipt();

            // After print, open settlement
            setTimeout(() => {
              handleSettleOrder(updatedOrder);
            }, viaQz ? 0 : 1000);
          }, 500);
        } else {
          toast.info('Pesanan tambahan disimpan');
          handleSettleOrder(updatedOrder);
        }

        setShowPayment(false);
        // setShowReceipt(true); // Skip receipt, go to settle

        clearCart();
        setAddToOrderId(null);
        // fetchPendingOrders needs to run to update the list in background if needed, 
        // but we are opening the dialog directly so it's less critical immediately.
        fetchPendingOrders();

      } else {
        // Create new order
        // Jika Bayar Nanti (pending), payment_method = null supaya tidak tersimpan di DB
        const payload: any = {
          customer_name: selectedMember ? selectedMember.name : (customerName || null),
          member_id: selectedMember ? selectedMember.id : null,
          points_redeemed: selectedReward ? selectedReward.points_required : null,
          payment_method: paymentStatus === 'pending' ? null : paymentMethod,
          payment_status: paymentStatus,
          order_type: orderType,
          table_id: orderType === 'dine_in' && useTableSystem && selectedTableId ? selectedTableId : null,
          paid_amount: paymentStatus === 'paid' ? (paidAmount ? parseFloat(paidAmount) : null) : null,
          send_points_wa: sendPointsWa,
          items: formatOrderItemsPayload(cart),
          customer_notes: buildCustomerNotes(),
          queue_ticket_id: queueTicketId,
          // Promo manual yang sudah dicek kasir (promo otomatis dihitung server).
          ...(selectedPromos.length > 0 ? { promos: selectedPromos } : {}),
          // Porsi gratis yang ditunjuk kasir, supaya harga nota = harga keranjang.
          ...(Object.keys(freeChoices).length > 0 ? { free_choices: freeChoices } : {}),
          ...(cartParkingActive ? {
            parking: parkingVehicles.map((v) => ({ ...v, plate_number: v.plate_number?.trim() || null })),
          } : {}),
          ...(manualMode ? {
            entry_source: 'manual',
            // datetime-local = jam lokal kasir → kirim lengkap dengan zona waktunya
            occurred_at: new Date(manualMode.occurredAt).toISOString(),
            manual_reference: manualMode.reference.trim() || null,
            manual_reason: manualMode.reason.trim(),
            send_points_wa: false,
          } : {}),
          // Delivery data
          ...(orderType === 'delivery' && deliveryInfo ? {
            delivery_fee: deliveryInfo.delivery_fee,
            customer_latitude: deliveryInfo.customer_lat,
            customer_longitude: deliveryInfo.customer_lng,
            delivery_distance_km: deliveryInfo.distance_km,
            customer_address: deliveryInfo.customer_address || null,
          } : {}),
        };

        if (isAdmin()) {
          payload.store_id = selectedStoreId;
        }

        let response;
        try {
          response = await api.post('/orders', payload);
        } catch (orderError) {
          // Offline mode: simpan transaksi ke antrian lokal, sync otomatis saat online
          if (isNetworkError(orderError)) {
            queueOfflineOrder(payload);
            setShowPayment(false);
            clearCart();
            setEditingOrderId(null);
            toast.warning('Internet terputus — transaksi disimpan offline & akan dikirim otomatis saat koneksi kembali', { duration: 6000 });
            return;
          }
          throw orderError;
        }
        setCurrentOrder(response.data);
        setShowPayment(false);

        // Notifikasi WA dikirim async di background (queue job) — poll status agar kasir
        // tetap tahu hasilnya tanpa harus menunggu di dalam request checkout.
        if (response.data.member_id && sendPointsWa && paymentStatus === 'paid'
            && (Number(response.data.points_earned || 0) > 0 || Number(response.data.points_redeemed || 0) > 0)) {
          pollOrderWaPointsStatus(response.data.id);
        }

        clearCart();
        setEditingOrderId(null);

        // Refresh pending orders & status meja (meja yang baru dipilih kini occupied)
        fetchPendingOrders();
        fetchAvailableTables();
        promo.refreshActive(); // sisa kuota promo berubah

        // Opsional: nota dapur langsung keluar di printer tiap bagian (QZ Tray).
        // Tidak pernah membuka dialog browser di sini supaya tidak bentrok dengan
        // cetak struk pelanggan.
        if (pos.kitchenReceipt && !manualMode && kitchenPrinterConfig.enabled && kitchenPrinterConfig.autoPrintNewOrder) {
          printKitchenViaQz(response.data.items ?? [], response.data, false, { browserFallback: false });
        }

        // Struk pelanggan keluar di printer kasir pada saat yang sama, jadi
        // pesanan yang keliru langsung ketahuan di dapur maupun di pelanggan.
        if (!manualMode && kitchenPrinterConfig.customerEnabled && kitchenPrinterConfig.customerAutoPrint) {
          printCustomerViaQz(response.data, { silent: true });
        }

        if (opts.splitPerPerson) {
          setSplitOrder({ id: response.data.id, label: `#${response.data.daily_number}` });
          return;
        }

        if (manualMode) {
          // Bon kertas sudah ada — tidak perlu cetak. Siapkan untuk bon manual berikutnya.
          toast.success(`Bon manual #${response.data.daily_number}${manualMode.reference ? ` (${manualMode.reference})` : ''} tersimpan`);
          setManualMode({ ...manualMode, reference: '' });
          return;
        }

        setShowReceipt(true);
        setReceiptMode('customer');

        // Auto print after short delay to allow rendering (only for paid orders)
        if (paymentStatus === 'paid') {
          setTimeout(() => {
            printReceipt();
          }, 500);
        }
      }
    } catch (error: any) {
      console.error('Checkout failed:', error);
      if (error.response?.data?.code === 'shift_required') shiftQ.refresh();
      toast.error(error.response?.data?.error || error.response?.data?.message || 'Transaksi gagal');
    }
  };

  const handleSettleOrder = (order: Order) => {
    if ((order as any).payments?.length) {
      setSplitOrder({ id: order.id, label: `#${order.daily_number}` });
      return;
    }
    setSettlingOrder(order);
    setPaymentMethod(order.payment_method as any || 'cash');
    setPaidAmount('');
    setSendPointsWa(true);
    // Open settlement dialog (reuse payment dialog or create new one?)
    // Let's reuse Logic but inside a specific settlement confirmation
  };

  const confirmSettlement = async () => {
    if (!settlingOrder) return;

    try {
      // Adaptive Logic matches JSX:
      // If payment meets Full Total threshold, treat as Full Re-Payment (Reset).
      // If payment is Add-on, include Previous.

      const prevTotalPaid = (settlingOrder.paid_amount || 0) + (settlingOrder.second_paid_amount || 0) - (settlingOrder.change_amount || 0);
      const remaining = Math.max(0, settlingOrder.total - prevTotalPaid);

      const currentInput = paidAmount ? parseFloat(paidAmount) : remaining;

      // For cash payment, check if amount is sufficient
      if (paymentMethod === 'cash' && currentInput < remaining) {
        toast.error('Uang yang dibayar kurang dari sisa tagihan');
        return;
      }

      // Update: Send 'currentInput' as paid_amount. 
      // The Backend Logic (Step 212) expects the "New Incoming Money" to detect Split Payment.
      // If we send Total (Sum), Backend treats it as Overwrite.

      const payload = {
        payment_status: 'paid',
        payment_method: paymentMethod,
        paid_amount: currentInput,
        send_points_wa: sendPointsWa
      };

      const response = await api.put(`/orders/${settlingOrder.id}`, payload);
      setCurrentOrder(response.data);

      setSettlingOrder(null);

      // Check if payment was actually successful (backend might keep it pending)
      if (response.data.payment_status === 'paid') {
        setShowReceipt(true);
        setTimeout(() => {
          printReceipt();
        }, 500);
        toast.success('Pembayaran berhasil dikonfirmasi');

        // Notifikasi WA dikirim async di background (queue job) — poll status.
        if (response.data.member_id && sendPointsWa
            && (Number(response.data.points_earned || 0) > 0 || Number(response.data.points_redeemed || 0) > 0)) {
          pollOrderWaPointsStatus(response.data.id);
        }
      } else {
        // Payment was insufficient, order remains pending
        toast.warning('Pembayaran kurang dari total. Pesanan masih dalam status pending.');
      }

      fetchPendingOrders();
    } catch (error: any) {
      console.error('Settlement failed:', error);
      toast.error('Gagal memproses pembayaran');
    }
  };

  const printReceipt = () => {
    const images = document.querySelectorAll<HTMLImageElement>('#receipt-print img');
    const pending = Array.from(images).filter(img => !img.complete);

    if (pending.length === 0) {
      window.print();
      return;
    }

    let remaining = pending.length;
    let printed = false;
    const doPrint = () => {
      if (printed) return;
      printed = true;
      window.print();
    };

    pending.forEach(img => {
      const onDone = () => {
        remaining -= 1;
        if (remaining <= 0) doPrint();
      };
      img.addEventListener('load', onDone, { once: true });
      img.addEventListener('error', onDone, { once: true });
    });

    // Safety fallback in case an image never fires load/error
    setTimeout(doPrint, 1000);
  };

  /**
   * Item yang masuk nota dapur: kalau ini cetakan tambahan, hanya item tambahan;
   * selain itu seluruh item pesanan.
   */
  const kitchenReceiptItems: any[] = addedItemsForPrint.length > 0
    ? addedItemsForPrint.map((c: any) => ({ ...c, menu_item: c.menuItem }))
    : ((currentOrder?.items as any[]) ?? []);

  /** Grup kategori dapur pada nota ini (urut sesuai pengaturan di halaman Menu). */
  const kitchenReceiptGroups = groupByKitchenCategory(
    kitchenReceiptItems,
    (it: any) => it.menu_item,
  );

  /**
   * Item setelah difilter per bagian dapur. Dipakai oleh preview DAN hasil cetak
   * supaya yang terlihat di layar persis sama dengan yang keluar di printer.
   */
  const kitchenItemsToPrint: any[] = kitchenPrintFilter === 'all'
    ? kitchenReceiptItems
    : (kitchenReceiptGroups.find(g => g.key === kitchenPrintFilter)?.items ?? []);

  /** Grup bagian dapur yang sedang dipilih (null = semua). */
  const kitchenSelectedGroup = kitchenPrintFilter === 'all'
    ? null
    : (kitchenReceiptGroups.find(g => g.key === kitchenPrintFilter) ?? null);

  /** Nama bagian yang sedang dipilih, untuk dicetak di kepala nota. */
  const kitchenFilterLabel = kitchenSelectedGroup?.name ?? null;

  /** Kategori yang masuk bagian terpilih, sebagai keterangan di kepala nota. */
  const kitchenFilterCategories = kitchenSelectedGroup?.categoryNames ?? [];

  const handlePrint = async () => {
    // Cegah nota kosong tercetak bila bagian yang dipilih tidak punya item.
    if (receiptMode === 'kitchen' && kitchenItemsToPrint.length === 0) {
      toast.error('Tidak ada item di bagian ini untuk dicetak');
      return;
    }
    // Nota dapur: kalau QZ Tray aktif, tiap bagian langsung ke printernya.
    if (receiptMode === 'kitchen' && currentOrder) {
      const handled = await printKitchenViaQz(kitchenItemsToPrint, currentOrder, addedItemsForPrint.length > 0);
      if (handled) return;
    }
    // Struk pelanggan: langsung ke printer kasir kalau sudah diatur.
    if (receiptMode !== 'kitchen' && currentOrder && await printCustomerViaQz(currentOrder)) {
      return;
    }
    printReceipt();
  };

  /**
   * Cetak nota dapur lewat QZ Tray (tiap bagian ke printernya sendiri). Lihat
   * `printKitchenViaQz` di lib/kitchenQzPrint. false = QZ tidak dipakai, pemanggil
   * cetak lewat browser. `browserFallback: false` untuk cetak otomatis yang tidak
   * boleh membuka dialog browser sendiri.
   */
  const printKitchenViaQz = (
    items: any[],
    order: any,
    isAddition: boolean,
    { browserFallback = true }: { browserFallback?: boolean } = {},
  ): Promise<boolean> => printKitchenTicketsViaQz({
    storeKey: printerStoreKey,
    items,
    info: kitchenOrderInfo(order, { tableNumber: orderTableNumber(order), cashierName: user?.name }),
    isAddition,
    browserFallback: browserFallback ? printGroupsViaBrowser : undefined,
  });

  /** Ringkasan untuk tombol pengaturan printer: mana yang sudah lewat QZ Tray. */
  const printerStatusLabel = (() => {
    const aktif: string[] = [];
    if (kitchenPrinterConfig.enabled) aktif.push('dapur');
    if (kitchenPrinterConfig.customerEnabled && kitchenPrinterConfig.customerPrinter) aktif.push('pelanggan');
    return aktif.length > 0
      ? `Printer ${aktif.join(' & ')}: QZ Tray aktif · Atur`
      : 'Atur printer dapur & struk pelanggan (QZ Tray)';
  })();

  /**
   * Cetak struk pelanggan lewat QZ Tray ke printer kasir.
   * false = QZ tidak dipakai / gagal, pemanggil cetak lewat dialog browser.
   */
  const printCustomerViaQz = (order: any, { silent = false }: { silent?: boolean } = {}): Promise<boolean> =>
    printCustomerReceiptViaQz({
      storeKey: printerStoreKey,
      order,
      ctx: {
        storeName: storeInfo.name,
        storeAddress: storeInfo.address,
        cashierName: user?.name,
        tableNumber: orderTableNumber(order),
        footerNote: null,
      },
      silent,
    });

  /**
   * Cetak tiap bagian dapur sebagai nota terpisah, satu per satu.
   *
   * Dipakai saat tiap bagian (Bakso, Nasi Goreng, ...) butuh kertasnya sendiri.
   * React perlu sempat me-render ulang isi nota di antara dua panggilan print,
   * jadi tiap bagian dijeda sebentar sebelum dialog cetak berikutnya dibuka.
   */
  const handlePrintPerSection = async () => {
    const groups = kitchenReceiptGroups;
    if (groups.length === 0) return;

    if (currentOrder && await printKitchenViaQz(kitchenReceiptItems, currentOrder, addedItemsForPrint.length > 0)) {
      return;
    }
    await printGroupsViaBrowser(groups.filter(g => g.items.length > 0).map(g => g.key));
  };

  /** Cetak bagian-bagian dapur tertentu lewat dialog print browser, satu per satu. */
  const printGroupsViaBrowser = async (groupKeys: string[]) => {
    for (const key of groupKeys) {
      setKitchenPrintFilter(key);
      // Beri waktu React menuliskan isi nota bagian ini sebelum dicetak.
      await new Promise(resolve => setTimeout(resolve, 350));
      printReceipt();
      // Jeda supaya dialog cetak bawaan browser tidak saling menimpa.
      await new Promise(resolve => setTimeout(resolve, 700));
    }

    setKitchenPrintFilter('all');
  };

  if (authLoading) {
    return (
      <MainLayout>
        <div className="p-8">
          <div className="text-center py-12">Loading...</div>
        </div>
      </MainLayout>
    );
  }

  const renderMenuCard = (item: MenuItem) => {
                      const inCart = cart.find((c) => c.menuItem.id === item.id);
                      const cartQty = inCart?.quantity || 0;
                      const expDays = pos.showExpiry ? daysToExpiry(item.expired_at) : null;
                      const isExpired = expDays !== null && expDays < 0;
                      const isKosong = item.status === 'kosong' || isExpired;
                      const isPending = item.status === 'pending';

                      return (
                        <div
                          key={item.id}
                          className={`menu-card relative ${inCart ? 'border-primary ring-1 ring-primary/20' : ''} ${isKosong ? 'opacity-50 cursor-not-allowed' : ''
                            }`}
                          onClick={() => !isKosong && addToCart(item)}
                        >
                          {item.image ? (
                            <img
                              src={storageUrl(item.image)}
                              alt={item.name}
                              className="w-full aspect-[4/3] object-cover rounded-lg mb-3 bg-secondary"
                              loading="lazy"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center mb-3">
                              {getCategoryIcon(item.category)}
                            </div>
                          )}
                          <h3 className="font-medium text-sm line-clamp-2">{item.name}</h3>
                          <div className="flex items-center gap-1 mt-1 flex-wrap">
                            <p className="text-xs text-muted-foreground">{item.category}</p>
                            {item.kitchen_category && (
                              <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded border ${kitchenColorClasses(item.kitchen_category.color).badge}`}>
                                {item.kitchen_category.name}
                              </span>
                            )}
                            {item.status && (
                              <span className={`px-1.5 py-0.5 text-[10px] font-semibold rounded ${item.status === 'ready' ? 'bg-success/10 text-success' :
                                item.status === 'kosong' ? 'bg-destructive/10 text-destructive' :
                                  'bg-warning/10 text-warning'
                                }`}>
                                {item.status === 'ready' ? 'Ready' : item.status === 'kosong' ? 'Kosong' : 'Pending'}
                              </span>
                            )}
                            {/* Show stock if low? Or always? */}
                            {expDays !== null && expDays <= 30 && (
                              <span className={`px-1.5 py-0.5 text-[10px] font-semibold rounded ${isExpired ? 'bg-destructive/10 text-destructive' : 'bg-warning/10 text-warning'}`}>
                                {isExpired ? 'Kedaluwarsa' : `ED ${expDays} hr`}
                              </span>
                            )}
                            {pos.showStock && item.track_stock !== false && (
                              <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">
                                Stock: {item.current_stock ?? item.stock ?? 0}{item.unit ? ` ${item.unit}` : ''}
                              </span>
                            )}
                          </div>

                          {promo.autoPriceByMenu.has(item.id) ? (() => {
                            // Promo otomatis harga khusus (mis. promo pembukaan) + sisa kuota hari ini.
                            const ap = promo.autoPriceByMenu.get(item.id)!;
                            return (
                              <div className="mt-2">
                                <div className="flex items-center gap-1 mb-1 flex-wrap">
                                  <span className="text-xs line-through text-muted-foreground">{formatCurrency(getDiscountedPrice(item))}</span>
                                  <span className="px-1 py-0.5 bg-green-600 text-white text-[10px] font-semibold rounded flex items-center gap-0.5">
                                    <BadgePercent className="w-3 h-3" /> PROMO
                                  </span>
                                </div>
                                <p className="font-bold text-green-700 dark:text-green-400">{formatCurrency(ap.price)}</p>
                                {ap.promo.remaining_today !== null && (
                                  <p className="text-[10px] text-muted-foreground">Sisa {ap.promo.remaining_today} {quotaUnitLabel(ap.promo.quota_unit)} hari ini</p>
                                )}
                              </div>
                            );
                          })() : item.discount_percentage && item.discount_percentage > 0 ? (
                            <div className="mt-2">
                              <div className="flex items-center gap-1 mb-1">
                                <span className="text-xs line-through text-muted-foreground">{formatCurrency(item.price)}</span>
                                <span className="px-1 py-0.5 bg-destructive/10 text-destructive text-[10px] font-semibold rounded">-{item.discount_percentage}%</span>
                              </div>
                              <p className="font-bold text-destructive">{formatCurrency(getDiscountedPrice(item))}</p>
                            </div>
                          ) : (
                            <p className="font-bold mt-2">{formatCurrency(item.price)}</p>
                          )}

                          {isKosong && (
                            <div className="absolute inset-0 bg-background/80 rounded-lg flex items-center justify-center">
                              <span className="text-xs font-semibold text-destructive">Tidak Tersedia</span>
                            </div>
                          )}

                          {isPending && !isKosong && (
                            <div className="mt-1">
                              <p className="text-[10px] text-warning">⏱ Perlu waktu tunggu</p>
                            </div>
                          )}

                          {inCart && !isKosong && (
                            <div className="absolute top-2 right-2 w-6 h-6 bg-primary text-primary-foreground rounded-full flex items-center justify-center text-xs font-bold">
                              {inCart.quantity}
                            </div>
                          )}
                        </div>
                      );
  };

  // Tampilkan per kategori (dengan judul) saat melihat "Semua" tanpa cari/urut abjad
  const showGrouped = !selectedCategory && !searchQuery.trim() && !sortOrder && categories.length > 1;

  // Access Control Logic
  const isKaryawanWithKasir = isKaryawan() && user?.positions?.some(p => p.toLowerCase() === 'kasir');
  // Karyawan yang diberi role usaha oleh owner cukup punya izin "Akses Kasir / POS";
  // karyawan tanpa role tetap memakai aturan lama (jabatan Kasir).
  const hasPosRole = isKaryawan() && !!user?.store_role_id && hasPermission('manage_orders');
  const canAccessPOS = isAdmin() || isOwner() || isKaryawanWithKasir || hasPosRole;

  if (!canAccessPOS) {
    return (
      <MainLayout>
        <div className="flex flex-col items-center justify-center h-[calc(100vh-100px)]">
          <div className="w-16 h-16 bg-destructive/10 rounded-full flex items-center justify-center mb-4">
            <StoreIcon className="w-8 h-8 text-destructive" />
          </div>
          <h2 className="text-xl font-bold mb-2">Akses Ditolak</h2>
          <p className="text-muted-foreground text-center max-w-md">
            Anda tidak memiliki akses ke halaman Kasir. Hanya user dengan jabatan "Kasir" yang dapat mengakses halaman ini.
          </p>
        </div>
      </MainLayout>
    );
  }

  // Belum buka shift: tampilkan layar Buka Shift (kasir wajib buka shift dulu)
  if (!isAdmin() && shiftStatus?.require_shift && !shiftStatus.shift && !manualMode) {
    return (
      <MainLayout>
        <ShiftOpenGate status={shiftStatus} onOpened={() => shiftQ.refresh()} />
        <ShiftPanel open={shiftPanel !== null} onOpenChange={(o) => !o && setShiftPanel(null)} status={shiftStatus}
          tab={shiftPanel ?? 'riwayat'} onChanged={() => shiftQ.refresh()} />
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      {/* Peringatan ganti shift (tetap bisa melayani) */}
      {shiftStatus?.shift && (
        <ShiftChangeoverBanner status={shiftStatus} activeOrders={pendingOrders.length} onHandover={() => setShiftPanel('ringkasan')} />
      )}
      <ShiftPanel open={shiftPanel !== null} onOpenChange={(o) => !o && setShiftPanel(null)} status={shiftStatus}
        tab={shiftPanel ?? 'ringkasan'} onChanged={() => shiftQ.refresh()} activeOrders={pendingOrders.length} />

      {/* Mode input bon manual */}
      {manualMode && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2 bg-violet-600 text-white text-sm">
          <NotebookPen className="w-4 h-4 shrink-0" />
          <span className="flex-1 min-w-0">
            <b>Mode input bon manual</b> — jam asli {new Date(manualMode.occurredAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}
            {manualMode.reference ? ` · bon kertas ${manualMode.reference}` : ' · isi no. bon kertas'} · {manualMode.reason}
          </span>
          <Button size="sm" variant="secondary" className="h-7" onClick={() => { setManualDraft(manualMode); setShowManualDialog(true); }}>Ubah</Button>
          <Button size="sm" variant="secondary" className="h-7" onClick={() => { setManualMode(null); toast.info('Kembali ke mode kasir normal'); }}>Selesai</Button>
        </div>
      )}

      <Dialog open={showManualDialog} onOpenChange={setShowManualDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><NotebookPen className="w-5 h-5 text-violet-600" />Input Bon Manual</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Untuk pesanan yang dicatat di kertas saat sistem down / listrik padam. Bon akan tersimpan dengan
              <b> jam aslinya</b> dan diberi penanda <b>Input Manual</b> di laporan. Struk tidak dicetak ulang.
            </p>
            <div className="space-y-1.5">
              <label htmlFor="manual-time" className="text-sm font-medium">Jam transaksi asli *</label>
              <Input id="manual-time" type="datetime-local" max={nowLocal()} value={manualDraft.occurredAt}
                onChange={(e) => setManualDraft({ ...manualDraft, occurredAt: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="manual-ref" className="text-sm font-medium">No. bon kertas</label>
              <Input id="manual-ref" placeholder="Mis. K-012" maxLength={50} value={manualDraft.reference}
                onChange={(e) => setManualDraft({ ...manualDraft, reference: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="manual-reason" className="text-sm font-medium">Alasan *</label>
              <div className="flex flex-wrap gap-1.5">
                {['Sistem down', 'Internet putus', 'Listrik padam', 'Perangkat rusak', 'Antrian ramai'].map((r) => (
                  <button key={r} type="button" onClick={() => setManualDraft({ ...manualDraft, reason: r })}
                    className={`px-2.5 py-1 rounded-full text-xs border ${manualDraft.reason === r ? 'bg-violet-600 text-white border-violet-600' : 'border-border hover:bg-secondary'}`}>
                    {r}
                  </button>
                ))}
              </div>
              <Input id="manual-reason" value={manualDraft.reason} maxLength={255}
                onChange={(e) => setManualDraft({ ...manualDraft, reason: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowManualDialog(false)}>Batal</Button>
              <Button
                className="bg-violet-600 hover:bg-violet-700 text-white"
                disabled={!manualDraft.occurredAt || !manualDraft.reason.trim() || new Date(manualDraft.occurredAt) > new Date()}
                onClick={() => {
                  setManualMode({ ...manualDraft, reason: manualDraft.reason.trim() });
                  setShowManualDialog(false);
                  toast.info('Mode input bon manual aktif — masukkan pesanan dari bon kertas');
                }}
              >
                Mulai Input
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Banner status offline / antrian transaksi offline */}
      {(!isOnline || offlineOrderCount > 0) && (
        <div className={`flex items-center justify-between gap-3 px-4 py-2 text-sm font-medium print:hidden ${!isOnline ? 'bg-destructive text-destructive-foreground' : 'bg-amber-500 text-white'}`}>
          <div className="flex items-center gap-2 min-w-0">
            <WifiOff className="w-4 h-4 flex-shrink-0" />
            <span className="truncate">
              {!isOnline
                ? `Mode offline — transaksi tetap bisa dibuat${offlineOrderCount > 0 ? ` (${offlineOrderCount} menunggu sync)` : ''}`
                : `${offlineOrderCount} transaksi offline menunggu sinkronisasi`}
            </span>
          </div>
          {isOnline && offlineOrderCount > 0 && (
            <Button size="sm" variant="secondary" className="h-7 px-2 flex-shrink-0" onClick={() => void syncOfflineNow()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> Sync Sekarang
            </Button>
          )}
        </div>
      )}
      <div className="h-full flex flex-col md:flex-row overflow-x-hidden">
        {/* Left - Menu Selection. `min-w-0` wajib: tanpa itu grid menu memaksa
            kolom ini melebar dan mendorong panel keranjang keluar layar. */}
        <div className="flex-1 min-w-0 p-3 md:p-6 overflow-y-auto">



  // List Management
          {/* Active Orders List Dialog (Replaces Pending Only) */}
          <Dialog open={showPendingList} onOpenChange={setShowPendingList}>
            <DialogContent className="sm:max-w-3xl max-h-[80vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Daftar Pesanan Hari Ini</DialogTitle>
                <div className="flex gap-2 mt-4 bg-muted/50 p-1 rounded-lg">
                  <button
                    className={`flex-1 py-2 text-sm font-medium rounded-md transition-all ${listFilter === 'pending' ? 'bg-white shadow text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                    onClick={() => setListFilter('pending')}
                  >
                    Belum Bayar ({activeOrdersList.filter(o => o.payment_status === 'pending').length})
                  </button>
                  <button
                    className={`flex-1 py-2 text-sm font-medium rounded-md transition-all ${listFilter === 'paid' ? 'bg-white shadow text-primary' : 'text-muted-foreground hover:text-foreground'}`}
                    onClick={() => setListFilter('paid')}
                  >
                    Sudah Bayar ({activeOrdersList.filter(o => o.payment_status === 'paid').length})
                  </button>
                </div>
              </DialogHeader>
              <div className="space-y-4 mt-4">
                {activeOrdersList.filter(o => listFilter === 'paid' ? o.payment_status === 'paid' : o.payment_status === 'pending').length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    <Clock className="w-12 h-12 mx-auto mb-3 opacity-50" />
                    <p>Tidak ada pesanan {listFilter === 'pending' ? 'pending' : 'selesai'}</p>
                  </div>
                ) : (
                  <div className="grid gap-4">
                    {activeOrdersList
                      .filter(o => listFilter === 'paid' ? o.payment_status === 'paid' : o.payment_status === 'pending')
                      .map((order) => (
                        <div key={order.id} className="bg-secondary/30 p-4 rounded-lg flex flex-col md:flex-row justify-between gap-4">
                          <div className="flex-1">
                            <div className="flex justify-between items-start mb-2">
                              <div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <h3 className="font-bold text-lg">#{order.daily_number} - {order.customer_name || 'Tanpa Nama'}</h3>
                                  <EditedBadge count={(order as any).edit_count} onClick={() => setHistoryOrderId(order.id)} />
                                  <EntrySourceBadge order={order as any} />
                                  {/* Nomor meja supaya kasir tahu pesanan ini milik meja mana */}
                                  {orderTableNumber(order) ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-primary text-primary-foreground text-xs font-bold">
                                      <Utensils className="w-3 h-3" />
                                      Meja {orderTableNumber(order)}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-muted text-muted-foreground text-xs font-semibold">
                                      {order.order_type === 'takeaway' ? 'Bungkus' : order.order_type === 'delivery' ? 'Delivery' : 'Tanpa Meja'}
                                    </span>
                                  )}
                                </div>
                                <p className="text-sm text-muted-foreground">
                                  {new Date(order.created_at).toLocaleString('id-ID')}
                                </p>
                              </div>
                              <span className={`px-2 py-1 rounded text-xs font-semibold ${order.payment_status === 'paid' ? 'bg-success/20 text-success' : 'bg-warning/20 text-warning'}`}>
                                {order.payment_status === 'paid' ? 'LUNAS' : 'PENDING'}
                              </span>
                            </div>
                            {(() => {
                              // Pajak per item dihitung proporsional dari tarif pesanan ini
                              // (tarif di-snapshot saat transaksi, jadi nota lama tetap benar).
                              const taxPct = Number(order.tax_percentage ?? 0);
                              const taxIncl = !!(order as any).tax_inclusive;
                              // Jumlah harga menu apa adanya (pada mode inclusive nilai ini
                              // sudah mengandung pajak).
                              const itemsGross = order.items.reduce(
                                (sum, it) => sum + Number(it.price) * Number(it.quantity), 0,
                              );
                              // Pajak pesanan diambil apa adanya dari server agar cocok dengan
                              // tagihan; kalau belum ada, dihitung dari tarifnya.
                              const orderTax = Number(order.tax_amount ?? 0)
                                || (taxPct > 0
                                    ? (taxIncl
                                        ? Math.round(itemsGross * taxPct / (100 + taxPct))
                                        : Math.round(itemsGross * taxPct / 100))
                                    : 0);
                              // Yang ditampilkan sebagai "Total Item" selalu nilai SEBELUM pajak,
                              // supaya Item + Pajak = Total Bayar di kedua mode.
                              const itemsTotal = taxIncl ? itemsGross - orderTax : itemsGross;
                              const deliveryFee = Number((order as any).delivery_fee ?? 0);

                              return (
                                <>
                                  <div className="space-y-2 mb-3">
                                    {order.items.map((item, idx) => {
                                      const lineTotal = Number(item.price) * Number(item.quantity);
                                      const variantNote = formatItemNote(item.note, item.menu_item?.name);
                                      return (
                                        <div key={idx} className="text-sm border-b border-border/50 last:border-0 pb-2 last:pb-0">
                                          <div className="flex justify-between gap-3">
                                            <div className="min-w-0 flex-1">
                                              <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="font-medium">
                                                  {item.quantity}x {item.menu_item?.name || 'Item'}
                                                </span>
                                                {item.is_takeaway && (
                                                  <span className="text-[10px] font-semibold px-1 py-0.5 rounded bg-muted text-muted-foreground">
                                                    Bungkus
                                                  </span>
                                                )}
                                                {item.menu_item?.kitchen_category && (
                                                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${kitchenColorClasses(item.menu_item.kitchen_category.color).badge}`}>
                                                    {item.menu_item.kitchen_category.name}
                                                  </span>
                                                )}
                                              </div>
                                              {/* Variasi & catatan pesanan */}
                                              {variantNote && (
                                                <p className="text-xs text-muted-foreground italic mt-0.5">
                                                  {variantNote}
                                                </p>
                                              )}
                                              <p className="text-xs text-muted-foreground mt-0.5">
                                                {formatCurrency(item.price)} x {item.quantity}
                                              </p>
                                            </div>
                                            <div className="text-right shrink-0">
                                              <p className="font-semibold">{formatCurrency(lineTotal)}</p>
                                            </div>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>

                                  {/* Dua total: murni item, dan setelah pajak */}
                                  <div className="pt-2 border-t border-border space-y-1">
                                    <div className="flex justify-between text-sm">
                                      <span className="text-muted-foreground">Total Item (tanpa pajak)</span>
                                      <span className="font-semibold">{formatCurrency(itemsTotal)}</span>
                                    </div>
                                    {deliveryFee > 0 && (
                                      <div className="flex justify-between text-sm">
                                        <span className="text-muted-foreground">Ongkir</span>
                                        <span className="font-semibold">{formatCurrency(deliveryFee)}</span>
                                      </div>
                                    )}
                                    {((order as any).parking_tickets?.length ?? 0) > 0 && (
                                      <div className="flex justify-between text-sm">
                                        <span className="text-muted-foreground">Parkir ({summarizeVehiclesText((order as any).parking_tickets)})</span>
                                        <span className="font-semibold">{Number((order as any).parking_fee) ? formatCurrency(Number((order as any).parking_fee)) : 'Gratis'}</span>
                                      </div>
                                    )}
                                    {((order as any).payments?.length ?? 0) > 0 && order.payment_status === 'pending' && (
                                      <div className="flex justify-between text-sm text-success">
                                        <span>Sudah dibayar {(order as any).payments.length} orang</span>
                                        <span className="font-semibold">{formatCurrency((order as any).payments.reduce((s: number, p: any) => s + Number(p.amount), 0))}</span>
                                      </div>
                                    )}
                                    {orderTax > 0 && (
                                      <div className="flex justify-between text-sm text-amber-600">
                                        <span>
                                          Total {storeInfo.tax_name || 'Pajak'}
                                          {taxPct > 0 && ` (${parseFloat(taxPct.toFixed(2))}%)`}
                                          <span className="block text-[10px] text-muted-foreground font-normal leading-tight">
                                            tambahan dari harga menu
                                          </span>
                                        </span>
                                        <span className="font-semibold">{formatCurrency(orderTax)}</span>
                                      </div>
                                    )}
                                    <div className="flex justify-between font-bold text-base pt-1 border-t border-border">
                                      <span>Total Bayar</span>
                                      <span>{formatCurrency(order.total)}</span>
                                    </div>
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <button
                              className="btn-outline px-4 py-2 text-sm"
                              onClick={() => {
                                setAddToOrderId(order.id);
                                setCustomerName(order.customer_name || '');
                                setOrderType((order as any).order_type || 'dine_in');
                                // Bawa serta nomor meja pesanan supaya tambahan tetap di meja yang sama
                                setSelectedTableId(order.table_id || null);
                                setShowPendingList(false);
                                setCart([]); // Clear cart to start adding new items
                                const tblNo = orderTableNumber(order);
                                toast.info(`Menambahkan pesanan untuk #${order.daily_number}${tblNo ? ` — Meja ${tblNo}` : ''}`);
                              }}
                            >
                              <Plus className="w-4 h-4 mr-1" />
                              Tambah
                            </button>
                            <button
                              className="btn-outline px-4 py-2 text-sm"
                              onClick={() => {
                                setListEditOrder(order);
                                setShowPendingList(false);
                              }}
                              title="Edit isi bon (jumlah, menu, catatan)"
                            >
                              <Pencil className="w-4 h-4 mr-1" />
                              Edit
                            </button>
                            {canPark && (order.payment_status === 'pending' || ((order as any).parking_tickets?.length ?? 0) > 0) && (
                              <button
                                className="btn-outline px-3 py-2 text-sm"
                                onClick={() => setParkingOrder(order)}
                                title="Kendaraan pelanggan di bon ini (tambah bila ada yang menyusul)"
                              >
                                <SquareParking className="w-4 h-4 mr-1" />
                                {(order as any).parking_tickets?.length ? (order as any).parking_tickets.length : 'Parkir'}
                              </button>
                            )}
                            {/* Lihat & cetak nota (struk pelanggan / nota dapur) — juga
                                untuk bon yang belum bayar, mis. cetak ulang nota dapur. */}
                            <button
                              className="btn-outline px-4 py-2 text-sm"
                              onClick={() => {
                                setCurrentOrder(order);
                                setAddedItemsForPrint([]); // nota berisi seluruh item, bukan hanya tambahan
                                setKitchenPrintFilter('all');
                                setReceiptMode('customer');
                                setShowPendingList(false);
                                setShowReceipt(true);
                              }}
                              title="Lihat & cetak struk pelanggan atau nota dapur"
                            >
                              <Receipt className="w-4 h-4 mr-1" />
                              Nota
                            </button>
                            {order.payment_status === 'pending' && (
                              <button
                                className="btn-primary px-6 py-2"
                                onClick={() => {
                                  handleSettleOrder(order);
                                  setShowPendingList(false);
                                }}
                              >
                                Bayar Sekarang
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </DialogContent>
          </Dialog>

          {/* Edit bon dari Daftar Pesanan Hari Ini — kembali ke daftar setelah selesai */}
          <EditQueueOrderDialog
            open={!!listEditOrder}
            onOpenChange={(open) => {
              if (!open) {
                setListEditOrder(null);
                setShowPendingList(true);
              }
            }}
            order={listEditOrder}
            source="kasir"
            requireReason
            onSuccess={() => fetchPendingOrders()}
          />

          {/* Enhanced Settlement Dialog with Split Bill */}
          <EditQueueOrderDialog
            open={showSettleEdit}
            onOpenChange={setShowSettleEdit}
            order={settlingOrder}
            source="kasir_bayar"
            requireReason
            onSuccess={async () => {
              if (!settlingOrder) return;
              try {
                const { data } = await api.get(`/orders/${settlingOrder.id}`);
                setSettlingOrder(data);
                // Total berubah: nominal bayar diisi ulang oleh kasir
                setPaidAmount('');
              } catch {
                setSettlingOrder(null);
              }
              fetchPendingOrders();
            }}
          />
          <OrderEditHistoryDialog orderId={historyOrderId} onOpenChange={(open) => !open && setHistoryOrderId(null)} />
          <OrderParkingDialog
            order={parkingOrder}
            fees={parkingFees}
            onOpenChange={(open) => !open && setParkingOrder(null)}
            onChanged={() => fetchPendingOrders()}
          />
          <SplitPerItemDialog
            orderId={splitOrder?.id ?? null}
            orderLabel={splitOrder?.label}
            sendPointsWa={sendPointsWa}
            onOpenChange={(open) => {
              if (!open) {
                setSplitOrder(null);
                fetchPendingOrders();
              }
            }}
            onPaid={(order) => {
              setSplitOrder(null);
              fetchPendingOrders();
              fetchAvailableTables();
              setCurrentOrder(order);
              setReceiptMode('customer');
              setShowReceipt(true);
              setTimeout(() => printReceipt(), 500);
            }}
          />

          <Dialog open={!!settlingOrder} onOpenChange={(open) => !open && setSettlingOrder(null)}>
            <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle className="font-display text-center text-2xl">
                  Konfirmasi Pembayaran
                </DialogTitle>
              </DialogHeader>
              {settlingOrder && (
                <div className="py-4 space-y-6">
                  {/* Bill Details Section */}
                  <div className="bg-gradient-to-br from-primary/5 to-primary/10 dark:from-primary/10 dark:to-primary/5 rounded-2xl p-5 border-2 border-primary/20">
                    <div className="text-center mb-4">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Detail Tagihan</p>
                      <p className="text-sm font-medium text-muted-foreground mt-1">
                        {settlingOrder.customer_name || 'Pelanggan'} - #{settlingOrder.daily_number}
                      </p>
                      {/* Nomor meja pesanan yang sedang dilunasi */}
                      {orderTableNumber(settlingOrder) && (
                        <span className="inline-flex items-center gap-1.5 mt-2 px-3 py-1 rounded-lg bg-primary text-primary-foreground text-sm font-bold">
                          <Utensils className="w-3.5 h-3.5" />
                          Meja {orderTableNumber(settlingOrder)}
                        </span>
                      )}
                    </div>

                    {/* Edit bon cepat sebelum dibayar */}
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Item pesanan</p>
                        {(settlingOrder as any).edit_count > 0 && (
                          <button
                            type="button"
                            onClick={() => setHistoryOrderId(settlingOrder.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-warning/15 text-warning border border-warning/30 hover:bg-warning/25"
                            title="Lihat riwayat edit bon"
                          >
                            <HistoryIcon className="w-3 h-3" /> Diedit {(settlingOrder as any).edit_count}×
                          </button>
                        )}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8"
                        onClick={() => setShowSettleEdit(true)}
                      >
                        <Pencil className="w-3.5 h-3.5 mr-1.5" /> Edit Pesanan
                      </Button>
                    </div>

                    {/* Items List */}
                    <div className="bg-white dark:bg-gray-900 rounded-xl p-4 mb-4 max-h-48 overflow-y-auto border border-border">
                      <div className="space-y-3">
                        {settlingOrder.items.map((item, idx) => (
                          <div key={idx} className="flex justify-between items-start gap-3 pb-3 border-b border-border last:border-0 last:pb-0">
                            <div className="flex-1 min-w-0">
                              <p className="font-semibold text-sm truncate">
                                {item.menu_item?.name || 'Item'}
                              </p>
                              {item.note && (
                                <p className="text-xs text-muted-foreground italic mt-0.5">
                                  {formatItemNote(item.note, item.menu_item?.name)}
                                </p>
                              )}
                              <p className="text-xs text-muted-foreground mt-0.5">
                                {formatCurrency(item.price)} × {item.quantity}
                              </p>
                            </div>
                            <div className="text-right flex-shrink-0">
                              <p className="font-bold text-sm">
                                {formatCurrency(item.price * item.quantity)}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Total Section */}
                    <div className="bg-primary/10 dark:bg-primary/20 rounded-xl p-4 border-2 border-primary/30">
                      <div className="flex justify-between items-center">
                        <span className="text-sm font-bold uppercase tracking-wide">Total Tagihan</span>
                        <span className="text-3xl font-black text-primary">
                          {formatCurrency(settlingOrder.total)}
                        </span>
                      </div>
                      
                      {((settlingOrder.paid_amount || 0) + (settlingOrder.second_paid_amount || 0)) > 0 && (
                        <div className="mt-2 pt-2 border-t border-primary/20 space-y-1">
                          <div className="flex justify-between items-center text-sm">
                            <span className="font-semibold text-muted-foreground">Telah Dibayar:</span>
                            <span className="font-bold text-muted-foreground">- {formatCurrency(((settlingOrder.paid_amount || 0) + (settlingOrder.second_paid_amount || 0)) - (settlingOrder.change_amount || 0))}</span>
                          </div>
                          <div className="flex justify-between items-center text-sm text-red-600">
                            <span className="font-bold">Sisa Pembayaran:</span>
                            <span className="font-bold text-lg">{formatCurrency(Math.max(0, settlingOrder.total - (((settlingOrder.paid_amount || 0) + (settlingOrder.second_paid_amount || 0)) - (settlingOrder.change_amount || 0))))}</span>
                          </div>
                        </div>
                      )}

                      {settlingOrder.items.length > 1 && (
                        <p className="text-xs text-muted-foreground mt-2 text-right">
                          {settlingOrder.items.length} item · {settlingOrder.items.reduce((sum, item) => sum + item.quantity, 0)} porsi
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Opsi kirim info poin via WhatsApp (hanya pesanan member) */}
                  {settlingOrder.member_id && (
                    <div className="flex items-center justify-between p-3 rounded-xl border-2 border-green-200 bg-green-50/50">
                      <div className="flex items-center gap-2 min-w-0">
                        <MessageCircle className="w-5 h-5 text-green-600 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold">Kirim Info Poin via WA</p>
                          <p className="text-xs text-muted-foreground truncate">
                            Poin & reward dikirim ke member setelah lunas
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={() => setSendPointsWa(!sendPointsWa)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${sendPointsWa ? 'bg-green-600' : 'bg-muted'}`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${sendPointsWa ? 'translate-x-6' : 'translate-x-1'}`}
                        />
                      </button>
                    </div>
                  )}

                  {/* Bayar per orang: tiap orang bayar menunya sendiri dengan metode masing-masing */}
                  {!((settlingOrder.paid_amount || 0) > 0) && (
                    <button
                      className="w-full flex items-center justify-center gap-2 p-3 rounded-xl border-2 border-dashed border-primary/40 text-primary font-semibold hover:bg-primary/5"
                      onClick={() => {
                        setSplitOrder({ id: settlingOrder.id, label: `#${settlingOrder.daily_number}` });
                        setSettlingOrder(null);
                      }}
                    >
                      <Users className="w-5 h-5" />
                      Bayar per Orang (per menu)
                      <span className="text-xs font-normal text-muted-foreground">mis. 2 cash + 1 transfer</span>
                    </button>
                  )}

                  {/* Split Bill Toggle */}
                  <div className={`flex items-center justify-center gap-3 p-4 rounded-xl ${((settlingOrder.paid_amount || 0) > 0) ? 'bg-muted/10 opacity-60' : 'bg-muted/30'}`}>
                    <span className="text-sm font-medium">Pembayaran Tunggal</span>
                    <button
                      onClick={() => {
                        if ((settlingOrder.paid_amount || 0) > 0) {
                          toast.error('Pesanan tambahan tidak dapat di-split bill lagi');
                          return;
                        }
                        setIsSplitBill(!isSplitBill);
                        if (!isSplitBill) {
                          // Reset amounts when enabling split
                          setSplitPayment1Amount('');
                          setSplitPayment2Amount('');
                        } else {
                          // Reset to single payment
                          setPaidAmount('');
                        }
                      }}
                      className={`relative inline-flex h-7 w-14 items-center rounded-full transition-colors ${isSplitBill ? 'bg-primary' : 'bg-gray-300 dark:bg-gray-600'
                        } ${((settlingOrder.paid_amount || 0) > 0) ? 'cursor-not-allowed' : ''}`}
                      disabled={((settlingOrder.paid_amount || 0) > 0)}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${isSplitBill ? 'translate-x-8' : 'translate-x-1'
                          }`}
                      />
                    </button>
                    <span className="text-sm font-medium">Split Bill</span>
                  </div>

                  {!isSplitBill ? (
                    /* Single Payment Mode */
                    <>
                      <div>
                        <p className="text-sm text-muted-foreground mb-3 font-medium">Metode Pembayaran</p>
                        <div className="grid grid-cols-3 gap-3">
                          <button
                            className={`p-4 rounded-xl border-2 transition-all ${paymentMethod === 'cash'
                              ? 'border-primary bg-primary/10 shadow-md'
                              : 'border-border hover:border-primary/50'
                              }`}
                            onClick={() => setPaymentMethod('cash')}
                          >
                            <Banknote className="w-7 h-7 mx-auto mb-2 text-primary" />
                            <span className="text-sm font-semibold">Cash</span>
                          </button>
                          <button
                            className={`p-4 rounded-xl border-2 transition-all ${paymentMethod === 'card'
                              ? 'border-primary bg-primary/10 shadow-md'
                              : 'border-border hover:border-primary/50'
                              }`}
                            onClick={() => setPaymentMethod('card')}
                          >
                            <CreditCard className="w-7 h-7 mx-auto mb-2 text-primary" />
                            <span className="text-sm font-semibold">Kartu</span>
                          </button>
                          <button
                            className={`p-4 rounded-xl border-2 transition-all ${paymentMethod === 'qris'
                              ? 'border-primary bg-primary/10 shadow-md'
                              : 'border-border hover:border-primary/50'
                              }`}
                            onClick={() => setPaymentMethod('qris')}
                          >
                            <QrCode className="w-7 h-7 mx-auto mb-2 text-primary" />
                            <span className="text-sm font-semibold">QRIS</span>
                          </button>
                        </div>
                      </div>

                      {paymentMethod === 'cash' && (
                        <div>
                          <p className="text-sm text-muted-foreground mb-2 font-medium">Uang Dibayar</p>
                          <Input
                            type="number"
                            placeholder="Masukkan jumlah uang"
                            value={paidAmount}
                            onChange={(e) => setPaidAmount(e.target.value)}
                            className="input-coffee text-lg mb-3"
                            autoFocus
                          />

                          {/* Quick Amount Buttons */}
                          <div className="grid grid-cols-4 gap-2 mb-3">
                            {[20000, 50000, 100000, 200000].map((amount) => (
                              <button
                                key={amount}
                                onClick={() => setPaidAmount(String(amount))}
                                className="px-3 py-2 text-xs font-semibold rounded-lg border-2 border-primary/30 hover:border-primary hover:bg-primary/10 transition-all"
                              >
                                {formatCurrency(amount)}
                              </button>
                            ))}
                          </div>

                          {/* Change Display */}
                          {(() => {
                            const current = parseFloat(paidAmount || '0');
                            const prevPaid = (settlingOrder.paid_amount || 0) + (settlingOrder.second_paid_amount || 0) - (settlingOrder.change_amount || 0);
                            const remaining = Math.max(0, settlingOrder.total - prevPaid);
                            const change = current - remaining;

                            if (paidAmount && current >= remaining) {
                              return (
                                <div className="p-4 bg-success/10 rounded-xl border-2 border-success/30">
                                  <div className="flex justify-between items-center">
                                    <span className="text-sm font-semibold">Kembalian:</span>
                                    <span className="text-2xl font-bold text-success">
                                      {formatCurrency(change)}
                                    </span>
                                  </div>
                                </div>
                              );
                            }
                            if (paidAmount && current < remaining) {
                              return (
                                <p className="text-sm text-destructive font-medium">
                                  Masih kurang: {formatCurrency(Math.abs(change))}
                                </p>
                              );
                            }
                            return null;
                          })()}
                        </div>
                      )}

                      {/* Single Payment Button */}
                      <button
                        className="btn-primary w-full py-4 text-lg font-bold flex items-center justify-center gap-2 shadow-lg"
                        onClick={confirmSettlement}
                        disabled={paymentMethod === 'cash' && parseFloat(paidAmount || '0') < Math.max(0, settlingOrder.total - (((settlingOrder.paid_amount || 0) + (settlingOrder.second_paid_amount || 0)) - (settlingOrder.change_amount || 0)))}
                      >
                        <Check className="w-6 h-6" />
                        Konfirmasi Pembayaran
                      </button>
                    </>
                  ) : (
                    /* Split Bill Mode */
                    <>
                      {/* Payment 1 */}
                      <div className="p-4 bg-blue-50 dark:bg-blue-950/20 rounded-xl border-2 border-blue-200 dark:border-blue-800">
                        <p className="text-sm font-bold text-blue-700 dark:text-blue-400 mb-3">Pembayaran Pertama</p>

                        <div className="grid grid-cols-3 gap-2 mb-3">
                          <button
                            className={`p-3 rounded-lg border-2 transition-all ${splitPayment1Method === 'cash'
                              ? 'border-blue-500 bg-blue-100 dark:bg-blue-900/50'
                              : 'border-gray-300 dark:border-gray-600 hover:border-blue-400'
                              }`}
                            onClick={() => setSplitPayment1Method('cash')}
                          >
                            <Banknote className="w-5 h-5 mx-auto mb-1 text-blue-600 dark:text-blue-400" />
                            <span className="text-xs font-semibold">Cash</span>
                          </button>
                          <button
                            className={`p-3 rounded-lg border-2 transition-all ${splitPayment1Method === 'card'
                              ? 'border-blue-500 bg-blue-100 dark:bg-blue-900/50'
                              : 'border-gray-300 dark:border-gray-600 hover:border-blue-400'
                              }`}
                            onClick={() => setSplitPayment1Method('card')}
                          >
                            <CreditCard className="w-5 h-5 mx-auto mb-1 text-blue-600 dark:text-blue-400" />
                            <span className="text-xs font-semibold">Kartu</span>
                          </button>
                          <button
                            className={`p-3 rounded-lg border-2 transition-all ${splitPayment1Method === 'qris'
                              ? 'border-blue-500 bg-blue-100 dark:bg-blue-900/50'
                              : 'border-gray-300 dark:border-gray-600 hover:border-blue-400'
                              }`}
                            onClick={() => setSplitPayment1Method('qris')}
                          >
                            <QrCode className="w-5 h-5 mx-auto mb-1 text-blue-600 dark:text-blue-400" />
                            <span className="text-xs font-semibold">QRIS</span>
                          </button>
                        </div>

                        <Input
                          type="number"
                          placeholder="Jumlah pembayaran pertama"
                          value={splitPayment1Amount}
                          onChange={(e) => setSplitPayment1Amount(e.target.value)}
                          className="input-coffee"
                        />

                        {/* Quick buttons for split payment 1 */}
                        <div className="grid grid-cols-3 gap-2 mt-2">
                          {[Math.floor(settlingOrder.total / 2), Math.floor(settlingOrder.total * 0.3), Math.floor(settlingOrder.total * 0.7)].map((amount, idx) => (
                            <button
                              key={idx}
                              onClick={() => setSplitPayment1Amount(String(amount))}
                              className="px-2 py-1 text-xs font-semibold rounded border border-blue-300 dark:border-blue-700 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-all"
                            >
                              {idx === 0 ? '50%' : idx === 1 ? '30%' : '70%'}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Payment 2 */}
                      <div className="p-4 bg-green-50 dark:bg-green-950/20 rounded-xl border-2 border-green-200 dark:border-green-800">
                        <p className="text-sm font-bold text-green-700 dark:text-green-400 mb-3">Pembayaran Kedua</p>

                        <div className="grid grid-cols-3 gap-2 mb-3">
                          <button
                            className={`p-3 rounded-lg border-2 transition-all ${splitPayment2Method === 'cash'
                              ? 'border-green-500 bg-green-100 dark:bg-green-900/50'
                              : 'border-gray-300 dark:border-gray-600 hover:border-green-400'
                              }`}
                            onClick={() => setSplitPayment2Method('cash')}
                          >
                            <Banknote className="w-5 h-5 mx-auto mb-1 text-green-600 dark:text-green-400" />
                            <span className="text-xs font-semibold">Cash</span>
                          </button>
                          <button
                            className={`p-3 rounded-lg border-2 transition-all ${splitPayment2Method === 'card'
                              ? 'border-green-500 bg-green-100 dark:bg-green-900/50'
                              : 'border-gray-300 dark:border-gray-600 hover:border-green-400'
                              }`}
                            onClick={() => setSplitPayment2Method('card')}
                          >
                            <CreditCard className="w-5 h-5 mx-auto mb-1 text-green-600 dark:text-green-400" />
                            <span className="text-xs font-semibold">Kartu</span>
                          </button>
                          <button
                            className={`p-3 rounded-lg border-2 transition-all ${splitPayment2Method === 'qris'
                              ? 'border-green-500 bg-green-100 dark:bg-green-900/50'
                              : 'border-gray-300 dark:border-gray-600 hover:border-green-400'
                              }`}
                            onClick={() => setSplitPayment2Method('qris')}
                          >
                            <QrCode className="w-5 h-5 mx-auto mb-1 text-green-600 dark:text-green-400" />
                            <span className="text-xs font-semibold">QRIS</span>
                          </button>
                        </div>

                        <Input
                          type="number"
                          placeholder="Jumlah pembayaran kedua"
                          value={splitPayment2Amount}
                          onChange={(e) => setSplitPayment2Amount(e.target.value)}
                          className="input-coffee"
                        />

                        {/* Auto-calculate remaining */}
                        {splitPayment1Amount && (
                          <button
                            onClick={() => {
                              const remaining = settlingOrder.total - parseFloat(splitPayment1Amount || '0');
                              if (remaining > 0) {
                                setSplitPayment2Amount(String(remaining));
                              }
                            }}
                            className="mt-2 w-full px-3 py-2 text-xs font-semibold rounded-lg border-2 border-green-300 dark:border-green-700 hover:bg-green-100 dark:hover:bg-green-900/50 transition-all"
                          >
                            Isi Sisa ({formatCurrency(Math.max(0, settlingOrder.total - parseFloat(splitPayment1Amount || '0')))})
                          </button>
                        )}
                      </div>

                      {/* Split Bill Summary with Visual Progress */}
                      {(() => {
                        const amount1 = parseFloat(splitPayment1Amount || '0');
                        const amount2 = parseFloat(splitPayment2Amount || '0');
                        const total = amount1 + amount2;
                        const difference = total - settlingOrder.total;
                        const percentage1 = total > 0 ? (amount1 / total) * 100 : 0;
                        const percentage2 = total > 0 ? (amount2 / total) * 100 : 0;

                        return (
                          <div className="space-y-4">
                            {/* Visual Progress Bar */}
                            {(amount1 > 0 || amount2 > 0) && (
                              <div className="space-y-2">
                                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide text-center">
                                  Proporsi Pembayaran
                                </p>
                                <div className="h-12 flex rounded-xl overflow-hidden border-2 border-border shadow-inner">
                                  {amount1 > 0 && (
                                    <div
                                      className="bg-gradient-to-r from-blue-400 to-blue-500 dark:from-blue-600 dark:to-blue-700 flex items-center justify-center transition-all duration-300"
                                      style={{ width: `${percentage1}%` }}
                                    >
                                      {percentage1 > 15 && (
                                        <span className="text-xs font-bold text-white">
                                          {percentage1.toFixed(0)}%
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  {amount2 > 0 && (
                                    <div
                                      className="bg-gradient-to-r from-green-400 to-green-500 dark:from-green-600 dark:to-green-700 flex items-center justify-center transition-all duration-300"
                                      style={{ width: `${percentage2}%` }}
                                    >
                                      {percentage2 > 15 && (
                                        <span className="text-xs font-bold text-white">
                                          {percentage2.toFixed(0)}%
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                                <div className="flex justify-between text-xs">
                                  <span className="flex items-center gap-1">
                                    <span className="w-3 h-3 rounded-full bg-blue-500"></span>
                                    {splitPayment1Method.toUpperCase()}
                                  </span>
                                  <span className="flex items-center gap-1">
                                    <span className="w-3 h-3 rounded-full bg-green-500"></span>
                                    {splitPayment2Method.toUpperCase()}
                                  </span>
                                </div>
                              </div>
                            )}

                            {/* Detailed Breakdown */}
                            <div className="p-4 bg-gradient-to-br from-muted/50 to-muted/30 rounded-xl border-2 border-border shadow-sm">
                              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3 text-center">
                                Ringkasan Pembayaran
                              </p>
                              <div className="space-y-2.5 text-sm">
                                <div className="flex justify-between items-center p-2 bg-blue-50 dark:bg-blue-950/30 rounded-lg">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-blue-500"></div>
                                    <span className="font-medium">Pembayaran 1</span>
                                    <span className="text-xs px-2 py-0.5 bg-blue-100 dark:bg-blue-900/50 rounded-full font-semibold">
                                      {splitPayment1Method.toUpperCase()}
                                    </span>
                                  </div>
                                  <span className="font-bold text-blue-700 dark:text-blue-400">
                                    {formatCurrency(amount1)}
                                  </span>
                                </div>

                                <div className="flex justify-between items-center p-2 bg-green-50 dark:bg-green-950/30 rounded-lg">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-green-500"></div>
                                    <span className="font-medium">Pembayaran 2</span>
                                    <span className="text-xs px-2 py-0.5 bg-green-100 dark:bg-green-900/50 rounded-full font-semibold">
                                      {splitPayment2Method.toUpperCase()}
                                    </span>
                                  </div>
                                  <span className="font-bold text-green-700 dark:text-green-400">
                                    {formatCurrency(amount2)}
                                  </span>
                                </div>

                                <div className="border-t-2 border-dashed border-border pt-2.5 mt-2">
                                  <div className="flex justify-between items-center font-bold text-base">
                                    <span>Total Dibayar:</span>
                                    <span className={difference >= 0 ? 'text-success text-lg' : 'text-destructive text-lg'}>
                                      {formatCurrency(total)}
                                    </span>
                                  </div>
                                </div>

                                {difference !== 0 && (
                                  <div className={`flex justify-between items-center p-2.5 rounded-lg ${difference > 0
                                    ? 'bg-success/10 border border-success/30'
                                    : 'bg-destructive/10 border border-destructive/30'
                                    }`}>
                                    <span className="font-semibold text-sm">
                                      {difference > 0 ? '💰 Kembalian:' : '⚠️ Kurang Bayar:'}
                                    </span>
                                    <span className={`font-black text-lg ${difference > 0 ? 'text-success' : 'text-destructive'
                                      }`}>
                                      {formatCurrency(Math.abs(difference))}
                                    </span>
                                  </div>
                                )}

                                {/* Target Bill Comparison */}
                                <div className="mt-3 p-2 bg-primary/5 rounded-lg border border-primary/20">
                                  <div className="flex justify-between items-center text-xs">
                                    <span className="text-muted-foreground">Target Tagihan:</span>
                                    <span className="font-bold text-primary">{formatCurrency(settlingOrder.total)}</span>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Split Bill Confirm Button */}
                      <button
                        className="btn-primary w-full py-4 text-lg font-bold flex items-center justify-center gap-2 shadow-lg"
                        onClick={async () => {
                          try {
                            const amount1 = parseFloat(splitPayment1Amount || '0');
                            const amount2 = parseFloat(splitPayment2Amount || '0');
                            const total = amount1 + amount2;

                            if (total < settlingOrder.total) {
                              toast.error('Total pembayaran kurang dari tagihan');
                              return;
                            }

                            if (amount1 <= 0 || amount2 <= 0) {
                              toast.error('Kedua pembayaran harus diisi');
                              return;
                            }

                            // Send split payment to backend
                            const payload = {
                              payment_status: 'paid',
                              status: 'completed',
                              payment_method: splitPayment1Method,
                              paid_amount: amount1,
                              second_payment_method: splitPayment2Method,
                              second_paid_amount: amount2,
                              send_points_wa: sendPointsWa
                            };

                            await api.put(`/orders/${settlingOrder.id}`, payload);

                            setSettlingOrder(null);
                            fetchPendingOrders();

                            // Reset split bill states
                            setIsSplitBill(false);
                            setSplitPayment1Amount('');
                            setSplitPayment2Amount('');

                            toast.success(`Pembayaran berhasil! Split: ${formatCurrency(amount1)} (${splitPayment1Method.toUpperCase()}) + ${formatCurrency(amount2)} (${splitPayment2Method.toUpperCase()})`);
                          } catch (error) {
                            toast.error('Gagal memproses pembayaran');
                          }
                        }}
                        disabled={(() => {
                          const amount1 = parseFloat(splitPayment1Amount || '0');
                          const amount2 = parseFloat(splitPayment2Amount || '0');
                          return (amount1 + amount2) < settlingOrder.total || amount1 <= 0 || amount2 <= 0;
                        })()}
                      >
                        <Check className="w-6 h-6" />
                        Konfirmasi Split Bill
                      </button>
                    </>
                  )}
                </div>
              )}
            </DialogContent>
          </Dialog>

          <div className="mb-6">
            <div className="flex flex-wrap justify-between items-start gap-3 mb-4">
              <div>
                <div className="flex items-center gap-3 mb-2">
                  <h1 className="text-2xl font-display font-bold">{pos.title}</h1>
                  {!isFnb && (
                    <span className="px-2.5 py-0.5 rounded-full bg-primary/10 text-primary text-xs font-medium" title={pos.subtitle}>{typeLabel}</span>
                  )}
                  {editingOrderId && (
                    <span className="px-3 py-1 bg-warning/20 text-warning text-xs font-bold rounded-full border border-warning/50">
                      MODE EDIT
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Clock className="w-4 h-4" />
                  <span className="font-medium">
                    {currentTime.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                  </span>
                  <span className="mx-1">•</span>
                  <span className="font-mono font-semibold text-primary">
                    {currentTime.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {shiftStatus?.shift && <ShiftChip status={shiftStatus} onClick={() => setShiftPanel('ringkasan')} />}
                <button
                  className={`relative p-2 rounded-full transition-colors ${manualMode ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300' : 'hover:bg-secondary text-muted-foreground'}`}
                  onClick={() => {
                    setManualDraft(manualMode ?? { occurredAt: nowLocal(), reference: '', reason: 'Sistem down' });
                    setShowManualDialog(true);
                  }}
                  title="Input bon manual (pesanan dicatat di kertas saat sistem down)"
                  aria-label="Input bon manual"
                >
                  <NotebookPen className="w-5 h-5" />
                </button>
                {pos.kitchenReceipt && (
                  <button
                    className={`relative p-2 rounded-full transition-colors hover:bg-secondary ${kitchenPrinterConfig.enabled ? 'text-primary' : 'text-muted-foreground'}`}
                    onClick={() => setShowKitchenPrinterSettings(true)}
                    title="Printer dapur (QZ Tray)"
                    aria-label="Pengaturan printer dapur"
                  >
                    <Printer className="w-5 h-5" />
                  </button>
                )}
                <button
                  className="relative p-2 rounded-full hover:bg-secondary transition-colors"
                  onClick={() => setShowPendingList(true)}
                  title="Pesanan Pending"
                >
                  <Clock className={`w-5 h-5 ${pendingOrders.length > 0 ? 'text-warning' : 'text-muted-foreground'}`} />
                  {pendingOrders.length > 0 && (
                    <span className="absolute top-0 right-0 w-3 h-3 bg-destructive text-[8px] text-white flex items-center justify-center rounded-full font-bold">
                      {pendingOrders.length}
                    </span>
                  )}
                </button>
              </div>
              {isAdmin() && (
                <div className="w-full sm:w-[200px]">
                  <Select
                    value={selectedStoreId}
                    onValueChange={(val) => setSelectedStoreId(val)}
                  >
                    <SelectTrigger className="bg-background">
                      <SelectValue placeholder="Pilih Toko" />
                    </SelectTrigger>
                    <SelectContent>
                      {stores.map(store => (
                        <SelectItem key={store.id} value={store.id.toString()}>
                          {store.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {isAdmin() && !selectedStoreId ? (
              <div className="flex flex-col items-center justify-center py-20 bg-secondary/20 rounded-xl border border-dashed border-border">
                <StoreIcon className="w-12 h-12 text-muted-foreground mb-3 opacity-50" />
                <p className="text-lg font-medium text-muted-foreground">Silakan Pilih Toko Terlebih Dahulu</p>
                <p className="text-sm text-muted-foreground">Pilih toko di pojok kanan atas untuk memulai transaksi</p>
              </div>
            ) : (
              <>
                {/* Search */}
                <div className="relative mb-4">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                  <Input
                    className="input-coffee pl-12"
                    ref={searchInputRef}
                    autoFocus={pos.scannerFocus}
                    placeholder={pos.searchPlaceholder}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      // Scanner barcode mengetik kode lalu Enter: langsung masuk keranjang
                      if (e.key !== 'Enter') return;
                      const code = searchQuery.trim();
                      if (!code) return;
                      const match = menuItems.find(m => (m.barcode && m.barcode === code) || (m.sku && m.sku.toLowerCase() === code.toLowerCase()))
                        ?? (filteredItems.length === 1 ? filteredItems[0] : undefined);
                      if (match) {
                        e.preventDefault();
                        const expDays = pos.showExpiry ? daysToExpiry(match.expired_at) : null;
                        if (match.status === 'kosong') {
                          toast.error(`${match.name} stok habis`);
                        } else if (expDays !== null && expDays < 0) {
                          toast.error(`${match.name} sudah kedaluwarsa — tidak bisa dijual`);
                        } else {
                          addToCart(match);
                        }
                        setSearchQuery('');
                        requestAnimationFrame(() => searchInputRef.current?.focus());
                      }
                    }}
                  />
                </div>

                {/* Sort Button */}
                <div className="flex items-center gap-2 mb-4">
                  <button
                    className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${sortOrder
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary hover:bg-secondary/80'
                      }`}
                    onClick={() => {
                      if (!sortOrder) {
                        setSortOrder('asc');
                      } else if (sortOrder === 'asc') {
                        setSortOrder('desc');
                      } else {
                        setSortOrder(null);
                      }
                    }}
                  >
                    {!sortOrder && (
                      <>
                        <ArrowUpDown className="w-4 h-4" />
                        <span>Urutkan Nama</span>
                      </>
                    )}
                    {sortOrder === 'asc' && (
                      <>
                        <ArrowUpAZ className="w-4 h-4" />
                        <span>A-Z</span>
                      </>
                    )}
                    {sortOrder === 'desc' && (
                      <>
                        <ArrowDownAZ className="w-4 h-4" />
                        <span>Z-A</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Categories */}
                <div className="flex gap-2 flex-wrap mb-6">
                  <button
                    className={`px-4 py-2 rounded-full text-sm font-medium transition-all ${!selectedCategory
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary hover:bg-secondary/80'
                      }`}
                    onClick={() => setSelectedCategory(null)}
                  >
                    Semua
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      className={`pl-1.5 pr-4 py-1.5 rounded-full text-sm font-medium transition-all flex items-center gap-2 ${selectedCategory === cat
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-secondary hover:bg-secondary/80'
                        }`}
                      onClick={() => setSelectedCategory(cat)}
                      aria-pressed={selectedCategory === cat}
                    >
                      {categoryInfo(cat)?.image ? (
                        <img src={storageUrl(categoryInfo(cat)!.image!)} alt="" className="w-7 h-7 rounded-full object-cover bg-background" loading="lazy" />
                      ) : (
                        <span className="w-7 h-7 rounded-full bg-background/60 flex items-center justify-center [&>svg]:w-4 [&>svg]:h-4">{getCategoryIcon(cat)}</span>
                      )}
                      {cat}
                      <span className="text-xs opacity-70 tabular-nums">{categoryCount(cat)}</span>
                    </button>
                  ))}
                </div>

                {/* Menu Grid */}
                <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3 md:gap-4">
                  {loading ? (
                    <div className="col-span-full text-center py-12">Memuat {pos.itemNoun}...</div>
                  ) : filteredItems.length === 0 ? (
                    <div className="col-span-full text-center py-12 text-muted-foreground">Tidak ada {pos.itemNoun} ditemukan</div>
                  ) : (
                    showGrouped ? (
                      groupByCategory(filteredItems, menuCategories).map((group) => (
                        <Fragment key={group.name}>
                          <div className="col-span-full flex items-center gap-3 pt-2 first:pt-0">
                            {group.category?.image ? (
                              <img src={storageUrl(group.category.image)} alt="" className="w-9 h-9 rounded-lg object-cover bg-secondary" loading="lazy" />
                            ) : (
                              <span className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center">{getCategoryIcon(group.name)}</span>
                            )}
                            <h2 className="font-display font-semibold text-lg">{group.name}</h2>
                            <span className="text-xs text-muted-foreground">{group.items.length} {pos.itemNoun}</span>
                            <span className="flex-1 border-t border-border" aria-hidden />
                          </div>
                          {group.items.map(renderMenuCard)}
                        </Fragment>
                      ))
                    ) : (
                      filteredItems.map(renderMenuCard)
                    )
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right - Cart */}
        <div className={`bg-card border-t md:border-t-0 md:border-l border-border flex flex-col shadow-lg md:shadow-none transition-all duration-300 md:static md:w-80 lg:w-[21rem] md:shrink-0 md:h-full md:z-auto md:inset-auto ${cartOpen ? 'fixed inset-0 z-50 w-full h-[100dvh]' : 'relative w-full h-auto'}`}>
          {/* Mobile: bar ringkas — total & Bayar tersembunyi, ketuk untuk membuka */}
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className={`md:hidden w-full items-center justify-between px-4 py-3 ${cartOpen ? 'hidden' : 'flex'}`}
          >
            <span className="flex items-center gap-2">
              <span className="relative">
                <ShoppingBag className="w-6 h-6 text-primary" />
                {cart.length > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 bg-primary text-primary-foreground text-[10px] font-bold min-w-4 h-4 px-1 flex items-center justify-center rounded-full">
                    {cart.length}
                  </span>
                )}
              </span>
              <span className="font-semibold">Keranjang</span>
              <span className="text-sm text-muted-foreground">{cart.length} item</span>
            </span>
            <span className="flex items-center gap-1 text-primary font-medium text-sm">
              {cart.length > 0 ? 'Lihat & Bayar' : 'Buka'}
              <ChevronUp className="w-5 h-5" />
            </span>
          </button>

          {/* Isi keranjang — selalu tampil di desktop, dapat dibuka/tutup di mobile */}
          <div className={`flex-1 min-h-0 flex-col ${cartOpen ? 'flex' : 'hidden'} md:flex`}>
          <div className="p-4 md:p-6 border-b border-border flex justify-between items-center bg-card">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                className="md:hidden p-1 -ml-1 rounded hover:bg-secondary text-muted-foreground"
                aria-label="Tutup keranjang"
              >
                <ChevronDown className="w-5 h-5" />
              </button>
              <div>
                <h2 className="font-display font-semibold text-lg">Keranjang</h2>
                <p className="text-sm text-muted-foreground">{cart.length} item</p>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex bg-muted/50 p-1 rounded-lg border border-border shadow-inner">
                {dineInAvailable && <button
                  className={`px-3 flex items-center gap-1.5 py-1.5 text-xs font-bold rounded-md transition-all ${
                    orderType === 'dine_in' 
                      ? 'bg-white dark:bg-gray-800 text-primary shadow-sm border border-border/50' 
                      : 'text-muted-foreground hover:bg-secondary'
                  }`}
                  onClick={() => { setOrderType('dine_in'); setDeliveryInfo(null); }}
                >
                  <Coffee className="w-3.5 h-3.5" />
                  Dine In
                </button>}
                <button
                  className={`px-3 flex items-center gap-1.5 py-1.5 text-xs font-bold rounded-md transition-all ${
                    orderType === 'takeaway' 
                      ? 'bg-white dark:bg-gray-800 text-primary shadow-sm border border-border/50' 
                      : 'text-muted-foreground hover:bg-secondary'
                  }`}
                  onClick={() => { setOrderType('takeaway'); setDeliveryInfo(null); }}
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  {dineInAvailable ? 'Takeaway' : 'Langsung'}
                </button>
                {deliveryAvailable && <button
                  className={`px-3 flex items-center gap-1.5 py-1.5 text-xs font-bold rounded-md transition-all ${
                    orderType === 'delivery' 
                      ? 'bg-white dark:bg-gray-800 text-blue-500 shadow-sm border border-border/50' 
                      : 'text-muted-foreground hover:bg-secondary'
                  }`}
                  onClick={() => setOrderType('delivery')}
                >
                  <Truck className="w-3.5 h-3.5" />
                  Delivery
                </button>}
              </div>

              {orderType === 'dine_in' && (
                <div className="flex items-center justify-end gap-2 pr-1">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground flex items-center gap-1">
                    {useTableSystem ? <Utensils className="w-3 h-3 text-primary" /> : <Clock className="w-3 h-3" />}
                    {useTableSystem ? 'Meja' : 'Antrian'}
                  </span>
                  <button
                    onClick={() => setUseTableSystem(!useTableSystem)}
                    className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${useTableSystem ? 'bg-primary' : 'bg-muted border border-border'}`}
                  >
                    <span className={`inline-block h-2.5 w-2.5 transform rounded-full bg-white transition-transform ${useTableSystem ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Meja menunggu dikembalikan — pesanan sudah lunas, nomor meja fisik masih dipegang
              pelanggan. Kasir menekan "Selesai" begitu nomor mejanya dikembalikan. */}
          {tablesAwaitingReturn.length > 0 && (
            <div className="px-2 md:px-4 py-2 border-b border-border bg-amber-50 dark:bg-amber-950/30">
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-[11px] uppercase font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1">
                  <Utensils className="w-3 h-3" />
                  Meja Terisi ({tablesAwaitingReturn.length})
                </p>
                <span className="text-[10px] text-amber-600/80 dark:text-amber-500/80">Klik Selesai saat nomor dikembalikan</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {tablesAwaitingReturn.map((table: any) => (
                  <button
                    key={table.id}
                    onClick={() => handleReleaseTable(table)}
                    title={`Kosongkan Meja ${table.table_number}`}
                    className="group flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-lg bg-white dark:bg-gray-900 border border-amber-300 dark:border-amber-700 hover:border-green-500 transition-colors"
                  >
                    <span className="text-xs font-bold text-amber-800 dark:text-amber-300">
                      Meja {table.table_number}
                    </span>
                    {table.current_order?.customer_name && (
                      <span className="text-[10px] text-muted-foreground max-w-[70px] truncate">
                        {table.current_order.customer_name}
                      </span>
                    )}
                    <span className="flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-green-600 text-white group-hover:bg-green-700">
                      <Check className="w-3 h-3" />
                      Selesai
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Customer Name & Member */}
          <div className="p-2 md:p-4 border-b border-border bg-card/50 space-y-1.5 md:space-y-2">
            {!isAdmin() && (
              <MemberSearch
                selectedMember={selectedMember}
                selectedReward={selectedReward}
                onMemberSelect={(m) => {
                  setSelectedMember(m);
                  if (m) setCustomerName(m.name);
                  else setCustomerName('');
                }}
                onRewardSelect={handleRewardSelect}
              />
            )}
            {/* Promo manual (mis. Beli 2 Gratis 1 setelah kasir cek postingan IG) */}
            {promo.manualPromos.length > 0 && !editingOrderId && !addToOrderId && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  className="flex items-center gap-1.5 text-xs font-medium px-2.5 py-1.5 rounded-lg border border-dashed border-primary/50 text-primary hover:bg-primary/5"
                  onClick={() => setShowPromoPicker(true)}
                >
                  <BadgePercent className="w-3.5 h-3.5" />
                  Promo{selectedPromos.length === 0 ? ` (${promo.manualPromos.length} tersedia)` : ''}
                </button>
                {selectedPromos.map(sp => {
                  const p = promo.activePromos.find(a => a.id === sp.id);
                  return (
                    <span key={sp.id} className="flex items-center gap-1 text-xs font-medium pl-2 pr-1 py-1 rounded-lg bg-green-600 text-white">
                      {p?.name ?? 'Promo'}
                      <button
                        type="button"
                        className="p-0.5 rounded hover:bg-white/20"
                        onClick={() => setSelectedPromos(prev => prev.filter(x => x.id !== sp.id))}
                        aria-label="Batalkan promo"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
            {!selectedMember && (
              <Input
                className="input-coffee bg-background py-2 md:py-3 text-sm"
                placeholder={pos.customerPlaceholder}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                disabled={isAdmin() && !selectedStoreId}
              />
            )}
            {pos.fromQueue && !isAdmin() && (
              <QueueTicketPicker
                selectedId={queueTicketId}
                selectedCode={queueTicketCode}
                customerNoun={pos.customerNoun}
                onSelect={(t) => {
                  setQueueTicketId(t?.id ?? null);
                  setQueueTicketCode(t?.code ?? null);
                  if (t?.customer_name && !selectedMember) setCustomerName(t.customer_name);
                }}
              />
            )}
            {pos.prescription && (
              <div className="rounded-lg border border-border p-2 space-y-2">
                <label className="flex items-center justify-between gap-2 text-sm">
                  <span className="font-medium">Penebusan resep dokter</span>
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={usePrescription} onChange={(e) => setUsePrescription(e.target.checked)} />
                </label>
                {usePrescription && (
                  <div className="grid grid-cols-2 gap-2">
                    <Input className="h-9 text-sm" placeholder="No. resep" value={prescriptionNo} onChange={(e) => setPrescriptionNo(e.target.value)} aria-label="Nomor resep" />
                    <Input className="h-9 text-sm" placeholder="Nama dokter" value={doctorName} onChange={(e) => setDoctorName(e.target.value)} aria-label="Nama dokter" />
                  </div>
                )}
              </div>
            )}
            {/* Pilih Meja - hanya untuk Dine In dengan Sistem Meja aktif */}
            {orderType === 'dine_in' && useTableSystem && (
              <Select
                value={selectedTableId ? String(selectedTableId) : ''}
                onValueChange={(v) => setSelectedTableId(v ? Number(v) : null)}
              >
                <SelectTrigger className="bg-background text-sm">
                  <SelectValue placeholder="Pilih Meja (opsional)" />
                </SelectTrigger>
                <SelectContent>
                  {availableTables.map((table) => (
                    <SelectItem key={table.id} value={String(table.id)}>
                      <span className="flex items-center gap-2">
                        <span className={`inline-block w-2 h-2 rounded-full ${table.status === 'occupied' ? 'bg-red-500' : 'bg-green-500'}`} />
                        Meja {table.table_number}
                        <span className={`text-[10px] font-semibold ${table.status === 'occupied' ? 'text-red-500' : 'text-green-600'}`}>
                          {table.status === 'occupied' ? 'Terisi' : 'Kosong'}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                  {availableTables.length === 0 && (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">Belum ada meja</div>
                  )}
                </SelectContent>
              </Select>
            )}
            {/* Parkir: tanya pelanggan sekalian saat input menu (1 meja bisa beberapa kendaraan) */}
            {canPark && orderType !== 'delivery' && !editingOrderId && !addToOrderId && (
              <ParkingPicker value={parkingVehicles} onChange={setParkingVehicles} fees={parkingFees} />
            )}
            {/* Delivery Location Picker */}
            {orderType === 'delivery' && (
              <DeliveryLocationPicker
                onConfirm={setDeliveryInfo}
                onClear={() => setDeliveryInfo(null)}
                currentInfo={deliveryInfo}
              />
            )}
          </div>

          {/* Cart Items — basis 45% tinggi panel, jadi tetap terlihat berapa pun
              panjang ringkasan di bawahnya. */}
          <div className="flex-1 basis-[52%] min-h-0 overflow-y-auto p-3 md:p-4 space-y-2.5">
            {cart.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                {storeInfo.image ? (
                  <img
                    src={storageUrl(storeInfo.image)}
                    alt="Logo Toko"
                    className="w-20 h-20 mx-auto mb-3 opacity-80 object-contain"
                  />
                ) : (
                  <Coffee className="w-12 h-12 mx-auto mb-3 opacity-50" />
                )}
                <p>Keranjang kosong</p>
                <p className="text-sm">Pilih menu untuk ditambahkan</p>
              </div>
            ) : (
              cart.map((item, cartIndex) => {
                const cartKey = getCartItemKey(item);
                const promoSplits = promo.splitsFor(cartIndex, item.menuItem.id, item.quantity);
                const hasPromo = !!promoSplits?.some(sp => sp.promo_id !== null);

                return (
                  <div key={cartKey} className={`rounded-lg p-4 ${item.is_bonus ? 'bg-green-50 border border-green-300' : 'bg-secondary/50'}`}>
                    <div className="flex justify-between items-start mb-2">
                      <div className="flex-1">
                        <h4 className="font-medium text-sm flex items-center gap-1.5 flex-wrap">
                          {item.menuItem.name}
                          {item.menuItem.kitchen_category && (
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${kitchenColorClasses(item.menuItem.kitchen_category.color).badge}`}>
                              {item.menuItem.kitchen_category.name}
                            </span>
                          )}
                          {item.is_bonus && (
                            <span className="px-1.5 py-0.5 rounded bg-green-600 text-white text-[10px] font-bold uppercase">🎁 Bonus</span>
                          )}
                          {pos.perItemTakeaway && item.is_takeaway && (
                            <span className="px-1.5 py-0.5 rounded bg-orange-500 text-white text-[10px] font-bold uppercase">Bungkus</span>
                          )}
                        </h4>
                        {item.is_bonus ? (
                          <div className="flex items-center gap-2">
                            <span className="text-xs line-through text-muted-foreground">{formatCurrency(item.menuItem.price)}</span>
                            <span className="text-sm text-green-700 font-semibold">GRATIS</span>
                            <span className="text-[10px] text-green-700 font-medium">(-{item.bonus_points || 0} poin)</span>
                          </div>
                        ) : item.menuItem.discount_percentage && item.menuItem.discount_percentage > 0 ? (
                          <div className="flex items-center gap-2">
                            <span className="text-xs line-through text-muted-foreground">{formatCurrency(item.menuItem.price)}</span>
                            <span className="text-sm text-destructive font-semibold">
                              {formatCurrency(getDiscountedPrice(item.menuItem))}
                            </span>
                            <span className="px-1.5 py-0.5 bg-destructive/10 text-destructive text-[10px] font-semibold rounded">-{item.menuItem.discount_percentage}%</span>
                          </div>
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            {formatCurrency(item.menuItem.price)}
                          </p>
                        )}
                        {/* Rincian promo baris ini, mis. "2× Rp15.000 Promo Pembukaan · 1× Rp20.000" */}
                        {hasPromo && promoSplits && (
                          <div className="mt-1 space-y-0.5">
                            {promoSplits.map((sp, i) => (
                              <p key={i} className={`text-[11px] flex items-center gap-1 flex-wrap ${sp.promo_id ? 'text-green-700 dark:text-green-400 font-medium' : 'text-muted-foreground'}`}>
                                {sp.promo_id && <BadgePercent className="w-3 h-3" />}
                                {sp.quantity}× {sp.price === 0 ? 'GRATIS' : formatCurrency(sp.price)}
                                {sp.promo_id && sp.original_price > sp.price && sp.price > 0 && (
                                  <span className="line-through text-muted-foreground font-normal">{formatCurrency(sp.original_price)}</span>
                                )}
                                <span className={sp.promo_id ? '' : 'italic'}>{sp.promo_name ?? 'harga normal'}</span>
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        className="p-1 hover:bg-destructive/10 rounded"
                        onClick={() => removeFromCart(cartKey)}
                      >
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </button>
                    </div>

                    {/* Options Row */}
                    <div className="flex items-center gap-2 mb-3">
                      {pos.perItemTakeaway && <button
                        onClick={() => toggleCartTakeaway(cartKey)}
                        className={`h-8 px-2.5 shrink-0 rounded-md flex items-center gap-1.5 text-xs font-semibold border transition-colors active:scale-95 ${item.is_takeaway
                          ? 'bg-orange-500 border-orange-500 text-white hover:bg-orange-600'
                          : 'bg-background hover:bg-secondary border-border text-muted-foreground'
                          }`}
                        title={item.is_takeaway ? 'Dibungkus — klik untuk makan di tempat' : 'Makan di tempat — klik untuk dibungkus'}
                        aria-pressed={!!item.is_takeaway}
                      >
                        {item.is_takeaway ? <ShoppingBag className="w-4 h-4" /> : <Utensils className="w-4 h-4" />}
                        {item.is_takeaway ? 'Bungkus' : 'Makan'}
                      </button>}

                      <div className="flex-1 relative">
                        <div className="absolute left-2 top-1/2 -translate-y-1/2">
                          <MessageSquare className="w-3 h-3 text-muted-foreground" />
                        </div>
                        <Input
                          className="h-8 text-xs pl-7 bg-background border-border"
                          placeholder="Catatan..."
                          value={item.note || ''}
                          onChange={(e) => updateCartNote(cartKey, e.target.value)}
                        />
                      </div>
                    </div>

                    {/* Variant Selection for Bakso / Others */}
                    {/* Variant Selection */}
                    {getItemVariants(item.menuItem).length > 0 && (
                      <div className="mb-2">
                        <Select
                          value={item.variant || ''}
                          onValueChange={(val) => updateCartVariant(cartKey, val)}
                        >
                          <SelectTrigger className="h-8 text-xs w-full bg-background border-border">
                            <div className="flex justify-between w-full pr-2">
                              <span>{item.variant || 'Pilih Variasi'}</span>
                              {item.variant_price && item.variant_price > 0 ? (
                                <span className="font-semibold text-primary">+{formatCurrency(item.variant_price)}</span>
                              ) : null}
                            </div>
                          </SelectTrigger>
                          <SelectContent>
                            {getItemVariants(item.menuItem).map((v) => {
                              // Legacy Iga logic
                              const isIga = item.menuItem.name.toLowerCase().includes('iga') && !item.menuItem.variants?.length;
                              const displayPrice = isIga ? 0 : v.price;

                              // Variasi yang dikaitkan ke bahan Tipe: anggap habis jika stok bahan tsb habis,
                              // walau status manual variasi masih 'ready'.
                              const linkedOutOfStock = v.status !== 'kosong' && isVariantOutOfStock(item.menuItem, v);
                              const isKosong = v.status === 'kosong' || linkedOutOfStock;

                              return (
                                <SelectItem key={v.name} value={v.name} className="text-xs" disabled={isKosong}>
                                  <span className={isKosong ? "line-through opacity-50" : ""}>
                                    {v.name}
                                    {displayPrice > 0 ? ` (+${formatCurrency(displayPrice)})` : ''}
                                    {linkedOutOfStock ? ' (habis)' : (v.status && v.status !== 'ready' && ` (${v.status})`)}
                                  </span>
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {/* Tipe Selection dari bahan (role=option) */}
                    {getTypeOptions(item.menuItem).length > 0 && (
                      <div className="mb-3">
                        <Select
                          value={item.selected_type_id ? String(item.selected_type_id) : ''}
                          onValueChange={(val) => updateCartType(cartKey, Number(val))}
                        >
                          <SelectTrigger className="h-8 text-xs w-full bg-background border-border">
                            <div className="flex justify-between w-full pr-2">
                              <span>Tipe: {item.selected_type_name || 'Pilih tipe'}</span>
                            </div>
                          </SelectTrigger>
                          <SelectContent>
                            {getTypeOptions(item.menuItem).map((opt) => {
                              // Opsi custom (tanpa inventory) selalu tersedia.
                              const outOfStock = !!opt.inventory_item &&
                                Number(opt.inventory_item.current_stock ?? 0) < Number(opt.amount);
                              const displayName = ingredientDisplayName(opt);
                              return (
                                <SelectItem
                                  key={opt.id}
                                  value={String(opt.id)}
                                  className="text-xs"
                                  disabled={outOfStock}
                                >
                                  <span className={outOfStock ? 'line-through opacity-50' : ''}>
                                    Tipe: {displayName}{outOfStock ? ' (habis)' : ''}
                                  </span>
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {/* Tipe Bakso Selection (legacy — hanya bila tak ada bahan Tipe terkonfigurasi) */}
                    {getTypeOptions(item.menuItem).length === 0 &&
                     item.menuItem.name.toLowerCase().includes('bakso') && item.menuItem.name.toLowerCase().includes('spesial') && (
                      <div className="mb-3">
                        <Select
                          value={item.bakso_type || 'Tenis'}
                          onValueChange={(val) => {
                            setCart(prevCart => prevCart.map(c => {
                              const key = getCartItemKey(c);
                              return key === cartKey ? { ...c, bakso_type: val } : c;
                            }));
                          }}
                        >
                          <SelectTrigger className="h-8 text-xs w-full bg-background border-border">
                            <div className="flex justify-between w-full pr-2">
                              <span>Tipe: {item.bakso_type || 'Tenis'}</span>
                            </div>
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Tenis" className="text-xs">Tipe: Tenis</SelectItem>
                            <SelectItem value="Urat" className="text-xs">Tipe: Urat</SelectItem>
                            <SelectItem value="Halus" className="text-xs">Tipe: Halus</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {/* Bahan opsional (checkbox, default tercentang) */}
                    {getOptionalIngredients(item.menuItem).length > 0 && (
                      <div className="mb-3 space-y-1.5">
                        {getOptionalIngredients(item.menuItem).map((ing) => {
                          const rowId = ing.id;
                          const checked = !(item.removed_ingredient_ids || []).includes(rowId);
                          const displayName = ingredientDisplayName(ing);
                          return (
                            <label
                              key={rowId}
                              className="flex items-center gap-2 text-xs cursor-pointer select-none"
                            >
                              <Checkbox
                                checked={checked}
                                onCheckedChange={(v) => toggleCartOptional(cartKey, rowId, Boolean(v))}
                              />
                              <span className={checked ? '' : 'line-through text-muted-foreground'}>
                                {displayName}{checked ? '' : ' (tanpa)'}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center justify-between">
                      {item.is_bonus ? (
                        <span className="text-xs font-semibold text-green-700 bg-green-100 border border-green-300 rounded-md px-2 py-1">
                          1x &bull; Tukar Poin
                        </span>
                      ) : (
                      <div className="flex items-center gap-2">
                        <button
                          className="w-8 h-8 rounded-lg bg-background border border-border flex items-center justify-center hover:bg-secondary"
                          onClick={() => updateCartQuantity(cartKey, item.quantity - 1)}
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          value={item.quantity}
                          onChange={(e) => {
                            const val = parseInt(e.target.value);
                            if (!isNaN(val) && val > 0) {
                              updateCartQuantity(cartKey, val);
                            } else if (e.target.value === '') {
                              // allow clearing temporarily; onBlur handles final state
                              updateCartQuantity(cartKey, 0);
                            }
                          }}
                          onBlur={(e) => {
                            const val = parseInt(e.target.value);
                            if (isNaN(val) || val <= 0) {
                              removeFromCart(cartKey);
                            }
                          }}
                          onFocus={(e) => e.target.select()}
                          className="w-12 h-8 text-center font-semibold border border-border rounded-md bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <button
                          className="w-8 h-8 rounded-lg bg-background border border-border flex items-center justify-center hover:bg-secondary"
                          onClick={() => updateCartQuantity(cartKey, item.quantity + 1)}
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                      )}
                      {(() => {
                        // Pajak dihitung sekali per NOTA (lihat ringkasan di bawah), bukan per menu.
                        const lineGross = (getDiscountedPrice(item.menuItem) + Number(item.variant_price || 0)) * item.quantity;
                        return (
                          <div className="text-right">
                            <span className={`font-semibold ${item.is_bonus ? 'text-green-700' : ''}`}>
                              {item.is_bonus ? 'GRATIS' : formatCurrency(lineGross)}
                            </span>
                            {/* HPP per baris: modal item ini (HPP satuan x jumlah) */}
                            {Number(item.menuItem.cogs) > 0 && (
                              <span className="block text-[10px] text-warning leading-tight">
                                HPP {formatCurrency(Number(item.menuItem.cogs) * item.quantity)}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                )
              })
            )}
          </div>

          {/* Cart Summary — rincian bisa digulung, tapi Total & tombol Bayar
              tetap menempel di bawah panel supaya tidak ikut terdorong turun. */}
          {cart.length > 0 && (
            <div className="border-t border-border bg-secondary/30 shrink-0 flex flex-col max-h-[48%]">
            <div className="p-3 md:p-4 pb-2 overflow-y-auto min-h-0">
              {/* Analisa modal: penjualan tanpa pajak, HPP, dan laba kotor. Pajak
                  tidak masuk hitungan karena bukan pendapatan toko. Dipadatkan
                  jadi dua baris supaya tidak memakan ruang daftar menu. */}
              <div className="mb-2 rounded-lg bg-background/50 border border-border px-2.5 py-1.5 text-[11px] leading-tight">
                <div className="flex justify-between font-semibold">
                  <span>Laba Kotor</span>
                  <span className="text-success">
                    {formatCurrency(cartProfit)}
                    {cartTotal > 0 && (
                      <span className="ml-1 font-normal text-muted-foreground">
                        ({((cartProfit / cartTotal) * 100).toFixed(1)}%)
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Jual {formatCurrency(cartTotal)} (tanpa pajak)</span>
                  <span className="text-warning">HPP {formatCurrency(cartCogs)}</span>
                </div>
              </div>
              {/* Petunjuk / peringatan promo dari server, mis. "Tambah 1 porsi lagi — gratis 1" */}
              {promo.preview?.messages?.map((m, i) => (
                <p key={i} className={`text-xs mb-1.5 rounded-md px-2 py-1 ${m.type === 'hint' ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/30 dark:text-blue-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300'}`}>
                  {m.text}
                </p>
              ))}
              {/* Pilih porsi mana yang digratiskan (beli X gratis Y, >1 menu promo) */}
              {promo.freeChoiceOptions.length > 0 && (
                <div className="mb-2">
                  <PromoFreeItemPicker
                    choices={promo.freeChoiceOptions}
                    value={freeChoices}
                    onChange={setFreeChoices}
                  />
                </div>
              )}
              {cartPromoDiscount > 0 && (
                <div className="mb-1 text-green-700 dark:text-green-400">
                  <div className="flex items-center justify-between">
                    <span className="text-xs flex items-center gap-1"><BadgePercent className="w-3.5 h-3.5" /> Hemat promo</span>
                    <span className="text-sm font-semibold">-{formatCurrency(cartPromoDiscount)}</span>
                  </div>
                  {/* Rincian per promo: kalau dua promo jalan bersamaan, kasir bisa
                      melihat angka mana datang dari promo yang mana. */}
                  {(promo.preview?.applied?.length ?? 0) > 1 && promo.preview!.applied.map(a => (
                    <div key={a.promo_id} className="flex items-center justify-between text-[11px] pl-5">
                      <span className="truncate text-muted-foreground">{a.name}</span>
                      <span className="shrink-0">-{formatCurrency(a.discount)}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-between mb-0.5">
                <span className="text-xs font-medium">Subtotal Item</span>
                <span className="text-sm font-semibold">
                  {formatCurrency(taxInclusive ? cartTotal : cartItemsTotal)}
                </span>
              </div>
              {orderType === 'delivery' && deliveryInfo && (
                <div className="flex items-center justify-between mb-0.5 text-blue-400">
                  <span className="text-xs flex items-center gap-1"><Truck className="w-3.5 h-3.5" /> Ongkir ({deliveryInfo.distance_km} km)</span>
                  <span className="text-sm font-semibold">{formatCurrency(deliveryInfo.delivery_fee)}</span>
                </div>
              )}
              {cartTax > 0 && (
                <>
                  <div className="flex items-center justify-between text-amber-600">
                    <span className="text-xs flex items-center gap-1"><Receipt className="w-3.5 h-3.5" /> {taxLabel}</span>
                    <span className="text-sm font-semibold">{formatCurrency(cartTax)}</span>
                  </div>
                  <p className="text-[10px] text-muted-foreground mb-0.5 leading-tight">
                    {taxInclusive ? 'Sudah termasuk harga menu' : 'Sekali dari total nota, di atas harga menu'}
                  </p>
                </>
              )}
              {cartParkingActive && (
                <div className="flex items-center justify-between mb-0.5">
                  <span className="text-xs flex items-center gap-1 min-w-0">
                    <SquareParking className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Parkir ({summarizeVehiclesText(parkingVehicles)})</span>
                  </span>
                  <span className="text-sm font-semibold shrink-0">{cartParkingFee ? formatCurrency(cartParkingFee) : 'Gratis'}</span>
                </div>
              )}
              {selectedMember && !editingOrderId && !addToOrderId && (
                <div className="mt-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 space-y-0.5">
                  <p>+<strong>{Math.floor(cartGrandTotal / 10000)}</strong> poin akan didapat dari transaksi ini</p>
                  {selectedReward && <p className="text-green-700">Redeem: -{selectedReward.points_required} poin untuk <strong>{selectedReward.name}</strong></p>}
                </div>
              )}
            </div>

            {/* Batang bayar: selalu terlihat, tidak ikut tergulung. */}
            <div className="shrink-0 border-t border-border bg-card px-3 md:px-4 py-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm shrink-0">Total</span>
                <span className="text-xl font-bold tabular-nums">{formatCurrency(cartGrandTotal)}</span>
              </div>
              {(editingOrderId || addToOrderId) && (
                <button
                  className="w-full py-1 text-xs text-muted-foreground hover:text-destructive transition-colors"
                  onClick={() => {
                    setEditingOrderId(null);
                    setAddToOrderId(null);
                    clearCart();
                    toast.info('Mode edit/tambah dibatalkan');
                  }}
                >
                  Batal {editingOrderId ? 'Edit' : 'Tambah'}
                </button>
              )}
              <button
                className="btn-accent w-full py-2.5 md:py-3 text-base font-semibold"
                onClick={() => {
                  if (editingOrderId) {
                    handleCheckout('paid');
                  } else if (addToOrderId) {
                    handleCheckout('paid');
                  } else {
                    setSendPointsWa(true);
                    setShowPayment(true);
                  }
                }}
              >
                {editingOrderId ? 'Update Pesanan' : addToOrderId ? 'Simpan Tambahan' : 'Bayar'}
              </button>
            </div>
            </div>
          )}
          </div>
        </div>

        {/* Payment Dialog */}
        <Dialog open={showPayment} onOpenChange={setShowPayment}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="font-display text-center">Pembayaran</DialogTitle>
            </DialogHeader>
            <div className="py-4">
              <p className="text-center text-3xl font-bold mb-1">{formatCurrency(cartGrandTotal)}</p>
              {cartTax > 0 && (
                <p className="text-center text-xs text-muted-foreground mb-5">
                  Subtotal {formatCurrency(cartTotal)} + {taxLabel} {formatCurrency(cartTax)}
                </p>
              )}
              {cartParkingActive && (
                <p className="text-center text-xs text-muted-foreground -mt-4 mb-5">
                  termasuk parkir {summarizeVehiclesText(parkingVehicles)} ({formatCurrency(cartParkingFee)})
                </p>
              )}
              {cartTax <= 0 && !cartParkingActive && <div className="mb-5" />}

              {(dineInAvailable || deliveryAvailable) && <p className="text-sm text-muted-foreground mb-3">Tipe Pesanan</p>}
              <div className={`grid gap-3 mb-6 ${[dineInAvailable, true, deliveryAvailable].filter(Boolean).length === 3 ? 'grid-cols-3' : 'grid-cols-2'} ${!dineInAvailable && !deliveryAvailable ? 'hidden' : ''}`}>
                {dineInAvailable && <button
                  className={`p-4 rounded-xl border-2 transition-all ${orderType === 'dine_in'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                    }`}
                  onClick={() => { setOrderType('dine_in'); setDeliveryInfo(null); }}
                >
                  <Coffee className="w-6 h-6 mx-auto mb-2 text-primary" />
                  <span className="text-sm font-medium">Dine In</span>
                </button>}
                <button
                  className={`p-4 rounded-xl border-2 transition-all ${orderType === 'takeaway'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                    }`}
                  onClick={() => { setOrderType('takeaway'); setDeliveryInfo(null); }}
                >
                  <ShoppingBag className="w-6 h-6 mx-auto mb-2 text-primary" />
                  <span className="text-sm font-medium">{dineInAvailable ? 'Takeaway' : 'Langsung'}</span>
                </button>
                {deliveryAvailable && <button
                  className={`p-4 rounded-xl border-2 transition-all ${orderType === 'delivery'
                    ? 'border-blue-500 bg-blue-500/10'
                    : 'border-border hover:border-blue-400/50'
                    }`}
                  onClick={() => setOrderType('delivery')}
                >
                  <Truck className="w-6 h-6 mx-auto mb-2 text-blue-500" />
                  <span className="text-sm font-medium">Delivery</span>
                </button>}
              </div>

              {/* Table System Toggle - Only show for Dine In */}
              {orderType === 'dine_in' && (
                <div className="mb-6">
                  <div className="flex items-center justify-between p-4 rounded-xl border-2 border-border bg-secondary/30">
                    <div className="flex items-center gap-3">
                      <div className={`p-2 rounded-lg ${useTableSystem ? 'bg-primary/10' : 'bg-muted'}`}>
                        {useTableSystem ? (
                          <Utensils className="w-5 h-5 text-primary" />
                        ) : (
                          <Clock className="w-5 h-5 text-muted-foreground" />
                        )}
                      </div>
                      <div>
                        <p className="text-sm font-semibold">
                          {useTableSystem ? 'Sistem Meja' : 'Antrian Biasa'}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {useTableSystem
                            ? 'Pilih nomor meja di bawah'
                            : 'Langsung ke antrian tanpa meja'}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setUseTableSystem(!useTableSystem)}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${useTableSystem ? 'bg-primary' : 'bg-muted'
                        }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${useTableSystem ? 'translate-x-6' : 'translate-x-1'
                          }`}
                      />
                    </button>
                  </div>
                </div>
              )}

              {/* Pilih Meja - hanya untuk Dine In dengan Sistem Meja aktif */}
              {orderType === 'dine_in' && useTableSystem && (
                <div className="mb-6">
                  <p className="text-sm text-muted-foreground mb-2">Nomor Meja</p>
                  <Select
                    value={selectedTableId ? String(selectedTableId) : ''}
                    onValueChange={(v) => setSelectedTableId(v ? Number(v) : null)}
                  >
                    <SelectTrigger className="bg-background">
                      <SelectValue placeholder="Pilih Meja (opsional)" />
                    </SelectTrigger>
                    <SelectContent>
                      {availableTables.map((table) => (
                        <SelectItem key={table.id} value={String(table.id)}>
                          <span className="flex items-center gap-2">
                            <span className={`inline-block w-2 h-2 rounded-full ${table.status === 'occupied' ? 'bg-red-500' : 'bg-green-500'}`} />
                            Meja {table.table_number}
                            <span className={`text-[10px] font-semibold ${table.status === 'occupied' ? 'text-red-500' : 'text-green-600'}`}>
                              {table.status === 'occupied' ? 'Terisi' : 'Kosong'}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                      {availableTables.length === 0 && (
                        <div className="px-2 py-1.5 text-xs text-muted-foreground">Belum ada meja</div>
                      )}
                    </SelectContent>
                  </Select>

                  {/* Highlight nomor meja terpilih supaya kasir tidak salah antar saat menyerahkan
                      nomor meja fisik ke pelanggan. */}
                  {selectedTableId ? (() => {
                    const tbl = availableTables.find((t: any) => t.id === selectedTableId);
                    if (!tbl) return null;
                    return (
                      <div className="mt-3 flex items-center gap-4 p-4 rounded-xl border-2 border-primary bg-primary/10">
                        <div className="flex flex-col items-center justify-center min-w-[72px] h-[72px] rounded-xl bg-primary text-primary-foreground shadow-lg">
                          <span className="text-[10px] font-bold uppercase tracking-wider opacity-90">Meja</span>
                          <span className="text-3xl font-black leading-none">{tbl.table_number}</span>
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-base font-bold text-primary flex items-center gap-1.5">
                            <Utensils className="w-4 h-4" />
                            Meja {tbl.table_number}
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Serahkan nomor meja {tbl.table_number} ke pelanggan
                          </p>
                          <span className={`inline-block mt-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full ${tbl.status === 'occupied' ? 'bg-red-500/15 text-red-600' : 'bg-green-500/15 text-green-600'}`}>
                            {tbl.status === 'occupied' ? 'Sedang terisi — nota baru terpisah' : 'Meja kosong'}
                          </span>
                        </div>
                      </div>
                    );
                  })() : (
                    <div className="mt-3 p-3 rounded-xl border-2 border-dashed border-border bg-muted/30 text-center">
                      <p className="text-xs text-muted-foreground">Belum ada meja dipilih — pesanan masuk antrian tanpa nomor meja</p>
                    </div>
                  )}
                </div>
              )}

              <p className="text-sm text-muted-foreground mb-3">Metode Pembayaran</p>
              <div className="grid grid-cols-3 gap-3 mb-6">
                <button
                  className={`p-4 rounded-xl border-2 transition-all ${paymentMethod === 'cash'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                    }`}
                  onClick={() => setPaymentMethod('cash')}
                >
                  <Banknote className="w-6 h-6 mx-auto mb-2 text-primary" />
                  <span className="text-sm font-medium">Cash</span>
                </button>
                <button
                  className={`p-4 rounded-xl border-2 transition-all ${paymentMethod === 'card'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                    }`}
                  onClick={() => setPaymentMethod('card')}
                >
                  <CreditCard className="w-6 h-6 mx-auto mb-2 text-primary" />
                  <span className="text-sm font-medium">Kartu</span>
                </button>
                <button
                  className={`p-4 rounded-xl border-2 transition-all ${paymentMethod === 'qris'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                    }`}
                  onClick={() => setPaymentMethod('qris')}
                >
                  <QrCode className="w-6 h-6 mx-auto mb-2 text-primary" />
                  <span className="text-sm font-medium">QRIS</span>
                </button>
              </div>

              {/* Paid Amount (for cash) */}
              {paymentMethod === 'cash' && (
                <div className="mb-6">
                  <p className="text-sm text-muted-foreground mb-2">Uang Dibayar</p>
                  <Input
                    type="number"
                    placeholder="Masukkan jumlah uang"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    className="input-coffee text-lg"
                  />
                  {paidAmount && parseFloat(paidAmount) >= cartGrandTotal && (
                    <div className="mt-3 p-3 bg-success/10 rounded-lg">
                      <div className="flex justify-between items-center">
                        <span className="text-sm font-medium">Kembalian:</span>
                        <span className="text-lg font-bold text-success">
                          {formatCurrency(parseFloat(paidAmount) - cartGrandTotal)}
                        </span>
                      </div>
                    </div>
                  )}
                  {paidAmount && parseFloat(paidAmount) < cartGrandTotal && (
                    <p className="text-sm text-destructive mt-2">Uang tidak cukup</p>
                  )}
                </div>
              )}

              {/* Opsi kirim info poin via WhatsApp (hanya jika transaksi atas nama member) */}
              {selectedMember && !editingOrderId && !addToOrderId && (
                <div className="flex items-center justify-between p-3 mb-6 rounded-xl border-2 border-green-200 bg-green-50/50">
                  <div className="flex items-center gap-2 min-w-0">
                    <MessageCircle className="w-5 h-5 text-green-600 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">Kirim Info Poin via WA</p>
                      <p className="text-xs text-muted-foreground truncate">
                        Poin & reward dikirim ke {selectedMember.name} setelah lunas
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setSendPointsWa(!sendPointsWa)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${sendPointsWa ? 'bg-green-600' : 'bg-muted'}`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${sendPointsWa ? 'translate-x-6' : 'translate-x-1'}`}
                    />
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <button
                  className="btn-outline py-4 text-lg font-semibold flex items-center justify-center gap-2"
                  onClick={() => handleCheckout('pending')}
                >
                  <Clock className="w-5 h-5" />
                  Bayar Nanti
                </button>
                <button
                  className="btn-primary py-4 text-lg font-semibold flex items-center justify-center gap-2"
                  onClick={() => handleCheckout('paid')}
                  disabled={paymentMethod === 'cash' && paidAmount && parseFloat(paidAmount) < cartGrandTotal}
                >
                  <Check className="w-5 h-5" />
                  {editingOrderId ? 'Simpan Perubahan' : 'Bayar Sekarang'}
                </button>
              </div>
              {!editingOrderId && !addToOrderId && !manualMode && (
                <button
                  className="mt-3 w-full btn-outline py-3 text-sm font-semibold flex items-center justify-center gap-2"
                  onClick={() => handleCheckout('pending', { splitPerPerson: true })}
                  title="Tiap orang membayar menunya sendiri (mis. 2 orang cash, 1 orang transfer)"
                >
                  <Users className="w-4 h-4" />
                  Bayar per Orang (per menu)
                </button>
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* Receipt Dialog */}
        <Dialog
          open={showReceipt}
          onOpenChange={(open) => {
            setShowReceipt(open);
            // Filter per bagian dapur selalu mulai dari "Semua" di nota berikutnya.
            if (!open) setKitchenPrintFilter('all');
          }}
        >
          <DialogContent className="sm:max-w-md">
            <div className="flex justify-center gap-2 mb-2 bg-secondary/50 p-1 rounded-lg">
              <button
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${receiptMode === 'customer' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:bg-background/50'}`}
                onClick={() => setReceiptMode('customer')}
              >
                Struk Pelanggan
              </button>
              {pos.kitchenReceipt && <button
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${receiptMode === 'kitchen' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:bg-background/50'}`}
                onClick={() => setReceiptMode('kitchen')}
              >
                Nota Dapur
              </button>}
            </div>

            {/* Pilih bagian dapur yang dicetak — mis. hanya Nasi Goreng atau hanya Bakso.
                Hanya berguna kalau nota ini memang berisi lebih dari satu bagian. */}
            {receiptMode === 'kitchen' && kitchenReceiptGroups.length > 1 && (
              <div className="mb-2">
                <p className="text-[11px] text-muted-foreground mb-1.5 flex items-center gap-1">
                  <ChefHat className="w-3 h-3" /> Cetak bagian:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => setKitchenPrintFilter('all')}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                      kitchenPrintFilter === 'all'
                        ? 'bg-foreground text-background border-foreground'
                        : 'bg-secondary text-secondary-foreground border-transparent hover:bg-secondary/70'
                    }`}
                  >
                    Semua ({kitchenReceiptItems.reduce((n: number, it: any) => n + Number(it.quantity || 0), 0)})
                  </button>
                  {kitchenReceiptGroups.map((group) => {
                    const cls = kitchenColorClasses(group.color);
                    const active = kitchenPrintFilter === group.key;
                    const qty = group.items.reduce((n: number, it: any) => n + Number(it.quantity || 0), 0);
                    return (
                      <button
                        key={group.key}
                        onClick={() => setKitchenPrintFilter(group.key)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all flex items-center gap-1.5 ${
                          active ? `${cls.header} border-transparent` : cls.badge
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white/80' : cls.dot}`} />
                        {group.name} ({qty})
                        {group.categoryNames.length > 0 && (
                          <span className="font-normal opacity-75">
                            · {group.categoryNames.join(', ')}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div id="receipt-preview" className="p-0">
              {receiptMode === 'kitchen' ? (
                // KITCHEN RECEIPT PREVIEW
                <div className="p-2 font-mono">
                  <div className="text-center mb-3 pb-2 border-b-2 border-dashed border-black">
                    <h2 className="text-xl font-bold">DAPUR</h2>
                    {kitchenFilterLabel && (
                      <div className="border-2 border-black inline-block px-2 py-0.5 mt-1">
                        <p className="text-base font-bold uppercase tracking-wide leading-tight">
                          {kitchenFilterLabel}
                        </p>
                        {kitchenFilterCategories.length > 0 && (
                          <p className="text-[9px] uppercase leading-tight">
                            {kitchenFilterCategories.join(' · ')}
                          </p>
                        )}
                      </div>
                    )}
                    {currentOrder && (
                      <>
                        <p className="text-lg font-bold">#{currentOrder.daily_number || currentOrder.id}</p>
                        <p className="uppercase text-sm font-bold mt-1">
                          {(currentOrder as any).order_type === 'dine_in' ? 'DINE IN' : 'TAKEAWAY'}
                        </p>
                        <p className="font-bold text-md mt-1 truncate">{currentOrder.customer_name || 'Pelanggan'}</p>
                        {(currentOrder as any).table_id && (() => {
                          const tbl = availableTables.find((t: any) => t.id === (currentOrder as any).table_id);
                          return tbl ? (
                            <p className="font-bold text-lg mt-0.5">MEJA {tbl.table_number}</p>
                          ) : null;
                        })()}
                        <div className="text-[10px] mt-1 text-left flex justify-between">
                          <span>{new Date(currentOrder.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                          <span>Kasir: {user?.name?.split(' ')[0]}</span>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="space-y-4">
                    {/* Dikelompokkan per kategori dapur supaya tiap bagian langsung
                        mengenali pesanannya. Header pakai garis tebal (bukan warna)
                        agar tetap jelas di printer termal hitam-putih. */}
                    {(() => {
                      // Ikuti pilihan "Cetak bagian" supaya preview = hasil cetak.
                      const kitchenGroups = groupByKitchenCategory(
                        kitchenItemsToPrint,
                        (it: any) => it.menu_item,
                      );
                      const renderKitchenItem = (item: any, idx: number) => {
                      // Parse note to extract variant and user note
                      const noteText = (item as any).note || '';
                      const variantMatch = noteText.match(/Kuah: ([^.]+)/);
                      const variant = variantMatch ? variantMatch[1].trim() : null;
                      const userNote = noteText.replace(/Kuah: [^.]+\.?\s*/, '').trim();

                      return (
                        <div key={idx} className="border-b border-dashed border-black/20 pb-2 last:border-0">
                          <div className="flex gap-3 items-start">
                            <span className="font-bold text-2xl w-8 text-center leading-none mt-1">{item.quantity}</span>
                            <div className="flex-1">
                              <p className="font-bold text-xl leading-tight">
                                {generateKitchenCode(item.menu_item.name)}
                              </p>
                              <p className="text-[10px] text-muted-foreground leading-none mb-1">{item.menu_item.name}</p>

                              <div className="flex flex-wrap gap-1 mt-1">
                                {variant && (
                                  <span className="font-bold text-sm border-2 border-black inline-block px-1.5 py-0.5 rounded-sm bg-yellow-100">
                                    {variant}
                                  </span>
                                )}
                                {(item as any).is_takeaway && (
                                  <span className="font-bold text-xs border-2 border-black inline-block px-1 rounded-sm">BUNGKUS</span>
                                )}
                                {userNote && (
                                  <span className="text-sm font-bold italic bg-black text-white px-1 rounded-sm">
                                    Note: {userNote}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      )
                      };

                      if (!shouldShowGroups(kitchenGroups)) {
                        return kitchenItemsToPrint.map(renderKitchenItem);
                      }

                      return kitchenGroups.map((group) => (
                        <div key={group.key}>
                          <div className="border-y-2 border-black bg-black text-white px-1.5 py-0.5 mb-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-sm uppercase tracking-wide">{group.name}</span>
                              <span className="ml-auto font-bold text-sm tabular-nums">
                                {group.items.reduce((n: number, it: any) => n + Number(it.quantity || 0), 0)} item
                              </span>
                            </div>
                            {/* Kategori yang masuk grup warna ini */}
                            {group.categoryNames.length > 0 && (
                              <p className="text-[9px] uppercase leading-tight opacity-90">
                                {group.categoryNames.join(' · ')}
                              </p>
                            )}
                          </div>
                          {/* Walau warnanya sama, tiap kategori tetap dipisah dengan
                              sub-judul supaya batas jenis masakan tetap jelas. */}
                          <div className="space-y-3 pl-0.5">
                            {groupByKitchenCategoryName(group.items, (it: any) => it.menu_item).map(sub => (
                              <div key={sub.key}>
                                {group.categoryNames.length > 1 && (
                                  <p className="text-[10px] font-bold uppercase tracking-wide border-b border-black/40 mb-1 pb-0.5">
                                    {sub.name}
                                    <span className="float-right tabular-nums">
                                      {sub.items.reduce((n: number, it: any) => n + Number(it.quantity || 0), 0)}
                                    </span>
                                  </p>
                                )}
                                <div className="space-y-3">
                                  {sub.items.map(renderKitchenItem)}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                </div>
              ) : (
                // CUSTOMER RECEIPT PREVIEW
                <>
                  {/* Header */}
                  <div className="text-center mb-2">
                    <div className="flex justify-center mb-1">
                      {storeInfo.image ? (
                        <img
                          src={storageUrl(storeInfo.image)}
                          alt="Store Logo"
                          className="w-12 h-12 object-cover rounded-full"
                        />
                      ) : (
                        <StoreIcon className="w-6 h-6" strokeWidth={1.5} />
                      )}
                    </div>
                    <h1 className="text-lg font-bold uppercase tracking-wider mb-0 leading-none">
                      {storeInfo.name}
                    </h1>
                    {storeInfo.address && (
                      <p className="text-[10px] text-muted-foreground px-1 leading-tight mt-1">
                        {storeInfo.address}
                      </p>
                    )}
                  </div>

                  {currentOrder && (
                    <>
                      {/* Info */}
                      <div className="text-[10px] mb-2 pb-1 border-b border-dashed border-black">
                        <div className="flex justify-between mb-0.5">
                          <span>#{(currentOrder as any).daily_number || currentOrder.id}</span>
                          <span>{new Date(currentOrder.created_at).toLocaleDateString('id-ID')} {new Date(currentOrder.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Kasir: {user?.name?.split(' ')[0]}</span>
                          {(pos.orderTypeOnReceipt && (isFnb || (currentOrder as any).order_type === 'delivery')) && <span className="capitalize">
                            {(currentOrder as any).order_type === 'dine_in' ? 'Dine In' : 
                             (currentOrder as any).order_type === 'delivery' ? '🚗 Delivery' : 'Takeaway'}
                          </span>}
                        </div>
                        {currentOrder.customer_name && (
                          <div className="mt-0.5 line-clamp-1">{pos.customerNoun === 'pasien' ? 'Pasien' : 'Plg'}: {currentOrder.customer_name}</div>
                        )}
                        {(currentOrder as any).customer_notes && (
                          <div className="mt-0.5">{(currentOrder as any).customer_notes}</div>
                        )}
                        {(currentOrder as any).table_id && (() => {
                          const tbl = availableTables.find((t: any) => t.id === (currentOrder as any).table_id);
                          return tbl ? (
                            <div className="mt-0.5 font-semibold">Meja: {tbl.table_number}</div>
                          ) : null;
                        })()}
                        <div className="mt-0.5 font-bold uppercase text-center border-t border-dashed border-black/50 pt-0.5 mt-1">
                          {currentOrder.status === 'cancelled' ? 'BATAL' : (currentOrder.payment_status === 'paid' ? 'LUNAS' : 'BELUM BAYAR')}
                        </div>
                      </div>

                      {/* Items */}
                      <div className="mb-2 pb-1 border-b border-dashed border-black space-y-1">
                        {currentOrder.items?.map((item: any, idx: number) => {
                          return (
                            <div key={idx} className="text-[10px] leading-tight">
                              <div className="font-bold flex items-center gap-1">
                                {item.menu_item.name}
                                {pos.perItemTakeaway && item.is_takeaway && <span className="text-[9px] uppercase font-normal border border-black px-0.5 rounded-sm">Bungkus</span>}
                              </div>
                              {item.note && <div className="italic text-[9px] mb-0.5">- {formatItemNote(item.note, item.menu_item.name)}</div>}
                              <ReceiptItemPromo item={item} />
                              {(() => {
                                // Tampilkan harga per item sudah termasuk pajak, supaya
                                // pelanggan tidak bingung kenapa TOTAL lebih besar dari
                                // jumlah harga yang tertera di sini.
                                const pct = Number((currentOrder as any).tax_percentage ?? 0);
                                const line = item.quantity * item.price;
                                const unitTaxed = pct > 0 ? item.price + Math.round(item.price * pct / 100) : item.price;
                                const lineTaxed = pct > 0 ? line + Math.round(line * pct / 100) : line;
                                // Porsi gratis promo (mis. beli 2 gratis 1): ditulis
                                // GRATIS, bukan Rp0, supaya pelanggan paham.
                                const isFreePromo = item.promo_name && Number(item.price) === 0;
                                return <div className="flex justify-between">
                                      <span>{item.quantity} x {isFreePromo ? 'GRATIS PROMO' : formatCurrency(unitTaxed)}</span>
                                      <span className="font-semibold">{isFreePromo ? 'GRATIS' : formatCurrency(lineTaxed)}</span>
                                    </div>;
                              })()}
                            </div>
                          );
                        })}
                      </div>

                      {/* Totals */}
                      <div className="mb-2 text-[10px] space-y-0.5">
                        {/* Ongkir untuk delivery */}
                        {<ReceiptParking order={currentOrder as any} />}
                        <ReceiptPromoSavings order={currentOrder as any} />
                        {(currentOrder as any).order_type === 'delivery' && (currentOrder as any).delivery_fee > 0 && (
                          <>
                            {(currentOrder as any).customer_address && (
                              <div className="text-[9px] italic mb-1">📍 {(currentOrder as any).customer_address}</div>
                            )}
                            {(currentOrder as any).delivery_distance_km && (
                              <div className="flex justify-between">
                                <span>Jarak</span>
                                <span>{(currentOrder as any).delivery_distance_km} km</span>
                              </div>
                            )}
                            <div className="flex justify-between">
                              <span>Ongkir</span>
                              <span>{formatCurrency((currentOrder as any).delivery_fee)}</span>
                            </div>
                            <div className="border-t border-dashed border-black/30 my-0.5" />
                          </>
                        )}
                        {Number((currentOrder as any).tax_amount) > 0 && (
                          <>
                            <div className="flex justify-between">
                              <span>Subtotal (harga menu)</span>
                              <span>{formatCurrency((currentOrder as any).subtotal ?? currentOrder.total)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span>{receiptTaxLabel(currentOrder)}</span>
                              <span>{formatCurrency((currentOrder as any).tax_amount)}</span>
                            </div>
                            {/* Tegaskan pajak adalah tambahan, bukan potongan dari harga menu */}
                            <p className="text-[9px] italic leading-tight">
                              * Harga per item di atas sudah termasuk pajak
                            </p>
                          </>
                        )}
                        <div className="flex justify-between font-bold text-xs">
                          <span>TOTAL</span>
                          <span>{formatCurrency(currentOrder.total)}</span>
                        </div>
                        {(currentOrder as any).payments?.length ? (
                          <ReceiptPayers order={currentOrder as any} />
                        ) : (currentOrder as any).second_payment_method ? (
                          <>
                            <div className="text-center font-bold mt-1 mb-0.5 pt-0.5 border-t border-dashed border-black/30">
                              SPLIT BILL
                            </div>
                            <div className="flex justify-between">
                              <span className="uppercase">{(currentOrder as any).payment_method}</span>
                              <span>{formatCurrency((currentOrder as any).paid_amount)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="uppercase">{(currentOrder as any).second_payment_method}</span>
                              <span>{formatCurrency((currentOrder as any).second_paid_amount)}</span>
                            </div>
                            {Number((currentOrder as any).change_amount) > 0 && (
                              <div className="flex justify-between font-semibold mt-0.5 border-t border-dashed border-black/30 pt-0.5">
                                <span>Kembalian</span>
                                <span>{formatCurrency((currentOrder as any).change_amount)}</span>
                              </div>
                            )}
                          </>
                        ) : (currentOrder as any).paid_amount ? (
                          <>
                            <div className="flex justify-between">
                              <span>Dibayar ({(currentOrder as any).payment_method?.toUpperCase()})</span>
                              <span>{formatCurrency((currentOrder as any).paid_amount)}</span>
                            </div>
                            {Number((currentOrder as any).change_amount) > 0 && (
                              <div className="flex justify-between font-semibold">
                                <span>Kembalian</span>
                                <span>{formatCurrency((currentOrder as any).change_amount)}</span>
                              </div>
                            )}
                          </>
                        ) : null}
                      </div>

                      {/* Footer */}
                      <div className="text-center text-[10px] pt-1 border-t border-dashed border-black">
                        <p className="font-semibold mb-0.5">Terima Kasih</p>
                        <p className="text-[9px] leading-none">Powered by KedaiPOS</p>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>

            <div className="px-6 pb-6 mt-4 space-y-2">
              {/* Cetak tiap bagian dapur sebagai nota terpisah (satu kertas per bagian) */}
              {receiptMode === 'kitchen' && kitchenReceiptGroups.length > 1 && (
                <button
                  className="btn-outline w-full flex items-center justify-center gap-2 text-sm"
                  onClick={handlePrintPerSection}
                >
                  <ChefHat className="w-4 h-4" />
                  Cetak Terpisah ({kitchenReceiptGroups.length} bagian)
                </button>
              )}
              <button
                className="w-full flex items-center justify-center gap-1.5 text-xs text-muted-foreground hover:text-foreground py-1"
                onClick={() => setShowKitchenPrinterSettings(true)}
              >
                <Printer className="w-3.5 h-3.5" />
                {printerStatusLabel}
              </button>
              <div className="flex gap-3">
                <button
                  className="btn-outline flex-1"
                  onClick={() => {
                    setShowReceipt(false);
                    setAddedItemsForPrint([]); // Clear added items state
                    setKitchenPrintFilter('all');
                  }}
                >
                  Tutup
                </button>
                <button
                  className="btn-primary flex-1 flex items-center justify-center gap-2"
                  onClick={handlePrint}
                >
                  <Printer className="w-4 h-4" />
                  {receiptMode === 'kitchen' && kitchenFilterLabel ? `Print ${kitchenFilterLabel}` : 'Print'}
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <PromoPickerDialog
        open={showPromoPicker}
        onOpenChange={setShowPromoPicker}
        promos={promo.activePromos}
        selected={selectedPromos}
        preview={promo.preview}
        estimate={promo.estimatePromo}
        onApply={(p) => {
          setSelectedPromos(prev => [...prev.filter(x => x.id !== p.id), p]);
          toast.success('Promo dipakai');
        }}
        onRemove={(id) => setSelectedPromos(prev => prev.filter(x => x.id !== id))}
      />

      <KitchenPrinterSettings
        open={showKitchenPrinterSettings}
        onOpenChange={setShowKitchenPrinterSettings}
        storeKey={printerStoreKey}
        storeIdParam={isAdmin() ? selectedStoreId : null}
        onSaved={setKitchenPrinterConfig}
      />

      {/* Hidden Print Receipt - Outside Dialog to avoid transform issues */}
      <div id="receipt-print" className="hidden">
        {currentOrder && receiptMode === 'kitchen' ? (
          // KITCHEN PRINT
          <div className="p-1 font-mono">
            <div className="text-center mb-3 pb-2 border-b-2 border-dashed border-black">
              <h2 className="text-xl font-bold">DAPUR {addedItemsForPrint.length > 0 ? '(TAMBAHAN)' : ''}</h2>
              {/* Nama bagian dicetak besar supaya nota tidak tertukar antar bagian dapur */}
              {kitchenFilterLabel && (
                <div
                  className="border-2 border-black inline-block px-2 py-0.5 mt-1"
                  style={{ WebkitPrintColorAdjust: 'exact' }}
                >
                  <p className="text-base font-bold uppercase tracking-wide leading-tight">
                    {kitchenFilterLabel}
                  </p>
                  {kitchenFilterCategories.length > 0 && (
                    <p className="text-[9px] uppercase leading-tight">
                      {kitchenFilterCategories.join(' · ')}
                    </p>
                  )}
                </div>
              )}
              <p className="text-lg font-bold">#{currentOrder.daily_number || currentOrder.id}</p>
              <p className="uppercase text-sm font-bold mt-1">
                {(currentOrder as any).order_type === 'dine_in' ? 'DINE IN' : 'TAKEAWAY'}
              </p>
              <p className="font-bold text-md mt-1 truncate">{currentOrder.customer_name || 'Pelanggan'}</p>
              {(currentOrder as any).table_id && (() => {
                const tbl = availableTables.find((t: any) => t.id === (currentOrder as any).table_id);
                return tbl ? (
                  <p className="font-bold text-xl mt-0.5">MEJA {tbl.table_number}</p>
                ) : null;
              })()}
              <div className="text-[10px] mt-1 text-left flex justify-between">
                <span>{new Date(currentOrder.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                <span>{user?.name?.split(' ')[0]}</span>
              </div>
            </div>
            <div className="space-y-4">
              {/* If addedItemsForPrint exists, ONLY print those. Else print all? Usually updates print diff. */}
              {(() => {
              // Hanya item dari bagian dapur yang dipilih (lihat "Cetak bagian").
              const printItems: any[] = kitchenItemsToPrint;
              // Dikelompokkan per kategori dapur; header pakai blok hitam-putih
              // supaya tetap terbaca jelas di printer termal.
              const kitchenGroups = groupByKitchenCategory(printItems, (it: any) => it.menu_item);
              const renderPrintItem = (item: any, idx: number) => {
                // Parse note to extract variant and user note
                const noteText = (item as any).note || '';
                const variantMatch = noteText.match(/Kuah: ([^.]+)/);
                const variant = variantMatch ? variantMatch[1].trim() : null;
                const userNote = noteText.replace(/Kuah: [^.]+\.?\s*/, '').trim();

                return (
                  <div key={idx} className="border-b border-dashed border-black/20 pb-2 last:border-0">
                    <div className="flex gap-3 items-start">
                      <span className="font-bold text-2xl w-8 text-center leading-none mt-1">{item.quantity}</span>
                      <div className="flex-1">
                        <p className="font-bold text-xl leading-tight">
                          {generateKitchenCode(item.menu_item.name)}
                        </p>
                        <p className="text-[10px] uppercase mb-1">{item.menu_item.name}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {variant && (
                            <span className="font-bold text-sm border-2 border-black inline-block px-1.5 py-0.5 rounded-sm">
                              {variant}
                            </span>
                          )}
                          {(item as any).is_takeaway && (
                            <span className="font-bold text-xs border border-black inline-block px-1">BUNGKUS</span>
                          )}
                          {userNote && (
                            <span className="text-sm font-bold italic bg-black text-white px-1 print:bg-transparent print:text-black print:border-2 print:border-black print:not-italic" style={{ WebkitPrintColorAdjust: 'exact' }}>
                              Note: {userNote}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )
              };

              if (!shouldShowGroups(kitchenGroups)) {
                return printItems.map(renderPrintItem);
              }

              return kitchenGroups.map((group) => (
                <div key={group.key}>
                  <div
                    className="border-y-2 border-black bg-black text-white px-1.5 py-0.5 mb-2 print:bg-black print:text-white"
                    style={{ WebkitPrintColorAdjust: 'exact' }}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-sm uppercase tracking-wide">{group.name}</span>
                      <span className="ml-auto font-bold text-sm tabular-nums">
                        {group.items.reduce((n: number, it: any) => n + Number(it.quantity || 0), 0)} item
                      </span>
                    </div>
                    {group.categoryNames.length > 0 && (
                      <p className="text-[9px] uppercase leading-tight">
                        {group.categoryNames.join(' · ')}
                      </p>
                    )}
                  </div>
                  {/* Walau warnanya sama, tiap kategori tetap dipisah dengan
                      sub-judul supaya batas jenis masakan tetap jelas. */}
                  <div className="space-y-3">
                    {groupByKitchenCategoryName(group.items, (it: any) => it.menu_item).map(sub => (
                      <div key={sub.key}>
                        {group.categoryNames.length > 1 && (
                          <p className="text-[10px] font-bold uppercase tracking-wide border-b border-black/40 mb-1 pb-0.5">
                            {sub.name}
                            <span className="float-right tabular-nums">
                              {sub.items.reduce((n: number, it: any) => n + Number(it.quantity || 0), 0)}
                            </span>
                          </p>
                        )}
                        <div className="space-y-3">
                          {sub.items.map(renderPrintItem)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ));
              })()}
            </div>
          </div>
        ) : currentOrder && (
          // CUSTOMER PRINT
          <div className="p-0">
            {/* Header */}
            <div className="text-center mb-2">
              <div className="flex justify-center mb-1">
                {storeInfo.image ? (
                  <img
                    src={storageUrl(storeInfo.image)}
                    alt="Store Logo"
                    className="w-16 h-16 object-contain"
                    style={{ maxWidth: '100%', height: 'auto' }}
                  />
                ) : (
                  <StoreIcon className="w-6 h-6" strokeWidth={1.5} />
                )}
              </div>
              <h1 className="text-lg font-bold uppercase tracking-wider mb-0 leading-none">
                {storeInfo.name}
              </h1>
              {storeInfo.address && (
                <p className="text-[10px] text-muted-foreground px-1 leading-tight mt-1">
                  {storeInfo.address}
                </p>
              )}
            </div>

            {/* Info */}
            <div className="text-[10px] mb-2 pb-1 border-b border-dashed border-black">
              <div className="flex justify-between mb-0.5">
                <span>#{(currentOrder as any).daily_number || currentOrder.id}</span>
                <span>{new Date(currentOrder.created_at).toLocaleDateString('id-ID')} {new Date(currentOrder.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
              <div className="flex justify-between">
                <span>Kasir: {user?.name?.split(' ')[0]}</span>
                <span className="capitalize">
                  {(currentOrder as any).order_type === 'dine_in' ? 'Dine In' :
                   (currentOrder as any).order_type === 'delivery' ? 'Delivery' : 'Takeaway'}
                </span>
              </div>
              {currentOrder.customer_name && (
                <div className="mt-0.5 line-clamp-1">Plg: {currentOrder.customer_name}</div>
              )}
              {(currentOrder as any).table_id && (() => {
                const tbl = availableTables.find((t: any) => t.id === (currentOrder as any).table_id);
                return tbl ? (
                  <div className="mt-0.5 font-semibold">Meja: {tbl.table_number}</div>
                ) : null;
              })()}
              <div className="mt-0.5 font-bold uppercase text-center border-t border-dashed border-black/50 pt-0.5 mt-1">
                {currentOrder.status === 'cancelled' ? 'BATAL' : (currentOrder.payment_status === 'paid' ? 'LUNAS' : 'BELUM BAYAR')}
              </div>
            </div>

            {/* Items */}
            <div className="mb-2 pb-1 border-b border-dashed border-black space-y-1">
              {currentOrder.items?.map((item: any, idx: number) => {
                const isBonusItem = BONUS_NOTE_REGEX.test(item.note || '');
                return (
                  <div key={idx} className="text-[10px] leading-tight">
                    <div className="font-bold flex items-center gap-1">
                      {item.menu_item.name}
                      {isBonusItem && <span className="text-[9px] uppercase font-bold border border-black px-0.5 rounded-sm">Bonus</span>}
                      {item.is_takeaway && <span className="text-[9px] uppercase font-normal border border-black px-0.5 rounded-sm">Bungkus</span>}
                    </div>
                    {item.note && <div className="italic text-[9px] mb-0.5">- {formatItemNote(item.note, item.menu_item.name)}</div>}
                    <ReceiptItemPromo item={item} />
                    {(() => {
                      const pct = Number((currentOrder as any).tax_percentage ?? 0);
                      const line = item.quantity * item.price;
                      const unitTaxed = pct > 0 ? item.price + Math.round(item.price * pct / 100) : item.price;
                      const lineTaxed = pct > 0 ? line + Math.round(line * pct / 100) : line;
                      // Porsi gratis promo (mis. beli 2 gratis 1) ditulis GRATIS.
                      const isFreePromo = item.promo_name && Number(item.price) === 0;
                      return <div className="flex justify-between">
                            <span>{item.quantity} x {isBonusItem ? 'TUKAR POIN' : isFreePromo ? 'GRATIS PROMO' : formatCurrency(unitTaxed)}</span>
                            <span className="font-semibold">{isBonusItem || isFreePromo ? 'GRATIS' : formatCurrency(lineTaxed)}</span>
                          </div>;
                    })()}
                  </div>
                );
              })}
            </div>

            {/* Totals */}
            <div className="mb-2 text-[10px] space-y-0.5">
              {<ReceiptParking order={currentOrder as any} />}
              <ReceiptPromoSavings order={currentOrder as any} />
                        {(currentOrder as any).order_type === 'delivery' && (currentOrder as any).delivery_fee > 0 && (
                <>
                  {(currentOrder as any).customer_address && (
                    <div className="text-[9px] italic mb-1">Alamat: {(currentOrder as any).customer_address}</div>
                  )}
                  {(currentOrder as any).delivery_distance_km && (
                    <div className="flex justify-between">
                      <span>Jarak</span>
                      <span>{(currentOrder as any).delivery_distance_km} km</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>Ongkir</span>
                    <span>{formatCurrency((currentOrder as any).delivery_fee)}</span>
                  </div>
                  <div className="border-t border-dashed border-black/30 my-0.5" />
                </>
              )}
              {Number((currentOrder as any).points_redeemed) > 0 && (
                <div className="flex justify-between">
                  <span>Tukar Poin (Bonus)</span>
                  <span className="font-semibold">-{(currentOrder as any).points_redeemed} poin</span>
                </div>
              )}
              {Number((currentOrder as any).tax_amount) > 0 && (
                <>
                  <div className="flex justify-between">
                    <span>Subtotal (harga menu)</span>
                    <span>{formatCurrency((currentOrder as any).subtotal ?? currentOrder.total)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{receiptTaxLabel(currentOrder)}</span>
                    <span>{formatCurrency((currentOrder as any).tax_amount)}</span>
                  </div>
                  {/* Tegaskan pajak adalah tambahan, bukan potongan dari harga menu */}
                  <p className="text-[9px] italic leading-tight">
                    * Harga per item di atas sudah termasuk pajak
                  </p>
                </>
              )}
              <div className="flex justify-between font-bold text-xs">
                <span>TOTAL</span>
                <span>{formatCurrency(currentOrder.total)}</span>
              </div>
              {(currentOrder as any).payments?.length ? (
                          <ReceiptPayers order={currentOrder as any} />
                        ) : (currentOrder as any).second_payment_method ? (
                <>
                  <div className="text-center font-bold mt-1 mb-0.5 pt-0.5 border-t border-dashed border-black/30">
                    SPLIT BILL
                  </div>
                  <div className="flex justify-between">
                    <span className="uppercase">{(currentOrder as any).payment_method}</span>
                    <span>{formatCurrency((currentOrder as any).paid_amount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="uppercase">{(currentOrder as any).second_payment_method}</span>
                    <span>{formatCurrency((currentOrder as any).second_paid_amount)}</span>
                  </div>
                  {Number((currentOrder as any).change_amount) > 0 && (
                    <div className="flex justify-between font-semibold mt-0.5 border-t border-dashed border-black/30 pt-0.5">
                      <span>Kembalian</span>
                      <span>{formatCurrency((currentOrder as any).change_amount)}</span>
                    </div>
                  )}
                </>
              ) : (currentOrder as any).paid_amount ? (
                <>
                  <div className="flex justify-between">
                    <span>Dibayar ({(currentOrder as any).payment_method?.toUpperCase()})</span>
                    <span>{formatCurrency((currentOrder as any).paid_amount)}</span>
                  </div>
                  {Number((currentOrder as any).change_amount) > 0 && (
                    <div className="flex justify-between font-semibold">
                      <span>Kembalian</span>
                      <span>{formatCurrency((currentOrder as any).change_amount)}</span>
                    </div>
                  )}
                </>
              ) : null}
            </div>

            {/* Footer */}
            <div className="text-center text-[10px] pt-1 border-t border-dashed border-black">
              <p className="font-semibold mb-0.5">Terima Kasih</p>
              <p className="text-[9px] leading-none">Powered by KedaiPOS</p>
            </div>
          </div>
        )}
      </div>

      {/* Print Styles for 58mm Thermal Printer */}
      <style>{`
        @media print {
          @page {
            size: 58mm auto;
            margin: 0mm;
          }
          
          html, body {
            margin: 0;
            padding: 0;
          }
          
          body * {
            visibility: hidden;
            height: 0;
          }
          
          #receipt-print,
          #receipt-print * {
            visibility: visible;
            height: auto;
          }
          
          #receipt-print {
            display: block !important;
            position: fixed;
            left: 0;
            top: 0;
            width: 58mm; /* Full paper width */
            padding: 0 6mm 5mm 6mm; /* 6mm safe margin on sides to prevent truncation */
            margin: 0;
            z-index: 9999;
            box-sizing: border-box; /* Ensure padding is included in width */
            font-family: 'Arial', sans-serif;
            font-size: 11px;
            line-height: 1.3;
            color: #000;
            background: white;
            font-weight: 400;
          }

          #receipt-print h1 {
            font-size: 16px;
            font-weight: 700;
            color: #000 !important;
          }

          #receipt-print h2 {
            font-weight: 700;
            color: #000 !important;
          }

          /* Ensure black text for thermal printers, but keep the preview's weight hierarchy */
          #receipt-print * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color: #000 !important;
          }

          #receipt-print .text-muted-foreground {
            color: #000 !important;
          }

          /* Match preview: only bold/semibold elements are bold, everything else stays regular */
          #receipt-print .font-bold,
          #receipt-print .font-semibold {
            font-weight: 700 !important;
          }

          /* Keep border weight consistent with the on-screen preview (thin, not thick) */
          #receipt-print .border-black,
          #receipt-print .border-dashed {
            border-color: #000 !important;
          }

          #receipt-print img {
            display: block !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
        }
        
        /* Screen Preview */
        #receipt-preview {
             font-family: 'Arial', sans-serif;
             width: 58mm;
             margin: 0 auto;
             border: 1px solid #eee;
        }
       `}</style>

    </MainLayout >
  );
}

/**
 * Pilih nomor Antrian Layanan hari ini yang belum ditagih — nama pasien/pelanggan
 * terisi otomatis dan tagihan terhubung ke nomor antriannya.
 */
function QueueTicketPicker({ selectedId, selectedCode, customerNoun, onSelect }: {
  selectedId: number | null;
  selectedCode: string | null;
  customerNoun: string;
  onSelect: (ticket: { id: number; code: string; customer_name?: string | null } | null) => void;
}) {
  const [tickets, setTickets] = useState<Array<{ id: number; code: string; customer_name?: string | null; status: string; service?: { name: string } }>>([]);
  const load = async () => {
    try {
      const { data } = await api.get('/service-queue/tickets', { params: { billable: 1 } });
      setTickets((data.tickets ?? []).slice().reverse());
    } catch {
      setTickets([]);
    }
  };
  useEffect(() => { load(); }, []);

  const statusLabel: Record<string, string> = { waiting: 'menunggu', called: 'dipanggil', serving: 'dilayani', done: 'selesai', skipped: 'dilewati' };

  return (
    <Select
      value={selectedId ? String(selectedId) : 'none'}
      onOpenChange={(open) => { if (open) load(); }}
      onValueChange={(v) => {
        if (v === 'none') return onSelect(null);
        const t = tickets.find((x) => String(x.id) === v);
        if (t) onSelect(t);
      }}
    >
      <SelectTrigger className="bg-background text-sm" aria-label="Ambil dari nomor antrian">
        <SelectValue placeholder="Ambil dari nomor antrian">
          {selectedCode ? `Antrian ${selectedCode}` : `Ambil ${customerNoun} dari antrian (opsional)`}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">Tanpa nomor antrian</SelectItem>
        {tickets.length === 0 && <div className="px-2 py-1.5 text-xs text-muted-foreground">Tidak ada antrian yang belum ditagih hari ini</div>}
        {tickets.map((t) => (
          <SelectItem key={t.id} value={String(t.id)}>
            {t.code} — {t.customer_name || 'Tanpa nama'} · {t.service?.name} ({statusLabel[t.status] ?? t.status})
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
