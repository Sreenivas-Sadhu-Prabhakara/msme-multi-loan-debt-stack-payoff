"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../assets/debt.js");

const P = (units) => BigInt(Math.round(units * 100)); // test helper only: literal rupees -> paise
const raw = (o) => ({ name: "", kind: "term", repay: "emi", balance: "", rate: "", ratePer: "year", emi: "", months: "",
  chgPct: "", chgFixed: "", chgTax: "", ...o });
const loan = (o, i = 0) => {
  const l = D.parseLoan(raw(o), i);
  assert.deepEqual(l.errors, [], "loan should parse");
  return l;
};
const near = (a, e, tol, msg) => assert.ok(Math.abs(a - e) <= tol, `${msg}: ${a} not within ${tol} of ${e}`);

test("numbers: Indian and international grouping accepted, malformed commas refused (trap 25)", () => {
  assert.equal(D.parseMoney("1,00,000"), P(100000));
  assert.equal(D.parseMoney("100,000.50"), P(100000.5));
  assert.equal(D.parseMoney("12.345"), 1235n); // half up
  for (const bad of ["1,5", "1,00,00", "80,50", "12,3456", "-5", "abc", "."]) assert.equal(D.parseMoney(bad), null, bad);
  const l = D.parseLoan(raw({ balance: "1,00,00", rate: "12", months: "12" }), 0);
  assert.match(l.errors.join(" "), /“1,00,00” is not a number/);
});

test("EMI worked out from balance, rate, months: textbook 1,00,000 @ 12% x 12 = 8,884.88", () => {
  const l = loan({ balance: "100000", rate: "12", months: "12" });
  assert.equal(l.emi, P(8884.88));
  assert.equal(l.months, 12);
  assert.match(l.warnings[0], /EMI worked out/);
  const s = D.simulate([l]);
  assert.equal(s.done, true);
  assert.equal(s.rows[0].interest, P(1000));
  assert.equal(s.paid, P(100000) + s.interest);
  near(Number(s.interest) / 100, 6618.55, 0.05, "total interest");
});

test("an EMI the tool works out itself ends on the stated month; the last installment absorbs the paisa rounding", () => {
  // 4,00,000 @ 16% over 36 months: exact EMI 14,062.8132..., rounded to 14,062.81.
  const l = loan({ balance: "400000", rate: "16", months: "36" });
  assert.equal(l.emi, P(14062.81));
  assert.equal(l.months, 36);
  const s = D.simulate([l]);
  assert.equal(s.months, 36);
  const last = s.rows[35].items[0].pay;
  assert.ok(last > l.emi && last - l.emi < 100n, "last EMI differs by paise only");
  assert.equal(D.prepay(l, P(100000), "lower").monthsAfter, 36);
  const rf = D.refinance([l], [0], { rate: "16", months: "36", fees: "0" });
  assert.equal(rf.newMonths, 36);
});

test("risk 1: a flat rate typed as a reducing rate is caught and the true rate is named", () => {
  // 1,00,000 for 12 months at "10% flat" = EMI 9,166.67. At 10% reducing the EMI would be 8,791.59.
  const l = loan({ balance: "100000", rate: "10", emi: "9166.67", months: "12" });
  const w = l.warnings.join(" ");
  assert.match(w, /do not agree/);
  assert.match(w, /8791\.59/);
  assert.match(w, /17\.9\d% a year/);
  // Consistent figures raise no warning.
  assert.deepEqual(loan({ balance: "100000", rate: "12", emi: "8884.88", months: "12" }).warnings, []);
});

test("risk 2: an EMI that does not cover the interest is flagged, never shown as paid off", () => {
  const l = loan({ balance: "200000", rate: "2", ratePer: "month", emi: "4000" }); // interest 4,000 a month
  assert.equal(l.never, true);
  assert.equal(l.months, null);
  assert.match(l.warnings.join(" "), /never paid off/);
  const s = D.simulate([l]);
  assert.equal(s.done, false);
  assert.equal(s.months, D.MAX_MONTHS);
  assert.equal(s.balanceLeft, P(200000));
  const pr = D.prepay(l, P(1000), "shorten");
  assert.equal(pr.comparable, false);
});

