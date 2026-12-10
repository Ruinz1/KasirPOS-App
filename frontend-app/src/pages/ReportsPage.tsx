import { ReceiptParking, ReceiptPayers, ReceiptItemPromo, ReceiptPromoSavings } from '@/components/pos/ReceiptExtras';
import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { EditedBadge, OrderEditHistoryDialog } from '@/components/OrderEditHistoryDialog';
import { EntrySourceBadge, ENTRY_SOURCE_LABEL, entrySourceDetail } from '@/components/EntrySourceBadge';

// Grafik dimuat terpisah agar halaman tetap tampil walau library grafik
// (recharts, ~370 kB) belum selesai diunduh di device/jaringan lemah.
const SalesBarChart = lazy(() => import('@/components/reports/SalesBarChart'));
const InventoryReportTab = lazy(() => import('./InventoryReportTab'));
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { MainLayout } from '@/components/layout/MainLayout';
import { formatCurrency, receiptTaxLabel } from '@/utils/calculations';
import { groupByKitchenCategory, groupByKitchenCategoryName, shouldShowGroups, kitchenColorClasses, generateKitchenCode } from '@/lib/kitchenCategory';
import { KitchenPrinterSettings } from '@/components/pos/KitchenPrinterSettings';
import { loadKitchenPrinterConfig } from '@/lib/kitchenPrinterMap';
import { kitchenOrderInfo, printKitchenViaQz } from '@/lib/kitchenQzPrint';
import { storageUrl } from '@/lib/utils';
import { StatCardsSkeleton, TableSkeleton } from '@/components/skeletons';
import { Badge } from '@/components/ui/badge';

import {
  TrendingUp,
  DollarSign,
  ShoppingBag,
  Filter,
  Eye,
  Printer,
  ChefHat,
  BarChart3,
  Building2,
  Store as StoreIcon,
  Trash2,
  Edit2,
  Upload,
  Image as ImageIcon,
  Wallet,
  CalendarDays,
  TrendingDown,
  Activity,
  Receipt,
  Users
} from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';


import { useNavigate } from 'react-router-dom';
import { EditOrderDetailsDialog } from '@/components/EditOrderDetailsDialog';


interface Store {
  id: number;
  name: string;
}

// Bayar per orang: uang per metode diambil dari rincian pembayaran tiap orang
// (bisa > 2 metode dalam satu bon), bukan dari slot payment_method/second_*.
const perPersonByMethod = (o: any, method: string): number | null =>
  o.payments?.length
    ? o.payments.filter((p: any) => p.method === method).reduce((s: number, p: any) => s + Number(p.amount || 0), 0)
    : null;

