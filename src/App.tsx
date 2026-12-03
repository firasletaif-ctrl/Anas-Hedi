import { useCallback, useEffect, useState } from 'react';
import { ShoppingBag, Sun, Moon, Package } from 'lucide-react';
import { Logo } from './components/Logo';
import { Storefront } from './components/Storefront';
import { SellerDashboard } from './components/SellerDashboard';
import { CartDrawer } from './components/CartDrawer';
import { OrderTrackerModal } from './components/OrderTrackerModal';
import { Toast, type Notice } from './components/Toast';
import { Product, CartItem, Order, OrderStatus, PromoCode, CheckoutResult } from './types';
import { ApiError, apiFetch, errorMessage } from './utils/api';
import site from '../shared/site.json';

function isNightTime() {
  const hour = new Date().getHours();
  return hour >= 19 || hour < 6;
}

function checkIsAdmin() {
  return window.location.pathname === '/admin' || window.location.hash === '#/admin';
}

const SESSION_EXPIRED = 'Votre session a expiré. Reconnectez-vous.';

export function App() {
  const [isAdmin, setIsAdmin] = useState(checkIsAdmin);
  const [isDark, setIsDark] = useState<boolean>(() => isNightTime());
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('zs_admin_token'));

  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [isTrackerOpen, setIsTrackerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const showNotice = useCallback((type: Notice['type'], text: string) => {
    setNotice({ type, text });
  }, []);
  const dismissNotice = useCallback(() => setNotice(null), []);

  useEffect(() => {
    const onRouteChange = () => setIsAdmin(checkIsAdmin());
    window.addEventListener('hashchange', onRouteChange);
    window.addEventListener('popstate', onRouteChange);
    return () => {
      window.removeEventListener('hashchange', onRouteChange);
      window.removeEventListener('popstate', onRouteChange);
    };
  }, []);

  const endSession = useCallback((message?: string) => {
    localStorage.removeItem('zs_admin_token');
    setToken(null);
    if (message) setNotice({ type: 'error', text: message });
  }, []);

  const fetchPublicProducts = useCallback(async () => {
    try {
      setProducts(await apiFetch<Product[]>('/api/products'));
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchAdminData = useCallback(
    async (authToken: string) => {
      try {
        const [productList, orderList, promoList] = await Promise.all([
          apiFetch<Product[]>('/api/products?all=1', { token: authToken }),
          apiFetch<Order[]>('/api/orders', { token: authToken }),
          apiFetch<PromoCode[]>('/api/promos', { token: authToken }),
        ]);
        setProducts(productList);
        setOrders(orderList);
        setPromos(promoList);
        setLoadError(null);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          endSession(SESSION_EXPIRED);
          return;
        }
        const message = errorMessage(err);
        setLoadError(message);
        showNotice('error', message);
      } finally {
        setLoading(false);
      }
    },
    [endSession, showNotice]
  );

  const refreshData = useCallback(async () => {
    if (isAdmin && token) {
      await fetchAdminData(token);
    } else {
      await fetchPublicProducts();
    }
  }, [isAdmin, token, fetchAdminData, fetchPublicProducts]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  /** Returns the admin to the login screen after a successful login. */
  const handleLogin = async (email: string, password: string): Promise<string | null> => {
    try {
      const data = await apiFetch<{ token: string; email: string }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      localStorage.setItem('zs_admin_token', data.token);
      setToken(data.token);
      return null;
    } catch (err) {
      return errorMessage(err);
    }
  };

  const handleLogout = async () => {
    if (token) {
      try {
        await apiFetch('/api/auth/logout', { method: 'POST', token });
      } catch {
        // The session was already gone server-side: nothing else to do.
      }
    }
    endSession();
  };

  /**
   * Runs an admin request, refreshes the dashboard and reports failures.
   * Resolves with an error message, or null on success.
   */
  const runAdminAction = useCallback(
    async (action: () => Promise<unknown>, successMessage?: string): Promise<string | null> => {
      try {
        await action();
        await refreshData();
        if (successMessage) showNotice('success', successMessage);
        return null;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          endSession(SESSION_EXPIRED);
          return SESSION_EXPIRED;
        }
        const message = errorMessage(err);
        showNotice('error', message);
        return message;
      }
    },
    [refreshData, showNotice, endSession]
  );

  const handleCreateProduct = (data: Omit<Product, 'id'>) =>
    runAdminAction(
      () => apiFetch('/api/products', { method: 'POST', token, body: data }),
      'Produit ajouté.'
    );

  const handleUpdateProduct = (id: string, data: Partial<Product>, successMessage?: string) =>
    runAdminAction(
      () => apiFetch(`/api/products/${id}`, { method: 'PUT', token, body: data }),
      successMessage
    );

  const handleDeleteProduct = (id: string) =>
    runAdminAction(
      () => apiFetch(`/api/products/${id}`, { method: 'DELETE', token }),
      'Produit supprimé.'
    );

  const handleUpdateOrderStatus = (id: string, status: OrderStatus) =>
    runAdminAction(() => apiFetch(`/api/orders/${id}`, { method: 'PATCH', token, body: { status } }));

  const handleCreatePromo = (code: string, discountPercent: number) =>
    runAdminAction(
      () => apiFetch('/api/promos', { method: 'POST', token, body: { code, discountPercent } }),
      'Code promo créé.'
    );

  const handleTogglePromo = (id: string, active: number) =>
    runAdminAction(() => apiFetch(`/api/promos/${id}`, { method: 'PATCH', token, body: { active } }));

  const handleDeletePromo = (id: string) =>
    runAdminAction(() => apiFetch(`/api/promos/${id}`, { method: 'DELETE', token }), 'Code promo supprimé.');

  const handleAddToCart = (product: Product, quantity: number) => {
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id
            ? { ...i, quantity: Math.min(product.stock, i.quantity + quantity) }
            : i
        );
      }
      return [...prev, { product, quantity: Math.min(product.stock, quantity) }];
    });
  };

  const handleUpdateCartQty = (productId: string, quantity: number) => {
    if (quantity <= 0) {
      setCart((prev) => prev.filter((i) => i.product.id !== productId));
      return;
    }
    setCart((prev) => prev.map((i) => (i.product.id === productId ? { ...i, quantity } : i)));
  };

  const handleRemoveFromCart = (productId: string) => {
    setCart((prev) => prev.filter((i) => i.product.id !== productId));
  };

  const handleCheckout = async (customer: {
    name: string;
    email: string;
    phone: string;
    address: string;
    promoCode?: string;
  }): Promise<CheckoutResult> => {
    try {
      const createdOrder = await apiFetch<Order>('/api/orders', {
        method: 'POST',
        body: {
          customerName: customer.name,
          customerEmail: customer.email,
          customerPhone: customer.phone,
          customerAddress: customer.address,
          promoCode: customer.promoCode,
          items: cart.map((i) => ({ productId: i.product.id, quantity: i.quantity })),
        },
      });
      try {
        const saved = JSON.parse(localStorage.getItem('zs_my_orders') || '[]');
        const updated = [createdOrder.id, ...saved.filter((id: string) => id !== createdOrder.id)].slice(0, 10);
        localStorage.setItem('zs_my_orders', JSON.stringify(updated));
      } catch {
        // ignore storage errors
      }
      setCart([]);
      void refreshData();
      return { ok: true, order: createdOrder };
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
  };

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const effectiveDark = isAdmin ? false : isDark;

  return (
    <div className={`min-h-screen flex flex-col transition-colors duration-300 ${
      effectiveDark ? 'bg-[#09090B] text-white' : 'bg-white text-[#0A0A0A]'
    }`}>
      {/* Header */}
      <header className={`sticky top-0 z-30 h-16 backdrop-blur-md border-b ${
        effectiveDark ? 'bg-[#09090B]/85 border-white/10' : 'bg-white/85 border-neutral-200'
      }`}>
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <button
            onClick={() => {
              if (isAdmin) window.location.hash = '';
            }}
            className="cursor-pointer"
          >
            <Logo isDark={effectiveDark} />
          </button>

          {!isAdmin && (
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => setIsTrackerOpen(true)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border text-xs font-medium cursor-pointer transition-colors ${
                  effectiveDark
                    ? 'border-white/15 bg-white/5 text-zinc-200 hover:border-white/30'
                    : 'border-neutral-200 bg-white text-neutral-700 hover:border-[#0A0A0A]'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Suivi</span>
              </button>

              <button
                onClick={() => setIsDark((d) => !d)}
                aria-label={effectiveDark ? 'Passer en mode jour' : 'Passer en mode nuit'}
                className={`p-2 rounded-full border cursor-pointer transition-colors ${
                  effectiveDark ? 'border-white/15 text-zinc-300 hover:text-white' : 'border-neutral-200 text-neutral-600 hover:text-[#0A0A0A]'
                }`}
                title="Mode Jour / Nuit"
              >
                {effectiveDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              <button
                onClick={() => setIsCartOpen(true)}
                aria-label={`Ouvrir le panier (${cartCount} article${cartCount > 1 ? 's' : ''})`}
                className={`relative inline-flex items-center gap-2 px-4 py-2 rounded-full border text-xs font-semibold cursor-pointer ${
                  effectiveDark
                    ? 'border-white/15 bg-white/5 text-white hover:border-white/30'
                    : 'border-neutral-200 bg-white text-[#0A0A0A] hover:border-[#0A0A0A]'
                }`}
              >
                <ShoppingBag className="w-4 h-4" />
                <span className="hidden sm:inline">Panier</span>
                {cartCount > 0 && (
                  <span className={`w-5 h-5 rounded-full text-[11px] flex items-center justify-center font-bold ${
                    effectiveDark ? 'bg-white text-[#09090B]' : 'bg-[#0A0A0A] text-white'
                  }`}>
                    {cartCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main */}
      <main className="flex-1">
        {loading ? (
          <div className="py-32 text-center text-sm text-neutral-400">Chargement...</div>
        ) : loadError && products.length === 0 ? (
          <div className="py-32 px-4 text-center space-y-4">
            <p className="text-sm text-neutral-500">{loadError}</p>
            <button
              onClick={() => {
                setLoading(true);
                void refreshData();
              }}
              className="px-5 py-2.5 rounded-full bg-[#0A0A0A] text-white text-sm font-semibold cursor-pointer"
            >
              Réessayer
            </button>
          </div>
        ) : isAdmin ? (
          <SellerDashboard
            token={token}
            onLogin={handleLogin}
            onLogout={handleLogout}
            products={products}
            orders={orders}
            promos={promos}
            onCreateProduct={handleCreateProduct}
            onUpdateProduct={handleUpdateProduct}
            onDeleteProduct={handleDeleteProduct}
            onUpdateOrderStatus={handleUpdateOrderStatus}
            onCreatePromo={handleCreatePromo}
            onTogglePromo={handleTogglePromo}
            onDeletePromo={handleDeletePromo}
            onRefresh={refreshData}
          />
        ) : (
          <Storefront products={products} isDark={effectiveDark} onAddToCart={handleAddToCart} />
        )}
      </main>

      {/* Footer */}
      <footer className={`border-t py-8 ${effectiveDark ? 'border-white/10 bg-[#09090B]' : 'border-neutral-200 bg-white'}`}>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <Logo isDark={effectiveDark} />
          <p className="text-xs text-neutral-400">
            © {new Date().getFullYear()} {site.brand}. Tous droits réservés.
          </p>
        </div>
      </footer>

      <CartDrawer
        isOpen={isCartOpen}
        isDark={effectiveDark}
        onClose={() => setIsCartOpen(false)}
        items={cart}
        onUpdateQty={handleUpdateCartQty}
        onRemove={handleRemoveFromCart}
        onCheckout={handleCheckout}
      />

      <OrderTrackerModal
        isOpen={isTrackerOpen}
        isDark={effectiveDark}
        onClose={() => setIsTrackerOpen(false)}
      />

      <Toast notice={notice} onDismiss={dismissNotice} />
    </div>
  );
}

export default App;
