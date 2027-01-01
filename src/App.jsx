import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Check, ChevronDown, LogOut, MapPin, Menu, Plus, Search, KeyRound, ShoppingCart, CarFront, Moon, Sun, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import { defaultRacks, stockTotal, warehouses } from './data.js';
import { parseProductCsv } from './csv.js';
import { LocalFitmentContent } from './LocalFitment.jsx';
import { InventoryAssistant } from './InventoryAssistant.jsx';
import { CreditBuyersPage } from './CreditBuyers.jsx';
import { PurchasesPage } from './Purchases.jsx';
import { InternalTransfersPage } from './pages/InternalTransfers.jsx';
import { isManagerPagePermitted, NAV, pageSlug, pageFromHash, allowedPageFor, ROLE_PERMISSIONS, canInquire, PRODUCT_PAGE_SIZE, normalizeSearchValue, productDisplayName, displayProductNumber, availableFor } from './utils/app-constants.js';
import { api, conditionalApi } from './services/api.js';
import { Modal } from './components/Modal.jsx';
import { AdminDeleteDialog } from './components/admin/AdminDeleteButton.jsx';
import { ProductForm } from './components/inventory/ProductForm.jsx';
import { ProductLookupModal } from './components/inventory/ProductLookupModal.jsx';
import { AlternativesModal } from './components/inventory/AlternativesModal.jsx';
import { PasskeyManagerModal } from './components/security/PasskeyManagerModal.jsx';
import { Login } from './pages/Login.jsx';
import { InventoryTable } from './components/inventory/InventoryTable.jsx';
import { Overview } from './pages/Dashboard.jsx';
import { OEMapping } from './pages/OEMapping.jsx';
import { Locations } from './pages/Locations.jsx';
import { Team, TeamForm } from './pages/Team.jsx';
import { ActivityPage } from './pages/Activity.jsx';
import { SystemSettingsPage } from './pages/SystemSettings.jsx';
import { InvoiceProfileContext } from './components/billing/InvoiceProfileContext.jsx';
import { PackerAlerts } from './components/packing/PackerAlerts.jsx';
import { PackingPhotosModal } from './components/packing/PackingPhotosModal.jsx';
import { OrdersPage } from './pages/Orders.jsx';
import { QuickSaleModal } from './components/checkout/QuickSaleModal.jsx';
import { ShoppingCartModal } from './components/checkout/ShoppingCartModal.jsx';
import { CreateOrderModal } from './components/checkout/CreateOrderModal.jsx';
import { PaymentLinkModal } from './components/payments/PaymentLinkModal.jsx';
import { UpiRequestModal } from './components/payments/UpiRequestModal.jsx';
import { PaymentLinksPage } from './pages/PaymentLinks.jsx';
import { AccountsPage } from './pages/Accounts.jsx';
import { DeletionCenter } from './pages/DeletionCenter.jsx';
import { TransactionsPage } from './pages/Transactions.jsx';
import { InvoicesPage } from './pages/Invoices.jsx';
import { InvoiceModal } from './components/billing/InvoiceModal.jsx';
import { SalesHistoryPage } from './pages/SalesHistory.jsx';
import { ReportsPage } from './pages/Reports.jsx';
import { ImportExportPage } from './pages/ImportExport.jsx';
import { WooCommercePage } from './pages/WooCommerce.jsx';
import { WebsiteOrdersPage } from './pages/WebsiteOrders.jsx';
import { VinDecoderPage } from './pages/VinDecoder.jsx';
import { CarCheckPage } from './pages/CarCheck.jsx';
import { WhatsAppMessageModal } from './components/website/WhatsAppMessageModal.jsx';

