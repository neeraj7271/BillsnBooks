export type InvoiceTemplateId = 'TALLY_CLASSIC' | 'MODERN_BRAND' | 'MINIMAL_COMPACT';

export interface InvoiceTemplateOption {
  id: InvoiceTemplateId;
  name: string;
  tagline: string;
  description: string;
  badge?: string;
}

export const INVOICE_TEMPLATES: InvoiceTemplateOption[] = [
  {
    id: 'TALLY_CLASSIC',
    name: 'Tally Classic GST',
    tagline: 'Standard Indian Boxed Layout (Rule 46)',
    description: 'Traditional TallyPrime / ERP-9 layout with boxed consignee grid, HSN analysis, and statutory declaration.',
    badge: 'Statutory Standard',
  },
  {
    id: 'MODERN_BRAND',
    name: 'Modern Corporate',
    tagline: 'Contemporary Brand Identity',
    description: 'Sleek executive layout with clean card sections, subtle accents, and streamlined financial summary.',
    badge: 'Popular',
  },
  {
    id: 'MINIMAL_COMPACT',
    name: 'Minimalist Compact',
    tagline: 'High-Density 1-Page Layout',
    description: 'Space-optimized hairline layout designed for compact paper-saving single-sheet printing.',
  },
];

export interface InvoiceTemplateProps {
  invoice: any;
  company?: any;
  settings?: Record<string, any>;
}


/**
 * Branding images are stored as API paths ("/v1/companies/.../branding/asset?key=...").
 * Those must be loaded from the API, not the web app's own address.
 */
export function brandingAssetUrl(url: unknown): string | null {
  const u = typeof url === 'string' ? url.trim() : '';
  if (!u) return null;
  if (u.startsWith('/v1/')) {
    return `${(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '')}${u}`;
  }
  return u;
}
