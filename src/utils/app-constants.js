import { Box, Clock3, LayoutDashboard, Link2, Settings2, Users, Warehouse, ScanLine, ClipboardList, PackageCheck, PackagePlus, ShoppingCart, BarChart3, FileSpreadsheet, PlugZap, Printer, CarFront, MessageCircle, ArrowLeftRight, Files, BookOpen, Trash2 } from 'lucide-react';
import { DEFAULT_GST_RATE } from '../../shared/gst.js';

export const NAV = [
  { id: 'Overview', icon: LayoutDashboard }, { id: 'Inventory assistant', icon: MessageCircle }, { id: 'Inventory', icon: Box, section: 'Stock' },
  { id: 'OE mapping', icon: Link2, section: 'Stock' }, { id: 'Local Fitment', icon: CarFront, section: 'Stock' }, { id: 'VIN Decoder', icon: ScanLine, section: 'Stock' }, { id: 'Locations', icon: Warehouse, section: 'Stock' },
  { id: 'Import / export', icon: FileSpreadsheet, section: 'Stock' }, { id: 'Sticker labels', icon: Printer, section: 'Stock' },
  { id: 'Purchase', icon: PackagePlus, section: 'Stock' },
  { id: 'Internal transfer', icon: ArrowLeftRight, section: 'Stock' },
  { id: 'Accounts', icon: BookOpen, section: 'Finance' },
  { id: 'Invoices', icon: Files, section: 'Finance' },
  { id: 'Orders', icon: ClipboardList, section: 'Sales' }, { id: 'Packing', icon: PackageCheck, section: 'Sales' },
  { id: 'Sales history', icon: ShoppingCart, section: 'Sales' }, { id: 'Credit Buyer', icon: Users, section: 'Sales' }, { id: 'Payment Links', icon: Link2, section: 'Sales' }, { id: 'Transactions', icon: ArrowLeftRight, section: 'Sales' }, { id: 'WooCommerce', icon: PlugZap, section: 'Sales' }, { id: 'Website Products', icon: Box, section: 'Sales', parent: 'WooCommerce' }, { id: 'Website Orders', icon: ClipboardList, section: 'Sales', parent: 'WooCommerce' }, { id: 'Car Check', icon: CarFront, section: 'Sales', parent: 'WooCommerce' },
  { id: 'Reports', icon: BarChart3, section: 'Admin' }, { id: 'Team', icon: Users, section: 'Admin' }, { id: 'Activity', icon: Clock3, section: 'Admin' }, { id: 'Deletion center', icon: Trash2, section: 'Admin' }, { id: 'System settings', icon: Settings2, section: 'Admin' },
];

export const pageSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const pageFromHash = () => NAV.find(({ id }) => pageSlug(id) === window.location.hash.slice(1))?.id || 'Overview';

export const managerPagePermission = { Accounts: 'accounts', 'Credit Buyer': 'creditBuyers', 'Internal transfer': 'internalTransfers', Purchase: 'purchases', Transactions: 'transactions' };
export const isManagerPagePermitted = (page, user, permissions) => user?.role !== 'Store Manager' || !managerPagePermission[page] || permissions?.[managerPagePermission[page]] !== false;

export const allowedPageFor = (page, user, permissions) => !isManagerPagePermitted(page, user, permissions) ? 'Overview' : user?.role === 'Packer'
  ? ['Orders', 'Packing', 'Inventory assistant'].includes(page) ? page : 'Packing'
  : (['Transactions', 'Accounts', 'Internal transfer'].includes(page) && !['Admin', 'Store Manager'].includes(user?.role)) || (['Credit Buyer', 'Purchase', 'Invoices'].includes(page) && !canInquire(user)) || (user?.role !== 'Admin' && ['Team', 'Activity', 'System settings', 'Deletion center'].includes(page)) ? 'Overview' : page;

export const ROLE_PERMISSIONS = {
  Admin: { edit: true, sell: true, team: true }, 'Store Manager': { edit: true, sell: true, team: false }, 'Sales Person': { edit: false, sell: true, team: false }, Packer: { edit: false, sell: false, team: false },
};

export const canInquire = (user) => ['Admin', 'Store Manager', 'Sales Person'].includes(user?.role);

export const PRODUCT_PAGE_SIZE = 25;

export const SALES_DATE_FILTERS = [
  { id: '24h', label: 'Daily cycle · 11:59 pm reset' },
  { id: '1d', label: 'Last 24 hours' },
  { id: '7d', label: 'Last week · 7 days' },
  { id: '30d', label: 'Last month · 30 days' },
  { id: '90d', label: 'Last 3 months · 90 days' },
  { id: '180d', label: 'Last 6 months · 180 days' },
  { id: 'custom', label: 'Custom dates' },
];

export const todayInIndia = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

export const ORDER_DATE_FILTERS = [{ id: '24h', label: 'Last 24 hours', ms: 24 * 60 * 60 * 1000 }, { id: '30d', label: 'Last 30 days', ms: 30 * 24 * 60 * 60 * 1000 }, { id: '90d', label: 'Last 90 days', ms: 90 * 24 * 60 * 60 * 1000 }];

export const isOrderWithin = (order, range = '24h') => { const filter = ORDER_DATE_FILTERS.find((item) => item.id === range) || ORDER_DATE_FILTERS[0]; const createdAt = new Date(order.createdAt).getTime(); return Number.isFinite(createdAt) && createdAt >= Date.now() - filter.ms; };

export const normalizeSearchValue = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export const productDisplayName = (product) => String(product?.name || '').trim() || (product?.brand && product?.sku ? `${product.brand} ${product.sku}` : product?.sku || product?.brand || 'Unnamed product');

export const displayProductNumber = (product) => Number(product?.productNumber) > 0 ? Number(product.productNumber).toLocaleString('en-IN') : product?.id || '';

export const fmt = (value) => `₹${Number(value || 0).toLocaleString('en-IN')}`;

export const GST_RATE = DEFAULT_GST_RATE;

export const roundMoney = (amount) => Math.round((Number(amount || 0) + Number.EPSILON) * 100) / 100;

export const gstTotal = (amount, includesGst, rate = GST_RATE) => includesGst ? Number(amount || 0) : Number(amount || 0) * (1 + rate / 100);

export const totalForWarehouse = (product, code) => product.locations.filter((loc) => loc.warehouse === code).reduce((sum, loc) => sum + Number(loc.qty || 0), 0);

export const availableFor = (product, code = 'all') => Math.max(0, product.locations.filter((loc) => code === 'all' || loc.warehouse === code).reduce((sum, loc) => sum + Number(loc.qty || 0) - Number(loc.reserved || 0), 0));