function App() {
  const [wooExpanded, setWooExpanded] = useState(() => {
    if (['Website Products', 'Website Orders', 'Car Check'].includes(pageFromHash())) return true;
    try { return localStorage.getItem('saraswati:woo-expanded') === 'true'; } catch { return false; }
  });
  const toggleWoo = () => setWooExpanded(old => {
    try { localStorage.setItem('saraswati:woo-expanded', String(!old)); } catch { /* storage unavailable */ }
    return !old;
  });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('stockroom:sidebar-collapsed') === 'true'; } catch { return false; }
  });
  const toggleSidebar = () => {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    try { localStorage.setItem('stockroom:sidebar-collapsed', String(next)); } catch { /* Storage may be unavailable. */ }
  };
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'light');
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('stockroom:theme', next); } catch { /* Storage may be unavailable. */ }
    setTheme(next);
  };
  const themeToggle = <button className="theme-toggle" type="button" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`} aria-pressed={theme === 'dark'}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>;
  const [products, setProducts] = useState([]);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState('');
  const [productPage, setProductPage] = useState(1);
  const [productTotal, setProductTotal] = useState(0);
  const [productSummary, setProductSummary] = useState(null);
  const [inventoryRevision, setInventoryRevision] = useState(0);
  // Team records are server-owned. Never render a stale browser cache or demo
  // roster before the authenticated API has returned the current members.
  const [users, setUsers] = useState([]);
  const [usersLoading, setUsersLoading] = useState(true);
  const [activity, setActivity] = useState([]);
  const [auditActivity, setAuditActivity] = useState({ events: [], sessions: [], retentionDays: 210 });
  const [auditLoading, setAuditLoading] = useState(false);
  const [customRacks, setCustomRacks] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [sessionNotice, setSessionNotice] = useState('');
  const [passkeyManagerOpen, setPasskeyManagerOpen] = useState(false);
  const [orders, setOrders] = useState([]);
  const [overviewOrders, setOverviewOrders] = useState(null);
  const [orderCounts, setOrderCounts] = useState({ orders: 0, website: 0 });
  const [systemSettings, setSystemSettings] = useState({ allowZeroStockSales: true });
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [salesReport, setSalesReport] = useState(null);
  const [wooStatus, setWooStatus] = useState(null);
  const [page, setPage] = useState(pageFromHash);
  useEffect(() => {
    if (['Website Products', 'Website Orders', 'Car Check'].includes(page)) setWooExpanded(true);
  }, [page]);
  const [query, setQuery] = useState('');
  const [searchScope, setSearchScope] = useState(() => pageFromHash() === 'Website Products' ? 'website' : 'inventory');
  const [vehicleDraft, setVehicleDraft] = useState({});
  const [vehicleFilters, setVehicleFilters] = useState({});
  const hasVehicleSearch = Object.values(vehicleFilters).some(Boolean);
  const inventorySearching = query.trim().length >= 2 || hasVehicleSearch;
  const [searchResponse, setSearchResponse] = useState(null);
  const [searchPending, setSearchPending] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [carTypeFilter, setCarTypeFilter] = useState('all');
  const [productCategories, setProductCategories] = useState([]);
  const categoryFilterOptions = useMemo(() => productCategories.map((category) => <option key={category} value={category}>{category}</option>), [productCategories]);
  const [modalProduct, setModalProduct] = useState(null);
  const [editingProduct, setEditingProduct] = useState(null);
  const [productLookupOpen, setProductLookupOpen] = useState(false);
  const [altProduct, setAltProduct] = useState(null);
  const [localFitmentProduct, setLocalFitmentProduct] = useState(null);
  const [toast, setToast] = useState('');
  const [rackWarehouse, setRackWarehouse] = useState('KG');
  const [newRack, setNewRack] = useState('');
  const [teamDraft, setTeamDraft] = useState(null);
  const [teamError, setTeamError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [quickSellProduct, setQuickSellProduct] = useState(null);
  const [cartItems, setCartItems] = useState([]);
  const [cartLoadedFor, setCartLoadedFor] = useState('');
  const [cartOpen, setCartOpen] = useState(false);
  const [packers, setPackers] = useState([]);
  const [packerLoading, setPackerLoading] = useState(false);
  const packerRequestRef = useRef(0);
  const [invoiceOrder, setInvoiceOrder] = useState(null);
  const [paymentLinkData, setPaymentLinkData] = useState(null);
  const [upiOrder, setUpiOrder] = useState(null);
  const [paymentLinks, setPaymentLinks] = useState([]);
  const [paymentLinksLoading, setPaymentLinksLoading] = useState(false);
  const [paymentLinksSaving, setPaymentLinksSaving] = useState(false);
  const [razorpayStatus, setRazorpayStatus] = useState({ configured: false, mode: 'test' });
  const [photoOrder, setPhotoOrder] = useState(null);
  const [whatsAppDraft, setWhatsAppDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dataError, setDataError] = useState('');
  const [importProgress, setImportProgress] = useState(null);
  const searchInputRef = useRef(null);
  useEffect(() => {
    const userId = currentUser?.id || '';
    setCartLoadedFor('');
    if (!userId) { setCartItems([]); return; }
    try { setCartItems(JSON.parse(localStorage.getItem(`stockroom-cart:${userId}`) || '[]')); }
    catch { setCartItems([]); }
    setCartLoadedFor(userId);
  }, [currentUser?.id]);
  useEffect(() => {
    if (!currentUser?.id || cartLoadedFor !== currentUser.id) return;
    try { localStorage.setItem(`stockroom-cart:${currentUser.id}`, JSON.stringify(cartItems)); } catch { /* cart remains available for this session */ }
  }, [cartItems, cartLoadedFor, currentUser?.id]);
  const canEdit = ROLE_PERMISSIONS[currentUser?.role]?.edit && (currentUser?.role !== 'Store Manager' || systemSettings.managerPermissions?.manageProducts !== false);
  const canDeleteProducts = currentUser?.role === 'Admin' || (currentUser?.role === 'Store Manager' && systemSettings.managerPermissions?.deleteProducts !== false);
  useEffect(() => {
    if (currentUser && !isManagerPagePermitted(page, currentUser, systemSettings.managerPermissions)) setPage('Overview');
  }, [currentUser, page, systemSettings.managerPermissions]);
  const canSell = ROLE_PERMISSIONS[currentUser?.role]?.sell && (currentUser?.role !== 'Store Manager' || systemSettings.managerPermissions?.createSales !== false);
  const isSalesPerson = currentUser?.role === 'Sales Person';
  const canManageTeam = ROLE_PERMISSIONS[currentUser?.role]?.team;
  const racks = useMemo(() => [...new Set([...defaultRacks, ...customRacks, ...products.flatMap((product) => product.locations.map((location) => location.rack).filter((rack) => rack !== 'BACKORDER'))])].sort(), [customRacks, products]);


  useEffect(() => { api('/auth/me').then((result) => { setCurrentUser(result.user); setPage((current) => allowedPageFor(current, result.user)); }).catch(() => setCurrentUser(null)).finally(() => setAuthLoading(false)); }, []);
  useEffect(() => {
    const handleSessionEnd = (event) => {
      if (!currentUser || !['SESSION_REPLACED', 'SESSION_EXPIRED'].includes(event.detail?.code)) return;
      setSessionNotice(event.detail.code === 'SESSION_REPLACED' ? 'This account was signed in on another device, so this session was signed out.' : 'Your 12-hour sign-in session expired. Please sign in again.');
      setCurrentUser(null); setProducts([]); setProductTotal(0); setProductSummary(null); setProductsLoading(true); setProductsError(''); setActivity([]); setOrders([]); setOrderCounts({ orders: 0, website: 0 }); setOverviewOrders(null); setPasskeyManagerOpen(false); setPage('Overview');
    };
    window.addEventListener('stockroom:auth-expired', handleSessionEnd);
    return () => window.removeEventListener('stockroom:auth-expired', handleSessionEnd);
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser) return undefined;
    const route = `#${pageSlug(page)}`;
    if (window.location.hash !== route) window.history.pushState({ inventoryPage: page }, '', `${window.location.pathname}${window.location.search}${route}`);
    return undefined;
  }, [page, currentUser]);
  useEffect(() => {
    const restorePage = () => {
      const restoredPage = allowedPageFor(pageFromHash(), currentUser, systemSettings.managerPermissions);
      setPage(restoredPage);
      if (restoredPage === 'Website Products') setSearchScope('website');
      if (restoredPage === 'Inventory') setSearchScope('inventory');
    };
    window.addEventListener('popstate', restorePage);
    return () => window.removeEventListener('popstate', restorePage);
  }, [currentUser, systemSettings.managerPermissions]);
  useEffect(() => {
    if (!currentUser || currentUser.role !== 'Store Manager') return undefined;
    let active = true;
    const refresh = () => api('/settings').then(result => { if (active) setSystemSettings(result.settings); }).catch(() => {});
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser) return undefined;
    const heartbeat = () => api('/auth/heartbeat', { method: 'POST' }).catch(() => {});
    const refreshWhenVisible = () => { if (document.visibilityState === 'visible') heartbeat(); };
    heartbeat(); const timer = window.setInterval(heartbeat, 30_000);
    window.addEventListener('focus', heartbeat);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', heartbeat);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser) return undefined;
    let active = true;
    const loadWorkspace = async () => {
      try {
        if (currentUser.role === 'Packer') return;
        const userRequest = currentUser.role === 'Admin' ? api('/users').catch(() => null) : Promise.resolve(null);
        const [rackResult, summaryResult, userResult, settingsResult] = await Promise.all([api('/racks'), api('/products/summary'), userRequest, api('/settings').catch(() => ({ settings: { allowZeroStockSales: true } }))]);
        if (active) {
          setProductSummary(summaryResult);
          setCustomRacks([...new Set(rackResult.items.map((item) => item.rack))]);
          if (userResult) setUsers(userResult.items);
          setSystemSettings(settingsResult.settings);
        }
      } catch (failure) { if (active) setToast(failure.message); }
    };
    loadWorkspace();
    return () => { active = false; };
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser) return undefined;
    const controller = new AbortController();
    let timer, tag;
    const refresh = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const result = await conditionalApi('/orders/counts', tag, controller.signal);
          if (!controller.signal.aborted) { tag = result.etag; if (result.data) setOrderCounts(result.data); }
        }
      } catch { /* Retry on the next refresh. */ }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 30000 + Math.random() * 5000);
    };
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [currentUser]);
  useEffect(() => {
    if (!currentUser || currentUser.role === 'Packer' || !['Inventory', 'Overview'].includes(page) || inventorySearching) return undefined;
    let active = true;
    const parameters = new URLSearchParams({ page: String(productPage), limit: String(PRODUCT_PAGE_SIZE), warehouse: page === 'Inventory' ? warehouseFilter : 'all', stock: page === 'Inventory' ? stockFilter : 'all', category: page === 'Inventory' ? categoryFilter : 'all', carType: page === 'Inventory' ? carTypeFilter : 'all' });
    setProductsLoading(true); setProductsError('');
    api(`/products?${parameters}`).then((result) => { if (active) { setProducts(result.items); setProductTotal(result.total); } })
      .catch((failure) => { if (active) { setProducts([]); setProductTotal(0); setProductsError(failure.message); } })
      .finally(() => { if (active) setProductsLoading(false); });
    return () => { active = false; };
  }, [currentUser, page, productPage, query, warehouseFilter, stockFilter, categoryFilter, carTypeFilter, inventoryRevision, vehicleFilters, inventorySearching, hasVehicleSearch]);
  useEffect(() => {
    if (!currentUser || currentUser.role === 'Packer') return undefined;
    let active = true;
    api('/products/categories').then((result) => { if (active) setProductCategories(result.items || []); }).catch(() => {});
    return () => { active = false; };
  }, [currentUser, inventoryRevision]);
  useEffect(() => {
    if (!['Team', 'Activity'].includes(page) || currentUser?.role !== 'Admin') return undefined;
    let active = true;
    setUsersLoading(true);
    const refreshUsers = async () => {
      try { const result = await api('/users'); if (active) setUsers(result.items); }
      catch { /* Keep the last live roster and retry while the page is open. */ }
      finally { if (active) setUsersLoading(false); }
    };
    refreshUsers(); const timer = window.setInterval(refreshUsers, page === 'Activity' ? 15_000 : 30_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [page, currentUser]);
  useEffect(() => {
    if (page !== 'System settings' || currentUser?.role !== 'Admin') return undefined;
    let active = true;
    api('/settings').then((result) => { if (active) setSystemSettings(result.settings); }).catch((failure) => { if (active) setToast(failure.message); });
    return () => { active = false; };
  }, [page, currentUser]);
  useEffect(() => {
    if (page !== 'Payment Links' || !canInquire(currentUser)) return undefined;
    let active = true;
    setPaymentLinksLoading(true);
    Promise.all([api('/payment-links'), api('/payments/razorpay/status')])
      .then(([links, status]) => { if (active) { setPaymentLinks(links.items); setRazorpayStatus(status.razorpay); } })
      .catch((failure) => { if (active) setToast(failure.message); })
      .finally(() => { if (active) setPaymentLinksLoading(false); });
    return () => { active = false; };
  }, [page, currentUser]);
  useEffect(() => {
    if (page !== 'Activity' || currentUser?.role !== 'Admin') return undefined;
    let active = true; setAuditLoading(true);
    const refresh = async () => { try { const result = await api('/activity'); if (active) setAuditActivity(result); } catch (failure) { if (active) setToast(failure.message); } finally { if (active) setAuditLoading(false); } };
    refresh(); const timer = window.setInterval(refresh, 15_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [page, currentUser]);
  useEffect(() => {
    if (!currentUser) return undefined;
    const isPacker = currentUser.role === 'Packer';
    const needsProducts = !isPacker && ['Inventory', 'Overview'].includes(page) && !inventorySearching;
    const needsSummary = !isPacker && page === 'Overview';
    const needsOrders = !isPacker && ['Website Orders', 'Sales history'].includes(page);
    const needsOverview = !isPacker && page === 'Overview';
    if (!needsProducts && !needsSummary && !needsOrders && !needsOverview) return undefined;
    let active = true;
    let timer, orderTag, overviewTag;
    const controller = new AbortController();
    const poll = async () => {
      if (!active) return;
      if (document.visibilityState === 'visible') {
        try {
          const productParameters = new URLSearchParams({ page: String(productPage), limit: String(PRODUCT_PAGE_SIZE), warehouse: page === 'Inventory' ? warehouseFilter : 'all', stock: page === 'Inventory' ? stockFilter : 'all', category: page === 'Inventory' ? categoryFilter : 'all', carType: page === 'Inventory' ? carTypeFilter : 'all' });
          const productRequest = needsProducts ? api(`/products?${productParameters}`) : Promise.resolve(null);
          const summaryRequest = needsSummary ? api('/products/summary') : Promise.resolve(null);
          const overviewRequest = needsOverview ? conditionalApi('/orders/overview', overviewTag, controller.signal) : Promise.resolve(null);
          let nextOrderTag;
          const orderRequest = needsOrders ? conditionalApi('/orders/revision', orderTag, controller.signal).then(async result => {
            if (!result.data) return null;
            const orders = await api(page === 'Website Orders' ? '/orders?source=woocommerce' : '/orders?legacy=1', { signal: controller.signal });
            nextOrderTag = result.etag;
            return orders;
          }) : Promise.resolve(null);
          const [productResult, summaryResult, orderResult, overviewResult] = await Promise.all([productRequest, summaryRequest, orderRequest, overviewRequest]);
          if (active) {
            if (productResult) { setProducts(productResult.items); setProductTotal(productResult.total); }
            if (summaryResult) setProductSummary(summaryResult);
            if (orderResult) { orderTag = nextOrderTag; setOrders(orderResult.items); }
            if (overviewResult?.data) { overviewTag = overviewResult.etag; setOverviewOrders(overviewResult.data); }
          }
        } catch { /* retry on the next staggered refresh */ }
      }
      if (active) timer = window.setTimeout(poll, 20_000 + Math.random() * 5_000);
    };
    timer = window.setTimeout(poll, needsOrders || needsOverview ? 0 : 8_000 + Math.random() * 12_000);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [currentUser, page, productPage, query, warehouseFilter, stockFilter, categoryFilter, carTypeFilter, inventoryRevision, vehicleFilters, inventorySearching, hasVehicleSearch]);
  useEffect(() => { setProductPage(1); }, [query, warehouseFilter, stockFilter, categoryFilter, carTypeFilter, vehicleFilters]);
  useEffect(() => {
    const searchTerm = query.trim();
    if (currentUser?.role === 'Packer' || searchScope !== 'inventory' || (searchTerm.length < 2 && !hasVehicleSearch)) {
      setSearchResponse(null); setSearchPending(false); setSearchError('');
      return undefined;
    }
    const controller = new AbortController();
    setSearchResponse(null); setSearchPending(true); setSearchError('');
    const timer = window.setTimeout(async () => {
      try {
        const parameters = new URLSearchParams({ q: searchTerm, warehouse: warehouseFilter, stock: stockFilter, category: categoryFilter, carType: carTypeFilter, page: String(productPage), mode: 'product', ...Object.fromEntries(Object.entries(vehicleFilters).map(([key, value]) => ['vehicle_' + key, value])) });
        const response = await fetch(`/api/products/search?${parameters}`, { signal: controller.signal, credentials: 'same-origin', headers: { Accept: 'application/json' } });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Search API returned ${response.status}`);
        if (!controller.signal.aborted) setSearchResponse(result);
      } catch (error) {
        if (error.name !== 'AbortError') { setSearchResponse(null); setSearchError(error.message || 'Search failed. Please retry.'); }
      } finally {
        if (!controller.signal.aborted) setSearchPending(false);
      }
    }, 320);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, searchScope, warehouseFilter, stockFilter, categoryFilter, carTypeFilter, currentUser, productPage, inventoryRevision, vehicleFilters, inventorySearching, hasVehicleSearch]);
  useEffect(() => {
    const shortcut = (event) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' || event.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) { event.preventDefault(); window.setTimeout(() => searchInputRef.current?.focus(), 0); } };
    window.addEventListener('keydown', shortcut); return () => window.removeEventListener('keydown', shortcut);
  }, []);
  useEffect(() => { if (!toast) return undefined; const timer = setTimeout(() => setToast(''), 3000); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { window.scrollTo(0, 0); }, [page]);

  const addActivity = (action, detail) => setActivity((old) => [{ id: `a-${Date.now()}`, user: currentUser?.name || 'You', action, detail, time: new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) }, ...old]);
  const handleLogin = async (email, password, forceSession = false) => { const result = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email, password, forceSession }) }); setSessionNotice(''); setCurrentUser(result.user); setPage(result.user.role === 'Packer' ? 'Packing' : 'Overview'); };
  const handlePasskeyLogin = async (forceSession = false) => {
    const optionsJSON = await api('/auth/passkeys/authentication/options', { method: 'POST', body: JSON.stringify({}) });
    const response = await startAuthentication({ optionsJSON });
    const result = await api('/auth/passkeys/authentication/verify', { method: 'POST', body: JSON.stringify({ response, forceSession }) });
    setSessionNotice('');
    setCurrentUser(result.user); setPage(result.user.role === 'Packer' ? 'Packing' : 'Overview');
  };
  const handleRegister = async (payload) => api('/auth/register', { method: 'POST', body: JSON.stringify(payload) });
  const handleLogout = async (alreadySignedOut = false) => { try { if (alreadySignedOut !== true) await api('/auth/logout', { method: 'POST' }); } finally { setCurrentUser(null); setProducts([]); setProductTotal(0); setProductSummary(null); setProductsLoading(true); setProductsError(''); setActivity([]); setSearchResponse(null); setQuery(''); setOrders([]); setOrderCounts({ orders: 0, website: 0 }); setOverviewOrders(null); setPage('Overview'); setSessionNotice(''); } };
  const saveProduct = async (payload) => {
    try {
      const { localRows = [], ...productPayload } = payload;
      const result = await api(payload.id ? `/products/${encodeURIComponent(payload.id)}` : '/products', { method: payload.id ? 'PUT' : 'POST', body: JSON.stringify(productPayload) });
      const saved = result.product;
      setProducts((old) => payload.id ? old.map((item) => item.id === saved.id ? saved : item) : [saved, ...old].slice(0, PRODUCT_PAGE_SIZE));
      setSearchResponse((old) => old ? { ...old, items: payload.id ? old.items.map((item) => item.id === saved.id ? saved : item) : old.items, total: payload.id ? old.total : old.total + 1 } : old);
      if (saved.category) setProductCategories((old) => [...new Set([...old, saved.category])].sort((left, right) => left.localeCompare(right)));
      if (!payload.id) setProductTotal((count) => count + 1);
      setInventoryRevision((revision) => revision + 1);
      api('/products/summary').then(setProductSummary).catch(() => {});
      addActivity(payload.id ? 'Updated product' : 'Added product', `${saved.sku} · ${productDisplayName(saved)}`);
      if (localRows.length) {
        try { await api(`/products/${encodeURIComponent(saved.id)}/local-fitments`, { method: 'POST', body: JSON.stringify({ rows: localRows }) }); }
        catch (failure) { throw Object.assign(new Error('Product saved, but local fitment could not be saved. Please retry. ' + failure.message), { savedId: saved.id }); }
      }
      setModalProduct(null); setToast(payload.id ? 'Product updated' : `Product added · ID ${displayProductNumber(saved)}`);
    } catch (failure) { throw failure; }
  };
  const deleteProduct = product => setDeleteTarget(product);
  const productDeleted = () => {
    const product = deleteTarget;
    if (!product) return;
    setProducts(old => old.filter(item => item.id !== product.id));
    setSearchResponse(old => old ? { ...old, items: old.items.filter(item => item.id !== product.id), total: Math.max(0, old.total - 1) } : old);
    setProductTotal(count => Math.max(0, count - 1));
    setInventoryRevision(revision => revision + 1);
    api('/products/summary').then(setProductSummary).catch(() => {});
    addActivity('Deleted product', `${product.sku} · ${productDisplayName(product)}`);
    if (editingProduct?.id === product.id) { setEditingProduct(null); setModalProduct(null); }
    setToast(`${product.sku} deleted`);
  };
  const localQueryProducts = products.filter((p) => {
    const searchTerm = normalizeSearchValue(query);
    if (!inventorySearching) return true;
    const fields = [p.name, p.sku, p.brand, ...(p.oe || []), p.barcode, p.category, ...(p.vehicleFitment || []).flatMap((fitment) => [fitment.make, fitment.model, fitment.engine])];
    return !query.trim() || (searchTerm
      ? fields.some((value) => normalizeSearchValue(value).includes(searchTerm))
      : fields.some((value) => String(value || '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  });
  const searchProducts = inventorySearching ? (searchResponse?.items || []) : localQueryProducts;
  const filteredProducts = searchProducts.filter((p) => {
    const warehouseMatch = warehouseFilter === 'all' || p.locations.some((loc) => loc.warehouse === warehouseFilter);
    const quantity = availableFor(p, warehouseFilter);
    const stockMatch = stockFilter === 'all' || (stockFilter === 'in' && quantity > 0) || (stockFilter === 'out' && quantity <= 0) || (stockFilter === 'low' && quantity > 0 && quantity <= Number(p.reorderPoint || 5));
    return warehouseMatch && stockMatch && (categoryFilter === 'all' || p.category === categoryFilter) && (carTypeFilter === 'all' || p.carType === carTypeFilter);
  }).slice(0, PRODUCT_PAGE_SIZE);
  const openEdit = (product) => { if (canEdit) { setEditingProduct(product); setModalProduct(product); } };
  const showAlternatives = (product) => {
    setAltProduct({ product, products: [product], loading: Boolean(product?.oe?.length), error: '' });
    if (!product?.oe?.length) { setAltProduct({ product, products: [product], loading: false, error: '' }); return; }
    api(`/products/${encodeURIComponent(product.id)}/alternatives`).then((result) => {
      setAltProduct((current) => current?.product.id === product.id ? { ...current, products: result.items?.length ? result.items : [product], loading: false } : current);
    }).catch((failure) => {
      setAltProduct((current) => current?.product.id === product.id ? { ...current, products: [product], loading: false, error: `Could not load all matching parts. ${failure.message}` } : current);
    });
  };
  const addToCart = (product) => {
    if (!product?.sku) return;
    setCartItems((old) => {
      const existing = old.find((item) => item.product.sku === product.sku);
      return existing
        ? old.map((item) => item.product.sku === product.sku ? { ...item, quantity: Number(item.quantity || 1) + 1 } : item)
        : [...old, { product, quantity: 1 }];
    });
    setToast(`${productDisplayName(product)} added to cart`);
  };
  const updateCartQuantity = (sku, quantity) => setCartItems((old) => old.map((item) => item.product.sku === sku ? { ...item, quantity: Math.max(1, Math.floor(Number(quantity) || 1)) } : item));
  const removeCartItem = (sku) => setCartItems((old) => old.filter((item) => item.product.sku !== sku));
  const openCartCheckout = async () => {
    setCartOpen(false);
    if (!isSalesPerson) await loadPackers(currentUser.warehouse || 'KG');
    setOrderModalOpen(true);
  };
  const navClick = (name) => { if (!isManagerPagePermitted(name, currentUser, systemSettings.managerPermissions)) return; if (['Website Products', 'Website Orders', 'Car Check'].includes(name)) setWooExpanded(true); if (currentUser?.role === 'Packer' && !['Orders', 'Packing', 'Inventory assistant'].includes(name)) return; if (name === 'Inventory') setSearchScope('inventory'); if (name === 'Website Products') setSearchScope('website'); setPage(name); setMenuOpen(false); setQuery(''); };
  const selectSearchScope = (scope) => { setSearchScope(scope); setPage(scope === 'website' ? 'Website Products' : 'Inventory'); window.requestAnimationFrame(() => searchInputRef.current?.focus()); };
  const updateGlobalSearch = (value) => { setQuery(value); const destination = searchScope === 'website' ? 'Website Products' : 'Inventory'; if (page !== destination) setPage(destination); };
  const addNewProduct = () => { setProductLookupOpen(true); };
  const loadPackers = async (warehouse) => { const requestId = ++packerRequestRef.current; setPackerLoading(true); setPackers([]); try { const result = await api(`/users/packers?warehouse=${encodeURIComponent(warehouse)}`); if (requestId === packerRequestRef.current) setPackers(result.items); return result.items; } catch (failure) { if (requestId === packerRequestRef.current) { setPackers([]); setToast(failure.message); } return []; } finally { if (requestId === packerRequestRef.current) setPackerLoading(false); } };
  const openQuickSell = async (product) => { const firstLocation = product.locations.find((location) => availableFor(product, location.warehouse) > 0); const warehouse = currentUser.role === 'Store Manager' ? (currentUser.warehouse || 'KG') : firstLocation?.warehouse || currentUser.warehouse || 'KG'; setQuickSellProduct(product); if (!isSalesPerson) await loadPackers(warehouse); else { setPackers([]); setPackerLoading(false); } };
  const openStickerGenerator = (product) => {
    const fitments = (product.vehicleFitment || []).slice(0, 2).map((fitment) => [fitment.make, fitment.model, fitment.yearFrom, fitment.yearTo, fitment.engine].filter(Boolean).join(' '));
    const params = new URLSearchParams({
      name: productDisplayName(product),
      sku: product.sku || '',
      oe: (product.oe || []).join(', '),
      vehicle1: fitments[0] || '',
      vehicle2: fitments[1] || '',
      from: 'inventory',
    });
    window.open(`/sticker-gen-v2.html?${params.toString()}`, '_blank', 'noopener,noreferrer');
  };
  const openNewOrder = async () => { setOrderModalOpen(true); if (isSalesPerson) { setPackers([]); setPackerLoading(false); return; } await loadPackers(currentUser.warehouse || 'KG'); };
  const addRack = async () => {
    const label = newRack.trim().toUpperCase();
    if (!/^G-\d+[A-E]$/.test(label)) { setToast('Use a rack format like G-160A.'); return; }
    try { await api('/racks', { method: 'POST', body: JSON.stringify({ warehouse: rackWarehouse, rack: label }) }); setCustomRacks((old) => [...new Set([...old, label])]); setNewRack(''); addActivity('Added rack location', `${rackWarehouse} · ${label}`); setToast(`${label} added to ${rackWarehouse}`); }
    catch (failure) { setToast(failure.message); }
  };

  const offerUpiLink = (order, payload) => {
    if (payload.paymentMethod !== 'upi_link') return false;
    if (order.status === 'pending_approval') {
      setToast('Sale sent for approval. Create the UPI link from Credit Buyer after approval.');
    } else if (Number(order.balanceDue) > 0) {
      setUpiOrder(order);
    } else {
      setToast('No outstanding amount is available for a UPI link.');
    }
    return true;
  };
  const createOrder = async payload => {
    const result = await api('/orders', { method: 'POST', body: JSON.stringify(payload) });
    setOrders(old => [result.order, ...old]); window.dispatchEvent(new Event('stockroom:orders-changed')); setCartItems([]);
    if (result.order.status !== 'pending_approval') {
      try { const products = await api(`/products?page=${productPage}&limit=${PRODUCT_PAGE_SIZE}`); setProducts(products.items); setProductTotal(products.total); }
      catch { /* periodic refresh reconciles stock */ }
    }
    setOrderModalOpen(false);
    if (!offerUpiLink(result.order, payload)) setToast(result.message || (result.order.counterSale ? `Counter sale ${result.order.orderNumber} completed.` : result.order.assignedName ? `Order assigned to ${result.order.assignedName} for packing.` : `Order ${result.order.orderNumber} created.`));
  };
  const createQuickSale = async (payload) => {
    const result = await api('/orders', { method: 'POST', body: JSON.stringify(payload) });
    setOrders((old) => [result.order, ...old]); window.dispatchEvent(new Event('stockroom:orders-changed'));
    if (result.order.status !== 'pending_approval') {
      try { const productResult = await api(`/products?page=${productPage}&limit=${PRODUCT_PAGE_SIZE}`); setProducts(productResult.items); setProductTotal(productResult.total); } catch { /* the ten-second refresh will reconcile stock */ }
    }
    setQuickSellProduct(null);
    if (!offerUpiLink(result.order, payload)) {
      if (result.order.status !== 'pending_approval') setInvoiceOrder(result.order);
      setToast(result.message || (result.order.counterSale ? `Counter sale ${result.order.orderNumber} completed.` : `${result.order.items[0].sku} sold and assigned to ${result.order.assignedName}.`));
    }
  };
  const approveSalesRequest = async (order, message) => { setOrders((old) => old.map((entry) => entry.id === order.id ? order : entry)); if (order.status !== 'pending_approval' || order.stockDeductedAt) { try { const productResult = await api(`/products?page=${productPage}&limit=${PRODUCT_PAGE_SIZE}`); setProducts(productResult.items); setProductTotal(productResult.total); } catch { /* inventory refresh reconciles stock after review */ } } setToast(message || `${order.orderNumber} review saved.`); };
  const openPaymentLink = async (order) => {
    try {
      if (order.paymentLink?.url && ['created', 'partially_paid'].includes(order.paymentLink.status)) {
        setPaymentLinkData({ order, paymentLink: order.paymentLink });
        return;
      }
      const result = await api(`/orders/${encodeURIComponent(order.id)}/payment-link`, { method: 'POST' });
      setOrders((old) => old.map((item) => item.id === order.id ? result.order : item));
      setPaymentLinkData({ order: result.order, paymentLink: result.paymentLink });
      setToast(result.reused ? 'Existing Razorpay payment link opened.' : 'Razorpay payment link created.');
    } catch (failure) { setToast(failure.message); }
  };
  const createCustomPaymentLink = async (payload) => {
    setPaymentLinksSaving(true);
    try {
      const result = await api('/payment-links', { method: 'POST', body: JSON.stringify(payload) });
      setPaymentLinks((old) => [result.paymentLink, ...old]);
      setToast('Custom Razorpay payment link created.');
      return result.paymentLink;
    } catch (failure) { setToast(failure.message); throw failure; }
    finally { setPaymentLinksSaving(false); }
  };
  const refreshCustomPaymentLinks = async () => {
    setPaymentLinksLoading(true);
    try {
      const sync = await api('/payment-links/refresh', { method: 'POST' });
      const [links, status] = await Promise.all([api('/payment-links'), api('/payments/razorpay/status')]);
      setPaymentLinks(links.items); setRazorpayStatus(status.razorpay);
      setToast(sync.failed ? `${sync.message} ${sync.failed} could not be checked; verify Razorpay configuration.` : sync.message);
    } catch (failure) { setToast(failure.message); }
    finally { setPaymentLinksLoading(false); }
  };
  const saveSystemSettings = async (values) => {
    setSettingsSaving(true);
    try {
      const result = await api('/settings', { method: 'PATCH', body: JSON.stringify(values) });
      setSystemSettings(result.settings);
      setToast('System settings saved.');
    } catch (failure) { setToast(failure.message); throw failure; }
    finally { setSettingsSaving(false); }
  };
  const addTeamMember = async (user) => { try { const result = await api('/users', { method: 'POST', body: JSON.stringify(user) }); setUsers((old) => [...old, result.user]); setTeamDraft(null); setTeamError(''); setToast('Team member added.'); } catch (failure) { setTeamError(failure.message); } };
  const resetTeamPassword = async (user, password, adminPassword) => {
    await api(`/users/${encodeURIComponent(user.id)}/password`, { method: 'PATCH', body: JSON.stringify({ password, adminPassword }) });
    if (user.id === currentUser.id) await handleLogout(true);
    setToast(`Password reset for ${user.name}. Existing sessions were signed out.`);
  };
  const changeTeamRole = async (id, role) => { try { const result = await api(`/users/${encodeURIComponent(id)}/role`, { method: 'PATCH', body: JSON.stringify({ role }) }); setUsers((old) => old.map((user) => user.id === id ? result.user : user)); setToast(`Role updated for ${result.user.name}`); } catch (failure) { setToast(failure.message); } };
  const changeTeamWarehouse = async (id, warehouse) => { try { const result = await api(`/users/${encodeURIComponent(id)}/warehouse`, { method: 'PATCH', body: JSON.stringify({ warehouse }) }); setUsers((old) => old.map((user) => user.id === id ? result.user : user)); setToast(`Warehouse updated for ${result.user.name}`); } catch (failure) { setToast(failure.message); } };
  const approveUser = async (id) => { try { const result = await api(`/users/${encodeURIComponent(id)}/approval`, { method: 'PATCH', body: JSON.stringify({ approved: true }) }); setUsers((old) => old.map((user) => user.id === id ? result.user : user)); setToast(`Approved account for ${result.user.name}`); } catch (failure) { setToast(failure.message); } };
  const deleteTeamMember = async (user) => {
    if (!window.confirm(`Permanently delete ${user.name}'s account? They will no longer be able to sign in. Their historical activity records will be retained.`)) return;
    try { await api(`/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' }); setUsers((old) => old.filter((item) => item.id !== user.id)); setToast(`${user.name}'s account was deleted.`); }
    catch (failure) { setToast(failure.message); }
  };
  const acceptOrder = async (order) => { try { const result = await api(`/orders/${encodeURIComponent(order.id)}/accept`, { method: 'POST' }); setOrders((old) => old.map((item) => item.id === order.id ? result.order : item)); setInventoryRevision(n => n + 1); setToast(`${order.orderNumber} accepted for packing`); } catch (failure) { setToast(failure.message); } };
  const changeOrderStatus = async (order, status) => { try { const result = await api(`/orders/${encodeURIComponent(order.id)}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); setOrders((old) => old.map((item) => item.id === order.id ? result.order : item)); setInventoryRevision(n => n + 1); setToast(`${order.orderNumber} marked ${status.replaceAll('_', ' ')}`); } catch (failure) { setToast(failure.message); } };
  const loadReports = async () => { try { setSalesReport(await api('/reports/sales')); } catch (failure) { setToast(failure.message); } };
  const loadWooStatus = async () => {
    try {
      const status = await api('/integrations/woocommerce/status');
      if (!status.configured) { setWooStatus(status); return; }
      try { setWooStatus({ ...status, ...(await api('/integrations/woocommerce/test', { method: 'POST' })) }); }
      catch (failure) { setWooStatus({ ...status, connected: false, connectionError: failure.message }); }
    } catch (failure) { setToast(failure.message); }
  };
  useEffect(() => { if (['Overview', 'Reports'].includes(page) && currentUser) loadReports(); if (['WooCommerce', 'Website Products', 'Website Orders', 'Car Check'].includes(page) && canInquire(currentUser)) loadWooStatus(); }, [page, currentUser]);
  const runWooAction = async (action, payload) => { setBusy(true); try { const result = await api(`/integrations/woocommerce/${action}`, { method: 'POST', ...(payload ? { body: JSON.stringify(payload) } : {}) }); setToast(result.message); if (action.includes('pull')) { const [p, o] = await Promise.all([api('/products'), api('/orders')]); setProducts(p.items); setOrders(o.items); } return result; } catch (failure) { setToast(failure.message); return null; } finally { setBusy(false); } };
  const assignWebsiteOrder = async (orderId, warehouse, packerId) => {
    setBusy(true);
    try {
      const result = await api(`/orders/${encodeURIComponent(orderId)}/assign`, { method: 'POST', body: JSON.stringify({ warehouse, packerId }) });
      setOrders((old) => old.map((order) => order.id === orderId ? result.order : order));
      setToast(result.message);
      return result;
    } catch (failure) { setToast(failure.message); return null; }
    finally { setBusy(false); }
  };
  const importWebsiteOrders = async (status = 'processing') => {
    const result = await runWooAction('orders/pull', { status });
    if (result) navClick('Website Orders');
  };
  const handleImport = async (file, warehouse, updateMatchingOnly) => {
    setBusy(true); setDataError('');
    let completed = 0; let total = 0; let inserted = 0; let updated = 0; let skipped = 0; let failed = 0; let firstError = '';
    try {
      setImportProgress({ warehouse, stage: 'reading', completed: 0, total: 0, percent: null, message: 'Reading the selected CSV file…' });
      const text = await file.text();
      setImportProgress({ warehouse, stage: 'parsing', completed: 0, total: 0, percent: null, message: 'Checking columns and preparing product rows…' });
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const parsed = parseProductCsv(text); total = parsed.length;
      setImportProgress({ warehouse, stage: 'importing', completed: 0, total, percent: 0, message: `Prepared ${total.toLocaleString()} products. Starting import…`, batch: 0, batches: Math.ceil(total / 1000) });
      await new Promise((resolve) => requestAnimationFrame(resolve));
      for (let start = 0; start < total; start += 1000) {
        const batch = parsed.slice(start, start + 1000);
        setImportProgress({ warehouse, stage: 'importing', completed, total, percent: Math.floor((completed / total) * 100), message: `Saving batch ${Math.floor(start / 1000) + 1} of ${Math.ceil(total / 1000)}…`, batch: Math.floor(start / 1000) + 1, batches: Math.ceil(total / 1000) });
        await new Promise((resolve) => requestAnimationFrame(resolve));
        let result;
        try { result = await api('/products/import', { method: 'POST', body: JSON.stringify({ warehouse, mode: updateMatchingOnly ? 'update-matching' : 'add-and-update', products: batch }) }); }
        catch (failure) { throw new Error(`Import stopped after ${completed.toLocaleString()} of ${total.toLocaleString()} products. ${failure.message}`); }
        completed += batch.length; inserted += result.inserted; updated += result.updated; skipped += result.skipped || 0; failed += result.failed;
        if (!firstError && result.errors?.length) firstError = `${result.errors[0].sku || `row ${result.errors[0].row}`}: ${result.errors[0].error}`;
        setImportProgress({ warehouse, stage: 'importing', completed, total, percent: Math.floor((completed / total) * 100), message: `Processed ${completed.toLocaleString()} of ${total.toLocaleString()} products`, batch: Math.floor((start + batch.length - 1) / 1000) + 1, batches: Math.ceil(total / 1000) });
      }
      setImportProgress({ warehouse, stage: 'finalizing', completed, total, percent: 99, message: 'Import saved. Refreshing inventory totals…', batch: Math.ceil(total / 1000), batches: Math.ceil(total / 1000) });
      const [productResult, summaryResult] = await Promise.all([api(`/products?page=${productPage}&limit=${PRODUCT_PAGE_SIZE}`), api('/products/summary')]);
      setProducts(productResult.items); setProductTotal(productResult.total); setProductSummary(summaryResult);
      setDataError(`${warehouse} import complete: ${inserted.toLocaleString()} added, ${updated.toLocaleString()} products updated by ID, ${skipped.toLocaleString()} rows without a matching ID skipped, ${failed.toLocaleString()} failed. Other warehouse stock and user accounts were not changed.${firstError ? ` First issue: ${firstError}` : ''}`);
      setImportProgress({ warehouse, stage: 'complete', completed: total, total, percent: 100, message: `Import complete · ${total.toLocaleString()} products processed`, batch: Math.ceil(total / 1000), batches: Math.ceil(total / 1000) });
    }
    catch (failure) {
      setDataError(failure.message);
      setImportProgress((current) => ({ warehouse, stage: 'error', completed, total, percent: total ? Math.floor((completed / total) * 100) : null, message: failure.message, batch: current?.batch || 0, batches: current?.batches || (total ? Math.ceil(total / 1000) : 0) }));
    }
    finally { setBusy(false); }
  };
  const exportProducts = (warehouse, filterBy = '', filterValue = '') => { const params = new URLSearchParams({ warehouse }); if (filterBy) { params.set('filterBy', filterBy); params.set('filterValue', filterValue.trim()); } const anchor = document.createElement('a'); anchor.href = `/api/products/export?${params.toString()}`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setToast(`${warehouse} ${filterBy ? `${filterBy} filtered` : 'full warehouse'} export started`); };

  if (authLoading) return <div className="auth-loading"><span className="live-dot" /> Checking your secure session…</div>;
  if (!currentUser) return <>{<div className="login-theme-toggle">{themeToggle}</div>}<Login onLogin={handleLogin} onRegister={handleRegister} onPasskeyLogin={handlePasskeyLogin} sessionNotice={sessionNotice} /></>;

  const totalUnits = productSummary?.totalUnits ?? products.reduce((sum, p) => sum + stockTotal(p), 0);
  const lowStock = productSummary?.lowStock ?? products.filter((p) => availableFor(p) <= Number(p.reorderPoint || 5)).length;
  const recentOrderCount = orderCounts.orders;
  const recentWebsiteOrderCount = orderCounts.website;
  const pageTitle = page;

  return <InvoiceProfileContext.Provider value={systemSettings.invoiceProfile}><div className={`app-shell${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
    <aside id="main-sidebar" className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
      <div className="brand-lockup"><span className="brand-icon"><Box size={22} /></span><strong>Saraswati Inventory</strong></div>
      <nav className="side-nav" aria-label="Main navigation">{NAV.filter(({ id, parent }) => isManagerPagePermitted(id, currentUser, systemSettings.managerPermissions) && (id !== 'Internal transfer' || ['Admin', 'Store Manager'].includes(currentUser.role)) && (!parent || wooExpanded) && (currentUser.role === 'Packer' ? ['Orders', 'Packing', 'Inventory assistant'].includes(id) : !['OE mapping', 'Locations'].includes(id) && (id !== 'Local Fitment' || canInquire(currentUser)) && (!['Transactions', 'Accounts'].includes(id) || ['Admin', 'Store Manager'].includes(currentUser.role)) && (id !== 'Team' || currentUser.role === 'Admin') && (id !== 'Activity' || currentUser.role === 'Admin') && (!['System settings', 'Deletion center'].includes(id) || currentUser.role === 'Admin'))).map(({ id, icon: Icon, section, parent }, index, items) => <Fragment key={id}>{section && (index === 0 || items[index - 1].section !== section) && <span className="nav-section-label">{section}</span>}{id === 'WooCommerce' ? <div className="nav-parent-row"><button className={`nav-item ${parent ? 'nav-sub-item' : ''} ${page === id ? 'nav-active' : ''}`} onClick={() => navClick(id)}><Icon size={parent ? 16 : 19} strokeWidth={1.8} /><span>{id}</span>{id === 'Inventory' && <span className="nav-count">{productTotal.toLocaleString('en-IN')}</span>}{id === 'Orders' && <span className="nav-count">{recentOrderCount}</span>}{id === 'Website Orders' && <span className="nav-count">{recentWebsiteOrderCount}</span>}</button><button type="button" className="nav-expand-toggle" aria-label={wooExpanded ? 'Hide WooCommerce submenus' : 'Show WooCommerce submenus'} aria-expanded={wooExpanded} onClick={toggleWoo}><ChevronDown size={16} /></button></div> : <button className={`nav-item ${parent ? 'nav-sub-item' : ''} ${page === id ? 'nav-active' : ''}`} onClick={() => navClick(id)}><Icon size={parent ? 16 : 19} strokeWidth={1.8} /><span>{id}</span>{id === 'Inventory' && <span className="nav-count">{productTotal.toLocaleString('en-IN')}</span>}{id === 'Orders' && <span className="nav-count">{recentOrderCount}</span>}{id === 'Website Orders' && <span className="nav-count">{recentWebsiteOrderCount}</span>}</button>}</Fragment>)}</nav>
      <div className="sidebar-bottom"><div className="warehouse-status"><span className="live-dot" /><div><strong>Inventory service</strong><small>Connected</small></div><span className="sync-pulse" /></div><button className="user-menu" onClick={handleLogout}><span className="avatar">{currentUser.name.split(' ').map((n) => n[0]).join('').slice(0, 2)}</span><span className="user-info"><strong>{currentUser.name}</strong><small>{currentUser.role}</small></span><LogOut size={16} /></button></div>
    </aside>
    {menuOpen && <button className="mobile-scrim" onClick={() => setMenuOpen(false)} aria-label="Close navigation" />}
    <main className="main-content">
      <header className="topbar"><button className="sidebar-toggle" type="button" onClick={toggleSidebar} aria-label={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'} aria-expanded={!sidebarCollapsed} aria-controls="main-sidebar" title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}>{sidebarCollapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}</button><button className="mobile-menu icon-button" onClick={() => setMenuOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>{currentUser.role !== 'Packer' && <label className="global-search"><Search size={19} /><input ref={searchInputRef} value={query} onChange={(event) => updateGlobalSearch(event.target.value)} placeholder={searchScope === 'website' ? 'Search website products by name or SKU' : 'Search SKU, OE, part number, product name or brand'} aria-label={searchScope === 'website' ? 'Search website products' : 'Search inventory'} /><select className="global-search-scope" aria-label="Search in" value={searchScope} onChange={(event) => selectSearchScope(event.target.value)}><option value="inventory">Inventory</option><option value="website">Website products</option></select><kbd>/</kbd></label>}<div className="topbar-right">{themeToggle}{canSell && <button type="button" className="assistant-topbar-cart topbar-cart" onClick={() => setCartOpen(true)} aria-label="Open cart" title="Open cart"><ShoppingCart size={17} />{cartItems.length > 0 && <b>{cartItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)}</b>}</button>}<span className="topbar-date">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><button className="topbar-security-button" type="button" onClick={() => setPasskeyManagerOpen(true)}><KeyRound size={15} /><span>Passkeys</span></button><button className="topbar-avatar" type="button" onClick={() => setPasskeyManagerOpen(true)} aria-label="Manage passkeys" title="Passkeys & account security">{currentUser.name.slice(0, 1)}</button></div></header>
      <div className={page === "Inventory" ? "page-wrap inventory-page" : page === "Inventory assistant" ? "page-wrap assistant-page-wrap" : "page-wrap"} key={page}>
        {page === 'Inventory' && <>
          <section className="page-heading"><div><h1>Inventory</h1></div>{canEdit && <button className="button button-primary" onClick={addNewProduct}><Plus size={17} /> Add product</button>}</section>
          <section className="vehicle-search" aria-label="Search by vehicle"><div className="vehicle-search-inner">
          <div className="vehicle-search-heading"><span className="vehicle-search-icon"><CarFront size={16} /></span><span>Search by vehicle</span>{hasVehicleSearch && <span className="vehicle-active-badge">Active</span>}</div>
          <div id="inventory-vehicle-fields">
          <form className="vehicle-search-panel" onSubmit={event => { event.preventDefault(); setProductPage(1); setVehicleFilters(Object.fromEntries(Object.entries(vehicleDraft).map(([key, value]) => [key, value.trim()]))); }}>
            <div className="vehicle-search-grid">{[['make', 'Make', 'Mercedes-Benz'], ['model', 'Model', 'W124'], ['year', 'Year', '1988'], ['engine', 'Engine', '2298 cc or 136 HP'], ['chassis', 'Chassis code', '124.043']].map(([field, label, placeholder]) => <label key={field}>{label}<input value={vehicleDraft[field] || ''} onChange={event => setVehicleDraft(old => ({ ...old, [field]: event.target.value }))} placeholder={placeholder} maxLength={100} /></label>)}</div>
            <div className="vehicle-search-actions"><button type="button" className="text-button" onClick={() => { setVehicleDraft({}); setVehicleFilters({}); setProductPage(1); }}>Clear</button><button className="button button-primary" type="submit" title="Search vehicle parts"><Search size={15} /> Search</button></div>
          </form></div></div></section>
          <section className="inventory-filters" aria-label="Inventory filters">
            <div className="inventory-filter-controls"><label className="inventory-filter-select"><MapPin size={16} /><select aria-label="Filter by warehouse" value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)}><option value="all">All warehouses</option>{warehouses.map((w) => <option key={w.code} value={w.code}>{w.code} · {w.name}</option>)}</select><ChevronDown size={15} /></label><label className="inventory-filter-select"><select aria-label="Filter by category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}><option value="all">All categories</option>{categoryFilterOptions}</select><ChevronDown size={15} /></label><label className="inventory-filter-select"><select aria-label="Filter by car type" value={carTypeFilter} onChange={(e) => setCarTypeFilter(e.target.value)}><option value="all">All car types</option><option value="Diesel">Diesel</option><option value="Petrol">Petrol</option><option value="EV">EV</option></select><ChevronDown size={15} /></label>{query.trim().length === 1 && <span className="inventory-filter-count">{filteredProducts.length} products on this page</span>}</div>
            <div className="inventory-filter-tabs" role="group" aria-label="Filter by stock status">{[['all', 'All'], ['in', 'In stock'], ['low', 'Low stock'], ['out', 'Out of stock']].map(([value, label]) => <button key={value} type="button" aria-pressed={stockFilter === value} className={stockFilter === value ? 'active' : ''} onClick={() => setStockFilter(value)}>{label}</button>)}</div>
            {(warehouseFilter !== 'all' || categoryFilter !== 'all' || carTypeFilter !== 'all' || stockFilter !== 'all' || hasVehicleSearch) && <button type="button" className="inventory-reset" onClick={() => { setWarehouseFilter('all'); setCategoryFilter('all'); setCarTypeFilter('all'); setStockFilter('all'); setVehicleDraft({}); setVehicleFilters({}); setProductPage(1); }}>Reset filters</button>}
          </section>
          {searchPending && <p className="search-feedback" role="status">Loading products…</p>}
          {!searchPending && query.trim().length === 1 && <p className="search-feedback" role="status">Enter at least 2 characters to search the full catalog.</p>}
          {!searchPending && searchError && <p className="search-feedback search-fallback" role="status">{searchError}</p>}
          {!searchPending && searchResponse && inventorySearching && <p className="inventory-sr-status" role="status">{Number(searchResponse.total || 0).toLocaleString('en-IN')} {searchResponse.total === 1 ? 'product' : 'products'} found</p>}
          {productsError && !inventorySearching && <p role="alert" className="form-error">Could not load inventory: {productsError} <button className="text-button" onClick={() => setInventoryRevision((value) => value + 1)}>Retry</button></p>}
          <InventoryTable products={productsLoading && !inventorySearching ? [] : filteredProducts} allProducts={searchProducts} warehouseFilter={warehouseFilter} canEdit={canEdit} canViewFitment={canInquire(currentUser)} onLocalFitment={setLocalFitmentProduct} canSell={canSell} allowZeroStockSales={systemSettings.allowZeroStockSales || isSalesPerson} page={productPage} pageSize={PRODUCT_PAGE_SIZE} total={inventorySearching ? (searchError ? filteredProducts.length : (searchResponse?.total || 0)) : productTotal} loading={searchPending || (!inventorySearching && productsLoading)} localSearch={Boolean(searchError)} searching={inventorySearching} onPageChange={setProductPage} onEdit={openEdit} onAlternatives={showAlternatives} onSell={openQuickSell} onAddToCart={addToCart} onDelete={canDeleteProducts ? deleteProduct : undefined} onPrintLabel={openStickerGenerator} />
        </>}
        {page === 'Overview' && <Overview inventoryRevision={inventoryRevision} products={products} totalSkus={productTotal} productSummary={productSummary} activity={activity} orders={overviewOrders?.queue || []} orderStats={overviewOrders} report={salesReport} totalUnits={totalUnits} lowStock={lowStock} canEdit={canEdit} canSell={canSell} allowZeroStockSales={systemSettings.allowZeroStockSales || isSalesPerson} onInventory={() => navClick('Inventory')} onImport={() => navClick('Import / export')} onAddProduct={addNewProduct} onSell={openQuickSell} onPacking={() => navClick('Packing')} onActivity={() => navClick('Activity')} onSalesHistory={() => navClick('Sales history')} onOpenProduct={(product) => { setQuery(product.sku); setPage('Inventory'); }} />}
        {page === 'OE mapping' && <OEMapping onAlternatives={showAlternatives} onSearch={(oe) => { setQuery(oe); setPage('Inventory'); }} />}
        {page === 'Local Fitment' && canInquire(currentUser) && <><section className="page-heading"><div><h1>Local Fitment</h1><p>Search your imported vehicle applications by product SKU.</p></div></section><LocalFitmentContent api={api} canImport={currentUser.role === 'Admin'} canEdit={currentUser.role === 'Admin'} /></>}
        {page === 'VIN Decoder' && canInquire(currentUser) && <VinDecoderPage categories={productCategories} />}
        {page === 'Locations' && <Locations products={products} racks={racks} rackWarehouse={rackWarehouse} setRackWarehouse={setRackWarehouse} newRack={newRack} setNewRack={setNewRack} canAddRack={canEdit} onAddRack={addRack} />}
        {page === 'Sticker labels' && <><section className="page-heading"><div><h1>Sticker labels</h1><p>Create custom product labels and print them on your thermal printer.</p></div></section><iframe className="sticker-generator-frame" title="Sticker label generator" src="/sticker-gen-v2.html" /></>}
        {page === 'Team' && currentUser.role === 'Admin' && <Team users={users} currentUserId={currentUser.id} canManage={canManageTeam} onRoleChange={changeTeamRole} onWarehouseChange={changeTeamWarehouse} onApprove={approveUser} onDelete={deleteTeamMember} onResetPassword={resetTeamPassword} onInvite={() => { setTeamError(''); setTeamDraft({ name: '', phone: '', email: '', role: 'Packer', warehouse: 'KG' }); }} />}
        {page === 'Activity' && currentUser.role === 'Admin' && <ActivityPage events={auditActivity.events} sessions={auditActivity.sessions} users={users} retentionDays={auditActivity.retentionDays} loading={auditLoading || usersLoading} />}
        {page === 'Deletion center' && currentUser.role === 'Admin' && <DeletionCenter />}
        {page === 'System settings' && currentUser.role === 'Admin' && <SystemSettingsPage settings={systemSettings} saving={settingsSaving} onSave={saveSystemSettings} />}
        {page === 'Orders' && <OrdersPage orders={orders} canCreate={canSell} canPaymentLink={canInquire(currentUser)} onCreate={openNewOrder} onAccept={acceptOrder} onStatus={changeOrderStatus} onInvoice={setInvoiceOrder} onPaymentLink={openPaymentLink} onPhotos={setPhotoOrder} onApproved={approveSalesRequest} user={currentUser} />}
        {page === 'Packing' && <><PackerAlerts user={currentUser} /><OrdersPage orders={orders.filter((order) => ['ready_to_pack', 'accepted', 'packing'].includes(order.status))} canCreate={false} packingOnly user={currentUser} onAccept={acceptOrder} onStatus={changeOrderStatus} onInvoice={setInvoiceOrder} onPhotos={setPhotoOrder} /></>}
        {page === 'Inventory assistant' && <InventoryAssistant api={api} user={currentUser} />}
        {page === 'Sales history' && <SalesHistoryPage orders={orders} onInvoice={setInvoiceOrder} />}
        {page === 'Credit Buyer' && canInquire(currentUser) && <CreditBuyersPage api={api} user={currentUser} />}
        {page === 'Purchase' && canInquire(currentUser) && <PurchasesPage user={currentUser} api={api} />}
        {page === 'Internal transfer' && ['Admin', 'Store Manager'].includes(currentUser.role) && <InternalTransfersPage user={currentUser} api={api} onStockChanged={() => setInventoryRevision(n => n + 1)} />}
        {page === 'Invoices' && canInquire(currentUser) && <InvoicesPage user={currentUser} managerPermissions={systemSettings.managerPermissions} />}
        {page === 'Accounts' && ['Admin', 'Store Manager'].includes(currentUser.role) && <AccountsPage user={currentUser} />}
        {page === 'Transactions' && ['Admin', 'Store Manager'].includes(currentUser.role) && <TransactionsPage user={currentUser} />}
        {page === 'Payment Links' && canInquire(currentUser) && <PaymentLinksPage user={currentUser} links={paymentLinks} loading={paymentLinksLoading} saving={paymentLinksSaving} razorpay={razorpayStatus} onCreate={createCustomPaymentLink} onRefresh={refreshCustomPaymentLinks} />}
        {page === 'Website Orders' && canInquire(currentUser) && <WebsiteOrdersPage orders={orders.filter((order) => order.source === 'woocommerce')} busy={busy} connected={wooStatus?.connected} onImport={importWebsiteOrders} onAssign={assignWebsiteOrder} onWhatsApp={(order, kind) => setWhatsAppDraft({ order, kind })} />}
        {page === 'Car Check' && canInquire(currentUser) && <CarCheckPage connected={wooStatus?.connected} />}
        {page === 'Reports' && <ReportsPage report={salesReport} onRefresh={loadReports} />}
        {page === 'Import / export' && <ImportExportPage canImport={canEdit} canExport={canInquire(currentUser)} busy={busy} error={dataError} progress={importProgress} onImport={handleImport} onExport={exportProducts} />}
        {page === 'WooCommerce' && canInquire(currentUser) && <WooCommercePage status={wooStatus} busy={busy} canImportCatalog={currentUser.role === 'Admin'} onRefresh={loadWooStatus} onAction={runWooAction} onImportOrders={importWebsiteOrders} />}
        {page === 'Website Products' && canInquire(currentUser) && <WooCommercePage status={wooStatus} busy={busy} catalogOnly searchQuery={query} onRefresh={loadWooStatus} onAction={runWooAction} onImportOrders={importWebsiteOrders} />}
      </div>
    </main>
    {productLookupOpen && <ProductLookupModal onClose={() => setProductLookupOpen(false)}
      onEdit={product => { setProductLookupOpen(false); openEdit(product); }}
      onNew={() => { setProductLookupOpen(false); setEditingProduct(null); setModalProduct({}); }} />}
    {modalProduct && <ProductForm key={editingProduct?.id || 'new-product'} product={editingProduct || null} racks={racks} user={currentUser} onClose={() => setModalProduct(null)} onSave={saveProduct} />}
    {localFitmentProduct && <Modal title="Local Fitment" onClose={() => setLocalFitmentProduct(null)} wide><LocalFitmentContent api={api} initialSku={localFitmentProduct.sku || ''} canEdit={currentUser?.role === 'Admin'} /></Modal>}
    {altProduct && <AlternativesModal product={altProduct.product} products={altProduct.products} loading={altProduct.loading} error={altProduct.error} onClose={() => setAltProduct(null)} onSell={openQuickSell} onAddToCart={addToCart} canSell={canSell} allowZeroStockSales={systemSettings.allowZeroStockSales || isSalesPerson} onEdit={canEdit ? openEdit : undefined} onDelete={canDeleteProducts ? deleteProduct : undefined} onPrintLabel={openStickerGenerator} onLocalFitment={setLocalFitmentProduct} canViewFitment={canInquire(currentUser)} />}
    {whatsAppDraft && <WhatsAppMessageModal order={whatsAppDraft.order} kind={whatsAppDraft.kind} onClose={() => setWhatsAppDraft(null)} />}
    {orderModalOpen && <CreateOrderModal products={products} cartItems={cartItems} packers={packers} loading={packerLoading} initialWarehouse={currentUser.warehouse || 'KG'} user={currentUser} salesRequest={isSalesPerson} allowZeroStockSales={systemSettings.allowZeroStockSales} onWarehouseChange={loadPackers} onClose={() => setOrderModalOpen(false)} onSave={createOrder} />}
    {quickSellProduct && <QuickSaleModal key={quickSellProduct.id} product={quickSellProduct} packers={packers} loading={packerLoading} allowZeroStockSales={systemSettings.allowZeroStockSales || isSalesPerson} salesRequest={isSalesPerson} user={currentUser} onWarehouseChange={loadPackers} onClose={() => setQuickSellProduct(null)} onSave={createQuickSale} />}
    {invoiceOrder && <InvoiceModal order={invoiceOrder} onClose={() => setInvoiceOrder(null)} />}
    {upiOrder && <UpiRequestModal api={api} buyer={upiOrder} user={currentUser} onClose={() => setUpiOrder(null)} onChanged={() => window.dispatchEvent(new Event('stockroom:orders-changed'))} />}
    {paymentLinkData && <PaymentLinkModal data={paymentLinkData} onClose={() => setPaymentLinkData(null)} />}
    {photoOrder && <PackingPhotosModal order={photoOrder} user={currentUser} onClose={() => setPhotoOrder(null)} />}
    {cartOpen && <ShoppingCartModal items={cartItems} warehouse={currentUser.role === 'Store Manager' ? currentUser.warehouse : 'all'} onClose={() => setCartOpen(false)} onQuantity={updateCartQuantity} onRemove={removeCartItem} onCheckout={openCartCheckout} />}
    {teamDraft && <Modal title="Add team member" onClose={() => { setTeamDraft(null); setTeamError(''); }}><TeamForm user={teamDraft} error={teamError} onCancel={() => { setTeamDraft(null); setTeamError(''); }} onSave={addTeamMember} /></Modal>}
    {passkeyManagerOpen && <PasskeyManagerModal onClose={() => setPasskeyManagerOpen(false)} />}
    {deleteTarget && <AdminDeleteDialog type="products" id={deleteTarget.id} onClose={() => setDeleteTarget(null)} onDeleted={productDeleted} />}
    {toast && <div className="toast"><Check size={16} />{toast}</div>}
  </div></InvoiceProfileContext.Provider>;
}

export default App;