export default function ReportsPage() {
  const { user, isKaryawan, isAdmin, canEdit, hasPermission, loading: authLoading } = useAuth();
  const [stats, setStats] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  // Penanda bon yang sudah diedit
  const [editedOnly, setEditedOnly] = useState(false);
  // Sumber bon: semua / sistem / offline / input manual
  const [sourceFilter, setSourceFilter] = useState<'all' | 'system' | 'offline' | 'manual'>('all');
  const [historyOrderId, setHistoryOrderId] = useState<number | null>(null);
  const [employees, setEmployees] = useState<any[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const [chartData, setChartData] = useState<any[]>([]);
  const [chartView, setChartView] = useState<'daily' | 'monthly' | 'yearly'>('daily');
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [orderToCancel, setOrderToCancel] = useState<any>(null);
  const [menuStats, setMenuStats] = useState<any[]>([]);
  const [showPaymentProofDialog, setShowPaymentProofDialog] = useState(false);
  const [selectedProofOrder, setSelectedProofOrder] = useState<any>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [initialCash, setInitialCash] = useState<string>('');
  const [showInitialCashDialog, setShowInitialCashDialog] = useState(false);
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date());
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [editingOrder, setEditingOrder] = useState<any>(null);
  const [shoppingData, setShoppingData] = useState<{ total: number; per_day: { date: string; total: number; item_count: number }[] }>({ total: 0, per_day: [] });
  const [showGajiCol, setShowGajiCol] = useState(true); // toggle kolom Operasional
  const [showGajiSummary, setShowGajiSummary] = useState(true); // toggle estimasi gaji di card ringkasan
  const [dailyTarget, setDailyTarget] = useState(6000000); // fallback sebelum data toko dimuat, diatur di halaman Profil Toko

  // Filter untuk tabel Ringkasan Penjualan Menu
  const [menuFilter, setMenuFilter] = useState({
    category: 'all',      // Semua / makanan / minuman / snack
    packagingType: 'all', // Semua / Makan Disini / Dibungkus
    paymentMethod: 'all', // Semua / cash / qris / card
    kuahVariant: 'all',   // Semua / Bening / Coto / Mercon / dll
  });

  // Main tab: penjualan | bahan_baku
  const [mainTab, setMainTab] = useState<'penjualan' | 'bahan_baku'>('penjualan');

  // Helper for timezone correct date string YYYY-MM-DD
  const getLocalDateString = () => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const [filters, setFilters] = useState({
    start_date: getLocalDateString(),
    end_date: getLocalDateString(),
    user_id: '',
    store_id: '',
  });

  const [receiptMode, setReceiptMode] = useState<'customer' | 'kitchen'>('customer');
  // Nota dapur bisa dicetak per bagian: 'all' = semua, 'kc-<id>' = satu kategori,
  // 'ungrouped' = item tanpa kategori. Dipakai bersama oleh preview & hasil cetak.
  const [kitchenPrintFilter, setKitchenPrintFilter] = useState<string>('all');
  const [showKitchenPrinterSettings, setShowKitchenPrinterSettings] = useState(false);
  const [kitchenPrinterEnabled, setKitchenPrinterEnabled] = useState(false);

  const navigate = useNavigate();

  // ... (useEffect hook content remains same, just replacing context slightly)

  useEffect(() => {
    if (!authLoading && user && hasPermission('view_reports')) {
      if (isAdmin()) {
        fetchStores();
      }
      // Initialize store_id for admin if stores are loaded??
      // Better to handle in fetchStores or let it be empty (all stores? or must select?)
      // User request says "jika admin maka dapat filter toko". implies optional or selectable.

      fetchData();
      fetchDailyTarget();
    } else if (!authLoading) {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user]);

  // Target penjualan harian sekarang bisa diatur di halaman Profil Toko, bukan hardcode
  const fetchDailyTarget = async () => {
    try {
      const { data } = await api.get('/store');
      if (data?.daily_target) {
        setDailyTarget(Number(data.daily_target));
      }
    } catch (error) {
      // Biarkan pakai nilai default jika toko belum dikonfigurasi
    }
  };

  // Refetch data when filters change
  useEffect(() => {
    if (!loading && hasPermission('view_reports')) {
      fetchData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.start_date, filters.end_date, filters.user_id, filters.store_id]);

  // Refetch employees when store_id changes (for Admin)
  useEffect(() => {
    if (canEdit()) {
      fetchEmployees();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.store_id]);

  // Live Update Polling
  useEffect(() => {
    let interval: NodeJS.Timeout;

    if (!loading && hasPermission('view_reports')) {
      interval = setInterval(() => {
        fetchData();
        setLastUpdate(new Date());
      }, 5000);
    }

    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, loading, user]); // Re-setup when filters change

  useEffect(() => {
    if (orders.length > 0) {
      processChartData(orders, shoppingData.per_day || [], employees);
    } else {
      setChartData([]);
    }
  }, [chartView, orders, shoppingData, employees]);

  // Load initial cash from localStorage based on date and store
  useEffect(() => {
    const storageKey = `initialCash_${filters.start_date}_${filters.store_id || 'default'}`;
    const savedInitialCash = localStorage.getItem(storageKey);
    if (savedInitialCash) {
      setInitialCash(savedInitialCash);
    } else {
      setInitialCash('');
    }
  }, [filters.start_date, filters.store_id]);

  // Save initial cash to localStorage whenever it changes
  const saveInitialCash = (value: string) => {
    setInitialCash(value);
    const storageKey = `initialCash_${filters.start_date}_${filters.store_id || 'default'}`;
    if (value) {
      localStorage.setItem(storageKey, value);
    } else {
      localStorage.removeItem(storageKey);
    }
  };

  const fetchStores = async () => {
    try {
      const response = await api.get('/stores-management');
      setStores(response.data.data || []);
    } catch (error) {
      console.error('Failed to fetch stores:', error);
    }
  };

  const fetchEmployees = async () => {
    try {
      const params: any = {
        role: 'karyawan', // Only fetch employees
        position: 'Kasir' // Must have Kasir position
      };

      if (isAdmin() && filters.store_id) {
        params.store_id = filters.store_id;
      }

      const empRes = await api.get('/employees', { params });
      setEmployees(empRes.data);
    } catch (err) {
      console.error('Failed to fetch employees:', err);
    }
  };

  const fetchData = async () => {
    try {
      const params: any = {
        start_date: filters.start_date,
        end_date: filters.end_date,
      };

      if (canEdit()) {
        if (filters.user_id && filters.user_id !== 'all') {
          params.user_id = filters.user_id;
        }

        if (isAdmin() && filters.store_id && filters.store_id !== 'all') {
          params.store_id = filters.store_id;
        }
      }

      const [statsRes, ordersRes, shoppingRes, empRes] = await Promise.all([
        api.get('/orders/report/sales', { params }),
        api.get('/orders', { params }),
        api.get('/daily-shopping/range', {
          params: {
            start_date: filters.start_date,
            end_date: filters.end_date,
            ...(isAdmin() && filters.store_id && filters.store_id !== 'all' ? { store_id: filters.store_id } : {})
          }
        }),
        api.get('/employees', {
          params: {
            role: 'karyawan',
            ...(isAdmin() && filters.store_id && filters.store_id !== 'all' ? { store_id: filters.store_id } : {})
          }
        }),
      ]);

      const fetchedEmployees = empRes.data || [];
      setStats(statsRes.data);
      setShoppingData(shoppingRes.data || { total: 0, per_day: [] });
      setEmployees(fetchedEmployees);

      // Sort orders by created_at ascending (daily_number 1 first)
      const sortedOrders = (ordersRes.data || []).sort((a: any, b: any) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );
      setOrders(sortedOrders);
      processChartData(sortedOrders, shoppingRes.data?.per_day || [], fetchedEmployees);

      // Calculate Menu Sales Stats (grouped by menu + kuah variant + packaging type + payment method)
      const items: any = {};
      (ordersRes.data || []).forEach((order: any) => {
        if (order.status === 'cancelled') return; // Skip cancelled orders

        // Determine category from menu items for filter
        order.items.forEach((item: any) => {
          const id = item.menu_item_id || item.menu_item?.id;
          const name = item.menu_item?.name || 'Unknown Item';
          const price = Number(item.price || 0);

          // Exclude plain water other than mineral water, and items with price 0
          const lowerName = name.toLowerCase();
          const isAirMineral = lowerName.includes('mineral');
          const isAirBiasa = lowerName.includes('air') && !isAirMineral;
          if (price === 0 || isAirBiasa || lowerName.includes('air biasa') || lowerName.includes('air putih')) {
            return; // Skip this item
          }

          const category = item.menu_item?.category?.toLowerCase() || '';

          // Extract variant from note
          const noteText = item.note || '';
          const isBakso = name.toLowerCase().includes('bakso');

          let displayVariant = '';
          if (isBakso) {
            const kuahMatch = noteText.match(/Kuah:\s*([^.]+)/i);
            const typeMatch = noteText.match(/Tipe:\s*([^.]+)/i);
            const kuah = kuahMatch ? kuahMatch[1].trim() : '';
            const tipe = typeMatch ? typeMatch[1].trim() : '';
            if (kuah && tipe) {
              displayVariant = `${kuah} (${tipe})`;
            } else {
              displayVariant = kuah || tipe || '';
            }
          } else {
            const otherMatch = noteText.match(/^(?:Kuah|Variasi):\s*([^.]+)/i);
            displayVariant = otherMatch ? otherMatch[1].trim() : '';
          }

          // Determine packaging type:
          // takeaway order = all items dibungkus
          // dine_in + item.is_takeaway = dibungkus
          // dine_in + no is_takeaway = makan disini
          const isDibungkus = order.order_type === 'takeaway' || !!item.is_takeaway;
          const packagingType = isDibungkus ? 'Dibungkus' : 'Makan Disini';

          // Payment method for this order
          const paymentMethod = order.payment_method || 'unknown';

          // Unique key: menu_id + variant + packaging type + payment method
          const key = `${id}_${displayVariant}_${packagingType}_${paymentMethod}`;

          if (!items[key]) {
            items[key] = {
              name: name,
              category: category,
              kuahVariant: displayVariant,
              packagingType: packagingType,
              paymentMethod: paymentMethod,
              quantity: 0,
              total: 0
            };
          }
          items[key].quantity += item.quantity;
          items[key].total += (Number(item.price) * item.quantity);
        });
      });

      // Sort: by menu name → kuah variant → packaging type → payment method
      const sortedMenuStats = Object.values(items).sort((a: any, b: any) => {
        const nameCompare = a.name.localeCompare(b.name);
        if (nameCompare !== 0) return nameCompare;
        const kuahCompare = (a.kuahVariant || '').localeCompare(b.kuahVariant || '');
        if (kuahCompare !== 0) return kuahCompare;
        const packCompare = (a.packagingType || '').localeCompare(b.packagingType || '');
        if (packCompare !== 0) return packCompare;
        return (a.paymentMethod || '').localeCompare(b.paymentMethod || '');
      });
      setMenuStats(sortedMenuStats);

    } catch (error: any) {
      console.error('Failed to fetch reports:', error);
      toast.error('Gagal memuat laporan');
    } finally {
      setLoading(false);
    }
  };

  const processChartData = (
    ordersData: any[],
    shoppingPerDayData: { date: string; total: number }[] = [],
    employeesData: any[] = []
  ) => {
    if (!ordersData || ordersData.length === 0) {
      setChartData([]);
      return;
    }

    // Build shopping map: YYYY-MM-DD → total belanja
    const shoppingMap: Record<string, number> = {};
    shoppingPerDayData.forEach((s) => {
      const d = new Date(s.date);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      const iso = `${y}-${m}-${dd}`;
      shoppingMap[iso] = (shoppingMap[iso] || 0) + Number(s.total);
    });

    // Hitung total gaji bulanan semua karyawan
    const totalMonthlySalary = employeesData.reduce((sum: number, emp: any) => {
      return sum + (Number(emp.monthly_salary) || 0);
    }, 0);

    const grouped: any = {};
    const groupedIso: Record<string, string> = {};

    ordersData.forEach((order) => {
      const date = new Date(order.created_at);
      let key = '';
      let isoKey = '';

      const y = date.getFullYear();
      const mon = String(date.getMonth() + 1).padStart(2, '0');
      const dd = String(date.getDate()).padStart(2, '0');

      if (chartView === 'daily') {
        isoKey = `${y}-${mon}-${dd}`;
        key = date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
      } else if (chartView === 'monthly') {
        key = date.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
        isoKey = `${y}-${mon}`;
      } else {
        key = y.toString();
        isoKey = y.toString();
      }

      if (!grouped[key]) {
        grouped[key] = { name: key, pendapatan: 0, pajak: 0, hpp: 0, gaji: 0, profit: 0, orders: 0 };
        groupedIso[key] = isoKey;
      }

      grouped[key].pendapatan += parseFloat(order.total) || 0;
      grouped[key].pajak += parseFloat(order.tax_amount) || 0;
      grouped[key].orders += 1;
    });

    // Inject HPP belanja harian & gaji ke setiap group
    Object.keys(grouped).forEach((key) => {
      const iso = groupedIso[key];

      // HPP dari belanja harian
      if (chartView === 'daily') {
        grouped[key].hpp = shoppingMap[iso] || 0;
        // Gaji: totalMonthlySalary / hari dalam bulan
        const [yr, mo] = iso.split('-').map(Number);
        const daysInMonth = new Date(yr, mo, 0).getDate();
        grouped[key].gaji = daysInMonth > 0 ? totalMonthlySalary / daysInMonth : 0;
      } else if (chartView === 'monthly') {
        grouped[key].hpp = Object.entries(shoppingMap)
          .filter(([k]) => k.startsWith(iso))
          .reduce((sum, [, v]) => sum + v, 0);
        // Gaji: 1 bulan penuh
        grouped[key].gaji = totalMonthlySalary;
      } else {
        // yearly
        grouped[key].hpp = Object.entries(shoppingMap)
          .filter(([k]) => k.startsWith(iso))
          .reduce((sum, [, v]) => sum + v, 0);
        // Gaji: 12 bulan
        grouped[key].gaji = totalMonthlySalary * 12;
      }

      // Profit bersih = Penjualan (tanpa pajak) - HPP - Gaji.
      // Pajak dikeluarkan karena merupakan titipan untuk negara, bukan pendapatan toko.
      grouped[key].profit = (grouped[key].pendapatan - grouped[key].pajak)
        - grouped[key].hpp - grouped[key].gaji;
    });

    setChartData(Object.values(grouped));
  };

  const handleViewOrder = async (orderId: number) => {
    try {
      const response = await api.get(`/orders/${orderId}`);
      setSelectedOrder(response.data);
      setShowReceipt(true);
      setReceiptMode('customer');
      // Mulai dari "Semua" supaya filter nota sebelumnya tidak ikut terbawa.
      setKitchenPrintFilter('all');
    } catch (error) {
      console.error('Failed to fetch order details:', error);
      toast.error('Gagal memuat detail order');
    }
  };

  const handleEditOrder = (order: any) => {
    navigate('/pos', { state: { editOrder: order } });
  };

  /** Item nota dapur untuk pesanan yang sedang dibuka (lewati menu yang sudah dihapus). */
  const kitchenReceiptItems: any[] = ((selectedOrder?.items as any[]) ?? [])
    .filter((item: any) => item?.menu_item);

  /** Grup kategori dapur pada nota ini (urut sesuai pengaturan di halaman Menu). */
  const kitchenReceiptGroups = groupByKitchenCategory(
    kitchenReceiptItems,
    (it: any) => it.menu_item,
  );

  /** Item setelah difilter per bagian — dipakai preview DAN hasil cetak. */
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

  /**
   * Pengaturan printer dapur memakai id toko pesanan — sama dengan kunci di
   * halaman Kasir, jadi pemetaan printer yang diatur di Kasir langsung berlaku.
   */
  const printerStoreKey = String(selectedOrder?.store_id ?? user?.store_id ?? '');
  useEffect(() => {
    setKitchenPrinterEnabled(loadKitchenPrinterConfig(printerStoreKey).enabled);
  }, [printerStoreKey]);

  /** Cetak nota dapur lewat QZ Tray (tiap bagian ke printernya). false = pakai browser. */
  const printKitchenQz = (items: any[]) => {
    if (!selectedOrder) return Promise.resolve(false);
    return printKitchenViaQz({
      storeKey: printerStoreKey,
      items,
      info: kitchenOrderInfo(selectedOrder, { cashierName: selectedOrder.user?.name }),
      browserFallback: printGroupsViaBrowser,
    });
  };

  const handlePrint = async () => {
    // Cegah nota kosong tercetak bila bagian yang dipilih tidak punya item.
    if (receiptMode === 'kitchen' && kitchenItemsToPrint.length === 0) {
      toast.error('Tidak ada item di bagian ini untuk dicetak');
      return;
    }
    if (receiptMode === 'kitchen' && await printKitchenQz(kitchenItemsToPrint)) return;
    window.print();
  };

  /**
   * Cetak tiap bagian dapur sebagai nota terpisah, satu per satu.
   * React perlu sempat me-render ulang isi nota di antara dua panggilan print,
   * jadi tiap bagian dijeda sebentar sebelum dialog cetak berikutnya dibuka.
   */
  const handlePrintPerSection = async () => {
    const groups = kitchenReceiptGroups;
    if (groups.length === 0) return;

    if (await printKitchenQz(kitchenReceiptItems)) return;
    await printGroupsViaBrowser(groups.filter(g => g.items.length > 0).map(g => g.key));
  };

  /** Cetak bagian-bagian dapur tertentu lewat dialog print browser, satu per satu. */
  const printGroupsViaBrowser = async (groupKeys: string[]) => {
    for (const key of groupKeys) {
      setKitchenPrintFilter(key);
      await new Promise(resolve => setTimeout(resolve, 350));
      window.print();
      await new Promise(resolve => setTimeout(resolve, 700));
    }

    setKitchenPrintFilter('all');
  };

  const handleCancelOrder = (order: any) => {
    setOrderToCancel(order);
    setShowCancelDialog(true);
  };

  const confirmCancelOrder = async () => {
    if (!orderToCancel) return;

    try {
      await api.delete(`/orders/${orderToCancel.id}`);
      toast.success('Pesanan berhasil dibatalkan dan stok dikembalikan');
      setShowCancelDialog(false);
      setOrderToCancel(null);
      // Refresh data
      fetchData();
    } catch (error: any) {
      console.error('Failed to cancel order:', error);
      toast.error(error.response?.data?.message || 'Gagal membatalkan pesanan');
    }
  };

  const getTargetAnalysis = () => {
    if (!stats) return { target: 0, sales: 0, achieved: false, percentage: 0, days: 0 };

    const start = new Date(filters.start_date);
    const end = new Date(filters.end_date);
    const diffTime = Math.abs(end.getTime() - start.getTime());
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

    const totalTarget = dailyTarget * diffDays;
    const currentSales = Number(stats.total_sales) || 0;
    const achieved = currentSales >= totalTarget;
    const percentage = totalTarget > 0 ? (currentSales / totalTarget) * 100 : 0;

    return { target: totalTarget, sales: currentSales, achieved, percentage, days: diffDays };
  };

  const handleExportExcel = async () => {
    // xlsx (~380 kB) hanya dibutuhkan saat ekspor, jadi dimuat di sini supaya
    // tidak membebani pemuatan awal halaman Reports.
    const XLSX = await import('xlsx');
    const analysis = getTargetAnalysis();

    let totalMakanDisiniQty = 0;
    let totalMakanDisiniSales = 0;
    let totalDibungkusQty = 0;
    let totalDibungkusSales = 0;
    let totalMinumanQty = 0;
    let totalMinumanSales = 0;
    let totalSnackQty = 0;
    let totalSnackSales = 0;

    orders.forEach(order => {
      if (order.status === 'cancelled') return;
      order.items.forEach((item: any) => {
        if (!item.menu_item) return;
        const price = Number(item.price) || 0;
        const name = item.menu_item.name || '';

        // Exclude plain water other than mineral water, and items with price 0
        const lowerName = name.toLowerCase();
        const isAirMineral = lowerName.includes('mineral');
        const isAirBiasa = lowerName.includes('air') && !isAirMineral;
        if (price === 0 || isAirBiasa || lowerName.includes('air biasa') || lowerName.includes('air putih')) {
          return; // Skip this item
        }

        const cat = item.menu_item.category?.toLowerCase() || '';
        const qty = Number(item.quantity) || 0;

        const isMakanan = cat === 'makanan' || name.includes('bakso') || name.includes('mie') || name.includes('nasi');
        const isMinuman = name.includes('jeruk') || name.includes('aquviva') || name.includes('mineral') || name.includes('teh') || name.includes('gelas');
        const isSnack = cat === 'snack' || name.includes('kerupuk') || name.includes('krupuk') || name.includes('kacang') || name.includes('snack');

        if (isMakanan) {
          const isDibungkus = order.order_type === 'takeaway' || !!item.is_takeaway;
          if (isDibungkus) {
            totalDibungkusQty += qty;
            totalDibungkusSales += (price * qty);
          } else {
            totalMakanDisiniQty += qty;
            totalMakanDisiniSales += (price * qty);
          }
        }
        else if (isMinuman) {
          totalMinumanQty += qty;
          totalMinumanSales += (price * qty);
        }
        else if (isSnack) {
          totalSnackQty += qty;
          totalSnackSales += (price * qty);
        }
      });
    });

    // 1. Daily Summary Sheet
    const summaryData = [{
      'Periode Awal': filters.start_date,
      'Periode Akhir': filters.end_date,
      'Jumlah Hari': analysis.days,
      'Total Transaksi': stats?.total_orders || 0,
      'Total Penjualan': stats?.total_sales || 0,
      'Total HPP': stats?.total_cogs || 0,
      'Total Profit': stats?.total_profit || 0,
      'Pengeluaran Kas (Rp)': shoppingData.total || 0,
      'Target Penjualan (Rp)': analysis.target,
      'Status Target': analysis.achieved ? 'TERCAPAI' : 'BELUM TERCAPAI',
      'Persentase Capaian': `${analysis.percentage.toFixed(2)}%`,
      'Item Makan Disini (Qty)': totalMakanDisiniQty,
      'Item Dibungkus (Qty)': totalDibungkusQty,
      'Penjualan Makan Disini (Rp)': totalMakanDisiniSales,
      'Penjualan Dibungkus (Rp)': totalDibungkusSales,
      'Item Minuman (Qty)': totalMinumanQty,
      'Penjualan Minuman (Rp)': totalMinumanSales,
      'Item Snack (Qty)': totalSnackQty,
      'Penjualan Snack (Rp)': totalSnackSales
    }];

    // 2. Menu Sales Sheet
    const menuData = (menuStats as any[]).map(item => ({
      'Nama Menu': item.name,
      'Variasi': item.kuahVariant || '-',
      'Tipe': item.packagingType || '-',
      'Terjual (Qty)': item.quantity,
      'Total Penjualan (Rp)': item.total
    }));

    // 3. Detailed Sales Report - Group by menu item + variant + payment method
    //    Kolom: Kode barang | Nama barang | Keluar | Harga pokok | Harga Jual | Total Penjualan
    //    Cash items first, then Transfer/QRIS items below
    //    Kuah variant is embedded into Nama barang (e.g. "Bakso Komplit Kuah Iga Presto")
    const groupedData: any = {};

    orders.forEach((order) => {
      if (order.status === 'cancelled') return;

      order.items.forEach((item: any) => {
        const baseMenuName = item.menu_item?.name || 'Unknown';
        const price = Number(item.price) || 0;

        // Exclude plain water other than mineral water, and items with price 0
        const lowerName = baseMenuName.toLowerCase();
        const isAirMineral = lowerName.includes('mineral');
        const isAirBiasa = lowerName.includes('air') && !isAirMineral;
        if (price === 0 || isAirBiasa || lowerName.includes('air biasa') || lowerName.includes('air putih')) {
          return; // Skip this item
        }

        const paymentMethod = order.payment_method === 'cash' ? 'Cash' :
          order.payment_method === 'card' ? 'Card' :
            order.payment_method === 'qris' ? 'Transfer' :
              order.payment_method;

        // Extract variants from note
        const noteText = item.note || '';
        const isBaksoMenu = baseMenuName.toLowerCase().includes('bakso');

        let kuahVariant = '';
        let baksoType = '';
        let otherVariant = '';

        if (isBaksoMenu) {
          const kuahMatch = noteText.match(/Kuah:\s*([^.]+)/i);
          kuahVariant = kuahMatch ? kuahMatch[1].trim() : '';

          const typeMatch = noteText.match(/Tipe:\s*([^.]+)/i);
          baksoType = typeMatch ? typeMatch[1].trim() : '';
        } else {
          const otherMatch = noteText.match(/^(?:Kuah|Variasi):\s*([^.]+)/i);
          otherVariant = otherMatch ? otherMatch[1].trim() : '';
        }

        // Build display name: combine menu name with variants
        let displayName = baseMenuName;
        if (isBaksoMenu) {
          if (kuahVariant) displayName += ` Kuah ${kuahVariant}`;
          if (baksoType) displayName += ` ${baksoType}`;
        } else {
          if (otherVariant) displayName += ` ${otherVariant}`;
        }

        // Create unique key: displayName + paymentMethod
        const key = `${displayName}__${paymentMethod}`;

        if (!groupedData[key]) {
          groupedData[key] = {
            name: displayName,
            quantity: 0,
            cogs: item.menu_item?.cogs || 0,
            price: item.price,
            totalSales: 0,
            payment: paymentMethod
          };
        }

        groupedData[key].quantity += item.quantity;
        groupedData[key].totalSales += (item.price * item.quantity);
      });
    });

    // Convert grouped data to array and sort: Cash first, then Transfer/QRIS, then by name
    const allItems = Object.values(groupedData) as any[];
    allItems.sort((a: any, b: any) => {
      const paymentOrder: { [key: string]: number } = { 'Cash': 1, 'Transfer': 2, 'Card': 3 };
      const pA = paymentOrder[a.payment] ?? 99;
      const pB = paymentOrder[b.payment] ?? 99;
      if (pA !== pB) return pA - pB;
      return a.name.localeCompare(b.name);
    });

    // Count how many are Cash (for visual section separation)
    const cashCount = allItems.filter((i: any) => i.payment === 'Cash').length;

    // Calculate totals
    const totalKeluar = allItems.reduce((sum: number, item: any) => sum + (Number(item.quantity) || 0), 0);
    const totalHargaPokok = allItems.reduce((sum: number, item: any) => sum + (Number(item.cogs) || 0), 0);
    const totalHargaJual = allItems.reduce((sum: number, item: any) => sum + (Number(item.price) || 0), 0);
    const totalPenjualan = allItems.reduce((sum: number, item: any) => sum + (Number(item.totalSales) || 0), 0);

    // Build store name and period for the title
    const storeName = stores.find(s => s.id === Number(filters.store_id))?.name
      || (user as any)?.store?.name
      || 'Toko';
    const startDate = new Date(filters.start_date);
    const endDate = new Date(filters.end_date);
    const monthName = startDate.toLocaleDateString('id-ID', { month: 'long' });
    const yearStr = startDate.getFullYear().toString();
    const periodLabel = filters.start_date === filters.end_date
      ? startDate.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
      : `${monthName} ${yearStr}`;
    const sheetTitle = `Penjualan ${storeName} (${periodLabel})`;

    // Build export date footer (DD/MM/YY)
    const dd = String(endDate.getDate()).padStart(2, '0');
    const mm = String(endDate.getMonth() + 1).padStart(2, '0');
    const yy = String(endDate.getFullYear()).slice(-2);
    const exportDateStr = `${dd}/${mm}/${yy}`;

    // Column definitions: 7 columns (added Pembayaran)
    const NUM_COLS = 7;
    const COL_NAMES = ['Kode barang', 'Nama barang', 'Keluar', 'Harga pokok', 'Harga Jual', 'Total Penjualan', 'Pembayaran'];

    // Build worksheet as array-of-arrays
    // Row 0 = Title, Row 1 = Header, Row 2..N = Data, Row N+1 = TOTAL, Row N+2 = Date footer
    const wsData: any[][] = [];
    wsData.push([sheetTitle, '', '', '', '', '', '']); // Title row (merged)
    wsData.push(COL_NAMES);                        // Header row

    allItems.forEach((item: any) => {
      wsData.push([
        '',             // Kode barang (kosong)
        item.name,      // Nama barang (termasuk variasi kuah jika bakso)
        item.quantity,  // Keluar
        item.cogs,      // Harga pokok
        item.price,     // Harga Jual
        item.totalSales, // Total Penjualan
        item.payment    // Pembayaran (Cash/Transfer/Card)
      ]);
    });

    wsData.push(['', 'TOTAL', totalKeluar, totalHargaPokok, totalHargaJual, totalPenjualan, '']); // TOTAL row
    wsData.push([exportDateStr, '', '', '', '', '', '']); // Footer date

    // Create worksheet from aoa
    const wsDetailed = XLSX.utils.aoa_to_sheet(wsData);

    // Set column widths
    wsDetailed['!cols'] = [
      { wch: 16 }, // Kode barang
      { wch: 34 }, // Nama barang
      { wch: 10 }, // Keluar
      { wch: 15 }, // Harga pokok
      { wch: 15 }, // Harga Jual
      { wch: 18 }, // Total Penjualan
      { wch: 14 }, // Pembayaran
    ];

    // Merge title row A1:F1
    wsDetailed['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: NUM_COLS - 1 } }
    ];

    // Row heights
    const totalDataRows = allItems.length;
    const totalRowIdx = totalDataRows + 2; // 0-indexed
    wsDetailed['!rows'] = [
      { hpt: 26 }, // title
      { hpt: 20 }, // header
      ...Array(totalDataRows).fill({ hpt: 18 }), // data rows
      { hpt: 20 }, // total row
      { hpt: 14 }, // footer date
    ];

    // Helper: safely style a cell
    const styleCell = (ws: any, r: number, c: number, style: any) => {
      const addr = XLSX.utils.encode_cell({ r, c });
      if (!ws[addr]) ws[addr] = { v: '', t: 's' };
      ws[addr].s = style;
    };

    // --- Title row style (cyan, bold, centered) ---
    const titleStyle = {
      fill: { fgColor: { rgb: '00FFFF' } },
      font: { bold: true, color: { rgb: '000000' }, sz: 13 },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: {
        top: { style: 'medium', color: { rgb: '000000' } },
        bottom: { style: 'medium', color: { rgb: '000000' } },
        left: { style: 'medium', color: { rgb: '000000' } },
        right: { style: 'medium', color: { rgb: '000000' } }
      }
    };
    for (let C = 0; C < NUM_COLS; C++) styleCell(wsDetailed, 0, C, titleStyle);

    // --- Header row style (green, bold, centered) ---
    const headerStyle = {
      fill: { fgColor: { rgb: '92D050' } },
      font: { bold: true, color: { rgb: '000000' } },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: {
        top: { style: 'thin', color: { rgb: '000000' } },
        bottom: { style: 'thin', color: { rgb: '000000' } },
        left: { style: 'thin', color: { rgb: '000000' } },
        right: { style: 'thin', color: { rgb: '000000' } }
      }
    };
    for (let C = 0; C < NUM_COLS; C++) styleCell(wsDetailed, 1, C, headerStyle);

    // --- Data row styles: Cash = white bg, Transfer = light gray bg ---
    for (let R = 2; R < 2 + totalDataRows; R++) {
      const itemIndex = R - 2;
      const isCashRow = itemIndex < cashCount;
      const bgColor = isCashRow ? 'FFFFFF' : 'F2F2F2';
      for (let C = 0; C < NUM_COLS; C++) {
        styleCell(wsDetailed, R, C, {
          fill: { fgColor: { rgb: bgColor } },
          font: { color: { rgb: '000000' } },
          alignment: {
            horizontal: C === 0 || C === 6 ? 'center' : C === 1 ? 'left' : 'right',
            vertical: 'center'
          },
          border: {
            top: { style: 'thin', color: { rgb: 'CCCCCC' } },
            bottom: { style: 'thin', color: { rgb: 'CCCCCC' } },
            left: { style: 'thin', color: { rgb: 'CCCCCC' } },
            right: { style: 'thin', color: { rgb: 'CCCCCC' } }
          }
        });
      }
    }

    // --- TOTAL row style (yellow, bold) ---
    const totalRowStyle = {
      fill: { fgColor: { rgb: 'FFFF00' } },
      font: { bold: true, color: { rgb: '000000' } },
      alignment: { horizontal: 'center', vertical: 'center' },
      border: {
        top: { style: 'medium', color: { rgb: '000000' } },
        bottom: { style: 'medium', color: { rgb: '000000' } },
        left: { style: 'medium', color: { rgb: '000000' } },
        right: { style: 'medium', color: { rgb: '000000' } }
      }
    };
    for (let C = 0; C < NUM_COLS; C++) styleCell(wsDetailed, totalRowIdx, C, totalRowStyle);

    // --- Footer date style ---
    styleCell(wsDetailed, totalRowIdx + 1, 0, {
      font: { color: { rgb: '000000' }, sz: 10 },
      alignment: { horizontal: 'left', vertical: 'center' }
    });

    // 4. Transactions Sheet with Payment Summary
    const transactionData = orders.map(order => ({
      'Daily Number': order.daily_number || order.id,
      'Tanggal': new Date(order.created_at).toLocaleDateString('id-ID'),
      'Jam': new Date(order.created_at).toLocaleTimeString('id-ID'),
      'Customer': order.customer_name || '-',
      'Metode Pembayaran': (order as any).payments?.length
        ? `Per orang: ${(order as any).payments.map((p: any) => `${p.payer_label} ${p.method}`).join(', ')}`
        : order.second_payment_method
          ? `${order.payment_method} + ${order.second_payment_method}`
          : order.payment_method,
      'Parkir': (order as any).parking_fee || 0,
      'Status': order.status === 'cancelled' ? 'Dibatalkan' :
        order.payment_status === 'pending' ? 'Belum Bayar' : 'Lunas',
      'Modal Awal': order.initial_cash || 0,
      'Total': order.total,
      'Uang Dibayar': (order.paid_amount || 0) + (order.second_paid_amount || 0),
      'Kembalian': order.change_amount || 0,
      'Uang di Kasir': (order.initial_cash || 0) + (Number(order.payment_method === 'cash' ? order.paid_amount : 0) + Number(order.second_payment_method === 'cash' ? order.second_paid_amount : 0)) - (order.change_amount || 0),
      'HPP': order.cogs,
      'Profit': order.profit
    }));

    // Create workbook
    const wb = XLSX.utils.book_new();

    // Summary Sheet
    const wsSummary = XLSX.utils.json_to_sheet(summaryData);
    XLSX.utils.book_append_sheet(wb, wsSummary, "Ringkasan Laporan");

    // Menu Sales Sheet
    const wsMenu = XLSX.utils.json_to_sheet(menuData);
    XLSX.utils.book_append_sheet(wb, wsMenu, "Penjualan Menu");

    // Detailed Sales Sheet
    XLSX.utils.book_append_sheet(wb, wsDetailed, "Detail Penjualan Harian");

    // Transactions Sheet
    const wsTrans = XLSX.utils.json_to_sheet(transactionData);
    XLSX.utils.book_append_sheet(wb, wsTrans, "Daftar Transaksi");

    XLSX.writeFile(wb, `Laporan_POS_${filters.start_date}_${filters.end_date}.xlsx`);
    toast.success('Laporan berhasil didownload');
  };

  const handleUploadPaymentProof = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!event.target.files || event.target.files.length === 0 || !selectedProofOrder) return;

    const files = Array.from(event.target.files);

    // Validate max 5 images
    if (files.length > 5) {
      toast.error('Maksimal 5 gambar per upload');
      return;
    }

    // Validate file types and sizes
    for (const file of files) {
      if (!file.type.startsWith('image/')) {
        toast.error(`File ${file.name} bukan gambar`);
        return;
      }
      if (file.size > 5 * 1024 * 1024) { // 5MB
        toast.error(`File ${file.name} terlalu besar (max 5MB)`);
        return;
      }
    }

    await uploadFiles(files);

    // Reset file input
    event.target.value = '';
  };

  // Helper function to upload files
  const uploadFiles = async (files: File[]) => {
    if (!selectedProofOrder) return;

    setUploadingProof(true);
    try {
      const formData = new FormData();
      files.forEach(file => {
        formData.append('images[]', file);
      });

      const response = await api.post(`/orders/${selectedProofOrder.id}/payment-proof`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      toast.success(`${files.length} bukti pembayaran berhasil diupload`);

      // Update order in list
      setOrders(orders.map(o => o.id === selectedProofOrder.id ? response.data.order : o));
      setSelectedProofOrder(response.data.order);
    } catch (error: any) {
      console.error('Failed to upload payment proof:', error);
      toast.error(error.response?.data?.message || 'Gagal upload bukti pembayaran');
    } finally {
      setUploadingProof(false);
    }
  };

  // Handle paste event for images
  const handlePasteImage = async (event: React.ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();

    const items = event.clipboardData?.items;
    if (!items) return;

    const files: File[] = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];

      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          // Validate file size
          if (file.size > 5 * 1024 * 1024) {
            toast.error('Gambar terlalu besar (max 5MB)');
            return;
          }
          files.push(file);
        }
      }
    }

    if (files.length === 0) {
      toast.error('Tidak ada gambar di clipboard');
      return;
    }

    if (files.length > 5) {
      toast.error('Maksimal 5 gambar per upload');
      return;
    }

    await uploadFiles(files);
  };

  if (authLoading || loading) {
    return (
      <MainLayout>
        <div className="p-8 space-y-6">
          <StatCardsSkeleton count={4} />
          <TableSkeleton rows={8} cols={5} />
        </div>
      </MainLayout>
    );
  }

  if (!hasPermission('view_reports')) {
    return (
      <MainLayout>
        <div className="flex items-center justify-center h-[calc(100vh-100px)]">
          <p className="text-xl text-muted-foreground">Akses Ditolak</p>
        </div>
      </MainLayout>
    );
  }

  return (
    <MainLayout>
      <div className="p-4 md:p-8">
        <div className="mb-8 flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-display font-bold">Laporan Penjualan</h1>
              <Badge className="bg-green-500 text-white animate-pulse">
                ● LIVE
              </Badge>
            </div>
            <p className="mt-1 text-muted-foreground">
              {isKaryawan() ? 'Lihat laporan penjualan Anda' : 'Monitor performa penjualan tim'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 w-full md:w-auto">
            <button
              onClick={() => setShowInitialCashDialog(true)}
              className="btn-primary flex items-center gap-2"
              title="Input Modal Awal Kasir"
            >
              <Wallet className="w-4 h-4" />
              {initialCash ? 'Edit Modal Awal' : 'Input Modal Awal'}
            </button>
            <button
              className="btn-outline flex items-center gap-2"
              onClick={handleExportExcel}
              disabled={!stats}
            >
              <Printer className="w-4 h-4" /> Export Excel
            </button>
          </div>
        </div>

        {/* Main Tab Nav */}
        <div className="flex gap-2 border-b border-border mb-6">
          <button
            className={`flex items-center gap-2 px-5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
              mainTab === 'penjualan'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
            onClick={() => setMainTab('penjualan')}
          >
            <BarChart3 className="h-4 w-4" /> Laporan Penjualan
          </button>
          <button
            className={`flex items-center gap-2 px-5 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
              mainTab === 'bahan_baku'
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
            onClick={() => setMainTab('bahan_baku')}
          >
            <ShoppingBag className="h-4 w-4" /> Bahan Baku & Overhead
          </button>
        </div>

        {/* Bahan Baku Tab */}
        {mainTab === 'bahan_baku' && (
          <Suspense fallback={
            <div className="py-12 text-center text-sm text-muted-foreground">Memuat laporan inventory...</div>
          }>
            <InventoryReportTab />
          </Suspense>
        )}

        {/* Penjualan Content (kondisional) */}
        {mainTab === 'penjualan' && <div>
        {/* Filters */}
        <div className="card-elevated p-6 mb-8">
          <div className="flex items-center gap-2 mb-4">
            <Filter className="w-5 h-5 text-muted-foreground" />
            <h3 className="font-semibold">Filter Laporan</h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {/* Store Filter - Only for Admin */}
            {isAdmin() && (
              <div>
                <Label>Toko</Label>
                <Select
                  value={filters.store_id}
                  onValueChange={(val) => setFilters({ ...filters, store_id: val, user_id: 'all' })}
                >
                  <SelectTrigger className="mt-1">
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

            <div>
              <Label>Tanggal Mulai</Label>
              <Input
                type="date"
                className="input-coffee mt-1"
                value={filters.start_date}
                onChange={(e) => setFilters({ ...filters, start_date: e.target.value })}
              />
            </div>
            <div>
              <Label>Tanggal Akhir</Label>
              <Input
                type="date"
                className="input-coffee mt-1"
                value={filters.end_date}
                onChange={(e) => setFilters({ ...filters, end_date: e.target.value })}
              />
            </div>

            {/* Cashier Filter */}
            {canEdit() && (
              <div>
                <Label>Kasir</Label>
                <Select
                  value={filters.user_id}
                  onValueChange={(val) => setFilters({ ...filters, user_id: val })}
                >
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="Semua Kasir" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Semua Kasir</SelectItem>
                    {employees.map((emp) => (
                      <SelectItem key={emp.id} value={emp.id.toString()}>
                        {emp.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </div>

        {/* Target Analysis Card */}
        {stats && (
          <div className="card-elevated p-6 mb-8 bg-gradient-to-r from-primary/5 to-transparent border-l-4 border-l-primary">
            <div className="flex flex-col md:flex-row justify-between items-center gap-4">
              <div>
                <h3 className="font-display font-semibold text-lg text-primary flex items-center gap-2">
                  <TrendingUp className="w-5 h-5" /> Analisa Target Penjualan
                </h3>
                <p className="text-sm text-muted-foreground mt-1">
                  Target: {formatCurrency(dailyTarget)} x {getTargetAnalysis().days} hari = <strong>{formatCurrency(getTargetAnalysis().target)}</strong>
                </p>
              </div>

              <div className="flex items-center gap-6">
                <div className="text-right">
                  <p className="text-sm text-muted-foreground">Realisasi</p>
                  <p className={`text-xl font-bold ${getTargetAnalysis().achieved ? 'text-success' : 'text-warning'}`}>
                    {formatCurrency(getTargetAnalysis().sales)}
                  </p>
                </div>

                <div className="text-right">
                  <p className="text-sm text-muted-foreground">Status</p>
                  <span className={`px-3 py-1 rounded-full text-xs font-bold ${getTargetAnalysis().achieved ? 'bg-success/20 text-success' : 'bg-destructive/10 text-destructive'}`}>
                    {getTargetAnalysis().achieved ? 'TERCAPAI 🎉' : 'BELUM TERCAPAI'}
                  </span>
                </div>
              </div>
            </div>

            {/* Progress Bar */}
            <div className="w-full bg-secondary h-2 rounded-full mt-4 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-1000 ${getTargetAnalysis().achieved ? 'bg-success' : 'bg-warning'}`}
                style={{ width: `${Math.min(getTargetAnalysis().percentage, 100)}%` }}
              />
            </div>
            <div className="text-right text-xs text-muted-foreground mt-1">
              {getTargetAnalysis().percentage.toFixed(1)}% dari target
            </div>
          </div>
        )}

        {/* Stats Cards */}
        {stats && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
            <div className="stat-card">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Total Transaksi</p>
                  <p className="text-3xl font-bold mt-1 font-display">{stats.total_orders || 0}</p>
                </div>
                <div className="p-3 rounded-xl bg-primary/10">
                  <ShoppingBag className="w-6 h-6 text-primary" />
                </div>
              </div>
            </div>

            <div className="stat-card">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Total Penjualan</p>
                  <p className="text-2xl font-bold mt-1 font-display text-success">
                    {formatCurrency(stats.total_sales || 0)}
                  </p>
                  {Number(stats.total_tax) > 0 && (
                    <p className="text-xs text-muted-foreground mt-1">
                      Termasuk pajak {formatCurrency(stats.total_tax)} · tanpa pajak{' '}
                      {formatCurrency(stats.net_sales ?? ((stats.total_sales || 0) - stats.total_tax))}
                    </p>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-success/10">
                  <DollarSign className="w-6 h-6 text-success" />
                </div>
              </div>
            </div>

            <div className="stat-card">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Total HPP</p>
                  <p className="text-2xl font-bold mt-1 font-display text-warning">
                    {formatCurrency(stats.total_cogs || 0)}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-warning/10">
                  <TrendingUp className="w-6 h-6 text-warning" />
                </div>
              </div>
            </div>

            <div className="stat-card">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Total Profit</p>
                  <p className="text-2xl font-bold mt-1 font-display text-success">
                    {formatCurrency(stats.total_profit || 0)}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Margin: {(stats.profit_margin || 0).toFixed(1)}%
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-success/10">
                  <TrendingUp className="w-6 h-6 text-success" />
                </div>
              </div>
            </div>

            <div className="stat-card">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm text-muted-foreground">Pengeluaran Kas</p>
                  <p className="text-2xl font-bold mt-1 font-display text-destructive">
                    {formatCurrency(shoppingData.total || 0)}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Belanja harian dibayar dari kas
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-destructive/10">
                  <Wallet className="w-6 h-6 text-destructive" />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Recap Dine In & Take Away */}
        {orders.length > 0 && (() => {
          let totalMakanDisiniQty = 0;
          let totalMakanDisiniSales = 0;
          let totalDibungkusQty = 0;
          let totalDibungkusSales = 0;
          let totalMinumanQty = 0;
          let totalMinumanSales = 0;
          let totalSnackQty = 0;
          let totalSnackSales = 0;

          orders.forEach((order: any) => {
            if (order.status === 'cancelled') return;
            order.items.forEach((item: any) => {
              if (!item.menu_item) return;
              const price = Number(item.price) || 0;
              const name = item.menu_item.name || '';

              // Exclude plain water other than mineral water, and items with price 0
              const lowerName = name.toLowerCase();
              const isAirMineral = lowerName.includes('mineral');
              const isAirBiasa = lowerName.includes('air') && !isAirMineral;
              if (price === 0 || isAirBiasa || lowerName.includes('air biasa') || lowerName.includes('air putih')) {
                return; // Skip this item
              }

              const cat = item.menu_item.category?.toLowerCase() || '';
              const qty = Number(item.quantity) || 0;

              const isMakanan = cat === 'makanan' || name.includes('bakso') || name.includes('mie') || name.includes('nasi');
              const isMinuman = name.includes('jeruk') || name.includes('aquviva') || name.includes('mineral') || name.includes('teh') || name.includes('gelas');
              const isSnack = cat === 'snack' || name.includes('kerupuk') || name.includes('krupuk') || name.includes('kacang') || name.includes('snack');

              if (isMakanan) {
                const isDibungkus = order.order_type === 'takeaway' || !!item.is_takeaway;
                if (isDibungkus) {
                  totalDibungkusQty += qty;
                  totalDibungkusSales += (price * qty);
                } else {
                  totalMakanDisiniQty += qty;
                  totalMakanDisiniSales += (price * qty);
                }
              }
              else if (isMinuman) {
                totalMinumanQty += qty;
                totalMinumanSales += (price * qty);
              }
              else if (isSnack) {
                totalSnackQty += qty;
                totalSnackSales += (price * qty);
              }
            });
          });

          return (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
              <div className="card-elevated p-5 bg-blue-50/50 dark:bg-blue-900/10 border-l-4 border-blue-500">
                <div className="flex items-center gap-2 mb-2">
                  <div className="p-1.5 bg-blue-100 dark:bg-blue-900/30 rounded-lg text-blue-600 dark:text-blue-400">
                    <span className="text-lg">🍽️</span>
                  </div>
                  <h3 className="font-semibold text-sm">Dine In (Bakso/Mkn)</h3>
                </div>
                <div className="mt-3">
                  <p className="text-xl font-bold">{totalMakanDisiniQty} <span className="text-xs font-normal text-muted-foreground">porsi</span></p>
                  <p className="text-sm font-semibold text-success mt-1">{formatCurrency(totalMakanDisiniSales)}</p>
                </div>
              </div>

              <div className="card-elevated p-5 bg-amber-50/50 dark:bg-amber-900/10 border-l-4 border-amber-500">
                <div className="flex items-center gap-2 mb-2">
                  <div className="p-1.5 bg-amber-100 dark:bg-amber-900/30 rounded-lg text-amber-600 dark:text-amber-400">
                    <span className="text-lg">📦</span>
                  </div>
                  <h3 className="font-semibold text-sm">Take Away (Bakso/Mkn)</h3>
                </div>
                <div className="mt-3">
                  <p className="text-xl font-bold">{totalDibungkusQty} <span className="text-xs font-normal text-muted-foreground">porsi</span></p>
                  <p className="text-sm font-semibold text-success mt-1">{formatCurrency(totalDibungkusSales)}</p>
                </div>
              </div>

              <div className="card-elevated p-5 bg-cyan-50/50 dark:bg-cyan-900/10 border-l-4 border-cyan-500">
                <div className="flex items-center gap-2 mb-2">
                  <div className="p-1.5 bg-cyan-100 dark:bg-cyan-900/30 rounded-lg text-cyan-600 dark:text-cyan-400">
                    <span className="text-lg">🥤</span>
                  </div>
                  <h3 className="font-semibold text-sm">Minuman (Teh/Jeruk/dll)</h3>
                </div>
                <div className="mt-3">
                  <p className="text-xl font-bold">{totalMinumanQty} <span className="text-xs font-normal text-muted-foreground">gelas</span></p>
                  <p className="text-sm font-semibold text-success mt-1">{formatCurrency(totalMinumanSales)}</p>
                </div>
              </div>

              <div className="card-elevated p-5 bg-orange-50/50 dark:bg-orange-900/10 border-l-4 border-orange-500">
                <div className="flex items-center gap-2 mb-2">
                  <div className="p-1.5 bg-orange-100 dark:bg-orange-900/30 rounded-lg text-orange-600 dark:text-orange-400">
                    <span className="text-lg">🍪</span>
                  </div>
                  <h3 className="font-semibold text-sm">Snack/Kerupuk</h3>
                </div>
                <div className="mt-3">
                  <p className="text-xl font-bold">{totalSnackQty} <span className="text-xs font-normal text-muted-foreground">bks</span></p>
                  <p className="text-sm font-semibold text-success mt-1">{formatCurrency(totalSnackSales)}</p>
                </div>
              </div>
            </div>
          );
        })()}

        {/* === ANALISIS RATA-RATA & RINCIAN HARIAN === */}
        {stats && (() => {
          const analysis = getTargetAnalysis();
          const days = analysis.days;
          const totalSales = Number(stats.total_sales) || 0;
          const totalTax = Number(stats.total_tax) || 0;
          // Pajak yang dipungut bukan pendapatan toko (titipan untuk negara), jadi
          // semua hitungan laba memakai penjualan tanpa pajak.
          const salesExTax = totalSales - totalTax;
          const totalCogs = Number(stats.total_cogs) || 0;
          const totalProfit = Number(stats.total_profit) || 0;
          const totalOrders = Number(stats.total_orders) || 0;

          const avgSalesPerDay = days > 0 ? totalSales / days : 0;
          const avgCogsPerDay = days > 0 ? totalCogs / days : 0;
          const avgProfitPerDay = days > 0 ? totalProfit / days : 0;
          const avgOrdersPerDay = days > 0 ? totalOrders / days : 0;
          const avgSalesPerOrder = totalOrders > 0 ? totalSales / totalOrders : 0;
          const profitMargin = salesExTax > 0 ? (totalProfit / salesExTax) * 100 : 0;

          // Build per-day breakdown — gunakan isoDate untuk lookup & sorting agar akurat
          const perDayMap: Record<string, { isoDate: string; displayDate: string; orders: number; pendapatan: number; pajak: number; hpp: number; profit: number }> = {};
          orders.forEach((order: any) => {
            if (order.status === 'cancelled') return;
            const d = new Date(order.created_at);
            // Gunakan local date string untuk key agar tidak kena timezone UTC issue
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            const isoDate = `${y}-${m}-${dd}`;
            const displayDate = d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
            if (!perDayMap[isoDate]) {
              perDayMap[isoDate] = { isoDate, displayDate, orders: 0, pendapatan: 0, pajak: 0, hpp: 0, profit: 0 };
            }
            perDayMap[isoDate].orders += 1;
            perDayMap[isoDate].pendapatan += parseFloat(order.total) || 0;
            perDayMap[isoDate].pajak += parseFloat(order.tax_amount) || 0;
            perDayMap[isoDate].hpp += parseFloat(order.cogs) || 0;
            perDayMap[isoDate].profit += parseFloat(order.profit) || 0;
          });
          // Sort berdasarkan isoDate string (YYYY-MM-DD) — aman dan akurat
          const perDayData = Object.values(perDayMap).sort((a, b) => a.isoDate.localeCompare(b.isoDate));

          // === HPP BELANJA HARIAN ===
          const totalShoppingHpp = shoppingData.total || 0;
          // Map belanja per hari untuk tampil di tabel rincian
          const shoppingPerDayMap: Record<string, number> = {};
          const shoppingItemCountMap: Record<string, number> = {};
          (shoppingData.per_day || []).forEach((d: any) => {
            const key = String(d.date || '').substring(0, 10); // normalisasi ke YYYY-MM-DD
            shoppingPerDayMap[key] = Number(d.total) || 0;
            shoppingItemCountMap[key] = Number(d.item_count) || 0;
          });

          // === KALKULASI GAJI PROPORSIONAL ===
          const startD = new Date(filters.start_date);
          const daysInMonth = new Date(startD.getFullYear(), startD.getMonth() + 1, 0).getDate();

          let totalSalaryForRange = 0;
          const salaryBreakdown: { name: string; monthlySalary: number; salaryType: string; baseSalary: number; bonus: number; prorated: number }[] = [];
          employees.forEach((emp: any) => {
            const monthlySalary = Number(emp.monthly_salary) || 0;
            if (monthlySalary > 0) {
              const prorated = (monthlySalary / daysInMonth) * days;
              totalSalaryForRange += prorated;
              salaryBreakdown.push({
                name: emp.name,
                monthlySalary,
                salaryType: emp.salary_type || 'auto',
                baseSalary: Number(emp.base_salary) || 0,
                bonus: Number(emp.bonus) || 0,
                prorated,
              });
            }
          });

          // Laba bersih = Penjualan (tanpa pajak) - HPP Belanja Harian - Gaji
          const netProfitAfterSalary = salesExTax - totalShoppingHpp - totalSalaryForRange;
          const netProfitMargin = salesExTax > 0 ? (netProfitAfterSalary / salesExTax) * 100 : 0;

          const isMultiDay = days > 1;

          return (
            <div className="card-elevated p-6 mb-8">
              {/* Header */}
              <div className="flex items-center gap-2 mb-6">
                <Activity className="w-5 h-5 text-primary" />
                <h3 className="font-display font-semibold text-lg">Analisis Rata-rata & Rincian Harian</h3>
                <span className="text-xs text-muted-foreground bg-secondary px-2 py-0.5 rounded-full">
                  {filters.start_date === filters.end_date
                    ? filters.start_date
                    : `${filters.start_date} → ${filters.end_date} (${days} hari)`}
                </span>
              </div>

              {/* Rata-rata Cards */}
              {(() => {
                const gajiPerHari = days > 0 ? totalSalaryForRange / days : 0;
                const avgShoppingPerDay = days > 0 ? totalShoppingHpp / days : 0;
                const avgTotalOperasionalPerDay = avgShoppingPerDay + gajiPerHari; // HPP + Gaji
                const avgNetProfitPerDay = days > 0 ? netProfitAfterSalary / days : 0;
                const netMarginPerOrder = totalOrders > 0 ? netProfitAfterSalary / totalOrders : 0;
                return (
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
                    <div className="rounded-xl border border-border p-4 bg-gradient-to-br from-success/5 to-transparent">
                      <div className="flex items-center gap-2 mb-1">
                        <TrendingUp className="w-4 h-4 text-success" />
                        <p className="text-xs text-muted-foreground">Rata-rata Penjualan/Hari</p>
                      </div>
                      <p className="text-lg font-bold text-success">{formatCurrency(avgSalesPerDay)}</p>
                      {isMultiDay && <p className="text-xs text-muted-foreground mt-0.5">dari {days} hari</p>}
                    </div>

                    <div className="rounded-xl border border-border p-4 bg-gradient-to-br from-warning/5 to-transparent">
                      <div className="flex items-center gap-2 mb-1">
                        <TrendingDown className="w-4 h-4 text-warning" />
                        <p className="text-xs text-muted-foreground">Rata-rata Operasional/Hari</p>
                      </div>
                      <p className="text-lg font-bold text-warning">{formatCurrency(avgTotalOperasionalPerDay)}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Belanja {formatCurrency(avgShoppingPerDay)} + Gaji {formatCurrency(gajiPerHari)}
                      </p>
                    </div>

                    <div className="rounded-xl border border-border p-4 bg-gradient-to-br from-blue-500/5 to-transparent">
                      <div className="flex items-center gap-2 mb-1">
                        <DollarSign className="w-4 h-4 text-blue-500" />
                        <p className="text-xs text-muted-foreground">Rata-rata Untung Bersih/Hari</p>
                      </div>
                      <p className={`text-lg font-bold ${avgNetProfitPerDay >= 0 ? 'text-blue-500' : 'text-destructive'}`}>
                        {formatCurrency(avgNetProfitPerDay)}
                      </p>
                      {isMultiDay && <p className="text-xs text-muted-foreground mt-0.5">dari {days} hari</p>}
                    </div>

                    <div className="rounded-xl border border-border p-4 bg-gradient-to-br from-primary/5 to-transparent">
                      <div className="flex items-center gap-2 mb-1">
                        <ShoppingBag className="w-4 h-4 text-primary" />
                        <p className="text-xs text-muted-foreground">Rata-rata Transaksi/Hari</p>
                      </div>
                      <p className="text-lg font-bold">{avgOrdersPerDay.toFixed(1)}</p>
                      {isMultiDay && <p className="text-xs text-muted-foreground mt-0.5">dari {days} hari</p>}
                    </div>

                    <div className="rounded-xl border border-border p-4 bg-gradient-to-br from-purple-500/5 to-transparent">
                      <div className="flex items-center gap-2 mb-1">
                        <Receipt className="w-4 h-4 text-purple-500" />
                        <p className="text-xs text-muted-foreground">Rata-rata/Transaksi</p>
                      </div>
                      <p className="text-lg font-bold text-purple-500">{formatCurrency(avgSalesPerOrder)}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Margin bersih: {netProfitMargin.toFixed(1)}%
                      </p>
                    </div>
                  </div>
                );
              })()}

              {/* Rincian Per Hari — hanya tampil jika range > 1 hari */}
              {isMultiDay && perDayData.length > 0 && (() => {
                const gajiPerHari = days > 0 ? totalSalaryForRange / days : 0;
                return (
                  <>
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2">
                        <CalendarDays className="w-4 h-4 text-muted-foreground" />
                        <p className="text-sm font-semibold">Rincian Per Hari</p>
                        <span className="text-xs text-muted-foreground">
                          (Untung Bersih = Penjualan − Belanja{showGajiCol ? ' − Operasional' : ''})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowGajiCol(v => !v)}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border border-border hover:bg-secondary transition-colors"
                        title={showGajiCol ? 'Sembunyikan kolom Operasional' : 'Tampilkan kolom Operasional'}
                      >
                        {showGajiCol ? (
                          <><svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg> Operasional</>
                        ) : (
                          <><svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5 text-muted-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg> <span className="text-muted-foreground">Operasional</span></>
                        )}
                      </button>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-border bg-secondary/30">
                            <th className="text-left py-2.5 px-3 font-semibold">Tanggal</th>
                            <th className="text-right py-2.5 px-3 font-semibold">Trx</th>
                            <th className="text-right py-2.5 px-3 font-semibold text-success">Penjualan</th>
                            <th className="text-right py-2.5 px-3 font-semibold text-warning">Belanja</th>
                            {showGajiCol && (
                              <th className="text-right py-2.5 px-3 font-semibold text-orange-500">
                                Operasional
                                <div className="text-[10px] font-normal text-muted-foreground">Gaji/Hari</div>
                              </th>
                            )}
                            <th className="text-right py-2.5 px-3 font-semibold text-blue-500">
                              Untung Bersih
                              {!showGajiCol && (
                                <div className="text-[10px] font-normal text-muted-foreground">tanpa operasional</div>
                              )}
                            </th>
                            <th className="text-right py-2.5 px-3 font-semibold">Margin</th>
                          </tr>
                        </thead>
                        <tbody>
                          {perDayData.map((row, idx) => {
                            const belanja = shoppingPerDayMap[row.isoDate] || 0;
                            const untungBersih = showGajiCol
                              ? row.pendapatan - row.pajak - belanja - gajiPerHari
                              : row.pendapatan - row.pajak - belanja;
                            const pendapatanExTax = row.pendapatan - row.pajak;
                            const margin = pendapatanExTax > 0 ? (untungBersih / pendapatanExTax) * 100 : 0;
                            const isBelowAvg = row.pendapatan < avgSalesPerDay;
                            const isProfit = untungBersih >= 0;
                            return (
                              <tr key={idx} className={`border-b border-border/50 hover:bg-secondary/30 transition-colors ${isBelowAvg ? 'opacity-75' : ''}`}>
                                <td className="py-2.5 px-3 font-medium">
                                  <div className="flex items-center gap-1.5">
                                    <CalendarDays className="w-3.5 h-3.5 text-muted-foreground" />
                                    {row.displayDate}
                                    <span className={`text-xs ${isBelowAvg ? 'text-destructive' : 'text-success'}`}>
                                      {isBelowAvg ? '↓' : '↑'}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-right">{row.orders}</td>
                                <td className="py-2.5 px-3 text-right font-medium text-success">{formatCurrency(row.pendapatan)}</td>
                                <td className="py-2.5 px-3 text-right text-warning">
                                  {belanja > 0 ? (
                                    <div>
                                      <div className="font-medium">{formatCurrency(belanja)}</div>
                                      <div className="text-xs text-muted-foreground">
                                        {shoppingItemCountMap[row.isoDate] || 0} item
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="text-muted-foreground text-xs">-</span>
                                  )}
                                </td>
                                {showGajiCol && (
                                  <td className="py-2.5 px-3 text-right text-orange-500 text-xs">{formatCurrency(gajiPerHari)}</td>
                                )}
                                <td className="py-2.5 px-3 text-right font-bold">
                                  <span className={isProfit ? 'text-success' : 'text-destructive'}>
                                    {formatCurrency(untungBersih)}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-right">
                                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${margin >= 20 ? 'bg-success/10 text-success' :
                                    margin >= 10 ? 'bg-warning/10 text-warning' :
                                      margin >= 0 ? 'bg-secondary text-muted-foreground' :
                                        'bg-destructive/10 text-destructive'
                                    }`}>
                                    {margin.toFixed(1)}%
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        {/* Total Row */}
                        <tfoot>
                          <tr className="border-t-2 border-border font-bold bg-secondary/20">
                            <td className="py-3 px-3">TOTAL ({days} hari)</td>
                            <td className="py-3 px-3 text-right">{totalOrders}</td>
                            <td className="py-3 px-3 text-right text-success">{formatCurrency(totalSales)}</td>
                            <td className="py-3 px-3 text-right text-warning">{formatCurrency(totalShoppingHpp)}</td>
                            {showGajiCol && (
                              <td className="py-3 px-3 text-right text-orange-500">{formatCurrency(totalSalaryForRange)}</td>
                            )}
                            <td className="py-3 px-3 text-right">
                              {(() => {
                                const totalUntung = showGajiCol
                                  ? netProfitAfterSalary
                                  : salesExTax - totalShoppingHpp;
                                const totalMargin = salesExTax > 0 ? (totalUntung / salesExTax) * 100 : 0;
                                return (
                                  <span className={totalUntung >= 0 ? 'text-success' : 'text-destructive'}>
                                    {formatCurrency(totalUntung)}
                                  </span>
                                );
                              })()}
                            </td>
                            <td className="py-3 px-3 text-right">
                              {(() => {
                                const totalUntung = showGajiCol
                                  ? netProfitAfterSalary
                                  : salesExTax - totalShoppingHpp;
                                const totalMargin = salesExTax > 0 ? (totalUntung / salesExTax) * 100 : 0;
                                return (
                                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${totalMargin >= 20 ? 'bg-success/10 text-success' :
                                    totalMargin >= 10 ? 'bg-warning/10 text-warning' :
                                      totalMargin >= 0 ? 'bg-secondary text-muted-foreground' :
                                        'bg-destructive/10 text-destructive'
                                    }`}>
                                    {totalMargin.toFixed(1)}%
                                  </span>
                                );
                              })()}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </>
                );
              })()}

              {/* Single day summary — analisa lengkap untuk 1 hari */}
              {!isMultiDay && (() => {
                const gajiHariIni = days > 0 ? totalSalaryForRange / days : 0;
                const belanjaHariIni = totalShoppingHpp;
                // Laba memakai penjualan tanpa pajak (pajak bukan pendapatan toko).
                const untungBersihHariIni = salesExTax - belanjaHariIni - gajiHariIni;
                const marginHariIni = salesExTax > 0 ? (untungBersihHariIni / salesExTax) * 100 : 0;
                return (
                  <div className="mt-4 rounded-xl border border-border overflow-hidden">
                    <div className="bg-secondary/20 px-4 py-2.5 border-b border-border">
                      <p className="text-sm font-semibold flex items-center gap-2">
                        <CalendarDays className="w-4 h-4" />
                        Analisa Keuntungan Hari Ini — {filters.start_date}
                      </p>
                    </div>
                    <table className="w-full text-sm">
                      <tbody>
                        <tr className="border-b border-border/50">
                          <td className="py-2.5 px-4 text-muted-foreground">Penjualan</td>
                          <td className="py-2.5 px-4 text-right font-medium text-success">{formatCurrency(totalSales)}</td>
                        </tr>
                        <tr className="border-b border-border/50">
                          <td className="py-2.5 px-4 text-muted-foreground">Belanja Harian (HPP)</td>
                          <td className="py-2.5 px-4 text-right text-warning">- {formatCurrency(belanjaHariIni)}</td>
                        </tr>
                        <tr className="border-b border-border/50">
                          <td className="py-2.5 px-4 text-muted-foreground">
                            Gaji Karyawan/Hari
                            {salaryBreakdown.length > 0 && (
                              <span className="text-xs ml-1 text-muted-foreground">
                                ({formatCurrency(totalSalaryForRange)}/{daysInMonth} hari)
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right text-orange-500">- {formatCurrency(gajiHariIni)}</td>
                        </tr>
                        <tr className="bg-secondary/10">
                          <td className="py-3 px-4 font-bold">Untung Bersih</td>
                          <td className={`py-3 px-4 text-right font-bold text-lg ${untungBersihHariIni >= 0 ? 'text-success' : 'text-destructive'}`}>
                            {formatCurrency(untungBersihHariIni)}
                            <span className="text-xs font-normal ml-1 text-muted-foreground">
                              ({marginHariIni.toFixed(1)}%)
                            </span>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                );
              })()}



              {/* === SECTION GAJI === */}
              {salaryBreakdown.length > 0 && (
                <>
                  <div className="border-t border-border mt-6 pt-6">
                    <div className="flex items-center gap-2 mb-4">
                      <Users className="w-4 h-4 text-orange-500" />
                      <p className="text-sm font-semibold">Estimasi Gaji Karyawan</p>
                      <span className="text-xs text-muted-foreground bg-secondary px-2 py-0.5 rounded-full">
                        {days} hari dari {daysInMonth} hari dalam bulan
                      </span>
                    </div>

                    <div className="overflow-x-auto mb-4">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-border bg-orange-500/5">
                            <th className="text-left py-2.5 px-4 font-semibold">Karyawan</th>
                            <th className="text-left py-2.5 px-4 font-semibold">Tipe</th>
                            <th className="text-right py-2.5 px-4 font-semibold">Gaji Bulanan</th>
                            <th className="text-right py-2.5 px-4 font-semibold">Bonus</th>
                            <th className="text-right py-2.5 px-4 font-semibold text-orange-500">Estimasi ({days} hari)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {salaryBreakdown.map((emp, idx) => (
                            <tr key={idx} className="border-b border-border/50 hover:bg-secondary/20">
                              <td className="py-2.5 px-4 font-medium">{emp.name}</td>
                              <td className="py-2.5 px-4">
                                <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${emp.salaryType === 'manual'
                                  ? 'bg-blue-500/10 text-blue-500'
                                  : 'bg-secondary text-muted-foreground'
                                  }`}>
                                  {emp.salaryType === 'manual' ? 'Manual' : 'Auto (50rb/hari)'}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-right">{formatCurrency(emp.monthlySalary)}</td>
                              <td className="py-2.5 px-4 text-right text-muted-foreground">
                                {emp.bonus > 0 ? `+${formatCurrency(emp.bonus)}` : '-'}
                              </td>
                              <td className="py-2.5 px-4 text-right font-medium text-orange-500">
                                {formatCurrency(emp.prorated)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t-2 border-border font-bold bg-orange-500/5">
                            <td className="py-3 px-4" colSpan={4}>Total Estimasi Gaji ({days} hari)</td>
                            <td className="py-3 px-4 text-right text-orange-500">{formatCurrency(totalSalaryForRange)}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>

                    {/* Ringkasan Laba Bersih */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-4">
                      <div className="rounded-xl border border-border p-4 bg-success/5">
                        <p className="text-xs text-muted-foreground mb-1">Total Penjualan</p>
                        <p className="text-lg font-bold text-success">{formatCurrency(totalSales)}</p>
                      </div>
                      <div className="rounded-xl border border-border p-4 bg-warning/5">
                        <p className="text-xs text-muted-foreground mb-1">HPP (Belanja Harian)</p>
                        <p className="text-lg font-bold text-warning">- {formatCurrency(totalShoppingHpp)}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">dari data belanja</p>
                      </div>

                      <div className="rounded-xl border border-border p-4 bg-orange-500/5">
                        <div className="flex items-center justify-between mb-1">
                          <p className="text-xs text-muted-foreground">Estimasi Gaji</p>
                          <button
                            type="button"
                            onClick={() => setShowGajiSummary(v => !v)}
                            className="text-muted-foreground hover:text-foreground transition-colors"
                            title={showGajiSummary ? 'Kecualikan gaji dari Laba Bersih' : 'Sertakan gaji ke Laba Bersih'}
                          >
                            {showGajiSummary ? (
                              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                            ) : (
                              <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4 opacity-50" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
                            )}
                          </button>
                        </div>
                        {showGajiSummary ? (
                          <>
                            <p className="text-lg font-bold text-orange-500">- {formatCurrency(totalSalaryForRange)}</p>
                            <p className="text-xs text-muted-foreground mt-0.5">{days} hari</p>
                          </>
                        ) : (
                          <div className="mt-2">
                            <span className="text-xs font-medium bg-secondary px-2 py-1 rounded-md text-muted-foreground">
                              Dikecualikan
                            </span>
                          </div>
                        )}
                      </div>

                      {(() => {
                        const activeLabaBersih = showGajiSummary
                          ? netProfitAfterSalary
                          : salesExTax - totalShoppingHpp;
                        const activeMargin = salesExTax > 0 ? (activeLabaBersih / salesExTax) * 100 : 0;

                        return (
                          <div className={`rounded-xl border-2 p-4 ${activeLabaBersih >= 0
                            ? 'border-success bg-success/5'
                            : 'border-destructive bg-destructive/5'
                            }`}>
                            <p className="text-xs text-muted-foreground mb-1">
                              Laba Bersih {!showGajiSummary && <span className="text-[10px] ml-1">(Tanpa Gaji)</span>}
                            </p>
                            <p className={`text-xl font-bold ${activeLabaBersih >= 0 ? 'text-success' : 'text-destructive'}`}>
                              {formatCurrency(activeLabaBersih)}
                            </p>
                            <p className="text-xs text-muted-foreground mt-0.5">Margin bersih: {activeMargin.toFixed(1)}%</p>
                          </div>
                        );
                      })()}
                    </div>

                    {/* === RINCIAN SETORAN KAS PER METODE PEMBAYARAN === */}
                    {(() => {
                      const paidOrders = orders.filter((o: any) => o.status !== 'cancelled' && o.payment_status === 'paid');

                      const sumByMethod = (method: string) =>
                        paidOrders.reduce((sum: number, o: any) => {
                          const perPerson = perPersonByMethod(o, method);
                          if (perPerson !== null) return sum + perPerson;
                          let s = 0;
                          if (o.payment_method === method) s += Number(o.paid_amount || o.total || 0);
                          if (o.second_payment_method === method) s += Number(o.second_paid_amount || 0);
                          return sum + s;
                        }, 0);

                      const totalCashReceived = sumByMethod('cash');
                      const totalCashChange = paidOrders.reduce((sum: number, o: any) => {
                        if (o.payment_method === 'cash' || o.second_payment_method === 'cash') {
                          return sum + Number(o.change_amount || 0);
                        }
                        return sum;
                      }, 0);

                      const initialCashValue = initialCash ? parseFloat(initialCash) : 0;
                      const cashSales = totalCashReceived - totalCashChange;
                      const totalCash = cashSales + initialCashValue;

                      const totalQris = sumByMethod('qris');
                      const totalCard = sumByMethod('card');
                      const totalNonCash = totalQris + totalCard;
                      const totalAll = totalCash + totalNonCash;

                      return (
                        <div className="mt-6 rounded-xl border border-border overflow-hidden">
                          <div className="bg-secondary/30 px-4 py-2.5 border-b border-border flex items-center justify-between">
                            <p className="text-sm font-semibold flex items-center gap-2">
                              💰 Rincian Setoran Kas
                            </p>
                            <span className="text-xs text-muted-foreground">Total terkumpul: {formatCurrency(totalAll)}</span>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-border">

                            {/* CASH — setoran langsung */}
                            <div className="p-4 bg-emerald-500/5">
                              <div className="flex items-center gap-2 mb-2">
                                <span className="text-lg">💵</span>
                                <div>
                                  <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wide">Cash di Kasir</p>
                                  <p className="text-[10px] text-muted-foreground">Sesuai fisik laci kasir</p>
                                </div>
                              </div>
                              <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">{formatCurrency(totalCash)}</p>
                              <p className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                                Modal: {formatCurrency(initialCashValue)}<br />
                                Jual: {formatCurrency(cashSales)}
                              </p>
                              <div className="mt-2 h-1.5 rounded-full bg-secondary overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-emerald-500 transition-all"
                                  style={{ width: totalAll > 0 ? `${(totalCash / totalAll) * 100}%` : '0%' }}
                                />
                              </div>
                              <p className="text-[10px] text-muted-foreground mt-1">
                                {totalAll > 0 ? ((totalCash / totalAll) * 100).toFixed(1) : '0'}% dari total kas masuk
                              </p>
                            </div>

                            {/* QRIS */}
                            <div className="p-4 bg-blue-500/5">
                              <div className="flex items-center gap-2 mb-2">
                                <span className="text-lg">📱</span>
                                <div>
                                  <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide">QRIS / Transfer</p>
                                  <p className="text-[10px] text-muted-foreground">Masuk rekening — belum di tangan</p>
                                </div>
                              </div>
                              <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">{formatCurrency(totalNonCash)}</p>
                              <div className="mt-2 h-1.5 rounded-full bg-secondary overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-blue-500 transition-all"
                                  style={{ width: totalAll > 0 ? `${(totalNonCash / totalAll) * 100}%` : '0%' }}
                                />
                              </div>
                              <p className="text-xs text-muted-foreground mt-1">
                                {totalAll > 0 ? ((totalNonCash / totalAll) * 100).toFixed(1) : '0'}% dari total
                                {totalQris > 0 && totalCard > 0 && (
                                  <span className="ml-1">(QRIS {formatCurrency(totalQris)} + TF {formatCurrency(totalCard)})</span>
                                )}
                              </p>
                            </div>

                            {/* RINGKASAN */}
                            <div className="p-4 bg-secondary/10">
                              <div className="flex items-center gap-2 mb-2">
                                <span className="text-lg">📊</span>
                                <div>
                                  <p className="text-xs font-semibold uppercase tracking-wide">Kesimpulan</p>
                                  <p className="text-[10px] text-muted-foreground">Belanja dibayar dari kas</p>
                                </div>
                              </div>
                              <div className="space-y-1.5 text-sm">
                                <div className="flex justify-between">
                                  <span className="text-muted-foreground">Kas Masuk (Cash)</span>
                                  <span className="font-medium text-emerald-600 dark:text-emerald-400">{formatCurrency(totalCash)}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span className="text-muted-foreground">Belanja (HPP)</span>
                                  <span className="font-medium text-warning">- {formatCurrency(totalShoppingHpp)}</span>
                                </div>
                                <div className="border-t border-border pt-1.5 flex justify-between font-bold">
                                  <span>Sisa Kas</span>
                                  <span className={totalCash - totalShoppingHpp >= 0 ? 'text-success' : 'text-destructive'}>
                                    {formatCurrency(totalCash - totalShoppingHpp)}
                                  </span>
                                </div>
                                {totalNonCash > 0 && (
                                  <div className="flex justify-between text-xs text-muted-foreground pt-0.5">
                                    <span>+ Rekening (TF/QRIS)</span>
                                    <span className="text-blue-500">{formatCurrency(totalNonCash)}</span>
                                  </div>
                                )}
                              </div>
                            </div>

                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </>
              )}
            </div>
          );
        })()}

        {/* Sales Chart */}
        {stats && (
          <div className="card-elevated p-4 md:p-6 mb-8">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-primary" />
                <h3 className="font-display font-semibold text-lg">Grafik Penjualan</h3>
              </div>

              {/* Chart View Toggle */}
              <div className="flex gap-2">
                <button
                  className={`px-3 py-1.5 text-sm rounded-lg transition-colors ${chartView === 'daily'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary hover:bg-secondary/80'
                    }`}
                  onClick={() => setChartView('daily')}
                >
                  Harian
                </button>
                <button
                  className={`px-3 py-1.5 text-sm rounded-lg transition-colors ${chartView === 'monthly'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary hover:bg-secondary/80'
                    }`}
                  onClick={() => setChartView('monthly')}
                >
                  Bulanan
                </button>
                <button
                  className={`px-3 py-1.5 text-sm rounded-lg transition-colors ${chartView === 'yearly'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary hover:bg-secondary/80'
                    }`}
                  onClick={() => setChartView('yearly')}
                >
                  Tahunan
                </button>
              </div>
            </div>

            {chartData.length > 0 ? (
              <Suspense fallback={
                <div className="h-[350px] flex items-center justify-center text-sm text-muted-foreground">
                  Memuat grafik...
                </div>
              }>
                <SalesBarChart chartData={chartData} chartView={chartView} />
              </Suspense>
            ) : (
              <div className="text-center py-12 text-muted-foreground">
                <BarChart3 className="w-12 h-12 mx-auto mb-3 opacity-50" />
                <p>Tidak ada data transaksi dalam periode ini</p>
                <p className="text-sm mt-1">Silakan ubah filter tanggal atau tambah transaksi baru</p>
              </div>
            )}
          </div>
        )}

        {/* Menu Stats Table */}
        {menuStats.length > 0 && (() => {
          // Collect unique values for filter dropdowns
          const allKuahVariants = [...new Set((menuStats as any[]).map(i => i.kuahVariant).filter(Boolean))].sort();
          const allPaymentMethods = [...new Set((menuStats as any[]).map(i => i.paymentMethod).filter(Boolean))].sort();

          // Apply filters
          const filteredStats = (menuStats as any[]).filter(item => {
            if (menuFilter.packagingType !== 'all' && item.packagingType !== menuFilter.packagingType) return false;
            if (menuFilter.paymentMethod !== 'all' && item.paymentMethod !== menuFilter.paymentMethod) return false;
            if (menuFilter.kuahVariant !== 'all') {
              if (menuFilter.kuahVariant === 'none' && item.kuahVariant !== '') return false;
              if (menuFilter.kuahVariant !== 'none' && item.kuahVariant !== menuFilter.kuahVariant) return false;
            }
            if (menuFilter.category !== 'all') {
              const cat = (item.category || '').toLowerCase();
              const name = (item.name || '').toLowerCase();
              if (menuFilter.category === 'makanan' && !(cat === 'makanan' || name.includes('bakso') || name.includes('mie') || name.includes('nasi'))) return false;
              if (menuFilter.category === 'minuman' && !(cat === 'minuman' || name.includes('jeruk') || name.includes('teh') || name.includes('mineral') || name.includes('aquviva'))) return false;
              if (menuFilter.category === 'snack' && !(cat === 'snack' || name.includes('kerupuk') || name.includes('krupuk') || name.includes('kacang'))) return false;
            }
            return true;
          });

          // Group filtered stats by name for visual grouping
          const grouped: { name: string; items: any[] }[] = [];
          filteredStats.forEach((item) => {
            const existing = grouped.find(g => g.name === item.name);
            if (existing) {
              existing.items.push(item);
            } else {
              grouped.push({ name: item.name, items: [item] });
            }
          });

          // Payment method recap from filtered data
          const paymentRecap: Record<string, { qty: number; total: number }> = {};
          filteredStats.forEach(item => {
            const pm = item.paymentMethod || 'unknown';
            if (!paymentRecap[pm]) paymentRecap[pm] = { qty: 0, total: 0 };
            paymentRecap[pm].qty += item.quantity;
            paymentRecap[pm].total += item.total;
          });

          const hasActiveFilter = menuFilter.category !== 'all' || menuFilter.packagingType !== 'all' ||
            menuFilter.paymentMethod !== 'all' || menuFilter.kuahVariant !== 'all';

          const pmLabels: Record<string, string> = { cash: '💵 Cash', qris: '📱 QRIS', card: '💳 Card' };
          const pmColors: Record<string, string> = {
            cash: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-200 dark:border-emerald-700',
            qris: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-blue-200 dark:border-blue-700',
            card: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400 border-purple-200 dark:border-purple-700',
          };

          return (
            <div className="card-elevated p-6 mb-8">
              {/* Header */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-5">
                <h3 className="font-display font-semibold text-lg">Ringkasan Penjualan Menu</h3>
                <span className="text-xs text-muted-foreground bg-secondary px-2.5 py-1 rounded-full">
                  {filteredStats.reduce((a, i) => a + i.quantity, 0)} porsi · {formatCurrency(filteredStats.reduce((a, i) => a + i.total, 0))}
                </span>
              </div>

              {/* Filter Controls */}
              <div className="bg-secondary/30 rounded-xl p-4 mb-5 border border-border">
                <div className="flex items-center gap-2 mb-3">
                  <Filter className="w-4 h-4 text-muted-foreground" />
                  <p className="text-sm font-semibold">Filter Rekap Menu</p>
                  {hasActiveFilter && (
                    <button
                      onClick={() => setMenuFilter({ category: 'all', packagingType: 'all', paymentMethod: 'all', kuahVariant: 'all' })}
                      className="ml-auto text-xs text-destructive hover:underline flex items-center gap-1"
                    >
                      ✕ Reset Filter
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  {/* Category filter */}
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">Jenis Menu</label>
                    <Select value={menuFilter.category} onValueChange={val => setMenuFilter(f => ({ ...f, category: val }))}>
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Semua" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Semua Jenis</SelectItem>
                        <SelectItem value="makanan">🍜 Makanan</SelectItem>
                        <SelectItem value="minuman">🥤 Minuman</SelectItem>
                        <SelectItem value="snack">🍪 Snack</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Packaging Type filter */}
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">Tipe</label>
                    <Select value={menuFilter.packagingType} onValueChange={val => setMenuFilter(f => ({ ...f, packagingType: val }))}>
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Semua" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Semua Tipe</SelectItem>
                        <SelectItem value="Makan Disini">🍽️ Makan Disini</SelectItem>
                        <SelectItem value="Dibungkus">📦 Dibungkus</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Payment Method filter */}
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">Pembayaran</label>
                    <Select value={menuFilter.paymentMethod} onValueChange={val => setMenuFilter(f => ({ ...f, paymentMethod: val }))}>
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Semua" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Semua Pembayaran</SelectItem>
                        {allPaymentMethods.map(pm => (
                          <SelectItem key={pm} value={pm}>
                            {pmLabels[pm] || pm}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Kuah Variant filter */}
                  <div>
                    <label className="text-xs text-muted-foreground mb-1 block">Variasi</label>
                    <Select value={menuFilter.kuahVariant} onValueChange={val => setMenuFilter(f => ({ ...f, kuahVariant: val }))}>
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Semua" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Semua Variasi</SelectItem>
                        <SelectItem value="none">Tanpa Variasi</SelectItem>
                        {allKuahVariants.map(v => (
                          <SelectItem key={v} value={v}>{v}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>

              {/* Payment Method Recap Cards */}
              {Object.keys(paymentRecap).length > 1 && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-5">
                  {Object.entries(paymentRecap).sort(([a], [b]) => a.localeCompare(b)).map(([pm, data]) => (
                    <div key={pm} className={`rounded-xl p-3 border ${pmColors[pm] || 'bg-secondary/30 border-border text-foreground'}`}>
                      <p className="text-xs font-semibold mb-1">{pmLabels[pm] || pm}</p>
                      <p className="text-lg font-bold">{data.qty} <span className="text-xs font-normal">porsi</span></p>
                      <p className="text-xs font-medium mt-0.5">{formatCurrency(data.total)}</p>
                    </div>
                  ))}
                  {/* Total card */}
                  <div className="rounded-xl p-3 border-2 border-primary/30 bg-primary/5">
                    <p className="text-xs font-semibold text-primary mb-1">📊 Total</p>
                    <p className="text-lg font-bold">{filteredStats.reduce((a, i) => a + i.quantity, 0)} <span className="text-xs font-normal">porsi</span></p>
                    <p className="text-xs font-medium mt-0.5 text-primary">{formatCurrency(filteredStats.reduce((a, i) => a + i.total, 0))}</p>
                  </div>
                </div>
              )}

              {filteredStats.length === 0 ? (
                <div className="text-center py-10 text-muted-foreground">
                  <ShoppingBag className="w-10 h-10 mx-auto mb-2 opacity-40" />
                  <p className="text-sm">Tidak ada data yang sesuai filter</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-border bg-secondary/20">
                        <th className="text-left py-3 px-4 text-sm font-semibold">Nama Menu</th>
                        <th className="text-left py-3 px-4 text-sm font-semibold">Variasi</th>
                        <th className="text-left py-3 px-4 text-sm font-semibold">Tipe</th>
                        <th className="text-left py-3 px-4 text-sm font-semibold">Pembayaran</th>
                        <th className="text-right py-3 px-4 text-sm font-semibold">Terjual</th>
                        <th className="text-right py-3 px-4 text-sm font-semibold">Total Penjualan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grouped.map((group, gIdx) => {
                        const groupTotal = group.items.reduce((a: number, i: any) => a + i.total, 0);
                        const groupQty = group.items.reduce((a: number, i: any) => a + i.quantity, 0);
                        const isMultiRow = group.items.length > 1;

                        return (
                          <React.Fragment key={`grp-${gIdx}`}>
                            {/* Group header row: shown when menu has multiple variant/tipe rows */}
                            {isMultiRow && (
                              <tr key={`group-${gIdx}`} className="bg-secondary/20 border-t-2 border-border">
                                <td className="py-2 px-4 text-sm font-bold text-foreground" colSpan={4}>
                                  🍽️ {group.name}
                                </td>
                                <td className="py-2 px-4 text-sm text-right font-bold text-muted-foreground">{groupQty}</td>
                                <td className="py-2 px-4 text-sm text-right font-bold text-success">{formatCurrency(groupTotal)}</td>
                              </tr>
                            )}
                            {/* Sub-rows per variant + packaging type + payment */}
                            {group.items.map((item: any, iIdx: number) => (
                              <tr
                                key={`${gIdx}-${iIdx}`}
                                className={`border-b border-border/60 hover:bg-secondary/50 ${isMultiRow ? 'bg-background' : ''}`}
                              >
                                {/* Show menu name only if single row (no grouping header) */}
                                {!isMultiRow ? (
                                  <td className="py-3 px-4 text-sm font-medium">{item.name}</td>
                                ) : (
                                  <td className="py-2.5 px-4 text-sm text-muted-foreground pl-8">↳</td>
                                )}
                                <td className="py-2.5 px-4 text-sm">
                                  {item.kuahVariant ? (
                                    item.name.toLowerCase().includes('bakso') ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400 border border-orange-200 dark:border-orange-700/50">
                                        🍜 {item.kuahVariant}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border border-blue-200 dark:border-blue-700/50">
                                        🥤 {item.kuahVariant}
                                      </span>
                                    )
                                  ) : (
                                    <span className="text-muted-foreground text-xs italic">-</span>
                                  )}
                                </td>
                                {/* Packaging type badge */}
                                <td className="py-2.5 px-4 text-sm">
                                  {item.packagingType === 'Dibungkus' ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border border-amber-200 dark:border-amber-700/50">
                                      📦 Dibungkus
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border border-blue-200 dark:border-blue-700/50">
                                      🍽️ Makan Disini
                                    </span>
                                  )}
                                </td>
                                {/* Payment Method badge */}
                                <td className="py-2.5 px-4 text-sm">
                                  <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${pmColors[item.paymentMethod] || 'bg-secondary text-foreground border-border'}`}>
                                    {pmLabels[item.paymentMethod] || item.paymentMethod || '-'}
                                  </span>
                                </td>
                                <td className="py-2.5 px-4 text-sm text-right font-medium">{item.quantity}</td>
                                <td className="py-2.5 px-4 text-sm text-right font-semibold text-success">
                                  {formatCurrency(item.total)}
                                </td>
                              </tr>
                            ))}
                          </React.Fragment>
                        );
                      })}
                      {/* Grand Total row */}
                      <tr className="bg-secondary/30 font-bold border-t-2 border-border">
                        <td className="py-3 px-4 text-sm" colSpan={4}>Total {hasActiveFilter ? '(Terfilter)' : 'Keseluruhan'}</td>
                        <td className="py-3 px-4 text-sm text-right">
                          {filteredStats.reduce((acc, curr) => acc + curr.quantity, 0)}
                        </td>
                        <td className="py-3 px-4 text-sm text-right text-success">
                          {formatCurrency(filteredStats.reduce((acc, curr) => acc + curr.total, 0))}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })()}

        {/* Orders Table */}
        <div className="card-elevated p-6">
          {(() => {
            const editedCount = orders.filter((o) => (o.edit_count ?? 0) > 0).length;
            const sourceCount = (k: string) => k === 'all' ? orders.length : orders.filter((o) => (o.entry_source || 'system') === k).length;
            return (
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <h3 className="font-display font-semibold text-lg">Riwayat Transaksi</h3>
                <div className="flex flex-wrap items-center gap-2">
                <div className="flex rounded-full border border-border p-0.5 bg-background" role="group" aria-label="Sumber bon">
                  {(['all', 'system', 'offline', 'manual'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSourceFilter(k)}
                      aria-pressed={sourceFilter === k}
                      className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${sourceFilter === k ? 'bg-primary text-primary-foreground' : 'hover:bg-secondary'}`}
                    >
                      {k === 'all' ? 'Semua sumber' : ENTRY_SOURCE_LABEL[k]} <span className="opacity-70 tabular-nums">{sourceCount(k)}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setEditedOnly((v) => !v)}
                  aria-pressed={editedOnly}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium border transition-colors ${editedOnly ? 'bg-warning text-warning-foreground border-warning' : 'bg-background border-border hover:bg-secondary'}`}
                >
                  Hanya bon yang diedit
                  <span className={`px-1.5 rounded-full text-xs tabular-nums ${editedOnly ? 'bg-background/30' : 'bg-warning/15 text-warning'}`}>{editedCount}</span>
                </button>
                </div>
              </div>
            );
          })()}

          {orders.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <ShoppingBag className="w-12 h-12 mx-auto mb-3 opacity-50" />
              <p>Tidak ada transaksi dalam periode ini</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-3 px-4 text-sm font-semibold">ID</th>
                    <th className="text-left py-3 px-4 text-sm font-semibold">Tanggal</th>
                    <th className="text-left py-3 px-4 text-sm font-semibold">Pembeli</th>
                    {canEdit() && (
                      <th className="text-left py-3 px-4 text-sm font-semibold">Kasir</th>
                    )}
                    <th className="text-left py-3 px-4 text-sm font-semibold">Pembayaran</th>
                    <th className="text-left py-3 px-4 text-sm font-semibold">Status</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold">Total</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold">HPP</th>
                    <th className="text-right py-3 px-4 text-sm font-semibold">Profit</th>
                    <th className="text-center py-3 px-4 text-sm font-semibold">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.filter((o) => (!editedOnly || (o.edit_count ?? 0) > 0) && (sourceFilter === 'all' || (o.entry_source || 'system') === sourceFilter)).map((order) => (
                    <tr key={order.id} className="border-b border-border hover:bg-secondary/50">
                      <td className="py-3 px-4 text-sm font-mono">
                        <div className="flex flex-col items-start gap-1">
                          <span>#{order.daily_number || order.id}</span>
                          <EditedBadge count={order.edit_count} onClick={() => setHistoryOrderId(order.id)} />
                          <EntrySourceBadge order={order} />
                          {order.entry_source === 'manual' && (
                            <span className="text-[10px] text-muted-foreground font-sans max-w-[180px] leading-tight">{entrySourceDetail(order).split(' · ').slice(1).join(' · ')}</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-sm">
                        {new Date(order.created_at).toLocaleDateString('id-ID', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-3 px-4 text-sm">{order.customer_name || '-'}</td>
                      {canEdit() && (
                        <td className="py-3 px-4 text-sm">{order.user?.name || '-'}</td>
                      )}
                      <td className="py-3 px-4 text-sm">
                        <span className="px-2 py-1 bg-secondary rounded-full text-xs capitalize">
                          {order.payment_method}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-sm">
                        <span className={`px-2 py-1 rounded-full text-xs capitalize font-medium ${order.status === 'cancelled'
                          ? 'bg-destructive/10 text-destructive'
                          : order.payment_status === 'paid'
                            ? 'bg-success/10 text-success'
                            : 'bg-warning/10 text-warning'
                          }`}>
                          {order.status === 'cancelled'
                            ? 'Dibatalkan'
                            : order.payment_status === 'paid'
                              ? 'Selesai'
                              : 'Belum Bayar'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-sm text-right font-semibold">
                        {formatCurrency(order.total)}
                      </td>
                      <td className="py-3 px-4 text-sm text-right text-warning">
                        {formatCurrency(order.cogs)}
                      </td>
                      <td className="py-3 px-4 text-sm text-right text-success font-semibold">
                        {formatCurrency(order.profit)}
                      </td>
                      <td className="py-3 px-4 text-sm text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            className="p-2 rounded-lg hover:bg-primary/10 text-primary"
                            onClick={() => handleViewOrder(order.id)}
                            title="Lihat & Print Nota"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {order.status !== 'cancelled' && (
                            <button
                              className="p-2 rounded-lg hover:bg-warning/10 text-warning"
                              onClick={() => handleEditOrder(order)}
                              title="Edit Pesanan"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {order.status !== 'cancelled' && (
                            <button
                              className="p-2 rounded-lg hover:bg-destructive/10 text-destructive"
                              onClick={() => handleCancelOrder(order)}
                              title="Batalkan Pesanan"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                          {(order.payment_method === 'qris' || order.payment_method === 'card') && order.status !== 'cancelled' && (
                            <button
                              className="p-2 rounded-lg hover:bg-blue-500/10 text-blue-500 relative"
                              onClick={() => {
                                setSelectedProofOrder(order);
                                setShowPaymentProofDialog(true);
                              }}
                              title="Bukti Pembayaran"
                            >
                              <ImageIcon className="w-4 h-4" />
                              {order.payment_proof && order.payment_proof.length > 0 && (
                                <span className="absolute -top-1 -right-1 bg-blue-500 text-white text-xs rounded-full w-4 h-4 flex items-center justify-center">
                                  {order.payment_proof.length}
                                </span>
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Payment Summary */}
          {orders.length > 0 && (() => {
            const paidOrders = orders.filter(o => o.status !== 'cancelled' && o.payment_status === 'paid');

            // Use initial cash from localStorage (user input)
            const initialCashTotal = initialCash ? parseFloat(initialCash) : 0;

            const calculateMethodTotal = (method: string) => {
              return paidOrders.reduce((sum, o) => {
                const perPerson = perPersonByMethod(o, method);
                if (perPerson !== null) return sum + perPerson;
                let orderSum = 0;
                if (o.payment_method === method) orderSum += Number(o.paid_amount || 0);
                if (o.second_payment_method === method) orderSum += Number(o.second_paid_amount || 0);
                return sum + orderSum;
              }, 0);
            };

            const calculateMethodCount = (method: string) => {
              return paidOrders.reduce((count, o) => {
                if ((o as any).payments?.length) return count + (o as any).payments.filter((p: any) => p.method === method).length;
                let c = 0;
                if (o.payment_method === method) c++;
                if (o.second_payment_method === method) c++;
                return count + c;
              }, 0);
            };

            const cashSales = calculateMethodTotal('cash');
            const qrisTotal = calculateMethodTotal('qris');
            const cardTotal = calculateMethodTotal('card');

            const cashChange = paidOrders
              .reduce((sum, o) => {
                // Change is given only if Cash is involved? Usually yes.
                // Simplification: Change amount is stored in order. Assume it comes from Cash drawer.
                // Only subtract change if there was a cash payment?
                // If pay Qris then Cash, change likely from Cash.
                // If pay Cash then Qris?? Unlikely flow.
                // Safer: If any payment segment is cash, change comes from drawer.
                if (o.payment_method === 'cash' || o.second_payment_method === 'cash') {
                  return sum + Number(o.change_amount || 0);
                }
                return sum;
              }, 0);

            // Cash in register = Initial Cash + Cash Sales - Change Given
            const cashInRegister = initialCashTotal + cashSales - cashChange;

            const totalPaid = cashSales + qrisTotal + cardTotal;

            const cashCount = calculateMethodCount('cash');
            const qrisCount = calculateMethodCount('qris');
            const cardCount = calculateMethodCount('card');

            return (
              <div className="mt-6 bg-gradient-to-br from-primary/5 to-primary/10 rounded-xl p-6 border border-primary/20">
                <div className="flex items-center justify-between mb-4">
                  <h4 className="font-display font-semibold text-lg flex items-center gap-2">
                    <DollarSign className="w-5 h-5 text-primary" />
                    Ringkasan Pembayaran
                  </h4>
                  <button
                    onClick={() => setShowInitialCashDialog(true)}
                    className="flex items-center gap-2 px-3 py-1.5 text-sm bg-primary/10 hover:bg-primary/20 text-primary rounded-lg transition-colors"
                    title="Input Modal Awal Kasir"
                  >
                    <Edit2 className="w-4 h-4" />
                    {initialCash ? 'Edit Modal Awal' : 'Input Modal Awal'}
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                  {/* Cash */}
                  <div className="bg-background rounded-lg p-4 border border-border">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm text-muted-foreground">Cash</span>
                      <span className="text-xs bg-green-500/10 text-green-600 px-2 py-0.5 rounded-full font-medium">
                        {cashCount}x
                      </span>
                    </div>
                    <p className="text-xl font-bold text-green-600">{formatCurrency(cashSales)}</p>
                    <p className="text-xs text-muted-foreground mt-1">Uang tunai yang harus ada di kasir</p>
                  </div>

                  {/* QRIS */}
                  <div className="bg-background rounded-lg p-4 border border-border">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm text-muted-foreground">QRIS</span>
                      <span className="text-xs bg-blue-500/10 text-blue-600 px-2 py-0.5 rounded-full font-medium">
                        {qrisCount}x
                      </span>
                    </div>
                    <p className="text-xl font-bold text-blue-600">{formatCurrency(qrisTotal)}</p>
                    <p className="text-xs text-muted-foreground mt-1">Pembayaran digital (cek rekening bank)</p>
                  </div>

                  {/* Card */}
                  <div className="bg-background rounded-lg p-4 border border-border">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm text-muted-foreground">Card</span>
                      <span className="text-xs bg-purple-500/10 text-purple-600 px-2 py-0.5 rounded-full font-medium">
                        {cardCount}x
                      </span>
                    </div>
                    <p className="text-xl font-bold text-purple-600">{formatCurrency(cardTotal)}</p>
                    <p className="text-xs text-muted-foreground mt-1">Pembayaran digital (cek rekening bank)</p>
                  </div>

                  {/* Total Terbayar */}
                  <div className="bg-primary/10 rounded-lg p-4 border-2 border-primary/30">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-semibold text-primary">Total Terbayar</span>
                      <span className="text-xs bg-primary/20 text-primary px-2 py-0.5 rounded-full font-bold">
                        {paidOrders.length}x
                      </span>
                    </div>
                    <p className="text-2xl font-bold text-primary">{formatCurrency(totalPaid)}</p>
                  </div>

                  {/* Cash in Register */}
                  <div className="bg-orange-500/10 rounded-lg p-4 border-2 border-orange-500/30">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-semibold text-orange-600">Uang di Kasir</span>
                    </div>
                    <p className="text-2xl font-bold text-orange-600">{formatCurrency(cashInRegister)}</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Modal: {formatCurrency(initialCashTotal)} + Penjualan: {formatCurrency(cashSales)} - Kembalian: {formatCurrency(cashChange)}
                    </p>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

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
            <DialogHeader>
              <DialogTitle className="font-display">Detail Transaksi</DialogTitle>
            </DialogHeader>

            <div className="flex justify-center gap-2 mb-2 bg-secondary/50 p-1 rounded-lg">
              <button
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${receiptMode === 'customer' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:bg-background/50'}`}
                onClick={() => setReceiptMode('customer')}
              >
                Struk Pelanggan
              </button>
              <button
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${receiptMode === 'kitchen' ? 'bg-background shadow-sm text-foreground' : 'text-muted-foreground hover:bg-background/50'}`}
                onClick={() => setReceiptMode('kitchen')}
              >
                Nota Dapur
              </button>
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
                    {selectedOrder && (
                      <>
                        <p className="text-lg font-bold">#{selectedOrder.daily_number || selectedOrder.id}</p>
                        <p className="uppercase text-sm font-bold mt-1">
                          {(selectedOrder as any).order_type === 'dine_in' ? 'DINE IN' : 'TAKEAWAY'}
                        </p>
                        <p className="font-bold text-md mt-1 truncate">{selectedOrder.customer_name || 'Pelanggan'}</p>
                        <div className="text-[10px] mt-1 text-left flex justify-between">
                          <span>{new Date(selectedOrder.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                          <span>Kasir: {selectedOrder.user?.name?.split(' ')[0]}</span>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="space-y-4">
                    {/* Dikelompokkan per kategori dapur & mengikuti pilihan "Cetak bagian",
                        supaya preview sama persis dengan yang keluar di printer. */}
                    {(() => {
                      const kitchenGroups = groupByKitchenCategory(
                        kitchenItemsToPrint,
                        (it: any) => it.menu_item,
                      );
                      const renderKitchenItem = (item: any, idx: number) => {
                      // Skip if menu_item is null (deleted item)
                      if (!item.menu_item) return null;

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
                                {(item as any).is_takeaway && (
                                  <span className="font-bold text-xs border-2 border-black inline-block px-1 rounded-sm">BUNGKUS</span>
                                )}
                                {(item as any).note && (
                                  <span className="text-sm font-bold italic bg-black text-white px-1 rounded-sm">
                                    Note: {(item as any).note}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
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
                // CUSTOMER PREVIEW
                <>
                  {/* Header */}
                  <div className="text-center mb-2">
                    <div className="flex justify-center mb-1">
                      {selectedOrder?.store?.image ? (
                        <img
                          src={storageUrl(selectedOrder.store.image)}
                          alt="Store Logo"
                          className="w-12 h-12 object-cover rounded-full"
                        />
                      ) : (
                        <StoreIcon className="w-6 h-6" strokeWidth={1.5} />
                      )}
                    </div>
                    <h1 className="text-lg font-bold uppercase tracking-wider mb-0 leading-none">
                      {selectedOrder?.store?.name || 'KedaiPOS'}
                    </h1>
                    {selectedOrder?.store?.location && (
                      <p className="text-[10px] text-muted-foreground px-1 leading-tight mt-1">
                        {selectedOrder.store.location}
                      </p>
                    )}
                  </div>

                  {selectedOrder && (
                    <>
                      {/* Info */}
                      <div className="text-[10px] mb-2 pb-1 border-b border-dashed border-black">
                        <div className="flex justify-between mb-0.5">
                          <span>#{(selectedOrder as any).daily_number || selectedOrder.id}</span>
                          <span>{new Date(selectedOrder.created_at).toLocaleDateString('id-ID')} {new Date(selectedOrder.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Kasir: {selectedOrder.user?.name?.split(' ')[0]}</span>
                          <span className="capitalize">
                            {(selectedOrder as any).order_type === 'dine_in' ? 'Dine In' :
                             (selectedOrder as any).order_type === 'delivery' ? 'Delivery' : 'Takeaway'}
                          </span>
                        </div>
                        {selectedOrder.customer_name && (
                          <div className="mt-0.5 line-clamp-1">Plg: {selectedOrder.customer_name}</div>
                        )}
                        <div className="mt-0.5 font-bold uppercase text-center border-t border-dashed border-black/50 pt-0.5 mt-1">
                          {selectedOrder.status === 'cancelled' ? 'BATAL' : (selectedOrder.payment_status === 'paid' ? 'LUNAS' : 'BELUM BAYAR')}
                        </div>
                      </div>

                      {/* Items */}
                      <div className="mb-2 pb-1 border-b border-dashed border-black space-y-1">
                        {selectedOrder.items?.map((item: any, idx: number) => {
                          // Skip if menu_item is null (deleted item)
                          if (!item.menu_item) return null;

                          return (
                            <div key={idx} className="text-[10px] leading-tight">
                              <div className="font-bold flex items-center gap-1">
                                {item.menu_item.name}
                                {item.is_takeaway && <span className="text-[9px] uppercase font-normal border border-black px-0.5 rounded-sm">Bungkus</span>}
                              </div>
                              {item.note && <div className="italic text-[9px] mb-0.5">- {item.note}</div>}
                              <ReceiptItemPromo item={item} />
                              {(() => {
                                // Tampilkan harga per item sudah termasuk pajak, supaya
                                // pelanggan tidak bingung kenapa TOTAL lebih besar dari
                                // jumlah harga yang tertera di sini.
                                const pct = Number((selectedOrder as any).tax_percentage ?? 0);
                                const line = item.quantity * item.price;
                                const unitTaxed = pct > 0 ? item.price + Math.round(item.price * pct / 100) : item.price;
                                const lineTaxed = pct > 0 ? line + Math.round(line * pct / 100) : line;
                                return <div className="flex justify-between">
                                      <span>{item.quantity} x {formatCurrency(unitTaxed)}</span>
                                      <span className="font-semibold">{formatCurrency(lineTaxed)}</span>
                                    </div>;
                              })()}
                            </div>
                          );
                        })}
                      </div>

                      {/* Totals */}
                      <div className="mb-2 text-[10px] space-y-0.5">
                        {<ReceiptParking order={selectedOrder as any} />}
                        <ReceiptPromoSavings order={selectedOrder as any} />
                        {(selectedOrder as any).order_type === 'delivery' && (selectedOrder as any).delivery_fee > 0 && (
                          <>
                            {(selectedOrder as any).customer_address && (
                              <div className="text-[9px] italic mb-1">Alamat: {(selectedOrder as any).customer_address}</div>
                            )}
                            {(selectedOrder as any).delivery_distance_km && (
                              <div className="flex justify-between">
                                <span>Jarak</span>
                                <span>{(selectedOrder as any).delivery_distance_km} km</span>
                              </div>
                            )}
                            <div className="flex justify-between">
                              <span>Ongkir</span>
                              <span>{formatCurrency((selectedOrder as any).delivery_fee)}</span>
                            </div>
                            <div className="border-t border-dashed border-black/30 my-0.5" />
                          </>
                        )}
                        {Number((selectedOrder as any).tax_amount) > 0 && (
                          <>
                            <div className="flex justify-between">
                              <span>Subtotal (harga menu)</span>
                              <span>{formatCurrency((selectedOrder as any).subtotal ?? selectedOrder.total)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span>{receiptTaxLabel(selectedOrder)}</span>
                              <span>{formatCurrency((selectedOrder as any).tax_amount)}</span>
                            </div>
                            {/* Tegaskan pajak adalah tambahan, bukan potongan dari harga menu */}
                            <p className="text-[9px] italic leading-tight">
                              * Harga per item di atas sudah termasuk pajak
                            </p>
                          </>
                        )}
                        <div className="flex justify-between font-bold text-xs">
                          <span>TOTAL</span>
                          <span>{formatCurrency(selectedOrder.total)}</span>
                        </div>
                        {(selectedOrder as any).payments?.length ? (
                          <ReceiptPayers order={selectedOrder as any} />
                        ) : (selectedOrder as any).second_payment_method ? (
                          <>
                            <div className="text-center font-bold mt-1 mb-0.5 pt-0.5 border-t border-dashed border-black/30">
                              SPLIT BILL
                            </div>
                            <div className="flex justify-between">
                              <span className="uppercase">{(selectedOrder as any).payment_method}</span>
                              <span>{formatCurrency((selectedOrder as any).paid_amount)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="uppercase">{(selectedOrder as any).second_payment_method}</span>
                              <span>{formatCurrency((selectedOrder as any).second_paid_amount)}</span>
                            </div>
                            {Number((selectedOrder as any).change_amount) > 0 && (
                              <div className="flex justify-between font-semibold mt-0.5 border-t border-dashed border-black/30 pt-0.5">
                                <span>Kembalian</span>
                                <span>{formatCurrency((selectedOrder as any).change_amount)}</span>
                              </div>
                            )}
                          </>
                        ) : (selectedOrder as any).paid_amount ? (
                          <>
                            <div className="flex justify-between">
                              <span>Dibayar ({(selectedOrder as any).payment_method?.toUpperCase()})</span>
                              <span>{formatCurrency((selectedOrder as any).paid_amount)}</span>
                            </div>
                            {Number((selectedOrder as any).change_amount) > 0 && (
                              <div className="flex justify-between font-semibold">
                                <span>Kembalian</span>
                                <span>{formatCurrency((selectedOrder as any).change_amount)}</span>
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

            <div className="px-6 pb-6 space-y-2">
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
              {receiptMode === 'kitchen' && (
                <button
                  className="w-full flex items-center justify-center gap-1.5 text-xs text-muted-foreground hover:text-foreground py-1"
                  onClick={() => setShowKitchenPrinterSettings(true)}
                >
                  <Printer className="w-3.5 h-3.5" />
                  {kitchenPrinterEnabled ? 'Printer dapur: QZ Tray aktif · Atur' : 'Atur printer per bagian dapur (QZ Tray)'}
                </button>
              )}
              <div className="flex gap-3">
                <button
                  className="btn-outline flex-1"
                  onClick={() => {
                    setShowReceipt(false);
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

        <KitchenPrinterSettings
          open={showKitchenPrinterSettings}
          onOpenChange={setShowKitchenPrinterSettings}
          storeKey={printerStoreKey}
          storeIdParam={isAdmin() && selectedOrder?.store_id ? String(selectedOrder.store_id) : null}
          onSaved={(cfg) => setKitchenPrinterEnabled(cfg.enabled)}
        />

        {/* Cancel Order Confirmation Dialog */}
        <Dialog open={showCancelDialog} onOpenChange={setShowCancelDialog}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="font-display">Batalkan Pesanan?</DialogTitle>
            </DialogHeader>

            <div className="py-4">
              <p className="text-sm text-muted-foreground mb-4">
                Apakah Anda yakin ingin membatalkan pesanan ini?
              </p>
              {orderToCancel && (
                <div className="bg-secondary/50 p-4 rounded-lg space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">ID Pesanan:</span>
                    <span className="font-mono font-semibold">#{orderToCancel.daily_number || orderToCancel.id}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Total:</span>
                    <span className="font-semibold">{formatCurrency(orderToCancel.total)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Tanggal:</span>
                    <span>{new Date(orderToCancel.created_at).toLocaleDateString('id-ID')}</span>
                  </div>
                </div>
              )}
              <p className="text-xs text-warning mt-4">
                ⚠️ Stok inventory akan dikembalikan setelah pembatalan.
              </p>
            </div>

            <div className="flex gap-3">
              <button
                className="btn-outline flex-1"
                onClick={() => {
                  setShowCancelDialog(false);
                  setOrderToCancel(null);
                }}
              >
                Batal
              </button>
              <button
                className="btn-destructive flex-1 flex items-center justify-center gap-2"
                onClick={confirmCancelOrder}
              >
                <Trash2 className="w-4 h-4" />
                Batalkan Pesanan
              </button>
            </div>
          </DialogContent>
        </Dialog>

        {/* Payment Proof Dialog */}
        <Dialog open={showPaymentProofDialog} onOpenChange={setShowPaymentProofDialog}>
          <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-display">Bukti Pembayaran</DialogTitle>
            </DialogHeader>

            {selectedProofOrder && (
              <div className="space-y-4">
                {/* Order Info */}
                <div className="bg-secondary/50 p-4 rounded-lg space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">ID Pesanan:</span>
                    <span className="font-mono font-semibold">#{selectedProofOrder.daily_number || selectedProofOrder.id}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Total:</span>
                    <span className="font-semibold">{formatCurrency(selectedProofOrder.total)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Metode:</span>
                    <span className="uppercase font-semibold">{selectedProofOrder.payment_method}</span>
                  </div>
                </div>

                {/* Existing Proofs */}
                {selectedProofOrder.payment_proof && selectedProofOrder.payment_proof.length > 0 && (
                  <div>
                    <h4 className="font-semibold mb-3">Bukti yang Sudah Diupload ({selectedProofOrder.payment_proof.length})</h4>
                    <div className="grid grid-cols-2 gap-3">
                      {selectedProofOrder.payment_proof.map((proof: string, index: number) => {
                        const imageUrl = storageUrl(proof);
                        console.log('Image URL:', imageUrl);
                        return (
                          <div key={index} className="relative group">
                            <img
                              src={imageUrl}
                              alt={`Bukti Pembayaran ${index + 1}`}
                              className="w-full h-48 object-cover rounded-lg border-2 border-border"
                              onError={(e) => {
                                console.error('Failed to load image:', imageUrl);
                                e.currentTarget.src = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="100" height="100"%3E%3Crect fill="%23ddd" width="100" height="100"/%3E%3Ctext fill="%23999" x="50%25" y="50%25" text-anchor="middle" dy=".3em"%3EGagal Load%3C/text%3E%3C/svg%3E';
                              }}
                            />
                            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity rounded-lg flex items-center justify-center">
                              <a
                                href={imageUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn-primary text-sm"
                              >
                                Lihat Penuh
                              </a>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Upload New Proofs */}
                <div>
                  <h4 className="font-semibold mb-3">Upload Bukti Baru</h4>
                  <div
                    className="border-2 border-dashed border-border rounded-lg p-6 text-center hover:border-primary/50 transition-colors"
                    onPaste={handlePasteImage}
                    tabIndex={0}
                  >
                    <input
                      type="file"
                      id="payment-proof-upload"
                      accept="image/*"
                      multiple
                      onChange={handleUploadPaymentProof}
                      className="hidden"
                      disabled={uploadingProof}
                    />
                    <label
                      htmlFor="payment-proof-upload"
                      className={`cursor-pointer flex flex-col items-center gap-2 ${uploadingProof ? 'opacity-50' : ''}`}
                    >
                      <Upload className="w-8 h-8 text-muted-foreground" />
                      <p className="text-sm font-medium">
                        {uploadingProof ? 'Mengupload...' : 'Klik untuk upload gambar'}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Atau tekan Ctrl+V untuk paste gambar dari clipboard
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Maksimal 5 gambar, masing-masing max 5MB
                      </p>
                    </label>
                  </div>
                </div>

                <button
                  className="btn-outline w-full"
                  onClick={() => {
                    setShowPaymentProofDialog(false);
                    setSelectedProofOrder(null);
                  }}
                >
                  Tutup
                </button>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Hidden Print Receipt - Outside Dialog */}
        <div id="receipt-print" className="hidden">
          {selectedOrder && receiptMode === 'kitchen' ? (
            // KITCHEN PRINT
            <div className="p-1 font-mono">
              <div className="text-center mb-3 pb-2 border-b-2 border-dashed border-black">
                <h2 className="text-xl font-bold">DAPUR</h2>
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
                <p className="text-lg font-bold">#{selectedOrder.daily_number || selectedOrder.id}</p>
                <p className="uppercase text-sm font-bold mt-1">
                  {(selectedOrder as any).order_type === 'dine_in' ? 'DINE IN' : 'TAKEAWAY'}
                </p>
                <p className="font-bold text-md mt-1 truncate">{selectedOrder.customer_name || 'Pelanggan'}</p>
                <div className="text-[10px] mt-1 text-left flex justify-between">
                  <span>{new Date(selectedOrder.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                  <span>{selectedOrder.user?.name?.split(' ')[0]}</span>
                </div>
              </div>
              <div className="space-y-4">
                {(() => {
                // Hanya item dari bagian dapur yang dipilih (lihat "Cetak bagian").
                const printItems: any[] = kitchenItemsToPrint;
                const kitchenGroups = groupByKitchenCategory(printItems, (it: any) => it.menu_item);
                const renderPrintItem = (item: any, idx: number) => (
                  <div key={idx} className="border-b border-dashed border-black/20 pb-2 last:border-0">
                    <div className="flex gap-3 items-start">
                      <span className="font-bold text-2xl w-8 text-center leading-none mt-1">{item.quantity}</span>
                      <div className="flex-1">
                        <p className="font-bold text-xl leading-tight">
                          {generateKitchenCode(item.menu_item.name)}
                        </p>
                        <p className="text-[10px] uppercase mb-1">{item.menu_item.name}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {(item as any).is_takeaway && (
                            <span className="font-bold text-xs border border-black inline-block px-1">BUNGKUS</span>
                          )}
                          {(item as any).note && (
                            <span className="text-sm font-bold italic bg-black text-white px-1 print:bg-transparent print:text-black print:border-2 print:border-black print:not-italic" style={{ WebkitPrintColorAdjust: 'exact' }}>
                              Note: {(item as any).note}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );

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
          ) : selectedOrder && (
            // CUSTOMER PRINT
            <div className="p-0">
              <div className="text-center mb-2">
                <div className="flex justify-center mb-1">
                  {selectedOrder.store?.image ? (
                    <img
                      src={storageUrl(selectedOrder.store.image)}
                      alt="Store Logo"
                      className="w-12 h-12 object-cover rounded-full"
                    />
                  ) : (
                    <StoreIcon className="w-6 h-6" strokeWidth={1.5} />
                  )}
                </div>
                <h1 className="text-lg font-bold uppercase tracking-wider mb-0 leading-none">
                  {selectedOrder.store?.name || 'KedaiPOS'}
                </h1>
                {selectedOrder.store?.location && (
                  <p className="text-[10px] text-muted-foreground px-1 leading-tight mt-1">
                    {selectedOrder.store.location}
                  </p>
                )}
              </div>

              <div className="text-[10px] mb-2 pb-1 border-b border-dashed border-black">
                <div className="flex justify-between mb-0.5">
                  <span>#{(selectedOrder as any).daily_number || selectedOrder.id}</span>
                  <span>{new Date(selectedOrder.created_at).toLocaleDateString('id-ID')} {new Date(selectedOrder.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <div className="flex justify-between">
                  <span>Kasir: {selectedOrder.user?.name?.split(' ')[0]}</span>
                  <span className="capitalize">
                    {(selectedOrder as any).order_type === 'dine_in' ? 'Dine In' :
                     (selectedOrder as any).order_type === 'delivery' ? 'Delivery' : 'Takeaway'}
                  </span>
                </div>
                {selectedOrder.customer_name && (
                  <div className="mt-0.5 line-clamp-1">Plg: {selectedOrder.customer_name}</div>
                )}
                <div className="mt-0.5 font-bold uppercase text-center border-t border-dashed border-black/50 pt-0.5 mt-1">
                  {selectedOrder.status === 'cancelled' ? 'BATAL' : (selectedOrder.payment_status === 'paid' ? 'LUNAS' : 'BELUM BAYAR')}
                </div>
              </div>

              <div className="mb-2 pb-1 border-b border-dashed border-black space-y-1">
                {selectedOrder.items?.map((item: any, idx: number) => (
                  <div key={idx} className="text-[10px] leading-tight">
                    <div className="font-bold flex items-center gap-1">
                      {item.menu_item.name}
                      {item.is_takeaway && <span className="text-[9px] uppercase font-normal border border-black px-0.5 rounded-sm">Bungkus</span>}
                    </div>
                    {item.note && <div className="italic text-[9px] mb-0.5">- {item.note}</div>}
                    <ReceiptItemPromo item={item} />
                    {(() => {
                      const pct = Number((selectedOrder as any).tax_percentage ?? 0);
                      const line = item.quantity * item.price;
                      const unitTaxed = pct > 0 ? item.price + Math.round(item.price * pct / 100) : item.price;
                      const lineTaxed = pct > 0 ? line + Math.round(line * pct / 100) : line;
                      return <div className="flex justify-between">
                            <span>{item.quantity} x {formatCurrency(unitTaxed)}</span>
                            <span className="font-semibold">{formatCurrency(lineTaxed)}</span>
                          </div>;
                    })()}
                  </div>
                ))}
              </div>

              <div className="mb-2 text-[10px] space-y-0.5">
                {<ReceiptParking order={selectedOrder as any} />}
                <ReceiptPromoSavings order={selectedOrder as any} />
                        {(selectedOrder as any).order_type === 'delivery' && (selectedOrder as any).delivery_fee > 0 && (
                  <>
                    {(selectedOrder as any).customer_address && (
                      <div className="text-[9px] italic mb-1">Alamat: {(selectedOrder as any).customer_address}</div>
                    )}
                    {(selectedOrder as any).delivery_distance_km && (
                      <div className="flex justify-between">
                        <span>Jarak</span>
                        <span>{(selectedOrder as any).delivery_distance_km} km</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>Ongkir</span>
                      <span>{formatCurrency((selectedOrder as any).delivery_fee)}</span>
                    </div>
                    <div className="border-t border-dashed border-black/30 my-0.5" />
                  </>
                )}
                {Number((selectedOrder as any).tax_amount) > 0 && (
                  <>
                    <div className="flex justify-between">
                      <span>Subtotal (harga menu)</span>
                      <span>{formatCurrency((selectedOrder as any).subtotal ?? selectedOrder.total)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>{receiptTaxLabel(selectedOrder)}</span>
                      <span>{formatCurrency((selectedOrder as any).tax_amount)}</span>
                    </div>
                    {/* Tegaskan pajak adalah tambahan, bukan potongan dari harga menu */}
                    <p className="text-[9px] italic leading-tight">
                      * Harga per item di atas sudah termasuk pajak
                    </p>
                  </>
                )}
                <div className="flex justify-between font-bold text-xs">
                  <span>TOTAL</span>
                  <span>{formatCurrency(selectedOrder.total)}</span>
                </div>
                {(selectedOrder as any).payments?.length ? (
                          <ReceiptPayers order={selectedOrder as any} />
                        ) : (selectedOrder as any).second_payment_method ? (
                  <>
                    <div className="text-center font-bold mt-1 mb-0.5 pt-0.5 border-t border-dashed border-black/30">
                      SPLIT BILL
                    </div>
                    <div className="flex justify-between">
                      <span className="uppercase">{(selectedOrder as any).payment_method}</span>
                      <span>{formatCurrency((selectedOrder as any).paid_amount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="uppercase">{(selectedOrder as any).second_payment_method}</span>
                      <span>{formatCurrency((selectedOrder as any).second_paid_amount)}</span>
                    </div>
                    {Number((selectedOrder as any).change_amount) > 0 && (
                      <div className="flex justify-between font-semibold mt-0.5 border-t border-dashed border-black/30 pt-0.5">
                        <span>Kembalian</span>
                        <span>{formatCurrency((selectedOrder as any).change_amount)}</span>
                      </div>
                    )}
                  </>
                ) : (selectedOrder as any).paid_amount ? (
                  <>
                    <div className="flex justify-between">
                      <span>Dibayar ({(selectedOrder as any).payment_method?.toUpperCase()})</span>
                      <span>{formatCurrency((selectedOrder as any).paid_amount)}</span>
                    </div>
                    {Number((selectedOrder as any).change_amount) > 0 && (
                      <div className="flex justify-between font-semibold">
                        <span>Kembalian</span>
                        <span>{formatCurrency((selectedOrder as any).change_amount)}</span>
                      </div>
                    )}
                  </>
                ) : null}
              </div>

              <div className="text-center text-[10px] pt-1 border-t border-dashed border-black">
                <p className="font-semibold mb-0.5">Terima Kasih</p>
                <p className="text-[9px] leading-none">Powered by KedaiPOS</p>
              </div>
            </div>
          )}
        </div>

        {/* Print Styles */}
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
            padding: 0 6mm 5mm 6mm; /* 6mm safe margin on sides */
            margin: 0;
            z-index: 9999;
            box-sizing: border-box;
            font-family: 'Arial', sans-serif;
            font-size: 11px;
            line-height: 1.3;
            color: #000;
            background: white;
            font-weight: 600;
          }

          #receipt-print h1 {
            font-size: 16px;
            font-weight: 900;
            color: #000 !important;
          }

          #receipt-print h2 {
            font-weight: 900;
            color: #000 !important;
          }

          /* Ensure black and bold text for thermal printers */
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            color: #000 !important;
            font-weight: 600 !important;
          }
          
          .text-muted-foreground {
            color: #000 !important;
            font-weight: 600 !important;
          }

          /* Make all text elements bolder */
          #receipt-print p,
          #receipt-print span,
          #receipt-print div {
            color: #000 !important;
            font-weight: 600 !important;
          }

          /* Extra bold for important elements */
          #receipt-print .font-bold,
          #receipt-print .font-semibold {
            font-weight: 900 !important;
          }

          /* Borders should be darker */
          #receipt-print .border-black,
          #receipt-print .border-dashed {
            border-color: #000 !important;
            border-width: 2px !important;
          }
        }
        
        #receipt-preview {
             font-family: 'Arial', sans-serif;
             border: 1px solid #eee;
        }
        `}</style>

        {/* Initial Cash Dialog */}
        <Dialog open={showInitialCashDialog} onOpenChange={setShowInitialCashDialog}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="font-display">Input Modal Awal Kasir</DialogTitle>
            </DialogHeader>
            <div className="py-4">
              <p className="text-sm text-muted-foreground mb-4">
                Masukkan jumlah uang tunai yang ada di kasir saat memulai shift untuk tanggal <strong>{new Date(filters.start_date).toLocaleDateString('id-ID')}</strong>
              </p>
              <div className="mb-4">
                <label className="text-sm font-medium mb-2 block">Modal Awal (Rp)</label>
                <Input
                  type="number"
                  placeholder="Contoh: 100000"
                  value={initialCash}
                  onChange={(e) => setInitialCash(e.target.value)}
                  className="text-lg"
                  autoFocus
                />
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => setShowInitialCashDialog(false)}
                  className="flex-1 btn-outline py-2"
                >
                  Batal
                </button>
                <button
                  onClick={() => {
                    saveInitialCash(initialCash);
                    setShowInitialCashDialog(false);
                    toast.success('Modal awal kasir berhasil disimpan');
                  }}
                  className="flex-1 btn-primary py-2"
                >
                  Simpan
                </button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
        {/* Close penjualan conditional div wrapper */}
        </div>}

      </div>
      <OrderEditHistoryDialog orderId={historyOrderId} onOpenChange={(open) => !open && setHistoryOrderId(null)} />
    </MainLayout >
  );
}