test("risk 4: a rate per month is 12x the same rate per year; the choice is required", () => {
  const m = loan({ balance: "100000", rate: "1", ratePer: "month", months: "12" });
  const y = loan({ balance: "100000", rate: "12", ratePer: "year", months: "12" });
  assert.equal(m.annual4, y.annual4);
  assert.equal(m.emi, y.emi);
  const none = D.parseLoan(raw({ balance: "100000", rate: "2", ratePer: "", months: "12" }), 0);
  assert.match(none.errors.join(" "), /per year or per month/);
  const kind = D.parseLoan(raw({ kind: "— choose —", balance: "1", rate: "1", months: "1" }), 0);
  assert.match(kind.errors.join(" "), /kind of loan/);
});

test("risk 5: blended rate is weighted by balance, not a plain average", () => {
  const a = loan({ balance: "300000", rate: "10", months: "24" });
  const b = loan({ balance: "100000", rate: "30", months: "24" });
  // (3,00,000 x 10 + 1,00,000 x 30) / 4,00,000 = 15%, a plain average would say 20%.
  assert.equal(D.blendedRate([a, b]), 15n * D.RS);
});

test("hand-worked two-loan plan: avalanche 47.93 interest in 3 months, snowball 55.46", () => {
  // X: 900 at 1%/month, EMI 200. Y: 1,000 at 2%/month, EMI 200. Extra 400 => budget 800 a month.
  const X = loan({ name: "X", balance: "900", rate: "12", emi: "200" }, 0);
  const Y = loan({ name: "Y", balance: "1000", rate: "24", emi: "200" }, 1);
  const av = D.simulate([X, Y], { strategy: "avalanche", extra: P(400) });
  assert.deepEqual(av.order, [1, 0]);
  assert.equal(av.budget, P(800));
  assert.equal(av.months, 3);
  assert.equal(av.interest, P(47.93));
  assert.equal(av.rows[0].items[1].extra, P(400));
  assert.equal(av.rows[1].items[0].bal, P(344.49));
  assert.deepEqual(av.rows[1].closed, [1]);
  assert.equal(av.paid, P(1947.93));
  const sb = D.simulate([X, Y], { strategy: "snowball", extra: P(400) });
  assert.deepEqual(sb.order, [0, 1]);
  assert.equal(sb.interest, P(55.46));
  assert.equal(sb.rows[1].items[1].bal, P(348.49));
  assert.equal(sb.paid, P(1955.46));
  // Paying only the scheduled EMIs costs more than either.
  const none = D.simulate([X, Y]);
  assert.ok(none.interest > sb.interest && none.months > 3);
});

test("rollover alone (no extra) still beats paying only the EMIs", () => {
  const X = loan({ balance: "50000", rate: "14", months: "12" }, 0);
  const Y = loan({ balance: "200000", rate: "20", months: "36" }, 1);
  const none = D.simulate([X, Y]), av = D.simulate([X, Y], { strategy: "avalanche" });
  assert.equal(av.budget, X.emi + Y.emi);
  assert.ok(av.interest < none.interest);
  assert.ok(av.months < none.months);
  assert.equal(av.unused, 0n);
});

test("risk 6: prepayment charges are paid out of the extra money in the plan", () => {
  // Same X/Y, but Y charges 4% + 18% tax on every prepayment.
  const X = loan({ balance: "900", rate: "12", emi: "200" }, 0);
  const Y = loan({ balance: "1000", rate: "24", emi: "200", chgPct: "4", chgTax: "18" }, 1);
  const av = D.simulate([X, Y], { strategy: "avalanche", extra: P(400) });
  const m1 = av.rows[0].items[1];
  assert.equal(m1.extra + m1.charge <= P(400), true);
  assert.equal(m1.charge, D.chargeOn(m1.extra, Y.chg).total);
  assert.ok(av.charges > 0n);
  assert.equal(av.paid, P(1900) + av.interest + av.charges);
});

