'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CheckCircle2, CreditCard, FileText, Printer, ShieldCheck } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  FormPage,
  Input,
  Label,
  LoadingState,
  Select,
  toast,
} from '@platform/ui';
import {
  apiClient,
  type BillingCatalog,
  type BillingInvoice,
  type BillingPlan,
  type SubscriptionView,
} from '@/lib/api-client';

type Cycle = 'MONTHLY' | 'YEARLY';

const CASHFREE_SDK = 'https://sdk.cashfree.com/js/v3/cashfree.js';

function inr(paise: number, decimals = false): string {
  return (paise / 100).toLocaleString('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  });
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

function daysUntil(iso: string): number {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

let sdkPromise: Promise<any> | null = null;
function loadCashfree(): Promise<any> {
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve, reject) => {
      if ((window as any).Cashfree) return resolve((window as any).Cashfree);
      const s = document.createElement('script');
      s.src = CASHFREE_SDK;
      s.async = true;
      s.onload = () => ((window as any).Cashfree ? resolve((window as any).Cashfree) : reject(new Error('Cashfree SDK did not load')));
      s.onerror = () => {
        sdkPromise = null;
        reject(new Error('Could not load the Cashfree payment page. Check your connection and try again.'));
      };
      document.head.appendChild(s);
    });
  }
  return sdkPromise;
}

const STATUS_BADGE: Record<SubscriptionView['status'], { label: string; variant: 'info' | 'success' | 'warning' | 'danger' }> = {
  TRIALING: { label: 'Free trial', variant: 'info' },
  ACTIVE: { label: 'Active', variant: 'success' },
  GRACE: { label: 'Renewal overdue', variant: 'warning' },
  EXPIRED: { label: 'Expired – read-only', variant: 'danger' },
};

const FEATURE_LABELS: Record<string, string> = {
  invoicing: 'GST invoicing',
  gst_reports: 'GST reports & returns data',
  accounting: 'Full accounting',
  collections: 'Collections & reminders',
  tally_import: 'Tally import',
  practice: 'Practice management',
  document_vault: 'Document vault',
};

function BillingPageInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [catalog, setCatalog] = useState<BillingCatalog | null>(null);
  const [sub, setSub] = useState<SubscriptionView | null>(null);
  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [cycle, setCycle] = useState<Cycle>('YEARLY');
  const [selected, setSelected] = useState<BillingPlan | null>(null);
  const [verifying, setVerifying] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [c, s, inv] = await Promise.all([
      apiClient.getBillingCatalog(),
      apiClient.getSubscription(),
      apiClient.getBillingInvoices(),
    ]);
    setCatalog(c);
    setSub(s);
    setInvoices(inv);
  }, []);

  useEffect(() => {
    load()
      .catch((e) => toast.error(e instanceof Error ? e.message : 'Could not load billing'))
      .finally(() => setLoading(false));
  }, [load]);

  // Back from Cashfree: ?order_id=… → ask the server (which asks Cashfree) whether it was paid.
  useEffect(() => {
    const orderId = params.get('order_id');
    if (!orderId) return;
    let cancelled = false;
    setVerifying(orderId);
    (async () => {
      for (let attempt = 0; attempt < 6 && !cancelled; attempt++) {
        try {
          const r = await apiClient.verifyBillingOrder(orderId);
          if (r.status === 'PAID') {
            toast.success('Payment received. Your plan is active.');
            await load();
            break;
          }
          if (r.status === 'EXPIRED') {
            toast.error('This payment was not completed. You have not been charged for it.');
            break;
          }
        } catch (e) {
          toast.error(e instanceof Error ? e.message : 'Could not confirm the payment');
          break;
        }
        if (attempt === 5) {
          toast.info('Payment not confirmed yet. If money was debited, it will show here within a few minutes.');
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (!cancelled) {
        setVerifying(null);
        router.replace('/settings/billing');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [params, load, router]);

  if (loading) return <LoadingState />;
  if (!catalog || !sub) return null;

  const statusBadge = STATUS_BADGE[sub.status];
  const left = daysUntil(sub.currentPeriodEnd);

  return (
    <FormPage
      header={{
        title: 'Plan & Billing',
        subtitle: 'Your subscription, plan limits and GST invoices.',
        badge: <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>,
      }}
    >
      <div className="space-y-6">
        {verifying && (
          <Alert>
            <AlertTitle>Confirming your payment…</AlertTitle>
            <AlertDescription>Checking order {verifying} with Cashfree. This takes a few seconds.</AlertDescription>
          </Alert>
        )}

        {sub.status === 'EXPIRED' && (
          <Alert variant="destructive">
            <AlertTitle>Your account is read-only</AlertTitle>
            <AlertDescription>
              Your subscription ended on {day(sub.currentPeriodEnd)}. You can still view and export everything; choose a
              plan below to continue editing. Your data is never deleted.
            </AlertDescription>
          </Alert>
        )}
        {sub.status === 'GRACE' && sub.graceEndsAt && (
          <Alert variant="warning">
            <AlertTitle>Renewal overdue</AlertTitle>
            <AlertDescription>
              Your plan ended on {day(sub.currentPeriodEnd)}. Renew before {day(sub.graceEndsAt)} to avoid read-only mode.
            </AlertDescription>
          </Alert>
        )}

        <Card>
          <CardHeader>
            <CardTitle>
              {sub.planName}
              {sub.billingCycle ? ` · ${sub.billingCycle === 'YEARLY' ? 'Yearly' : 'Monthly'}` : ''}
            </CardTitle>
            <CardDescription>
              {sub.status === 'TRIALING'
                ? `Free trial ends ${day(sub.currentPeriodEnd)} (${Math.max(left, 0)} day${left === 1 ? '' : 's'} left).`
                : sub.status === 'ACTIVE'
                  ? `Paid until ${day(sub.currentPeriodEnd)}.`
                  : `Ended ${day(sub.currentPeriodEnd)}.`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <Usage label="Companies" used={sub.usage.companies} limit={sub.limits.companies} />
              <Usage label="Users" used={sub.usage.users} limit={sub.limits.users} hint="incl. pending invitations" />
              <Usage
                label="Storage"
                limitText={`${formatBytes(sub.usage.storageBytes)} / ${sub.limits.storageGb >= 1024 ? `${sub.limits.storageGb / 1024} TB` : `${sub.limits.storageGb} GB`}`}
                warn={sub.usage.storageBytes >= sub.limits.storageGb * 1024 **3 * 0.9}
                hint="documents incl. all versions"
              />
              <Usage
                label="WhatsApp this month"
                used={sub.usage.whatsappThisMonth ?? 0}
                limit={sub.limits.whatsappPerMonth}
                hint="resets on the 1st"
              />
            </div>
          </CardContent>
        </Card>

        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-primary">Plans</h2>
            <p className="text-sm text-secondary">
              Prices exclude {catalog.gstRatePercent}% GST. A GST invoice is issued for every payment.
            </p>
          </div>
          <div className="inline-flex rounded-md border border-default p-0.5" role="group" aria-label="Billing cycle">
            {(['MONTHLY', 'YEARLY'] as Cycle[]).map((c) => (
              <Button key={c} size="sm" variant={cycle === c ? 'primary' : 'ghost'} onClick={() => setCycle(c)}>
                {c === 'MONTHLY' ? 'Monthly' : 'Yearly (2 months free)'}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {catalog.plans.map((p) => {
            const price = cycle === 'YEARLY' ? p.priceYearlyPaise : p.priceMonthlyPaise;
            const current = p.code === sub.planCode && sub.status !== 'TRIALING';
            const sameTerm = current && cycle === sub.billingCycle;
            const tooSmall = sub.usage.companies > p.limits.companies || sub.usage.users > p.limits.users;
            return (
              <Card key={p.code} className={current ? 'border-brand' : undefined}>
                <CardHeader>
                  <CardTitle className="flex items-center justify-between">
                    {p.name}
                    {current && <Badge variant="brand">Current</Badge>}
                  </CardTitle>
                  <CardDescription>{p.description}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <span className="text-2xl font-semibold text-primary">{inr(price)}</span>
                    <span className="text-sm text-secondary"> / {cycle === 'YEARLY' ? 'year' : 'month'} + GST</span>
                  </div>
                  <ul className="space-y-1 text-sm text-secondary">
                    <li>{p.limits.companies.toLocaleString('en-IN')} compan{p.limits.companies === 1 ? 'y' : 'ies'}</li>
                    <li>{p.limits.users} user{p.limits.users === 1 ? '' : 's'}</li>
                    <li>{p.limits.storageGb >= 1024 ? `${p.limits.storageGb / 1024} TB` : `${p.limits.storageGb} GB`} storage</li>
                    <li>{p.limits.whatsappPerMonth.toLocaleString('en-IN')} WhatsApp messages / month</li>
                    {p.features.map((f) => (
                      <li key={f} className="flex items-center gap-1.5">
                        <CheckCircle2 className="h-3.5 w-3.5 text-status-success" /> {FEATURE_LABELS[f] ?? f}
                      </li>
                    ))}
                  </ul>
                  <Button
                    className="w-full"
                    variant={sameTerm ? 'outline' : 'primary'}
                    disabled={!catalog.checkoutAvailable || tooSmall}
                    title={tooSmall ? 'You use more companies or users than this plan allows' : undefined}
                    onClick={() => setSelected(p)}
                  >
                    {sameTerm
                      ? 'Renew'
                      : current
                        ? `Switch to ${cycle === 'YEARLY' ? 'yearly' : 'monthly'}`
                        : sub.status === 'TRIALING'
                          ? 'Choose plan'
                          : 'Switch to this plan'}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>

        {!catalog.checkoutAvailable && (
          <Alert>
            <AlertTitle>Online payment is not available yet</AlertTitle>
            <AlertDescription>Please contact support to start or renew your subscription.</AlertDescription>
          </Alert>
        )}

        {selected && (
          <CheckoutForm
            plan={selected}
            cycle={cycle}
            catalog={catalog}
            switching={sub.status === 'ACTIVE' && (selected.code !== sub.planCode || cycle !== sub.billingCycle)}
            onCancel={() => setSelected(null)}
          />
        )}

        <Card>
          <CardHeader>
            <CardTitle>Invoices</CardTitle>
            <CardDescription>GST invoices for your subscription payments.</CardDescription>
          </CardHeader>
          <CardContent>
            {invoices.length === 0 ? (
              <p className="text-sm text-secondary">No payments yet.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-secondary">
                  <tr>
                    <th className="py-2">Invoice</th>
                    <th>Date</th>
                    <th>Plan</th>
                    <th className="text-right">Amount</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="border-t border-default">
                      <td className="py-2 font-mono">{inv.invoiceNumber}</td>
                      <td>{day(inv.invoiceDate)}</td>
                      <td>
                        {inv.planName} ({inv.billingCycle === 'YEARLY' ? 'yearly' : 'monthly'})
                      </td>
                      <td className="text-right">{inr(inv.totalPaise, true)}</td>
                      <td className="text-right">
                        <Button size="sm" variant="ghost" onClick={() => printInvoice(inv, catalog.states)}>
                          <Printer className="mr-1 h-4 w-4" /> View / print
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>
    </FormPage>
  );
}

function formatBytes(n: number): string {
  if (n < 1024 ** 2) return `${Math.ceil(n / 1024)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

function Usage({
  label,
  used,
  limit,
  limitText,
  hint,
  warn,
}: {
  label: string;
  used?: number;
  limit?: number;
  limitText?: string;
  hint?: string;
  warn?: boolean;
}) {
  const over = warn || (used !== undefined && limit !== undefined && used >= limit);
  return (
    <div className="rounded-md border border-default p-3">
      <div className="text-xs text-secondary">{label}</div>
      <div className={`text-lg font-semibold ${over ? 'text-status-warning-text' : 'text-primary'}`}>
        {used !== undefined && limit !== undefined ? `${used} / ${limit.toLocaleString('en-IN')}` : limitText}
      </div>
      {hint && <div className="text-xs text-tertiary">{hint}</div>}
    </div>
  );
}

function CheckoutForm({
  plan,
  cycle,
  catalog,
  switching,
  onCancel,
}: {
  plan: BillingPlan;
  cycle: Cycle;
  catalog: BillingCatalog;
  switching: boolean;
  onCancel: () => void;
}) {
  const [billingName, setBillingName] = useState('');
  const [phone, setPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [paying, setPaying] = useState(false);

  const base = cycle === 'YEARLY' ? plan.priceYearlyPaise : plan.priceMonthlyPaise;
  const tax = Math.round((base * catalog.gstRatePercent) / 100);
  const stateOptions = useMemo(
    () => catalog.states.map((s) => ({ value: s.code, label: s.label })),
    [catalog.states],
  );

  const pay = async () => {
    setPaying(true);
    try {
      const order = await apiClient.createBillingCheckout({
        planCode: plan.code,
        billingCycle: cycle,
        billingName,
        phone,
        gstin: gstin.trim() || undefined,
        stateCode: gstin.trim() ? undefined : stateCode,
      });
      const Cashfree = await loadCashfree();
      const cashfree = Cashfree({ mode: order.cashfreeMode });
      // Leaves this page; Cashfree returns to /settings/billing?order_id=…
      await cashfree.checkout({ paymentSessionId: order.paymentSessionId, redirectTarget: '_self' });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not start the payment');
      setPaying(false);
    }
  };

  return (
    <Card className="border-brand">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CreditCard className="h-5 w-5" /> {plan.name} · {cycle === 'YEARLY' ? 'Yearly' : 'Monthly'}
        </CardTitle>
        <CardDescription>
          {switching
            ? 'The unused part of your current plan is converted into extra days on the new plan.'
            : 'Any remaining trial or paid days are added on top of the new period.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="bill-name">Name on invoice</Label>
            <Input id="bill-name" value={billingName} onChange={(e) => setBillingName(e.target.value)} placeholder="Business or firm name" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bill-phone">Mobile number</Label>
            <Input id="bill-phone" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="bill-gstin">GSTIN (optional, to claim input tax credit)</Label>
            <Input id="bill-gstin" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="27ABCDE1234F1Z5" maxLength={15} />
          </div>
          {!gstin.trim() && (
            <div className="space-y-1.5">
              <Label htmlFor="bill-state">State</Label>
              <Select id="bill-state" value={stateCode} onValueChange={setStateCode} options={stateOptions} placeholder="Select state" />
            </div>
          )}
        </div>
        <div className="rounded-md bg-surface-sunken p-3 text-sm">
          <div className="flex justify-between"><span>{plan.name}</span><span>{inr(base, true)}</span></div>
          <div className="flex justify-between text-secondary"><span>GST {catalog.gstRatePercent}%</span><span>{inr(tax, true)}</span></div>
          <div className="mt-1 flex justify-between border-t border-default pt-1 font-semibold"><span>Total</span><span>{inr(base + tax, true)}</span></div>
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-xs text-secondary">
            <ShieldCheck className="h-4 w-4" /> Paid securely on Cashfree. We never see your card or UPI details.
            {catalog.cashfreeMode === 'sandbox' && <Badge variant="warning">Test mode</Badge>}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onCancel} disabled={paying}>Cancel</Button>
            <Button onClick={pay} loading={paying} disabled={paying || !billingName.trim() || !phone.trim() || (!gstin.trim() && !stateCode)}>
              Pay {inr(base + tax, true)}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

function printInvoice(inv: BillingInvoice, states: BillingCatalog['states']) {
  const stateName = (code: string) => states.find((s) => s.code === code)?.name ?? code;
  const money = (p: number) => inr(p, true);
  const taxRows = inv.igstPaise
    ? `<tr><td>IGST @ 18%</td><td class="r">${money(inv.igstPaise)}</td></tr>`
    : `<tr><td>CGST @ 9%</td><td class="r">${money(inv.cgstPaise)}</td></tr><tr><td>SGST @ 9%</td><td class="r">${money(inv.sgstPaise)}</td></tr>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(inv.invoiceNumber)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;color:#1c1917;max-width:760px;margin:32px auto;padding:0 24px}
h1{font-size:20px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:16px}td,th{padding:6px 8px;border-bottom:1px solid #e7e5e4;text-align:left}
.r{text-align:right}.grid{display:flex;justify-content:space-between;gap:24px;margin-top:24px}.muted{color:#57534e}.tot td{font-weight:600;border-top:2px solid #1c1917}
@media print{button{display:none}}</style></head><body>
<button onclick="window.print()" style="float:right">Print / Save as PDF</button>
<h1>Tax Invoice</h1><div class="muted">${esc(inv.invoiceNumber)} · ${esc(day(inv.invoiceDate))}</div>
<div class="grid"><div><strong>${esc(inv.seller.legalName)}</strong><br>${esc(inv.seller.address)}<br>GSTIN: ${esc(inv.seller.gstin)}<br>State: ${esc(stateName(inv.seller.stateCode))} (${esc(inv.seller.stateCode)})</div>
<div><span class="muted">Billed to</span><br><strong>${esc(inv.billingName)}</strong><br>${inv.gstin ? `GSTIN: ${esc(inv.gstin)}<br>` : ''}Place of supply: ${esc(stateName(inv.placeOfSupply))} (${esc(inv.placeOfSupply)})</div></div>
<table><thead><tr><th>Description</th><th>SAC</th><th class="r">Amount</th></tr></thead><tbody>
<tr><td>${esc(inv.planName)} subscription (${inv.billingCycle === 'YEARLY' ? 'yearly' : 'monthly'})<br><span class="muted">${esc(day(inv.periodStart))} – ${esc(day(inv.periodEnd))}</span></td><td>${esc(inv.seller.sacCode)}</td><td class="r">${money(inv.taxablePaise)}</td></tr>
</tbody></table>
<table><tbody><tr><td>Taxable value</td><td class="r">${money(inv.taxablePaise)}</td></tr>${taxRows}
<tr class="tot"><td>Total (paid)</td><td class="r">${money(inv.totalPaise)}</td></tr></tbody></table>
<p class="muted" style="margin-top:24px">This is a computer-generated invoice and does not require a signature.</p></body></html>`;
  const w = window.open('', '_blank');
  if (!w) {
    toast.error('Allow pop-ups for this site to view the invoice.');
    return;
  }
  w.document.write(html);
  w.document.close();
}

export default function BillingPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <BillingPageInner />
    </Suspense>
  );
}
