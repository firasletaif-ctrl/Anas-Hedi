import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Plus,
  Package,
  TrendingUp,
  ShoppingCart,
  Pencil,
  Trash2,
  X,
  Check,
  Lock,
  Download,
  Upload,
  Tag,
  Eye,
  EyeOff,
  LogOut,
  KeyRound,
} from 'lucide-react';
import { Product, Order, Category, OrderStatus, PromoCode, AdminAccount } from '../types';
import { parseProductImages, serializeProductImages } from '../utils/productImages';
import { compressImage } from '../utils/compressImage';
import { ApiError, apiFetch, errorMessage } from '../utils/api';
import site from '../../shared/site.json';

type Feedback = { type: 'success' | 'error'; text: string };
type AdminTab = 'orders' | 'stock' | 'stats' | 'admins' | 'backup';

interface SellerDashboardProps {
  token: string | null;
  onLogin: (email: string, password: string) => Promise<string | null>;
  onLogout: () => void;
  products: Product[];
  orders: Order[];
  promos: PromoCode[];
  onCreateProduct: (data: Omit<Product, 'id'>) => Promise<string | null>;
  onUpdateProduct: (
    id: string,
    data: Partial<Product>,
    successMessage?: string
  ) => Promise<string | null>;
  onDeleteProduct: (id: string) => Promise<string | null>;
  onUpdateOrderStatus: (id: string, status: OrderStatus) => Promise<string | null>;
  onCreatePromo: (code: string, discountPercent: number) => Promise<string | null>;
  onTogglePromo: (id: string, active: number) => Promise<string | null>;
  onDeletePromo: (id: string) => Promise<string | null>;
  onRefresh: () => Promise<void>;
}

const MAX_IMAGES = 8;
const MIN_PASSWORD_LENGTH = 8;
const SESSION_EXPIRED = 'Votre session a expiré. Reconnectez-vous.';

const whatsappNumber = (order: Order) => {
  const raw =
    order.customerPhone || /Tél\s*:\s*([0-9+\s-]+)/i.exec(order.customerAddress)?.[1] || '';
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return '';
  return digits.length === 8 ? `216${digits}` : digits;
};

