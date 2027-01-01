export const MANAGER_PERMISSIONS = [
  { key: 'accounts', label: 'Accounts', description: 'Party accounts, ledgers, postings and returns.' },
  { key: 'creditBuyers', label: 'Credit Buyer', description: 'Credit buyer records, payments and due dates.' },
  { key: 'deleteProducts', label: 'Delete products', description: 'Delete catalog products after reviewing the deletion.' },
  { key: 'internalTransfers', label: 'Internal transfers', description: 'Send and receive stock between warehouses.' },
  { key: 'createSales', label: 'Create sales', description: 'Create new sales orders and counter sales.' },
  { key: 'manageProducts', label: 'Manage products', description: 'Create, edit and import catalog products.' },
  { key: 'purchases', label: 'Purchases', description: 'Access the purchase workspace and manage purchases.' },
  { key: 'transactions', label: 'Transactions', description: 'Access transaction reports and notes.' },
];

export const defaultManagerPermissions = () => Object.fromEntries(MANAGER_PERMISSIONS.map(({ key }) => [key, true]));
export const normalizeManagerPermissions = value => Object.fromEntries(
  MANAGER_PERMISSIONS.map(({ key }) => [key, value?.[key] !== false])
);
export const validManagerPermissions = value => Boolean(value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => MANAGER_PERMISSIONS.some(item => item.key === key))
  && MANAGER_PERMISSIONS.every(({ key }) => typeof value[key] === 'boolean'));
export const hasManagerPermission = (user, key, permissions = user?.managerPermissions) =>
  user?.role !== 'Store Manager' || normalizeManagerPermissions(permissions)[key] === true;