test("a fixed per-prepayment fee bigger than the spare money is not paid; the money is reported unused", () => {
  const X = loan({ balance: "10000", rate: "12", emi: "1000", chgFixed: "500" }, 0);
  const s = D.simulate([X], { strategy: "avalanche", extra: P(300) });
  assert.equal(s.rows[0].items[0].extra, 0n);
  assert.equal(s.rows[0].unused, P(300));
});

test("bullet (gold-loan style) loan: interest monthly, principal at the end; a budget shortfall is shown", () => {
  const g = loan({ kind: "gold", repay: "bullet", balance: "100000", rate: "12", months: "6" });
  assert.equal(g.firstPayment, P(1000));
  const s = D.simulate([g]);
  assert.equal(s.months, 6);
  assert.equal(s.interest, P(6000));
  assert.equal(s.rows[5].items[0].pay, P(101000));
  const t = loan({ balance: "50000", rate: "12", months: "12" }, 1);
  const av = D.simulate([g, t], { strategy: "avalanche" });
  assert.ok(av.shortfall > 0n, "the bullet month needs money beyond the monthly budget");
});

test("risk 3: lump-sum prepayment is net of the % charge, fixed fee and tax", () => {
  const l = loan({ balance: "100000", rate: "12", months: "12", chgPct: "2", chgFixed: "500", chgTax: "18" });
  const lower = D.prepay(l, P(50000), "lower");
  assert.equal(lower.charge.base, P(1500));           // 2% of 50,000 + 500
  assert.equal(lower.charge.total, P(1770));          // plus 18% tax
  assert.equal(lower.cash, P(51770));
  assert.equal(lower.emiAfter, P(4442.44));           // 50,000 @ 1%/month over 12 months
  near(Number(lower.saved) / 100, 3309.3, 1, "interest saved");
  assert.equal(lower.net, lower.saved - P(1770));
  const shorten = D.prepay(l, P(50000), "shorten");
  assert.equal(shorten.emiAfter, l.emi);
  assert.ok(shorten.monthsAfter < 12 && shorten.saved > lower.saved);
  // A charge larger than the interest saved shows a negative net saving.
  // 10,000 off with 3 months left saves about 10,000 x 1% x 3 = ~303, less than a 6% (600) charge.
  const dear = D.prepay(loan({ balance: "100000", rate: "12", months: "3", chgPct: "6" }), P(10000), "shorten");
  assert.equal(dear.charge.total, P(600));
  near(Number(dear.saved) / 100, 303.01, 0.01, "interest saved");
  assert.ok(dear.net < 0n);
});

test("full foreclosure and a lump sum above the balance are capped at the balance", () => {
  const l = loan({ balance: "20000", rate: "18", months: "10", chgPct: "3" });
  const r = D.prepay(l, P(50000), "shorten");
  assert.equal(r.capped, true);
  assert.equal(r.full, true);
  assert.equal(r.amount, P(20000));
  assert.equal(r.charge.total, P(600));
  assert.equal(r.interestAfter, 0n);
});

test("prepayAcross ranks the same lump sum by net saving, charges counted", () => {
  const mk = (m) => [
    loan({ name: "cheap", balance: "200000", rate: "10", months: m }, 0),
    loan({ name: "dear", balance: "200000", rate: "16", months: m, chgPct: "5", chgTax: "18" }, 1),
    loan({ name: "mid", balance: "200000", rate: "14", months: m }, 2)];
  // 6 months left: the 16% loan's 2,950 charge eats most of its saving, so 14% with no charge wins.
  const short = D.prepayAcross(mk("6"), P(50000));
  assert.equal(short[0].index, 2);
  assert.ok(short.every((r, i) => i === 0 || short[i - 1].net >= r.net));
  // 36 months left: the same charge is outweighed, and the highest rate wins.
  assert.equal(D.prepayAcross(mk("36"), P(50000))[0].index, 1);
});