export const SellerDashboard: React.FC<SellerDashboardProps> = ({
  token,
  onLogin,
  onLogout,
  products,
  orders,
  promos,
  onCreateProduct,
  onUpdateProduct,
  onDeleteProduct,
  onUpdateOrderStatus,
  onCreatePromo,
  onTogglePromo,
  onDeletePromo,
  onRefresh,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('stock');
  const [ordersView, setOrdersView] = useState<'active' | 'trash'>('active');
  const [adminSearch, setAdminSearch] = useState('');
  const [adminsList, setAdminsList] = useState<AdminAccount[]>([]);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  // Product form
  const [name, setName] = useState('');
  const [category, setCategory] = useState<Category>('airpods');
  const [price, setPrice] = useState('');
  const [discountPercent, setDiscountPercent] = useState('0');
  const [stock, setStock] = useState('10');
  const [active, setActive] = useState(1);
  const [description, setDescription] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [badge, setBadge] = useState('');
  const [saving, setSaving] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);

  // Promo form
  const [promoCode, setPromoCode] = useState('');
  const [promoPercent, setPromoPercent] = useState('10');

  // `onLogout` changes identity on every render of App; a ref keeps the
  // effects below from re-running in a loop.
  const onLogoutRef = useRef(onLogout);
  onLogoutRef.current = onLogout;

  /** Runs a dashboard request and reports the outcome in the banner. */
  const runAction = useCallback(
    async <T,>(
      action: () => Promise<T>,
      successMessage?: string
    ): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
      setFeedback(null);
      try {
        const value = await action();
        if (successMessage) setFeedback({ type: 'success', text: successMessage });
        return { ok: true, value };
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          onLogoutRef.current();
          return { ok: false, error: SESSION_EXPIRED };
        }
        const message = errorMessage(err);
        setFeedback({ type: 'error', text: message });
        return { ok: false, error: message };
      }
    },
    []
  );

  // NOTE: every hook must run before the `if (!token)` early return below.
  useEffect(() => {
    if (!token || activeTab !== 'admins') return;
    let cancelled = false;
    apiFetch<AdminAccount[]>('/api/admins', { token })
      .then((list) => {
        if (!cancelled) setAdminsList(list);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          onLogoutRef.current();
          return;
        }
        setFeedback({ type: 'error', text: errorMessage(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [token, activeTab]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setLoggingIn(true);
    const error = await onLogin(email, password);
    setLoggingIn(false);
    if (error) setLoginError(error);
  };

  if (!token) {
    return (
      <div className="min-h-[75vh] flex items-center justify-center px-4">
        <div className="w-full max-w-sm bg-white border border-neutral-200 rounded-3xl p-8 shadow-xl text-[#0A0A0A]">
          <div className="w-11 h-11 rounded-2xl bg-[#0A0A0A] text-white flex items-center justify-center mb-5">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#0A0A0A]">Espace Vendeur</h1>
          <p className="text-xs text-neutral-500 mt-1 mb-6">
            Connectez-vous pour gérer {site.brand}.
          </p>

          {loginError && (
            <div role="alert" className="mb-4 p-3 rounded-xl bg-red-50 text-red-600 text-xs font-medium">
              {loginError}
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-email" className="block text-xs font-medium text-neutral-600 mb-1">
                Email
              </label>
              <input
                id="admin-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="vendeur@zonestore.com"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-neutral-300 text-sm text-[#0A0A0A] placeholder:text-neutral-400 focus:outline-none focus:border-[#0A0A0A]"
              />
            </div>
            <div>
              <label htmlFor="admin-password" className="block text-xs font-medium text-neutral-600 mb-1">
                Mot de passe
              </label>
              <input
                id="admin-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-neutral-300 text-sm text-[#0A0A0A] placeholder:text-neutral-400 focus:outline-none focus:border-[#0A0A0A]"
              />
            </div>
            <button
              type="submit"
              disabled={loggingIn}
              className="w-full h-11 bg-[#0A0A0A] text-white rounded-full text-sm font-semibold hover:bg-neutral-800 cursor-pointer disabled:opacity-60"
            >
              {loggingIn ? 'Connexion...' : 'Se connecter'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = await runAction(
      () =>
        apiFetch<AdminAccount>('/api/admins', {
          method: 'POST',
          token,
          body: { email: newAdminEmail, password: newAdminPassword },
        }),
      'Compte administrateur ajouté.'
    );
    if (!result.ok) return;
    setAdminsList((prev) => [...prev, result.value]);
    setNewAdminEmail('');
    setNewAdminPassword('');
  };

  const handleDeleteAdmin = async (admin: AdminAccount) => {
    if (!window.confirm(`Supprimer le compte administrateur ${admin.email} ?`)) return;
    const result = await runAction(
      () => apiFetch(`/api/admins/${admin.id}`, { method: 'DELETE', token }),
      `Compte ${admin.email} supprimé.`
    );
    if (result.ok) setAdminsList((prev) => prev.filter((item) => item.id !== admin.id));
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = await runAction(
      () =>
        apiFetch('/api/admins/me/password', {
          method: 'POST',
          token,
          body: { currentPassword, newPassword },
        }),
      'Mot de passe modifié. Les autres sessions connectées ont été déconnectées.'
    );
    if (!result.ok) return;
    setCurrentPassword('');
    setNewPassword('');
  };

  const activeOrders = orders.filter((o) => !o.deletedAt);
  const trashedOrders = orders.filter((o) => Boolean(o.deletedAt));
  const validOrders = activeOrders.filter((o) => o.status !== 'Annulée');

  const handleSoftDeleteOrder = (id: string) =>
    runAction(
      async () => {
        await apiFetch(`/api/orders/${id}`, { method: 'DELETE', token });
        await onRefresh();
      },
      'Commande déplacée dans la corbeille (30 jours).'
    );

  const handleRestoreOrder = (id: string) =>
    runAction(
      async () => {
        await apiFetch(`/api/orders/${id}/restore`, { method: 'POST', token });
        await onRefresh();
      },
      'Commande restaurée.'
    );

  const handleHardDeleteOrder = async (id: string) => {
    if (!window.confirm(`Supprimer définitivement la commande ${id} ? Cette action est irréversible.`)) {
      return;
    }
    await runAction(
      async () => {
        await apiFetch(`/api/orders/${id}/permanent`, { method: 'DELETE', token });
        await onRefresh();
      },
      'Commande supprimée définitivement.'
    );
  };

  const handleDeleteProduct = async (product: Product) => {
    if (!window.confirm(`Supprimer le produit « ${product.name} » ? Cette action est irréversible.`)) {
      return;
    }
    await onDeleteProduct(product.id);
  };

  const handleDeletePromo = async (promo: PromoCode) => {
    if (!window.confirm(`Supprimer le code promo ${promo.code} ?`)) return;
    await onDeletePromo(promo.id);
  };

  const totalRevenue = validOrders.reduce((sum, o) => sum + o.total, 0);
  const avgOrder = validOrders.length > 0 ? totalRevenue / validOrders.length : 0;
  const stockValue = products.reduce((sum, p) => sum + p.price * p.stock, 0);

  const openCreateModal = () => {
    setEditingProduct(null);
    setName('');
    setCategory('airpods');
    setPrice('');
    setDiscountPercent('0');
    setStock('10');
    setActive(1);
    setDescription('');
    setImages([]);
    setBadge('');
    setIsModalOpen(true);
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setName(p.name);
    setCategory(p.category);
    setPrice(String(p.price));
    setDiscountPercent(String(p.discountPercent || 0));
    setStock(String(p.stock));
    setActive(p.active);
    setDescription(p.description);
    setImages(parseProductImages(p.image));
    setBadge(p.badge || '');
    setIsModalOpen(true);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      setFeedback({ type: 'error', text: `Maximum ${MAX_IMAGES} photos par produit.` });
      return;
    }

    setImageBusy(true);
    const added: string[] = [];
    const failed: string[] = [];
    for (const file of files.slice(0, room)) {
      try {
        added.push(await compressImage(file));
      } catch (err) {
        failed.push(`${file.name} (${errorMessage(err)})`);
      }
    }
    setImages((prev) => [...prev, ...added]);
    setImageBusy(false);
    if (failed.length > 0) {
      setFeedback({ type: 'error', text: `Photo(s) ignorée(s) : ${failed.join(', ')}` });
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      name,
      category,
      price: parseFloat(price) || 0,
      discountPercent: parseFloat(discountPercent) || 0,
      stock: parseInt(stock, 10) || 0,
      active,
      description,
      image: serializeProductImages(images),
      badge,
    };
    const error = editingProduct
      ? await onUpdateProduct(editingProduct.id, payload, 'Produit mis à jour.')
      : await onCreateProduct(payload);
    setSaving(false);
    // Keep the modal open on failure so nothing typed is lost.
    if (!error) setIsModalOpen(false);
  };

  const handleExportZip = async () => {
    setFeedback(null);
    try {
      const response = await fetch('/api/backup/export', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (response.status === 401) {
        onLogout();
        return;
      }
      if (!response.ok) throw new ApiError(response.status, "Erreur lors de l'export");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `zonestore-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      link.click();
      URL.revokeObjectURL(url);
      setFeedback({ type: 'success', text: 'Sauvegarde ZIP téléchargée.' });
    } catch (err) {
      setFeedback({ type: 'error', text: errorMessage(err) });
    }
  };

  const handleImportZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (
      !window.confirm(
        `Restaurer « ${file.name} » ? Les produits, commandes et codes promo actuels seront remplacés par ceux de la sauvegarde.`
      )
    ) {
      return;
    }

    await runAction(
      async () => {
        const formData = new FormData();
        formData.append('file', file);
        await apiFetch('/api/backup/import', { method: 'POST', token, body: formData });
        await onRefresh();
      },
      'Données restaurées avec succès.'
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 pb-24 text-[#0A0A0A]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-neutral-200">
        <div>
          <span className="text-xs font-semibold uppercase tracking-widest text-neutral-400">
            {site.brand} Admin
          </span>
          <h1 className="font-display text-3xl font-bold mt-1">Tableau de bord vendeur</h1>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#0A0A0A] text-white rounded-full text-sm font-medium hover:bg-neutral-800 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Ajouter un produit
          </button>
          <button
            onClick={onLogout}
            className="p-2.5 rounded-full border border-neutral-200 text-neutral-500 hover:text-red-600 cursor-pointer"
            title="Déconnexion"
            aria-label="Déconnexion"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`mt-6 p-3.5 rounded-2xl border text-sm flex items-start justify-between gap-3 ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-emerald-50 border-emerald-200 text-emerald-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            onClick={() => setFeedback(null)}
            aria-label="Fermer le message"
            className="p-0.5 rounded-full hover:bg-black/5 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Always-visible KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 my-6">
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-neutral-200/80 shadow-xs">
          <div className="flex items-center justify-between text-neutral-400 text-xs mb-1.5">
            <span>Chiffre d'affaires</span>
            <TrendingUp className="w-4 h-4 text-emerald-500" />
          </div>
          <p className="font-display text-2xl font-bold">{totalRevenue.toFixed(2)} {site.currency}</p>
        </div>
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-neutral-200/80 shadow-xs">
          <div className="flex items-center justify-between text-neutral-400 text-xs mb-1.5">
            <span>Commandes actives</span>
            <ShoppingCart className="w-4 h-4 text-blue-500" />
          </div>
          <p className="font-display text-2xl font-bold">{activeOrders.length}</p>
        </div>
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-neutral-200/80 shadow-xs">
          <div className="flex items-center justify-between text-neutral-400 text-xs mb-1.5">
            <span>Stock total</span>
            <Package className="w-4 h-4 text-neutral-500" />
          </div>
          <p className="font-display text-2xl font-bold">
            {products.reduce((s, p) => s + p.stock, 0)} <span className="text-xs font-normal text-neutral-400">unités</span>
          </p>
        </div>
        <div className="bg-white p-4 sm:p-5 rounded-2xl border border-neutral-200/80 shadow-xs">
          <div className="flex items-center justify-between text-neutral-400 text-xs mb-1.5">
            <span>Stock faible (≤ 5)</span>
            <span className={`w-2 h-2 rounded-full ${products.some((p) => p.stock <= 5) ? 'bg-amber-500' : 'bg-emerald-500'}`} />
          </div>
          <p className="font-display text-2xl font-bold">{products.filter((p) => p.stock <= 5).length}</p>
        </div>
      </div>

      {/* Tabs + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'stock', label: `Stock (${products.length})` },
              { id: 'orders', label: `Commandes (${activeOrders.length})` },
              { id: 'stats', label: 'Chiffres & Promos' },
              { id: 'admins', label: 'Comptes Admin' },
              { id: 'backup', label: 'Export / Import ZIP' },
            ] as { id: AdminTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              aria-pressed={activeTab === tab.id}
              className={`px-4 py-2 rounded-full text-sm font-medium cursor-pointer transition-colors ${
                activeTab === tab.id
                  ? 'bg-[#0A0A0A] text-white shadow-xs'
                  : 'bg-white text-neutral-600 border border-neutral-200 hover:text-[#0A0A0A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {(activeTab === 'stock' || activeTab === 'orders') && (
          <input
            type="text"
            value={adminSearch}
            onChange={(e) => setAdminSearch(e.target.value)}
            aria-label={activeTab === 'stock' ? 'Rechercher un produit' : 'Rechercher une commande'}
            placeholder={activeTab === 'stock' ? 'Rechercher un produit...' : 'Rechercher une commande...'}
            className="sm:w-64 px-4 py-2 rounded-full bg-white border border-neutral-200 text-sm text-[#0A0A0A] placeholder:text-neutral-400 focus:outline-none focus:border-[#0A0A0A]"
          />
        )}
      </div>

      {/* TAB 1: STOCK */}
      {activeTab === 'stock' && (
        <div className="bg-white rounded-2xl border border-neutral-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-neutral-100 text-[11px] font-semibold uppercase tracking-wider text-neutral-400 bg-neutral-50">
                  <th className="py-3.5 px-5">Produit</th>
                  <th className="py-3.5 px-4">Prix</th>
                  <th className="py-3.5 px-4">Réduction</th>
                  <th className="py-3.5 px-4">Stock</th>
                  <th className="py-3.5 px-4">En vente</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 text-sm">
                {products
                  .filter((p) => !adminSearch.trim() || p.name.toLowerCase().includes(adminSearch.toLowerCase()) || p.category.toLowerCase().includes(adminSearch.toLowerCase()))
                  .map((p) => (
                  <tr key={p.id} className="hover:bg-neutral-50/60">
                    <td className="py-3.5 px-5">
                      <div className="flex items-center gap-3">
                        <img src={parseProductImages(p.image)[0] || ''} alt="" className="w-10 h-10 rounded-lg object-cover bg-neutral-100" />
                        <div>
                          <p className="font-medium">{p.name}</p>
                          <p className="text-xs text-neutral-400">{p.category}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-semibold">{p.price.toFixed(2)} {site.currency}</td>
                    <td className="py-3.5 px-4">
                      {p.discountPercent > 0 ? (
                        <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-600 text-xs font-semibold">
                          -{p.discountPercent}%
                        </span>
                      ) : (
                        <span className="text-neutral-400 text-xs">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => onUpdateProduct(p.id, { stock: Math.max(0, p.stock - 1) })}
                          aria-label={`Diminuer le stock de ${p.name}`}
                          className="w-6 h-6 rounded-full border border-neutral-200 flex items-center justify-center cursor-pointer"
                        >
                          -
                        </button>
                        <span className="w-7 text-center font-medium">{p.stock}</span>
                        <button
                          onClick={() => onUpdateProduct(p.id, { stock: p.stock + 1 })}
                          aria-label={`Augmenter le stock de ${p.name}`}
                          className="w-6 h-6 rounded-full border border-neutral-200 flex items-center justify-center cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <button
                        onClick={() => onUpdateProduct(p.id, { active: p.active ? 0 : 1 })}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer ${
                          p.active ? 'bg-emerald-50 text-emerald-700' : 'bg-neutral-100 text-neutral-500'
                        }`}
                      >
                        {p.active ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        {p.active ? 'Visible' : 'Masqué'}
                      </button>
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <button
                        onClick={() => openEditModal(p)}
                        aria-label={`Modifier ${p.name}`}
                        className="p-2 text-neutral-500 hover:text-[#0A0A0A] cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDeleteProduct(p)}
                        aria-label={`Supprimer ${p.name}`}
                        className="p-2 text-neutral-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: ORDERS */}
      {activeTab === 'orders' && (
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setOrdersView('active')}
              aria-pressed={ordersView === 'active'}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                ordersView === 'active'
                  ? 'bg-[#0A0A0A] text-white'
                  : 'bg-white border border-neutral-200 text-neutral-600'
              }`}
            >
              Actives ({activeOrders.length})
            </button>
            <button
              onClick={() => setOrdersView('trash')}
              aria-pressed={ordersView === 'trash'}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer ${
                ordersView === 'trash'
                  ? 'bg-red-600 text-white'
                  : 'bg-white border border-neutral-200 text-neutral-600'
              }`}
            >
              Corbeille 30j ({trashedOrders.length})
            </button>
          </div>

          {(ordersView === 'active' ? activeOrders : trashedOrders).length === 0 ? (
            <div className="bg-white rounded-2xl border border-neutral-200 p-12 text-center text-neutral-500 text-sm">
              {ordersView === 'active' ? 'Aucune commande active.' : 'La corbeille est vide.'}
            </div>
          ) : (
            (ordersView === 'active' ? activeOrders : trashedOrders).map((order) => {
              const daysLeft = order.deletedAt
                ? Math.max(0, 30 - Math.floor((Date.now() - new Date(order.deletedAt).getTime()) / 86400000))
                : 30;
              const phone = whatsappNumber(order);

              return (
                <div key={order.id} className="bg-white rounded-2xl border border-neutral-200 p-5 flex flex-col md:flex-row justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-3">
                      <span className="font-display font-bold">{order.id}</span>
                      <span className="text-xs text-neutral-400">
                        {new Date(order.createdAt).toLocaleDateString('fr-FR')}
                      </span>
                      {order.deletedAt && (
                        <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-600 text-xs font-medium">
                          Expire dans {daysLeft}j
                        </span>
                      )}
                      {order.promoCode && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-medium">
                          Promo: {order.promoCode} (-{order.discountAmount?.toFixed(2)} {site.currency})
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-medium">
                      {order.customerName}
                      {order.customerEmail && ` · ${order.customerEmail}`}
                      {order.customerPhone && ` · ${order.customerPhone}`}
                    </p>
                    <p className="text-xs text-neutral-500">{order.customerAddress}</p>
                    <div className="pt-2 flex flex-wrap gap-2">
                      {order.items.map((item, idx) => (
                        <span key={idx} className="px-2.5 py-1 rounded-lg bg-neutral-100 text-xs">
                          {item.quantity}x {item.name}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between md:flex-col md:items-end gap-3">
                    <span className="font-display text-xl font-bold">{order.total.toFixed(2)} {site.currency}</span>
                    {ordersView === 'active' ? (
                      <div className="flex items-center gap-2">
                        {order.customerEmail && (
                          <a
                            href={`mailto:${order.customerEmail}?subject=${encodeURIComponent(
                              `Confirmation de votre commande ${order.id} — ${site.brand}`
                            )}&body=${encodeURIComponent(
                              `Bonjour ${order.customerName},\n\nVotre commande ${order.id} sur ${site.brand} (${order.total.toFixed(2)} ${site.currency}) est bien confirmée !\nStatut actuel : ${order.status}.\n\nMerci pour votre confiance,\nL'équipe ${site.brand}`
                            )}`}
                            className="px-3 py-1.5 rounded-full text-xs font-semibold bg-[#0A0A0A] text-white hover:bg-neutral-800"
                          >
                            Email
                          </a>
                        )}
                        {phone && (
                          <a
                            href={`https://wa.me/${phone}?text=${encodeURIComponent(
                              `Bonjour ${order.customerName}, votre commande ${order.id} sur ${site.brand} (${order.total.toFixed(2)} ${site.currency}) est bien confirmée ! Statut : ${order.status}.`
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-full text-xs font-semibold bg-[#25D366] text-white hover:opacity-90"
                          >
                            WhatsApp
                          </a>
                        )}
                        <select
                          value={order.status}
                          aria-label={`Statut de la commande ${order.id}`}
                          onChange={(e) => onUpdateOrderStatus(order.id, e.target.value as OrderStatus)}
                          className="px-3 py-1.5 rounded-full text-xs font-medium border border-neutral-200 bg-neutral-50 cursor-pointer"
                        >
                          <option value="En attente">En attente</option>
                          <option value="Expédiée">Expédiée</option>
                          <option value="Livrée">Livrée</option>
                          <option value="Annulée">Annulée</option>
                        </select>
                        <button
                          onClick={() => handleSoftDeleteOrder(order.id)}
                          className="p-1.5 text-neutral-400 hover:text-red-600 cursor-pointer"
                          title="Mettre à la corbeille (30 jours)"
                          aria-label={`Mettre la commande ${order.id} à la corbeille`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleRestoreOrder(order.id)}
                          className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                        >
                          Restaurer
                        </button>
                        <button
                          onClick={() => handleHardDeleteOrder(order.id)}
                          className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
                        >
                          Supprimer
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: STATS & PROMO CODES */}
      {activeTab === 'stats' && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-5 rounded-2xl border border-neutral-200">
              <div className="flex justify-between text-neutral-400 text-xs mb-2">
                <span>Chiffre d'affaires</span>
                <TrendingUp className="w-4 h-4" />
              </div>
              <p className="font-display text-2xl font-bold">{totalRevenue.toFixed(2)} {site.currency}</p>
            </div>
            <div className="bg-white p-5 rounded-2xl border border-neutral-200">
              <div className="flex justify-between text-neutral-400 text-xs mb-2">
                <span>Commandes valides</span>
                <ShoppingCart className="w-4 h-4" />
              </div>
              <p className="font-display text-2xl font-bold">{validOrders.length}</p>
            </div>
            <div className="bg-white p-5 rounded-2xl border border-neutral-200">
              <div className="flex justify-between text-neutral-400 text-xs mb-2">
                <span>Panier moyen</span>
                <TrendingUp className="w-4 h-4" />
              </div>
              <p className="font-display text-2xl font-bold">{avgOrder.toFixed(2)} {site.currency}</p>
            </div>
            <div className="bg-white p-5 rounded-2xl border border-neutral-200">
              <div className="flex justify-between text-neutral-400 text-xs mb-2">
                <span>Valeur du stock</span>
                <Package className="w-4 h-4" />
              </div>
              <p className="font-display text-2xl font-bold">{stockValue.toFixed(2)} {site.currency}</p>
            </div>
          </div>

          {/* Promo Codes Section */}
          <div className="bg-white rounded-2xl border border-neutral-200 p-6">
            <h2 className="font-display text-lg font-bold mb-4 flex items-center gap-2">
              <Tag className="w-4 h-4" /> Codes Promo
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!promoCode.trim()) return;
                const error = await onCreatePromo(promoCode.trim(), Number(promoPercent) || 10);
                if (!error) setPromoCode('');
              }}
              className="flex flex-wrap gap-3 mb-6"
            >
              <input
                type="text"
                required
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                placeholder="Code (ex: ZONE20)"
                aria-label="Nouveau code promo"
                className="px-3.5 py-2 rounded-xl border border-neutral-200 text-sm uppercase"
              />
              <input
                type="number"
                min="1"
                max="99"
                required
                value={promoPercent}
                onChange={(e) => setPromoPercent(e.target.value)}
                placeholder="% réduction"
                aria-label="Pourcentage de réduction"
                className="w-32 px-3.5 py-2 rounded-xl border border-neutral-200 text-sm"
              />
              <button
                type="submit"
                className="px-5 py-2 bg-[#0A0A0A] text-white rounded-xl text-sm font-medium cursor-pointer"
              >
                Créer le code
              </button>
            </form>

            <div className="space-y-2">
              {promos.map((pr) => (
                <div key={pr.id} className="flex items-center justify-between p-3 rounded-xl bg-neutral-50 border border-neutral-100">
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-sm">{pr.code}</span>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold">
                      -{pr.discountPercent}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => onTogglePromo(pr.id, pr.active ? 0 : 1)}
                      className={`text-xs px-3 py-1 rounded-full font-medium cursor-pointer ${
                        pr.active ? 'bg-emerald-50 text-emerald-700' : 'bg-neutral-200 text-neutral-600'
                      }`}
                    >
                      {pr.active ? 'Actif' : 'Inactif'}
                    </button>
                    <button
                      onClick={() => handleDeletePromo(pr)}
                      aria-label={`Supprimer le code ${pr.code}`}
                      className="p-1.5 text-neutral-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ADMINS */}
      {activeTab === 'admins' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-neutral-200 p-6 sm:p-8">
            <h2 className="font-display text-xl font-bold mb-2">Comptes Administrateurs</h2>
            <p className="text-sm text-neutral-500 mb-6">
              Ajoutez d'autres comptes vendeurs ayant accès à cet espace.
            </p>

            <form onSubmit={handleAddAdmin} className="flex flex-wrap gap-3 mb-6">
              <input
                type="email"
                required
                value={newAdminEmail}
                onChange={(e) => setNewAdminEmail(e.target.value)}
                placeholder="Email (ex: vendeur@zonestore.com)"
                aria-label="Email du nouvel administrateur"
                className="flex-1 min-w-[200px] px-3.5 py-2 rounded-xl bg-white border border-neutral-300 text-sm text-[#0A0A0A]"
              />
              <input
                type="password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                value={newAdminPassword}
                onChange={(e) => setNewAdminPassword(e.target.value)}
                placeholder="Mot de passe"
                aria-label="Mot de passe du nouvel administrateur"
                className="w-44 px-3.5 py-2 rounded-xl bg-white border border-neutral-300 text-sm text-[#0A0A0A]"
              />
              <button
                type="submit"
                className="px-5 py-2 bg-[#0A0A0A] text-white rounded-xl text-sm font-medium cursor-pointer"
              >
                Ajouter
              </button>
            </form>

            <div className="space-y-2">
              {adminsList.map((adm) => (
                <div key={adm.id} className="flex items-center justify-between p-3 rounded-xl bg-neutral-50 border border-neutral-100">
                  <span className="text-sm font-medium text-[#0A0A0A]">{adm.email}</span>
                  <button
                    onClick={() => handleDeleteAdmin(adm)}
                    className="p-1.5 text-neutral-400 hover:text-red-600 cursor-pointer"
                    title="Supprimer"
                    aria-label={`Supprimer le compte ${adm.email}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-neutral-200 p-6 sm:p-8">
            <h2 className="font-display text-xl font-bold mb-2 flex items-center gap-2">
              <KeyRound className="w-5 h-5" /> Changer mon mot de passe
            </h2>
            <p className="text-sm text-neutral-500 mb-6">
              Les autres sessions connectées avec ce compte seront déconnectées.
            </p>

            <form onSubmit={handleChangePassword} className="space-y-3">
              <div>
                <label htmlFor="current-password" className="block text-xs font-medium text-neutral-600 mb-1">
                  Mot de passe actuel
                </label>
                <input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-white border border-neutral-300 text-sm text-[#0A0A0A]"
                />
              </div>
              <div>
                <label htmlFor="new-password" className="block text-xs font-medium text-neutral-600 mb-1">
                  Nouveau mot de passe (min {MIN_PASSWORD_LENGTH} caractères)
                </label>
                <input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={MIN_PASSWORD_LENGTH}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-white border border-neutral-300 text-sm text-[#0A0A0A]"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2 bg-[#0A0A0A] text-white rounded-xl text-sm font-medium cursor-pointer"
              >
                Enregistrer
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 5: BACKUP ZIP */}
      {activeTab === 'backup' && (
        <div className="bg-white rounded-2xl border border-neutral-200 p-6 sm:p-8 max-w-2xl">
          <h2 className="font-display text-xl font-bold">Sauvegarde & Migration (.zip)</h2>
          <p className="text-sm text-neutral-500 mt-2 mb-6">
            Exportez vos données (produits, commandes, codes promo) dans un fichier ZIP. Si votre base de données
            expire, créez-en une nouvelle puis importez ce fichier. Les comptes administrateurs ne font pas partie
            de la sauvegarde : ils se recréent avec les variables ADMIN_EMAIL et ADMIN_PASSWORD.
          </p>

          <div className="flex flex-wrap gap-4">
            <button
              onClick={handleExportZip}
              className="inline-flex items-center gap-2 px-5 py-3 bg-[#0A0A0A] text-white rounded-full text-sm font-medium hover:bg-neutral-800 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Exporter tout en ZIP
            </button>

            <label className="inline-flex items-center gap-2 px-5 py-3 border border-neutral-300 bg-white text-[#0A0A0A] rounded-full text-sm font-medium hover:bg-neutral-50 cursor-pointer">
              <Upload className="w-4 h-4" />
              Importer un ZIP
              <input type="file" accept=".zip" onChange={handleImportZip} className="hidden" />
            </label>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
          onClick={() => setIsModalOpen(false)}
        >
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 sm:p-8 shadow-2xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-6">
              <h2 id="product-modal-title" className="font-display text-xl font-bold">
                {editingProduct ? 'Modifier le produit' : 'Nouveau produit'}
              </h2>
              <button
                onClick={() => setIsModalOpen(false)}
                aria-label="Fermer"
                className="p-1.5 rounded-full hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="space-y-4">
              <div>
                <label htmlFor="product-name" className="block text-xs font-medium text-neutral-600 mb-1">Nom *</label>
                <input id="product-name" type="text" required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="product-category" className="block text-xs font-medium text-neutral-600 mb-1">Catégorie *</label>
                  <select id="product-category" value={category} onChange={(e) => setCategory(e.target.value as Category)} className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm bg-white">
                    <option value="airpods">AirPods</option>
                    <option value="bracelets">Bracelet Lacoste</option>
                    <option value="montres">Montres</option>
                    <option value="accessoires">Accessoires</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="product-badge" className="block text-xs font-medium text-neutral-600 mb-1">Badge</label>
                  <input id="product-badge" type="text" value={badge} onChange={(e) => setBadge(e.target.value)} placeholder="Nouveau, Exclusif..." className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="product-price" className="block text-xs font-medium text-neutral-600 mb-1">Prix ({site.currency}) *</label>
                  <input id="product-price" type="number" step="0.01" min="0" required value={price} onChange={(e) => setPrice(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm" />
                </div>
                <div>
                  <label htmlFor="product-discount" className="block text-xs font-medium text-neutral-600 mb-1">Réduction (%)</label>
                  <input id="product-discount" type="number" min="0" max="99" value={discountPercent} onChange={(e) => setDiscountPercent(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm" />
                </div>
                <div>
                  <label htmlFor="product-stock" className="block text-xs font-medium text-neutral-600 mb-1">Stock *</label>
                  <input id="product-stock" type="number" min="0" required value={stock} onChange={(e) => setStock(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm" />
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-neutral-600 mb-1.5">
                  Photos du produit (depuis votre PC) — {images.length}/{MAX_IMAGES}
                </span>
                <label className="flex flex-col items-center justify-center w-full h-24 border-2 border-dashed border-neutral-300 rounded-2xl cursor-pointer hover:border-[#0A0A0A] transition-colors bg-neutral-50">
                  <Upload className="w-5 h-5 text-neutral-400 mb-1" />
                  <span className="text-xs font-medium text-neutral-600">
                    {imageBusy
                      ? 'Compression des photos...'
                      : 'Cliquez pour choisir une ou plusieurs photos'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={imageBusy || images.length >= MAX_IMAGES}
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                </label>
                {images.length > 0 && (
                  <div className="grid grid-cols-4 gap-2 mt-3">
                    {images.map((img, idx) => (
                      <div key={idx} className="relative aspect-square rounded-xl overflow-hidden border border-neutral-200 group">
                        <img src={img} alt="" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={`Retirer la photo ${idx + 1}`}
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white text-xs flex items-center justify-center cursor-pointer"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="product-description" className="block text-xs font-medium text-neutral-600 mb-1">Description</label>
                <textarea id="product-description" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 text-sm resize-none" />
              </div>

              <div className="pt-3 flex justify-end gap-2">
                <button type="button" onClick={() => setIsModalOpen(false)} className="px-5 py-2.5 rounded-full border border-neutral-200 text-sm cursor-pointer">Annuler</button>
                <button type="submit" disabled={saving || imageBusy} className="px-6 py-2.5 rounded-full bg-[#0A0A0A] text-white text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60">
                  <Check className="w-4 h-4" /> {saving ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
