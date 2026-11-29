import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/useAuth';
import api from '@/lib/api';
import { ModeToggle } from '@/components/mode-toggle';
import { ThemeToggle } from '@/components/theme-toggle';
import {
  LogOut,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Menu as MenuIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { storageUrl } from '@/lib/utils';
import { useState, useEffect } from 'react';
import { useStoreInfo } from '@/lib/business';
import { OutletSwitcher } from './OutletSwitcher';
import { NotificationBell } from './NotificationBell';
import { ChatHeaderButton } from '@/components/chat/ChatWidget';
import { disconnectEcho } from '@/lib/echo';
import { detachPush } from '@/lib/push';
import { useNavGroups } from './navConfig';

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
  const navGroups = useNavGroups();
  // Kelompok yang ditutup pengguna (diingat per perangkat)
  const [closedGroups, setClosedGroups] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('sidebarClosedGroups') || '[]'); } catch { return []; }
  });
  const toggleGroup = (key: string) => {
    setClosedGroups((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      try { localStorage.setItem('sidebarClosedGroups', JSON.stringify(next)); } catch { /* abaikan */ }
      return next;
    });
  };
  // Menu yang punya sub-halaman sendiri di sidebar (Antrian, Laporan) hanya aktif di path persisnya
  const isItemActive = (item: { path: string }) => item.path === '/queue' || item.path === '/reports'
    ? location.pathname === item.path
    : item.path === '/'
      ? location.pathname === '/'
      : location.pathname === item.path || location.pathname.startsWith(item.path + '/');

  const storeName = storeData?.name || 'KedaiPOS';
  const storeLocation = storeData?.location || '';

  const handleLogout = async () => {
    disconnectEcho();
    await detachPush();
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
            <ChatHeaderButton />
            <NotificationBell />
            <ThemeToggle />
            <ModeToggle />
          </div>
        </div>
      )}

      {/* Navigation — dikelompokkan sesuai kegunaan */}
      <nav className="flex-1 p-3 overflow-y-auto scrollbar-hide" aria-label="Menu utama">
        {navGroups.map((group, gi) => {
          const groupActive = group.items.some(isItemActive);
          // Kelompok berisi satu menu (mis. Dashboard) tidak perlu judul
          const showHeader = group.items.length > 1 || group.key === 'akun';
          const isOpen = groupActive || !closedGroups.includes(group.key);
          const GroupIcon = group.icon;

          return (
            <div key={group.key} className={gi > 0 ? (collapsed ? 'mt-2 pt-2 border-t border-border' : 'mt-3') : ''}>
              {showHeader && !collapsed && (
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  aria-expanded={isOpen}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
                  title={group.description}
                >
                  <GroupIcon className="w-3.5 h-3.5" />
                  <span className="flex-1 text-left truncate">{group.label}</span>
                  <span className="tabular-nums opacity-60">{group.items.length}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? '' : '-rotate-90'}`} />
                </button>
              )}
              {(isOpen || collapsed || !showHeader) && (
                <div className="space-y-1">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = isItemActive(item);
                    const LinkContent = (
                      <Link
                        to={item.path}
                        onClick={() => onNavigate?.()}
                        aria-current={isActive ? 'page' : undefined}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all group ${isActive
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
                          <TooltipTrigger asChild>{LinkContent}</TooltipTrigger>
                          <TooltipContent side="right">{group.label} · {item.label}</TooltipContent>
                        </Tooltip>
                      );
                    }
                    return <div key={item.path}>{LinkContent}</div>;
                  })}
                </div>
              )}
            </div>
          );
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
      <ChatHeaderButton className="ml-auto" />
      <NotificationBell />
    </header>
  );
}