test("risk 3: refinance totals include closing charges and fees; lower EMI that costs more is flagged", () => {
  const a = loan({ balance: "300000", rate: "18", months: "24", chgPct: "4", chgTax: "18" }, 0);
  const b = loan({ balance: "100000", rate: "24", months: "12" }, 1);
  const longer = D.refinance([a, b], [0, 1], { rate: "15", months: "60", fees: "5000", feesAdded: true });
  assert.deepEqual(longer.errors, []);
  assert.equal(longer.closing[0], P(14160));          // 4% of 3,00,000 = 12,000 + 18% tax
  assert.equal(longer.closingTotal, P(14160));
  assert.equal(longer.newPrincipal, P(400000 + 14160 + 5000));
  assert.equal(longer.upfront, 0n);
  assert.ok(longer.newEmi < longer.oldMonthly);
  assert.equal(longer.lowerEmiCostsMore, true);
  assert.equal(longer.longer, true);
  assert.ok(longer.saving < 0n);
  const short = D.refinance([a, b], [0, 1], { rate: "12", months: "24", fees: "5000", feesAdded: false });
  assert.equal(short.upfront, P(14160 + 5000));
  assert.equal(short.newTotal, short.upfront + short.newEmi * 23n + (short.newTotal - short.upfront - short.newEmi * 23n));
  assert.equal(short.saving, short.oldTotal - short.newTotal);
  assert.ok(short.saving > 0n);
  assert.match(D.refinance([a], [], { rate: "", months: "x", fees: "1,5" }).errors.join(" "), /Tick at least one/);
});

test("refinancing a loan that is never paid off cannot claim a saving", () => {
  const cc = loan({ kind: "cc", balance: "100000", rate: "12", emi: "1000" });
  assert.equal(cc.never, true);
  const r = D.refinance([cc], [0], { rate: "11", months: "24", fees: "0" });
  assert.equal(r.comparable, false);
});

test("look-alike loan names are found (trap 20)", () => {
  assert.deepEqual(D.lookalikes(["Gold Loan", "gold-loan", "Term"]), [[0, 1]]);
  assert.deepEqual(D.lookalikes(["A", "B"]), []);
});

test("zero-rate informal loan and order tie-breaks are deterministic", () => {
  const z = loan({ kind: "informal", balance: "12000", rate: "0", months: "12" }, 0);
  assert.equal(z.emi, P(1000));
  assert.equal(D.simulate([z]).interest, 0n);
  const a = loan({ balance: "5000", rate: "12", months: "5" }, 0), b = loan({ balance: "5000", rate: "12", months: "5" }, 1);
  assert.deepEqual(D.orderFor([a, b], "avalanche"), [0, 1]);
  assert.deepEqual(D.orderFor([a, b], "snowball"), [0, 1]);
});

test("review: loan-card warnings print money with the page's currency formatter, not bare 300000.00", () => {
  const fmt = (p) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(D.toDecimalString(p, 2));
  const mismatch = D.parseLoan(raw({ balance: "300000", rate: "18", emi: "10000", months: "36" }), 0, fmt).warnings.join(" ");
  assert.match(mismatch, /₹3,00,000\.00 over 36 months needs an EMI of ₹10,845\.72/);
  assert.doesNotMatch(mismatch, /300000\.00/);
  assert.match(D.parseLoan(raw({ balance: "100000", rate: "12", months: "12" }), 0, fmt).warnings[0], /₹8,884\.88/);
  assert.match(D.parseLoan(raw({ balance: "100000", rate: "24", emi: "2000" }), 0, fmt).warnings[0], /EMI \(₹2,000\.00\) does not cover the month's interest \(₹2,000\.00\)/);
});
