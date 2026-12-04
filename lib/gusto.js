// Gusto API. Requires an OAuth access token from a Gusto developer app
// (dev.gusto.com) authorized against the ChatMD company, plus the company UUID.
// Scopes needed: employees:read, payrolls:read, companies:read, jobs:read.
const { getJSON } = require('./http');

const BASE = process.env.GUSTO_API_BASE || 'https://api.gusto.com';

function headers() {
  return {
    Authorization: `Bearer ${process.env.GUSTO_ACCESS_TOKEN}`,
    'X-Gusto-API-Version': '2024-04-01',
    Accept: 'application/json',
  };
}

function annualize(comp) {
  const rate = Number(comp.rate || 0);
  switch (comp.payment_unit) {
    case 'Hour': return rate * 2080;
    case 'Week': return rate * 52;
    case 'Month': return rate * 12;
    case 'Year': return rate;
    case 'Paycheck': return rate * 26;
    default: return rate;
  }
}

async function fetchAll() {
  const cid = process.env.GUSTO_COMPANY_UUID;
  const [employees, contractors, payrolls] = await Promise.all([
    getJSON(`${BASE}/v1/companies/${cid}/employees?terminated=false&include=all_compensations&per=100`, { headers: headers() }),
    getJSON(`${BASE}/v1/companies/${cid}/contractors?per=100`, { headers: headers() }).catch(() => []),
    getJSON(`${BASE}/v1/companies/${cid}/payrolls?processing_statuses=processed&include=totals&per=50`, { headers: headers() }).catch(() => []),
  ]);

  const emps = (employees || []).map((e) => {
    const job = (e.jobs || []).find((j) => j.primary) || (e.jobs || [])[0] || {};
    const comp = (job.compensations || []).find((c) => c.uuid === job.current_compensation_uuid) || (job.compensations || [])[0] || {};
    return {
      id: e.uuid,
      name: `${e.first_name} ${e.last_name}`,
      title: job.title || '—',
      department: e.department || 'Unassigned',
      type: comp.flsa_status === 'Nonexempt' ? 'Hourly' : 'Salaried',
      annualSalary: annualize(comp),
      startDate: job.hire_date || e.hire_date || null,
      location: job.location?.state || null,
    };
  });

  const contr = (contractors || []).filter((c) => c.is_active !== false).map((c) => ({
    id: c.uuid,
    name: c.business_name || `${c.first_name} ${c.last_name}`,
    type: 'Contractor',
    rate: Number(c.hourly_rate || 0),
  }));

  const runs = (payrolls || []).map((p) => ({
    id: p.payroll_uuid || p.uuid,
    payDate: p.check_date,
    periodStart: p.pay_period?.start_date,
    periodEnd: p.pay_period?.end_date,
    grossPay: Number(p.totals?.gross_pay || 0),
    employerTaxes: Number(p.totals?.employer_taxes || 0),
    benefits: Number(p.totals?.benefits || p.totals?.company_benefits || 0),
    companyDebit: Number(p.totals?.company_debit || 0),
  })).sort((a, b) => (a.payDate < b.payDate ? 1 : -1));

  return { employees: emps, contractors: contr, payrolls: runs };
}

module.exports = { fetchAll };
