import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { ModeToggle } from '@/components/mode-toggle';
import { ThemeToggle } from '@/components/theme-toggle';
import {
  LayoutDashboard,
  Package,
  Coffee,
  ShoppingCart,
  BarChart3,
  Users,
  DollarSign,
  LogOut,
  Shield,
  Store,
  UserCog,
  Building2,
  ClipboardList,
  History,
  ChevronLeft,
  ChevronRight,
  ShoppingBag,
  CalendarClock,
  Table,
  ChefHat,
  GlassWater,
  Clock,
  Star,
  Gift,
  ScrollText,
  Menu as MenuIcon,
  ParkingCircle,
  FileText,
  Boxes,
  KeyRound,
  Ticket
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { storageUrl } from '@/lib/utils';
import { useState, useEffect } from 'react';
import { FeatureKey, useBusiness, useStoreInfo } from '@/lib/business';
import { OutletSwitcher } from './OutletSwitcher';
import { serviceQueueLabel } from '@/lib/serviceQueue';

type MenuEntry = {
  icon: any;
  label: string;
  path: string;
  permission: string;
  /** Modul jenis usaha yang wajib aktif agar menu tampil. */
  features?: FeatureKey[];
};

const allMenuItems: MenuEntry[] = [
  { icon: LayoutDashboard, label: 'Dashboard', path: '/', permission: 'view_dashboard' },
  { icon: ShoppingCart, label: 'Kasir', path: '/pos', permission: 'manage_orders' },
  { icon: FileText, label: 'Nota Pesanan', path: '/nota-pesanan', permission: 'manage_orders', features: ['kitchen_queue'] },
  { icon: Table, label: 'Meja', path: '/tables', permission: 'manage_orders', features: ['tables'] },
  { icon: ParkingCircle, label: 'Parkir', path: '/parking', permission: 'manage_orders', features: ['parking'] },
  { icon: Ticket, label: 'Antrian Pasien', path: '/service-queue', permission: 'manage_orders', features: ['service_queue'] },
  { icon: ClipboardList, label: 'Antrian', path: '/queue', permission: 'manage_orders', features: ['queue'] },
  { icon: ChefHat, label: 'Antrian Makanan', path: '/queue/food', permission: 'manage_orders', features: ['queue', 'kitchen_queue'] },
  { icon: GlassWater, label: 'Antrian Minuman', path: '/queue/drink', permission: 'manage_orders', features: ['queue', 'kitchen_queue'] },
  { icon: History, label: 'Riwayat Pesanan', path: '/order-history', permission: 'manage_orders' },
  { icon: Clock, label: 'Shift Kasir', path: '/cashier-shifts', permission: 'manage_orders' },
  { icon: Star, label: 'Member', path: '/members', permission: 'manage_orders', features: ['members'] },
  { icon: Gift, label: 'Reward Poin', path: '/point-rewards', permission: 'manage_orders', features: ['members'] },
  { icon: Boxes, label: 'Produk & Stok', path: '/products', permission: 'view_menu' },
  { icon: Coffee, label: 'Menu', path: '/menu', permission: 'view_menu', features: ['recipes'] },
  { icon: Package, label: 'Inventori', path: '/inventory', permission: 'view_inventory' },
  { icon: ShoppingBag, label: 'Belanja Harian', path: '/daily-shopping', permission: 'view_inventory', features: ['daily_shopping'] },
  { icon: BarChart3, label: 'Laporan', path: '/reports', permission: 'view_reports' },
  { icon: CalendarClock, label: 'Manajemen Cuti', path: '/leaves', permission: 'access_leaves' },
  { icon: Users, label: 'Karyawan', path: '/employees', permission: 'manage_employees' },
  { icon: KeyRound, label: 'Role & Akses', path: '/staff-roles', permission: 'owner_access' },
  { icon: Building2, label: 'Outlet', path: '/outlets', permission: 'owner_access' },
  { icon: UserCog, label: 'User Sistem', path: '/users', permission: 'manage_users_system' },
  { icon: Building2, label: 'Manajemen Toko', path: '/stores-management', permission: 'manage_stores_system' },
  { icon: DollarSign, label: 'Modal', path: '/capital', permission: 'manage_capital' },
  { icon: Store, label: 'Toko', path: '/store', permission: 'owner_access' },
  { icon: ScrollText, label: 'Audit Log', path: '/audit-logs', permission: 'audit_log_special' },
  { icon: Shield, label: 'Role & Izin Sistem', path: '/roles', permission: 'manage_roles_fallback' },
];

function useVisibleMenuItems() {
  const { user, hasPermission } = useAuth();
  const { has, itemLabel, type } = useBusiness();

  return allMenuItems
    .filter(item => {
      if (!user) return false;

      // Modul jenis usaha (mis. Meja hanya untuk F&B)
      if (item.features && !item.features.every(f => has(f))) return false;
      // Usaha non-dapur dengan Antrian Nomor: antrian pesanan lama tidak perlu tampil
      if (item.path === '/queue' && has('service_queue') && !has('kitchen_queue')) return false;

      // Admin sistem
      if (item.path === '/roles' || item.path === '/users' || item.path === '/stores-management') {
        return user.role === 'admin';
      }
      // Khusus owner
      if (item.path === '/store' || item.path === '/outlets' || item.path === '/staff-roles') {
        return user.role === 'owner';
      }
      // Audit Log visible to admin & owner only
      if (item.path === '/audit-logs') return user.role === 'admin' || user.role === 'owner';
      // Special handling for Leaves (All users)
      if (item.path === '/leaves') return true;
      // Karyawan: kelola, atau sekadar lihat daftar (izin dari role usaha)
      if (item.path === '/employees') {
        return hasPermission('manage_employees') || hasPermission('view_employees');
      }
      // Produk & Stok: usaha non-F&B, atau F&B yang menyalakan modul Produk & Stok
      if (item.path === '/products') {
        if (!(has('product_stock') || !has('recipes'))) return false;
        return hasPermission('view_menu') || hasPermission('manage_menu');
      }
      if (item.path === '/menu') {
        return hasPermission('view_menu') || hasPermission('manage_menu');
      }
      // Member & Reward Poin visible to admin, owner, and karyawan with manage_orders
      if (item.path === '/members' || item.path === '/point-rewards') {
        return user.role === 'admin' || hasPermission('manage_orders');
      }

      return hasPermission(item.permission);
    })
    // Label mengikuti jenis usaha: "Produk", "Obat & Produk", "Layanan"
    .map(item => item.path === '/products' ? { ...item, label: itemLabel === 'Menu' ? 'Produk & Stok' : itemLabel } : item)
    .map(item => item.path === '/service-queue' ? { ...item, label: serviceQueueLabel(type) } : item);
}

interface SidebarInnerProps {
  collapsed?: boolean;
  onNavigate?: () => void;
}

/** Shared sidebar body used by both the desktop panel and the mobile drawer. */
function SidebarInner({ collapsed = false, onNavigate }: SidebarInnerProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const storeData = useStoreInfo();
  const menuItems = useVisibleMenuItems();

  const storeName = storeData?.name || 'KedaiPOS';
  const storeLocation = storeData?.location || '';

  const handleLogout = async () => {
    try {
      await api.post('/logout');
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      navigate('/login');
      toast({
        title: "Logout berhasil",
        description: "Anda telah keluar dari sistem",
      });
    } catch (error) {
      console.error('Logout error:', error);
      // Still clear local storage even if API fails
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      navigate('/login');
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Logo */}
      <div className={`p-4 border-b border-border flex items-center ${collapsed ? 'justify-center' : 'justify-between'}`}>
        <div className={`flex items-center gap-3 overflow-hidden ${collapsed ? 'w-10' : 'w-full'}`}>
          <img
            src={storeData?.image ? storageUrl(storeData.image) : "/logo.png"}
            alt="Logo"
            className="w-10 h-10 object-cover rounded-full bg-secondary flex-shrink-0"
          />
          {!collapsed && (
            <div className="overflow-hidden min-w-0">
              <h1 className="font-display font-bold text-lg leading-tight truncate" title={storeName}>{storeName}</h1>
              <p className="text-xs text-muted-foreground truncate" title={storeLocation}>{storeLocation || 'Aplikasi Kasir'}</p>
            </div>
          )}
        </div>
      </div>

      {/* Outlet aktif (owner) */}
      {user?.role === 'owner' && (
        <div className={`border-b border-border ${collapsed ? 'p-2 flex justify-center' : 'px-3 py-2'}`}>
          <OutletSwitcher collapsed={collapsed} />
        </div>
      )}

      {/* User Info */}
      {user && (
        <div className={`border-b border-border bg-secondary/30 flex items-center ${collapsed ? 'p-2 justify-center flex-col gap-2' : 'p-4 justify-between'}`}>
          {!collapsed ? (
            <div className="min-w-0 overflow-hidden">
              <p className="font-medium text-sm truncate">{user.name}</p>
              <p className="text-xs text-muted-foreground capitalize truncate">{user.store_role?.name || user.role}</p>
            </div>
          ) : null}
          <div className={`flex items-center gap-1 ${collapsed ? 'flex-col' : ''}`}>
            <ThemeToggle />
            <ModeToggle />
          </div>
        </div>
      )}

      {/* Navigation */}
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto scrollbar-hide">
        {menuItems.map((item) => {
          const Icon = item.icon;
          const isActive = item.path === '/queue'
            ? location.pathname === '/queue'
            : location.pathname === item.path || location.pathname.startsWith(item.path + '/');

          const LinkContent = (
            <Link
              to={item.path}
              onClick={() => onNavigate?.()}
              className={`flex items-center gap-3 px-3 py-3 rounded-lg transition-all group ${isActive
                ? 'bg-primary text-primary-foreground'
                : 'hover:bg-secondary text-muted-foreground hover:text-foreground'
                } ${collapsed ? 'justify-center' : ''}`}
            >
              <Icon className={`w-5 h-5 flex-shrink-0 ${isActive ? '' : 'group-hover:text-foreground'}`} />
              {!collapsed && <span className="font-medium truncate">{item.label}</span>}
            </Link>
          );

          if (collapsed) {
            return (
              <Tooltip key={item.path} delayDuration={0}>
                <TooltipTrigger asChild>
                  {LinkContent}
                </TooltipTrigger>
                <TooltipContent side="right">
                  {item.label}
                </TooltipContent>
              </Tooltip>
            );
          }

          return <div key={item.path}>{LinkContent}</div>;
        })}
      </nav>

      {/* Logout */}
      <div className="p-3 border-t border-border">
        {collapsed ? (
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <button
                onClick={handleLogout}
                className="flex items-center justify-center gap-3 px-3 py-3 rounded-lg w-full transition-all hover:bg-destructive/10 text-destructive"
              >
                <LogOut className="w-5 h-5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">Keluar</TooltipContent>
          </Tooltip>
        ) : (
          <button
            onClick={handleLogout}
            className="flex items-center gap-3 px-4 py-3 rounded-lg w-full transition-all hover:bg-destructive/10 text-destructive"
          >
            <LogOut className="w-5 h-5" />
            <span className="font-medium">Keluar</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** Desktop sidebar — fixed panel, hidden on mobile (replaced by MobileTopBar). */
export function Sidebar() {
  const [isCollapsed, setIsCollapsed] = useState(() => {
    const saved = localStorage.getItem('sidebarCollapsed');
    return saved ? JSON.parse(saved) : false;
  });

  useEffect(() => {
    localStorage.setItem('sidebarCollapsed', JSON.stringify(isCollapsed));
  }, [isCollapsed]);

  return (
    <div
      className={`hidden md:flex bg-card border-r border-border h-screen flex-col transition-all duration-300 relative ${isCollapsed ? 'w-20' : 'w-64'
        }`}
    >
      {/* Toggle Button - Desktop */}
      <div className="absolute -right-3 top-20 z-50">
        <Button
          variant="outline"
          size="icon"
          className="h-6 w-6 rounded-full shadow-md bg-background border-border"
          onClick={() => setIsCollapsed(!isCollapsed)}
        >
          {isCollapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronLeft className="h-3 w-3" />}
        </Button>
      </div>

      <SidebarInner collapsed={isCollapsed} />
    </div>
  );
}

/** Mobile top bar with hamburger that opens the sidebar as an off-canvas drawer. */
export function MobileTopBar() {
  const [open, setOpen] = useState(false);
  const storeData = useStoreInfo();
  const storeName = storeData?.name || 'KedaiPOS';

  return (
    <header className="md:hidden sticky top-0 z-40 flex items-center gap-3 h-14 px-3 bg-card border-b border-border shadow-sm">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button variant="outline" size="icon" className="h-10 w-10 flex-shrink-0" aria-label="Buka menu">
            <MenuIcon className="h-5 w-5" />
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="p-0 w-72 max-w-[85vw] bg-card">
          <SidebarInner collapsed={false} onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>

      <div className="flex items-center gap-2 min-w-0">
        <img
          src={storeData?.image ? storageUrl(storeData.image) : "/logo.png"}
          alt="Logo"
          className="w-8 h-8 object-cover rounded-full bg-secondary flex-shrink-0"
        />
        <h1 className="font-display font-bold text-base truncate" title={storeName}>{storeName}</h1>
      </div>
    </header>
  );
}
