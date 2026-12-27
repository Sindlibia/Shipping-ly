'use strict';

const ADMIN_ROLES = new Set(['admin', 'administrator', 'manager', 'superadmin', 'مدير', 'مدير النظام']);

function isAdminRecord(value) {
  if (value === true) return true;
  if (typeof value === 'string') return ADMIN_ROLES.has(value.trim().toLowerCase());
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const role = typeof value.role === 'string' ? value.role.trim().toLowerCase() : '';
  return ADMIN_ROLES.has(role)
    || value.isAdmin === true
    || value.admin === true
    || value.permissions?.admin === true;
}

module.exports = { ADMIN_ROLES, isAdminRecord };
