# ChatMD Finance: CFO Command Center

An internal FP&A, accounting and finance dashboard. It puts treasury, FP&A, revenue, accounting (AR/AP/close), tax, payroll and investor relations on one site. Data comes live from **Mercury**, **Stripe** and **Gusto**.

## Run locally (2 minutes)
```bash
npm install
cp .env.example .env    # add your keys + a dashboard password
npm start               # → http://localhost:3000
```
Each integration shows **sample data** until its key is added. The status pills at the top right turn green when a source is live.

## Deploy on Railway (~$5/mo, Hobby plan)
1. **Railway:** sign in at railway.com with GitHub. Choose **New Project → Deploy from GitHub repo → chatmd-finance**.
2. **Variables tab:** add
   - `DASHBOARD_USER` = `cfo` (or anything you like)
   - `DASHBOARD_PASSWORD` = a long password
   - `MERCURY_API_KEY` = a Mercury **read-only** token
   - `STRIPE_API_KEY` = a Stripe **restricted** key with read access
   - `DATA_DIR` = `/data`
3. **Volume:** right-click the service → **Attach volume** → mount path `/data`. This keeps tasks, close progress and uploads across deploys.
4. **Settings → Networking → Generate Domain:** this gives you the URL. You can add a custom domain like `finance.yourdomain.com` here too.
5. **Plan:** upgrade to the **Hobby** plan ($5/mo, includes $5 of usage) so the site stays up after the trial.
6. **First login:** open the URL, then go to **Integrations → Upload Gusto export** and upload the contractor-payments CSV.

Every push to the GitHub repo redeploys automatically. Plan and contract inputs live in `config/company.json`; edit that file on GitHub, or ask Claude to.

**Docker alternative:** `docker build -t chatmd-finance . && docker run -p 3000:3000 -v $PWD/data:/data -e DATA_DIR=/data --env-file .env chatmd-finance`

## What's where
| Section | Source | Highlights |
|---|---|---|
| Command Center | all | ARR, MRR, projected ARR, net burn, runway, cash; prioritized action items; tasks; deadlines; one tile per function |
| Treasury | Mercury + Stripe | balances by account, cash in/out, payouts, idle-cash sweep recommendation |
| FP&A | Mercury + Stripe + config | scenario MRR & cash projections, burn multiple, break-even, spend by category, budget vs. actual, 18-month model |
| Revenue | Stripe | MRR, CMGR, customers, ARPA, churn, trials, past-due, customer mix |
| Accounting | Stripe + Mercury + config | AR aging, AP bills, recurring payables, month-end close checklist |
| Tax | config + payroll + Mercury | filing calendar, R&D credit estimate, §174A, QSBS, sales-tax nexus |
| Payroll & People | Gusto | headcount, roster, runs, department budget vs. actual, planned hires |
| Investor Relations | config + metrics | investors, cap-table snapshot, IR calendar, auto-drafted monthly update |

## How metrics are calculated
- **MRR:** sum of active and past-due Stripe subscriptions, normalized to monthly and net of coupons. Trials are excluded. **ARR** = MRR × 12.
- **Projected ARR:** current MRR compounded at the trailing 3-month MRR growth rate (CMGR). Downside uses ½× that rate, upside 1.5×, and plan is the target in config.
- **Burn:** Mercury outflows minus inflows per month, excluding internal transfers and financing. Uses the average of the last 3 full months.
- **Runway:** cash ÷ average net burn. The cash projection adds opex growth plus fully loaded planned hires.
- **Burn multiple:** net burn ÷ monthly net new ARR (trailing 3 months).

## Gusto without the API
Until a Gusto API app is set up, export **Reports → Contractor payments → CSV** from Gusto. Save it as `data/gusto-contractor-payments-YYYY.csv`. The People page, monthly people cost, R&D estimate and 1099 list all read from it. Drop in a fresh export each month.

## Revenue without Stripe subscriptions
If Stripe has no subscriptions, which is ChatMD's case today, the dashboard switches to a **revenue run-rate** built from Stripe charges and PayPal deposits in Mercury. Charges of $250 or more are treated as one-time B2B invoices. Growth uses a 6-month CMGR, and the repeat-purchase rate replaces churn. All of this can be tuned under `revenue` in config.

## Configuration
`config/company.json` holds your assumptions: plan targets, opex budget, department payroll budgets, planned hires, vendor → category rules, investors, cap table, IR calendar, AP bills and the close checklist.

## Security
- Use **read-only** Mercury tokens and **restricted** Stripe keys. Nothing in this app can move money.
- Keys live only on the server and are never sent to the browser.
- The 👁 Privacy toggle blurs salaries and balances before you screen-share.
