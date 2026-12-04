// Realistic, deterministic sample data in the SAME shapes the live integrations return.
// Used for any integration whose API keys are not configured yet.
function rng(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}
const iso = (d) => d.toISOString().slice(0, 10);
function monthsAgo(n, day = 1) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - n);
  d.setDate(Math.min(day, 28));
  return d;
}

function mercury() {
  const r = rng(42);
  const accounts = [
    { id: 'acc_chk', name: 'Operating Checking', type: 'checking', status: 'active', currentBalance: 0, availableBalance: 0, last4: '4471' },
    { id: 'acc_sav', name: 'Reserve Savings', type: 'savings', status: 'active', currentBalance: 0, availableBalance: 0, last4: '9930' },
    { id: 'acc_tsy', name: 'Mercury Treasury', type: 'treasury', status: 'active', currentBalance: 0, availableBalance: 0, last4: '0112' },
  ];
  const tx = [];
  let id = 0;
  const add = (accountId, date, amount, counterparty, kind = 'externalTransfer', category = null) =>
    tx.push({ id: `tx_${++id}`, accountId, date: iso(date), amount: Math.round(amount * 100) / 100, counterparty, kind, category, status: 'sent', note: '' });

  for (let m = 12; m >= 0; m--) {
    const g = Math.pow(1.085, 12 - m); // business growth factor
    const isCurrent = m === 0;
    const today = new Date().getDate();
    const before = (day) => !isCurrent || day <= today;
    // Revenue: Stripe payouts
    for (const day of [3, 10, 17, 24]) if (before(day)) add('acc_chk', monthsAgo(m, day), (6200 + r() * 1200) * g, 'Stripe Payout', 'externalTransfer', 'Revenue');
    // Payroll via Gusto (2 runs)
    const payroll = 31000 + (12 - m) * 1500;
    for (const day of [15, 28]) if (before(day)) add('acc_chk', monthsAgo(m, day), -payroll, 'Gusto Payroll', 'outgoingPayment', 'Payroll');
    if (before(15)) add('acc_chk', monthsAgo(m, 15), -payroll * 0.11, 'Gusto Tax', 'outgoingPayment', 'Payroll Taxes');
    if (before(1)) add('acc_chk', monthsAgo(m, 1), -9800 - (12 - m) * 300, 'Justworks Benefits / Guideline', 'outgoingPayment', 'Benefits');
    // Infra & AI
    if (before(2)) add('acc_chk', monthsAgo(m, 2), -(8200 * Math.pow(1.06, 12 - m) + r() * 900), 'Amazon Web Services', 'debitCardTransaction', 'Cloud');
    if (before(5)) add('acc_chk', monthsAgo(m, 5), -(5400 * Math.pow(1.09, 12 - m) + r() * 700), 'OpenAI', 'debitCardTransaction', 'AI/LLM APIs');
    if (before(6)) add('acc_chk', monthsAgo(m, 6), -(3100 * Math.pow(1.08, 12 - m)), 'Anthropic', 'debitCardTransaction', 'AI/LLM APIs');
    if (before(7)) add('acc_chk', monthsAgo(m, 7), -1950, 'Datadog', 'debitCardTransaction', 'Software');
    if (before(8)) add('acc_chk', monthsAgo(m, 8), -2400, 'Vanta (SOC 2 / HIPAA)', 'debitCardTransaction', 'Compliance');
    if (before(9)) add('acc_chk', monthsAgo(m, 9), -890, 'Google Workspace', 'debitCardTransaction', 'Software');
    if (before(9)) add('acc_chk', monthsAgo(m, 9), -640, 'Slack', 'debitCardTransaction', 'Software');
    if (before(1)) add('acc_chk', monthsAgo(m, 1), -6500, 'WeWork', 'outgoingPayment', 'Rent');
    if (before(12)) add('acc_chk', monthsAgo(m, 12), -(4000 + r() * 6000), 'Google Ads', 'debitCardTransaction', 'Marketing');
    if (m % 3 === 0 && before(20)) add('acc_chk', monthsAgo(m, 20), -7500, 'Cooley LLP', 'outgoingPayment', 'Legal');
    if (before(18)) add('acc_chk', monthsAgo(m, 18), -3500, 'Pilot Bookkeeping', 'outgoingPayment', 'Accounting');
    if (before(22)) add('acc_chk', monthsAgo(m, 22), -(2000 + r() * 2500), 'Misc card spend', 'debitCardTransaction', 'Other');
    // Treasury yield
    if (before(1)) add('acc_tsy', monthsAgo(m, 1), 4100 - (12 - m) * 150, 'Mercury Treasury Dividend', 'treasuryTransfer', 'Interest');
    // Internal sweep (ignored in burn)
    if (before(4)) add('acc_tsy', monthsAgo(m, 4), -150000, 'Transfer to Operating Checking', 'internalTransfer');
    if (before(4)) add('acc_chk', monthsAgo(m, 4), 150000, 'Transfer from Mercury Treasury', 'internalTransfer');
  }
  // Seed round inflow 11 months ago
  add('acc_tsy', monthsAgo(11, 14), 3500000, 'Seed Round - Wire (Lead: Northpine Ventures)', 'externalTransfer', 'Financing');

  accounts[0].currentBalance = accounts[0].availableBalance = 412_380.55;
  accounts[1].currentBalance = accounts[1].availableBalance = 250_000;
  accounts[2].currentBalance = accounts[2].availableBalance = 1_486_920.1;
  return { accounts, transactions: tx };
}

