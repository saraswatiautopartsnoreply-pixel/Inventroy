export const roleRank = { Packer: 1, 'Store Manager': 2, Admin: 3 };
export const canManage = (user) => roleRank[user?.role] >= roleRank['Store Manager'];
export const canManageWarehouse = (user, warehouse) => isAdmin(user) || (user?.role === 'Store Manager' && user.warehouse === warehouse);
export const canInquire = (user) => canManage(user) || user?.role === 'Sales Person';
export const canDeleteType = (user, type) => user?.role === 'Admin' || (user?.role === 'Store Manager' && type === 'products');
export const isAdmin = (user) => user?.role === 'Admin';
export const cleanUser = (user) => ({ id: String(user._id || user.id), name: user.name, phone: user.phone || '', email: user.email, role: user.role, warehouse: user.warehouse || '', approved: user.approved !== false, active: user.active !== false });
