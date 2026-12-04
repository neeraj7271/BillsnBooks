/**
 * Roles a firm can give its own members. SUPER_ADMIN is platform staff (it can
 * act on every tenant) and is granted only with scripts/grant-platform-admin.ts.
 */
export const ASSIGNABLE_ROLES = ['STAFF_ACCOUNTANT', 'MANAGER', 'FIRM_ADMIN', 'FIRM_PARTNER'];