function stripe() {
  const r = rng(7);
  const plans = [
    { name: 'Clinic Starter', mrr: 499 },
    { name: 'Clinic Pro', mrr: 1490 },
    { name: 'Health System', mrr: 6500 },
  ];
  const subscriptions = [];
  for (let i = 0; i < 52; i++) {
    const p = r() < 0.55 ? plans[0] : r() < 0.85 ? plans[1] : plans[2];
    const startMonths = Math.floor(r() * 13);
    subscriptions.push({ id: `sub_${i}`, customer: `cus_${i}`, status: r() < 0.06 ? 'past_due' : 'active', mrr: p.mrr, trialMrr: 0, started: iso(monthsAgo(startMonths, 1 + Math.floor(r() * 27))) });
  }
  for (let i = 0; i < 6; i++) subscriptions.push({ id: `sub_t${i}`, customer: `cus_t${i}`, status: 'trialing', mrr: 0, trialMrr: 1490, started: iso(monthsAgo(0, 1)) });

  const current = subscriptions.reduce((s, x) => s + x.mrr, 0);
  const paidInvoices = [];
  for (let m = 12; m >= 1; m--) {
    const monthRev = current / Math.pow(1.085, m) * (0.97 + r() * 0.06);
    paidInvoices.push({ id: `in_m${m}`, number: `CMD-${1000 + m}`, customer: 'Aggregated', amount: monthRev, created: iso(monthsAgo(m, 15)), due: null, subscription: true });
  }
  const customers = ['Riverbend Family Medicine', 'Lakeside Pediatrics', 'Summit Health Partners', 'NorthStar Urgent Care', 'Bayview Dermatology', 'Cedar Valley Clinic', 'Harbor Behavioral Health'];
  const openInvoices = customers.map((c, i) => {
    const created = new Date(); created.setDate(created.getDate() - [3, 12, 25, 41, 58, 77, 104][i]);
    const due = new Date(created); due.setDate(due.getDate() + 30);
    return { id: `in_o${i}`, number: `CMD-2${100 + i}`, customer: c, amount: [1490, 6500, 1490, 499, 6500, 1490, 2988][i], created: iso(created), due: iso(due), subscription: true };
  });
  const churned = [
    { id: 'sub_c1', canceledAt: iso(monthsAgo(0, 2)), mrr: 499 },
    { id: 'sub_c2', canceledAt: iso(monthsAgo(1, 19)), mrr: 1490 },
    { id: 'sub_c3', canceledAt: iso(monthsAgo(2, 8)), mrr: 499 },
  ];
  const payouts = [];
  for (let i = 0; i < 6; i++) { const d = new Date(); d.setDate(d.getDate() - 7 * i + 2); payouts.push({ id: `po_${i}`, amount: 11000 + r() * 3000, arrival: iso(d), status: i === 0 ? 'in_transit' : 'paid' }); }
  return { subscriptions, paidInvoices, openInvoices, churned, balance: { available: 8421.33, pending: 14980.12 }, payouts };
}

function gusto() {
  const e = (name, title, department, annualSalary, startDate, location) => ({ id: name, name, title, department, type: 'Salaried', annualSalary, startDate, location });
  const employees = [
    e('Founder CEO', 'Chief Executive Officer', 'G&A', 160000, '2024-03-01', 'CA'),
    e('Founder CTO', 'Chief Technology Officer', 'Engineering', 160000, '2024-03-01', 'CA'),
    e('Clinical Lead', 'Chief Medical Officer (0.5 FTE)', 'Clinical', 120000, '2024-09-15', 'NY'),
    e('Engineer A', 'Senior Software Engineer', 'Engineering', 185000, '2025-01-06', 'CA'),
    e('Engineer B', 'ML Engineer', 'Engineering', 195000, '2025-04-14', 'WA'),
    e('Engineer C', 'Full-Stack Engineer', 'Engineering', 165000, '2025-08-04', 'TX'),
    e('Designer', 'Product Designer', 'Product', 150000, '2025-06-02', 'NY'),
    e('AE', 'Account Executive', 'Sales', 110000, '2025-10-20', 'IL'),
    e('CS', 'Customer Success Manager', 'Sales', 95000, '2026-03-09', 'CO'),
  ];
  const contractors = [
    { id: 'c1', name: 'Fractional CFO', type: 'Contractor', rate: 0 },
    { id: 'c2', name: 'HIPAA Compliance Consultant', type: 'Contractor', rate: 175 },
  ];
  const payrolls = [];
  const gross = employees.reduce((s, x) => s + x.annualSalary, 0) / 26;
  for (let i = 0; i < 8; i++) {
    const d = new Date(); d.setDate(d.getDate() - 14 * i - 4);
    payrolls.push({ id: `pr_${i}`, payDate: iso(d), periodStart: null, periodEnd: null, grossPay: gross, employerTaxes: gross * 0.0865, benefits: gross * 0.09, companyDebit: gross * 1.18 });
  }
  return { employees, contractors, payrolls };
}

module.exports = { mercury, stripe, gusto };
