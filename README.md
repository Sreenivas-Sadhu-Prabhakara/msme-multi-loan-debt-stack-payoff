# Multi-Loan Debt-Stack & Payoff Planner

A small business with four or five loans at different rates and EMIs rarely knows what the
whole stack costs, which loan to clear first, or whether prepaying or refinancing helps once
the foreclosure charges are paid. This single-page tool works it out.

Live: <https://sreenivas-sadhu-prabhakara.github.io/msme-multi-loan-debt-stack-payoff/>

Part of **[Open MSME](https://sreenivas-sadhu-prabhakara.github.io/openmsme/)**: free,
open-source tools for micro and small businesses in India and the Philippines (MSME-669).

## What it does

You enter each loan as it stands today: balance still owed, interest rate (per year or per
month, chosen explicitly), EMI and/or months left, how it is repaid (EMI, or interest monthly
with the principal at the end, like a gold loan), and its prepayment terms (% of the amount
prepaid, a fixed fee, tax on the charge). It then shows:

| Figure | How it is worked out |
|---|---|
| Blended rate | `Σ (balance × yearly rate) ÷ Σ balance`. A monthly rate counts as 12 × per year. |
| Interest still to pay | Every loan rolled forward month by month on its own EMI until it clears. |
| Avalanche vs snowball | A fixed monthly budget (today's payments + the extra you enter). Each loan gets its own payment; the rest, and every EMI freed by a closed loan, prepays one loan at a time, highest rate first (avalanche) or smallest balance first (snowball). That loan's prepayment charge is paid out of the same money. |
| Lump-sum prepayment | Paid today, before the next EMI, with the charge on top. Either keep the EMI (ends sooner) or keep the end date (lower EMI). Net saving = interest saved − charge. The same sum is also tried on every loan and ranked. |
| Consolidation / refinance | The ticked loans close, each paying its own foreclosure charge; a new reducing-rate loan takes their place, with its fees paid from pocket or added to it. Compares total cash paid from today, and flags a lower EMI that costs more in total. |
| Month-by-month plan | Every month: what goes to each loan, extra prepayments, interest, charges, balance left, which loan closes. |

It also catches figures that do not fit together. If the EMI, balance, rate and months
disagree (a flat rate entered as a reducing rate is the usual cause), the loan card says so
and shows the reducing rate the EMI and months actually fit. An EMI that does not cover the
month's interest is flagged as never paid off, and no total or "debt-free" date is claimed
for it. Totals are held back while any loan is incomplete, so a missing loan cannot make the
stack look smaller.

A made-up worked example is on the page under "Worked example".

## Who it's for

Owner-operators juggling several borrowings: a bank term loan, cash credit or overdraft,
equipment finance, a gold loan, a business BNPL line, an informal lender. Also anyone weighing
a "consolidate everything into one lower EMI" offer.

## The named rules it implements

The arithmetic applies no statutory rate, cap or threshold. Every rate and charge is your input.

| Where | Rule | What the tool does with it | Source |
|---|---|---|---|
| India | Reserve Bank of India (Pre-payment Charges on Loans) Directions, 2025, 2 July 2025. For loans sanctioned or renewed on or after 1 January 2026: no pre-payment charge on floating-rate business loans to individuals and micro and small enterprises by commercial banks (other than small finance, regional rural and local area banks), Tier 4 urban co-operative banks, NBFC-UL and all-India financial institutions; the same up to a sanctioned Rs 50 lakh for small finance banks, regional rural banks, Tier 3 urban co-operative banks, state and central co-operative banks and NBFC-ML. On fixed-rate term loans any charge is on the amount prepaid. | Nothing automatic: the loan card points to it so you enter the charge your loan really carries, possibly 0. The tool's charge is the % on the amount prepaid, as the Direction says for term loans. | [RBI Master Direction id 12878](https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=12878), page updated 28 Dec 2026, read 29 Dec 2026 |
| Philippines | None applied | You enter the charge in your loan agreement. | |

The RBI MSME collateral rule noted in this catalog's law check (no collateral for micro and
small enterprise loans up to Rs 20 lakh) is not used: this tool does not assess security or
eligibility.

## Install and run

It is a static page: no build step, no dependencies, no network calls.

```sh
git clone https://github.com/Sreenivas-Sadhu-Prabhakara/msme-multi-loan-debt-stack-payoff.git
cd msme-multi-loan-debt-stack-payoff
python3 -m http.server 20669      # then open http://localhost:20669/
node --test                       # runs test/debt.test.cjs against assets/debt.js
```

Layout: `index.html` (page) · `assets/debt.js` (pure logic, also a CommonJS module) ·
`assets/app.js` (page wiring) · `test/` (tests) · shared Open MSME styles in `assets/`.

Your loans are saved only in this browser's local storage, readable by anyone using the same
browser profile on that computer. Nothing leaves the machine, and other devices do not see it.
If the saved data is damaged, the page starts empty, says so, and keeps the damaged copy under
`omsme-debt-stack-v1-damaged`.

## Scope and accuracy

- **Money is integer paise/centavos (BigInt)**, never binary floats. Monthly interest is
  `balance × rate ÷ 12` (or × the monthly rate), rounded half away from zero to the paisa.
  Only the "rate these figures fit" hint uses floating point; it never touches a money figure.
- **Assumes** fixed rates, monthly payments, the first a full month from today, and a balance
  entered right after the last payment. When the tool works out the EMI from the months, the
  last installment absorbs the rounding, like a lender's. An EMI you enter is used as entered.
- **Prepayment charges** are % of the amount prepaid + a fixed fee + tax % on that charge. In
  the avalanche/snowball plans they are charged on every month a loan gets extra money,
  including the fixed fee. Spare money too small to cover a fixed fee is reported as unused.
  Lenders that allow only a few prepayments a year are not modelled: use the lump-sum check.
- **Interest-only loans** (gold loan, cash credit repaid at renewal) pay interest monthly and
  the whole principal in their last month; a month where that is more than the plan's budget
  is reported as a shortfall, not hidden.
- **Does NOT model:** floating-rate changes, moratoriums, step-up or seasonal EMIs, daily
  interest accrual, flat-rate interest (convert first with the
  [Flat-vs-Reducing APR Exposer](https://sreenivas-sadhu-prabhakara.github.io/flat-vs-reducing-apr-exposer/)),
  late fees, lock-in periods, revolving redraws, tax deductibility of interest, or the time
  value of money (totals are not discounted).
- **Does NOT** decide whether a lender may charge you, whether you qualify for a loan, or
  which offer to take. Avalanche/snowball orders are fixed at the start; ties go to the
  smaller balance (avalanche) or the higher rate (snowball). Plans run up to 600 months;
  up to 10 loans.

It is a planning aid, not financial or legal advice. Ask each lender for a written
foreclosure statement before you prepay or refinance.

MIT licensed.
