// Stripe API (read-only). Use a RESTRICTED key with read access to:
// Subscriptions, Invoices, Customers, Balance, Payouts, Charges.
const { getJSON } = require('./http');

const BASE = 'https://api.stripe.com/v1';

function headers() {
  return { Authorization: `Bearer ${process.env.STRIPE_API_KEY}`, 'Stripe-Version': '2024-06-20' };
}

async function listAll(path, params = {}, max = 5000) {
  const out = [];
  let startingAfter = null;
  while (out.length < max) {
    const qs = new URLSearchParams({ limit: '100', ...params });
    if (startingAfter) qs.set('starting_after', startingAfter);
    const data = await getJSON(`${BASE}${path}?${qs.toString()}`, { headers: headers() });
    out.push(...data.data);
    if (!data.has_more || !data.data.length) break;
    startingAfter = data.data[data.data.length - 1].id;
  }
  return out;
}

// Normalize a subscription to monthly recurring revenue (in dollars)
function subscriptionMRR(sub) {
  let mrr = 0;
  for (const item of sub.items?.data || []) {
    const price = item.price || {};
    const rec = price.recurring;
    if (!rec || price.unit_amount == null) continue;
    const amount = (price.unit_amount * (item.quantity || 1)) / 100;
    const n = rec.interval_count || 1;
    const perMonth = {
      day: (amount * 30.4375) / n,
      week: (amount * 4.348) / n,
      month: amount / n,
      year: amount / (12 * n),
    }[rec.interval] || 0;
    mrr += perMonth;
  }
  // Apply discount (single discount or discounts array)
  const discounts = [sub.discount, ...(sub.discounts || [])].filter((d) => d && typeof d === 'object');
  for (const d of discounts) {
    const c = d.coupon || {};
    if (c.percent_off) mrr *= 1 - c.percent_off / 100;
    else if (c.amount_off) mrr = Math.max(0, mrr - c.amount_off / 100);
  }
  return mrr;
}

async function fetchAll(monthsBack = 13) {
  const since = new Date();
  since.setMonth(since.getMonth() - monthsBack);
  const gte = Math.floor(since.getTime() / 1000).toString();

  const [subs, paidInvoices, openInvoices, balance, payouts, canceled, charges] = await Promise.all([
    listAll('/subscriptions', { status: 'all', 'expand[]': 'data.discounts' }),
    listAll('/invoices', { status: 'paid', 'created[gte]': gte }),
    listAll('/invoices', { status: 'open' }),
    getJSON(`${BASE}/balance`, { headers: headers() }),
    listAll('/payouts', { 'created[gte]': gte }, 500),
    listAll('/subscriptions', { status: 'canceled', 'created[gte]': gte }),
    listAll('/charges', { 'created[gte]': gte }, 20000),
  ]);

  const activeLike = subs.filter((s) => ['active', 'past_due', 'trialing'].includes(s.status));
  const subscriptions = activeLike.map((s) => ({
    id: s.id,
    customer: s.customer,
    status: s.status,
    mrr: s.status === 'trialing' ? 0 : subscriptionMRR(s),
    trialMrr: s.status === 'trialing' ? subscriptionMRR(s) : 0,
    started: new Date(s.start_date * 1000).toISOString().slice(0, 10),
  }));

  const toInv = (i) => ({
    id: i.id,
    number: i.number,
    customer: i.customer_name || i.customer_email || i.customer,
    amount: (i.status === 'paid' ? i.amount_paid : i.amount_remaining) / 100,
    created: new Date(i.created * 1000).toISOString().slice(0, 10),
    due: i.due_date ? new Date(i.due_date * 1000).toISOString().slice(0, 10) : null,
    subscription: !!i.subscription,
    url: i.hosted_invoice_url,
  });

  return {
    subscriptions,
    paidInvoices: paidInvoices.map(toInv),
    openInvoices: openInvoices.map(toInv),
    churned: canceled.map((s) => ({
      id: s.id,
      canceledAt: s.canceled_at ? new Date(s.canceled_at * 1000).toISOString().slice(0, 10) : null,
      mrr: subscriptionMRR(s),
    })),
    charges: charges.filter((c) => c.status === 'succeeded').map((c) => ({
      date: new Date(c.created * 1000).toISOString().slice(0, 10),
      amount: (c.amount - (c.amount_refunded || 0)) / 100,
      customer: c.customer || c.billing_details?.email || c.receipt_email || c.id,
      invoice: !!c.invoice,
    })),
    failedCharges30d: charges.filter((c) => c.status === 'failed' && c.created * 1000 > Date.now() - 30 * 86400000).length,
    balance: {
      available: (balance.available || []).reduce((s, b) => s + b.amount, 0) / 100,
      pending: (balance.pending || []).reduce((s, b) => s + b.amount, 0) / 100,
    },
    payouts: payouts.map((p) => ({
      id: p.id,
      amount: p.amount / 100,
      arrival: new Date(p.arrival_date * 1000).toISOString().slice(0, 10),
      status: p.status,
    })),
  };
}

module.exports = { fetchAll, subscriptionMRR };
