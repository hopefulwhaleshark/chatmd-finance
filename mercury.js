// Mercury Bank API (read-only). Docs: https://docs.mercury.com/reference
// Create a READ-ONLY token in Mercury: Settings -> API Tokens.
const { getJSON } = require('./http');

const BASE = 'https://api.mercury.com/api/v1';

function headers() {
  return { Authorization: `Bearer ${process.env.MERCURY_API_KEY}`, Accept: 'application/json' };
}

async function listAccounts() {
  const data = await getJSON(`${BASE}/accounts`, { headers: headers() });
  return (data.accounts || []).map((a) => ({
    id: a.id,
    name: a.nickname || a.name,
    type: a.kind || a.type, // checking / savings / treasury
    status: a.status,
    currentBalance: Number(a.currentBalance || 0),
    availableBalance: Number(a.availableBalance || 0),
    last4: (a.accountNumber || '').slice(-4),
  }));
}

async function listTransactions(accountId, startISO) {
  const out = [];
  let offset = 0;
  const limit = 500;
  // Paginate until exhausted (cap at 10k rows for safety)
  while (offset < 10000) {
    const url = `${BASE}/account/${accountId}/transactions?limit=${limit}&offset=${offset}&start=${startISO}`;
    const data = await getJSON(url, { headers: headers() });
    const rows = data.transactions || [];
    out.push(...rows);
    if (rows.length < limit) break;
    offset += limit;
  }
  return out
    .filter((t) => t.status !== 'failed' && t.status !== 'cancelled')
    .map((t) => ({
      id: t.id,
      accountId,
      date: (t.postedAt || t.createdAt || '').slice(0, 10),
      amount: Number(t.amount || 0), // negative = money out
      counterparty: t.counterpartyName || t.bankDescription || 'Unknown',
      kind: t.kind, // e.g. externalTransfer, internalTransfer, debitCardTransaction, outgoingPayment...
      category: t.mercuryCategory || t.categoryData?.name || null,
      status: t.status,
      note: t.note || '',
    }));
}

// Mercury IO credit card accounts (balance owed is negative)
async function listCredit() {
  try {
    const data = await getJSON(`${BASE}/credit`, { headers: headers() });
    return (data.accounts || []).filter((a) => a.status !== 'archived').map((a) => ({
      id: a.id, name: 'Mercury IO Credit Card', type: 'credit', status: a.status,
      currentBalance: Number(a.currentBalance || 0), availableBalance: Number(a.availableBalance || 0), last4: '',
    }));
  } catch { return []; }
}

async function fetchAll(monthsBack = 13) {
  const start = new Date();
  start.setMonth(start.getMonth() - monthsBack);
  start.setDate(1);
  const startISO = start.toISOString().slice(0, 10);
  const [accounts, credit] = await Promise.all([listAccounts(), listCredit()]);
  const txLists = await Promise.all(
    [...accounts.filter((a) => a.status !== 'archived'), ...credit].map((a) => listTransactions(a.id, startISO))
  );
  const creditIds = new Set(credit.map((c) => c.id));
  const transactions = txLists.flat().map((t) => {
    const onCard = creditIds.has(t.accountId);
    // Card autopay: checking -> card ("Mercury Credit") and the matching credit on the card are internal moves.
    // Card purchases themselves are the expense (booked when charged, like the CFO report).
    const isCardPayment = (!onCard && /^mercury credit/i.test(t.counterparty)) || (onCard && t.amount > 0 && /^mercury (checking|savings)/i.test(t.counterparty));
    return { ...t, onCard, kind: isCardPayment ? 'internalTransfer' : t.kind };
  });
  return { accounts, credit, transactions };
}

module.exports = { fetchAll };
