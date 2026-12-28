/* Multi-Loan Debt-Stack & Payoff Planner — pure logic, no DOM, no network.
   Money is BigInt paise/centavos (1/100 of the currency unit). Entered % rates are BigInt
   scaled by RS (4 decimal places). Interest is charged monthly on the reducing balance,
   rounded half away from zero to the paisa. Only the "what rate do these figures imply"
   search uses floating point, because a rate is not money; it never touches a currency figure.
   Works as a browser global and a CommonJS module. */
(function (root) {
  "use strict";

  var RS = 10000n;            // entered % rates carry 4 decimal places
  var HUNDRED = 100n * RS;    // 100% in rate units
  var Q = 10n ** 24n;         // fixed-point "one" for (1 + i)^n
  var MAX_LOANS = 10;
  var MAX_MONTHS = 600;
  var MAX_BAL = 10n ** 14n;
  var MAX_ANNUAL = 1000n * RS;
  var KINDS = {
    term: "Term loan", cc: "Cash credit / overdraft", equipment: "Equipment finance",
    gold: "Gold loan", bnpl: "Business BNPL", informal: "Informal / private", other: "Other"
  };
  var REPAY = { emi: "Equal monthly installments (EMI)", bullet: "Interest monthly, principal at the end" };

  // Non-negative decimal string -> BigInt with `dp` decimal places. "" -> 0n. Invalid -> null.
  // A comma is read only as a thousands separator, 1,00,000 or 100,000; "1,5" or "1,00,00" is refused.
  function parseScaled(text, dp) {
    var t = String(text == null ? "" : text).trim();
    if (t === "") return 0n;
    var m = /^([\d,]*)(?:\.(\d*))?$/.exec(t);
    if (!m) return null;
    var whole = m[1];
    if (whole.indexOf(",") >= 0) {
      if (!/^\d{1,3}(,\d{3})+$/.test(whole) && !/^\d{1,2}(,\d{2})*,\d{3}$/.test(whole)) return null;
      whole = whole.replace(/,/g, "");
    }
    if (whole === "" && !m[2]) return null;
    var frac = m[2] || "";
    var v = BigInt((whole || "0") + (frac + "0".repeat(dp)).slice(0, dp));
    if (frac.length > dp && frac.charCodeAt(dp) >= 53) v += 1n; // '5'..'9': half up
    return v;
  }
  function parseMoney(t) { return parseScaled(t, 2); }
  function parseRate(t) { return parseScaled(t, 4); }
  function isBlank(t) { return String(t == null ? "" : t).trim() === ""; }

  // Integer division rounded half away from zero. d > 0.
  function divRound(n, d) {
    if (d <= 0n) throw new RangeError("divRound: divisor must be positive");
    if (n < 0n) return -divRound(-n, d);
    return (2n * n + d) / (2n * d);
  }

  // BigInt scaled by 10^dp -> exact decimal string ("-12.34").
  function toDecimalString(v, dp) {
    var neg = v < 0n, a = neg ? -v : v, s = a.toString().padStart(dp + 1, "0");
    return (neg ? "-" : "") + s.slice(0, s.length - dp) + (dp ? "." + s.slice(s.length - dp) : "");
  }

  // Monthly rate as an exact fraction num/den, plus the nominal annual rate in RS units.
  function monthlyRate(rate4, per) {
    return { num: rate4, den: HUNDRED * (per === "year" ? 12n : 1n), annual4: rate4 * (per === "year" ? 1n : 12n) };
  }
  function interestOn(bal, r) { return divRound(bal * r.num, r.den); }

  // Level EMI for a reducing-balance loan: P * i * (1+i)^n / ((1+i)^n - 1), exact fixed point.
  function levelInstallment(principal, r, n) {
    if (r.num === 0n) return divRound(principal, BigInt(n));
    var onePlus = Q + divRound(Q * r.num, r.den), pw = Q;
    for (var k = 0; k < n; k++) pw = divRound(pw * onePlus, Q);
    return divRound(principal * r.num * pw, r.den * (pw - Q));
  }

  // Scheduled payment of an EMI loan in month k. With a known term the last installment clears
  // whatever paisa rounding left, the way a lender's last EMI is adjusted.
  function emiDue(l, k, due) { return (l.term && k >= l.term) || l.emi >= due ? due : l.emi; }

  // Pay a fixed EMI until the balance is gone. never = the EMI does not cover the interest.
  function runEmi(P, r, emi, term) {
    var bal = P, n = 0, interest = 0n, l = { emi: emi, term: term };
    while (bal > 0n) {
      var it = interestOn(bal, r);
      if (emi <= it) return { never: true, firstInterest: interestOn(P, r) };
      if (++n > MAX_MONTHS) return { never: true, tooLong: true, firstInterest: interestOn(P, r) };
      interest += it;
      bal -= emiDue(l, n, bal + it) - it;
    }
    return { never: false, months: n, interest: interest };
  }

  // The reducing rate, % a year, at which n EMIs of `emi` repay P (bisection on the monthly rate).
  function impliedAnnualRate(P, emi, n) {
    var p = Number(P), c = Number(emi);
    if (c * n <= p) return 0;
    var pv = function (i) { return i === 0 ? c * n : c * (1 - Math.pow(1 + i, -n)) / i; };
    var lo = 0, hi = 1;
    while (pv(hi) > p && hi < 1e6) hi *= 2;
    for (var it = 0; it < 200; it++) { var mid = (lo + hi) / 2; if (pv(mid) > p) lo = mid; else hi = mid; }
    return (lo + hi) / 2 * 1200;
  }

  function rateText(v4) { return toDecimalString(divRound(v4, 100n), 2).replace(/\.?0+$/, "") + "%"; }
  function notNumber(what, text) {
    return what + " \u201c" + String(text).trim() + "\u201d is not a number. Write 1,00,000 or 100,000, with a point for decimals.";
  }

  /* Charge for prepaying `amount`: (% of the amount prepaid + fixed fee), then tax on that charge. */
  function chargeOn(amount, chg) {
    if (amount <= 0n) return { base: 0n, tax: 0n, total: 0n };
    var base = divRound(amount * chg.pct4, HUNDRED) + chg.fixed;
    var tax = divRound(base * chg.tax4, HUNDRED);
    return { base: base, tax: tax, total: base + tax };
  }

  // Largest prepayment p <= bal such that p plus its charge fits in `avail`.
  function maxPrepayWithin(avail, bal, chg) {
    if (avail <= 0n || bal <= 0n) return 0n;
    var fixedT = chg.fixed + divRound(chg.fixed * chg.tax4, HUNDRED), K = HUNDRED * HUNDRED;
    if (avail <= fixedT) return 0n;
    var p = (avail - fixedT) * K / (K + chg.pct4 * (HUNDRED + chg.tax4));
    if (p > bal) p = bal;
    while (p > 0n && p + chargeOn(p, chg).total > avail) p--;
    while (p < bal && p + 1n + chargeOn(p + 1n, chg).total <= avail) p++;
    return p;
  }

  /* raw: { name, kind, repay, balance, rate, ratePer, emi, months, chgPct, chgFixed, chgTax } — strings.
     fmt (optional) formats paise for the messages, so the page can show them with their currency.
     Returns { errors, warnings, ...parsed }. */
  function parseLoan(raw, index, fmt) {
    var o = raw || {}, errors = [], warnings = [];
    var cash = typeof fmt === "function" ? fmt : function (v) { return toDecimalString(v, 2); };
    var label = String(o.name == null ? "" : o.name).trim() || "Loan " + (index + 1);
    if (!Object.prototype.hasOwnProperty.call(KINDS, o.kind)) errors.push("Choose the kind of loan.");
    if (!Object.prototype.hasOwnProperty.call(REPAY, o.repay)) errors.push("Choose how it is repaid.");

    var P = parseMoney(o.balance);
    if (P === null) errors.push(notNumber("Balance outstanding", o.balance));
    else if (P <= 0n) errors.push("Enter the balance still outstanding.");
    else if (P > MAX_BAL) errors.push("Balance is too large for this tool.");

    var rate4 = parseRate(o.rate);
    if (rate4 === null) errors.push(notNumber("Interest rate", o.rate));
    else if (isBlank(o.rate)) errors.push("Enter the interest rate (0 if it is interest-free).");
    if (o.ratePer !== "year" && o.ratePer !== "month") errors.push("Choose whether the rate is per year or per month.");
    var r = rate4 !== null && (o.ratePer === "year" || o.ratePer === "month") ? monthlyRate(rate4, o.ratePer) : null;
    if (r && r.annual4 > MAX_ANNUAL) errors.push("Interest rate looks wrong: over 1,000% a year.");

    var emi = parseMoney(o.emi), emiGiven = !isBlank(o.emi);
    if (o.repay === "emi") {
      if (emi === null) errors.push(notNumber("EMI", o.emi));
      else if (emiGiven && emi <= 0n) errors.push("EMI must be more than zero, or leave it blank.");
    }
    var mText = String(o.months == null ? "" : o.months).trim(), monthsGiven = mText !== "";
    var months = /^\d+$/.test(mText) ? parseInt(mText, 10) : NaN;
    if (monthsGiven && !(months >= 1)) errors.push("Months left must be a whole number, 1 or more.");
    else if (months > MAX_MONTHS) errors.push("This tool plans up to " + MAX_MONTHS + " months.");
    if (o.repay === "emi" && !emiGiven && !monthsGiven) errors.push("Enter the EMI, the months left, or both.");
    if (o.repay === "bullet" && !monthsGiven) errors.push("Enter the months left until the principal is due.");

    var chg = { pct4: parseRate(o.chgPct), fixed: parseMoney(o.chgFixed), tax4: parseRate(o.chgTax) };
    if (chg.pct4 === null) errors.push(notNumber("Prepayment charge %", o.chgPct));
    else if (chg.pct4 > HUNDRED) errors.push("Prepayment charge cannot be over 100%.");
    if (chg.fixed === null) errors.push(notNumber("Fixed prepayment fee", o.chgFixed));
    if (chg.tax4 === null) errors.push(notNumber("Tax on the charge %", o.chgTax));
    else if (chg.tax4 > HUNDRED) errors.push("Tax on the charge cannot be over 100%.");
    if (errors.length) return { errors: errors, warnings: [], label: label };

    var out = { errors: [], warnings: warnings, label: label, kind: o.kind, repay: o.repay, P: P, r: r,
      annual4: r.annual4, chg: chg, never: false };
    if (o.repay === "bullet") {
      out.months = months; out.emi = 0n;
      out.firstPayment = interestOn(P, r);
      return out;
    }
    if (!emiGiven) {
      emi = levelInstallment(P, r, months);
      if (emi <= 0n) return { errors: ["The balance is too small to split into " + months + " installments."], warnings: [], label: label };
      warnings.push("EMI worked out from the balance, rate and months: " + cash(emi) + ". Check it against your loan statement.");
      out.term = months; // the tool's own rounding: the last installment absorbs it
    }
    out.emi = emi;
    var run = runEmi(P, r, emi, out.term);
    if (run.never) {
      out.never = true; out.months = null;
      out.firstPayment = emi;
      warnings.push(run.tooLong
        ? "At this EMI the loan takes more than " + MAX_MONTHS + " months to clear. Check the figures."
        : "This EMI (" + cash(emi) + ") does not cover the month's interest (" + cash(run.firstInterest) +
          "), so the loan is never paid off. If it is a cash credit, overdraft or interest-only loan, choose \u201cInterest monthly, principal at the end\u201d and enter the months until it must be repaid.");
      return out;
    }
    out.months = run.months;
    out.firstPayment = emi < P + interestOn(P, r) ? emi : P + interestOn(P, r);
    if (emiGiven && monthsGiven) {
      var fit = levelInstallment(P, r, months);
      var gap = fit > emi ? fit - emi : emi - fit;
      if (Math.abs(run.months - months) >= 2 || gap * 100n > emi) {
        warnings.push("These figures do not agree. At " + rateText(r.annual4) + " a year on the reducing balance, " +
          cash(P) + " over " + months + " months needs an EMI of " + cash(fit) +
          ", and your EMI clears it in " + run.months + " months. Your EMI and months fit a reducing rate of about " +
          impliedAnnualRate(P, emi, months).toFixed(2) + "% a year. A flat rate, a stale balance or a wrong rate gives this. " +
          "This tool uses the balance, rate and EMI, so its totals are only as right as those three.");
      }
    }
    return out;
  }

  // Lowercase, letters and digits only, so "Gold Loan" and "gold-loan" are seen as one name.
  function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, ""); }
  function lookalikes(labels) {
    var seen = {}, groups = [];
    labels.forEach(function (l, i) { var k = norm(l); (seen[k] = seen[k] || []).push(i); });
    Object.keys(seen).forEach(function (k) { if (seen[k].length > 1) groups.push(seen[k]); });
    return groups;
  }

  /* Order in which extra money goes to the loans. Avalanche: highest annual rate first
     (tie: smaller balance). Snowball: smallest balance first (tie: higher rate). Fixed at the start. */
  function orderFor(loans, strategy) {
    var idx = loans.map(function (_, i) { return i; });
    var cmp = function (a, b) { return a < b ? -1 : a > b ? 1 : 0; };
    idx.sort(function (a, b) {
      var A = loans[a], B = loans[b];
      var c = strategy === "snowball" ? cmp(A.P, B.P) || cmp(B.annual4, A.annual4) : cmp(B.annual4, A.annual4) || cmp(A.P, B.P);
      return c || a - b;
    });
    return idx;
  }

  /* Month-by-month simulation of parsed loans.
     opt.strategy "none": each loan gets only its own scheduled payment.
     "avalanche" | "snowball": a fixed monthly budget (the first month's payments + opt.extra);
     what is left after the scheduled payments — and every payment freed by a closed loan — goes
     to the loans in strategy order as prepayment, charged at each loan's prepayment terms. */
  function simulate(loans, opt) {
    opt = opt || {};
    var strategy = opt.strategy || "none", extra = opt.extra || 0n;
    var st = loans.map(function (l) { return { bal: l.P, open: true, interest: 0n, charges: 0n, paid: 0n, prepaid: 0n, closedAt: null }; });
    var order = strategy === "none" ? [] : orderFor(loans, strategy);
    var budget = loans.reduce(function (s, l) { return s + l.firstPayment; }, 0n) + extra;
    var rows = [], tot = { interest: 0n, charges: 0n, paid: 0n, shortfall: 0n, unused: 0n };
    for (var k = 1; k <= MAX_MONTHS && st.some(function (s) { return s.open; }); k++) {
      var row = { k: k, items: [], interest: 0n, charges: 0n, paid: 0n, balance: 0n, closed: [], shortfall: 0n, unused: 0n }, req = 0n;
      loans.forEach(function (l, i) {
        var s = st[i], item = { pay: 0n, extra: 0n, charge: 0n, interest: 0n, bal: s.bal, open: s.open };
        row.items.push(item);
        if (!s.open) return;
        var it = interestOn(s.bal, l.r), due = s.bal + it, pay;
        if (l.repay === "bullet") pay = k >= l.months ? due : it;
        else pay = emiDue(l, k, due);
        item.interest = it; item.pay = pay;
        s.bal = due - pay; s.interest += it; s.paid += pay; req += pay;
      });
      if (strategy !== "none") {
        var avail = budget - req;
        if (avail < 0n) { row.shortfall = -avail; avail = 0n; }
        for (var j = 0; j < order.length && avail > 0n; j++) {
          var i = order[j], s = st[i];
          if (!s.open || s.bal === 0n) continue;
          var p = maxPrepayWithin(avail, s.bal, loans[i].chg);
          if (p === 0n) continue;
          var c = chargeOn(p, loans[i].chg).total;
          s.bal -= p; s.prepaid += p; s.paid += p; s.charges += c;
          row.items[i].extra = p; row.items[i].charge = c;
          avail -= p + c;
        }
      }
      loans.forEach(function (l, i) {
        var s = st[i], item = row.items[i];
        if (!s.open) return;
        item.bal = s.bal;
        row.interest += item.interest; row.charges += item.charge; row.paid += item.pay + item.extra + item.charge;
        if (s.bal === 0n) { s.open = false; s.closedAt = k; row.closed.push(i); }
      });
      row.balance = st.reduce(function (a, s) { return a + s.bal; }, 0n);
      if (strategy !== "none" && st.some(function (s) { return s.open; })) row.unused = avail;
      tot.interest += row.interest; tot.charges += row.charges; tot.paid += row.paid;
      tot.shortfall += row.shortfall; tot.unused += row.unused;
      rows.push(row);
    }
    var done = st.every(function (s) { return !s.open; });
    return { strategy: strategy, order: order, budget: strategy === "none" ? null : budget, rows: rows, done: done,
      months: rows.length, interest: tot.interest, charges: tot.charges, paid: tot.paid,
      shortfall: tot.shortfall, unused: tot.unused,
      balanceLeft: done ? 0n : rows.length ? rows[rows.length - 1].balance : 0n, perLoan: st };
  }

  // Balance-weighted nominal annual rate (RS units) of the loans' outstanding balances.
  function blendedRate(loans) {
    var w = 0n, b = 0n;
    loans.forEach(function (l) { w += l.P * l.annual4; b += l.P; });
    return b === 0n ? null : divRound(w, b);
  }

  function summary(loans) {
    var base = simulate(loans, { strategy: "none" });
    return {
      balance: loans.reduce(function (s, l) { return s + l.P; }, 0n),
      monthly: loans.reduce(function (s, l) { return s + l.firstPayment; }, 0n),
      blended4: blendedRate(loans), base: base
    };
  }

  /* Pay `amount` off loan `l` now, before the next payment. mode "shorten": keep the EMI, finish sooner.
     "lower": keep the months, lower the EMI. Charges are paid on top of the amount. */
  function prepay(l, amount, mode) {
    var p = amount > l.P ? l.P : amount, charge = chargeOn(p, l.chg);
    var before = simulate([l], { strategy: "none" });
    var res = { amount: p, capped: amount > l.P, charge: charge, cash: p + charge.total, full: p === l.P,
      emiBefore: l.repay === "bullet" ? null : l.emi, interestBefore: before.interest, monthsBefore: before.months,
      comparable: before.done };
    var after = { interest: 0n, months: 0, done: true }, emiAfter = l.repay === "bullet" ? null : 0n;
    if (p < l.P) {
      var nl = Object.assign({}, l, { P: l.P - p });
      if (l.repay === "emi" && mode === "lower" && !l.never) {
        nl.emi = levelInstallment(nl.P, l.r, l.months);
        nl.term = l.months;
      }
      if (l.repay === "emi") { nl.firstPayment = nl.emi; emiAfter = nl.emi; }
      after = simulate([nl], { strategy: "none" });
    }
    res.emiAfter = emiAfter; res.interestAfter = after.interest; res.monthsAfter = after.months;
    res.comparable = res.comparable && after.done;
    res.saved = before.interest - after.interest;
    res.net = res.saved - charge.total;
    return res;
  }

  // The same lump sum tried on each loan (keep the EMI), best net saving first.
  function prepayAcross(loans, amount) {
    var list = loans.map(function (l, i) { var r = prepay(l, amount, "shorten"); r.index = i; return r; });
    return list.sort(function (a, b) {
      if (a.comparable !== b.comparable) return a.comparable ? -1 : 1;
      return a.net > b.net ? -1 : a.net < b.net ? 1 : a.index - b.index;
    });
  }

  /* Close loans `sel` (indices) with a new reducing-rate loan.
     offer: { rate, months, fees, feesAdded } (strings / boolean): rate % a year, fees = total fees of
     the new loan incl. tax. Closing charges and fees are either paid from pocket or added to the new loan. */
  function refinance(loans, sel, offer) {
    var errors = [], o = offer || {};
    if (!sel.length) errors.push("Tick at least one loan to close.");
    var rate4 = parseRate(o.rate);
    if (rate4 === null) errors.push(notNumber("New loan rate", o.rate));
    else if (isBlank(o.rate)) errors.push("Enter the new loan's rate.");
    else if (rate4 > MAX_ANNUAL) errors.push("New loan rate looks wrong: over 1,000% a year.");
    var mText = String(o.months == null ? "" : o.months).trim(), n = /^\d+$/.test(mText) ? parseInt(mText, 10) : NaN;
    if (!(n >= 1)) errors.push("New loan months must be a whole number, 1 or more.");
    else if (n > MAX_MONTHS) errors.push("This tool plans up to " + MAX_MONTHS + " months.");
    var fees = parseMoney(o.fees);
    if (fees === null) errors.push(notNumber("Fees of the new loan", o.fees));
    if (errors.length) return { errors: errors };

    var old = sel.map(function (i) { return loans[i]; });
    var closing = old.map(function (l) { return chargeOn(l.P, l.chg).total; });
    var closingTotal = closing.reduce(function (a, b) { return a + b; }, 0n);
    var base = old.reduce(function (a, l) { return a + l.P; }, 0n);
    var newP = base + (o.feesAdded ? closingTotal + fees : 0n), upfront = o.feesAdded ? 0n : closingTotal + fees;
    var r = monthlyRate(rate4, "year"), emi = levelInstallment(newP, r, n);
    if (emi <= 0n) return { errors: ["The new loan is too small to split into " + n + " installments."] };
    var nl = { label: "New loan", repay: "emi", P: newP, r: r, annual4: r.annual4, emi: emi, firstPayment: emi, term: n,
      chg: { pct4: 0n, fixed: 0n, tax4: 0n } };
    var oldSim = simulate(old, { strategy: "none" }), newSim = simulate([nl], { strategy: "none" });
    var oldMonthly = old.reduce(function (a, l) { return a + l.firstPayment; }, 0n);
    var newTotal = upfront + newSim.paid;
    return {
      errors: [], closing: closing, closingTotal: closingTotal, fees: fees, upfront: upfront, newPrincipal: newP,
      newEmi: emi, newMonths: newSim.months, newInterest: newSim.interest, newTotal: newTotal,
      oldMonthly: oldMonthly, oldMonths: oldSim.months, oldInterest: oldSim.interest, oldTotal: oldSim.paid,
      comparable: oldSim.done, saving: oldSim.paid - newTotal,
      lowerEmiCostsMore: emi < oldMonthly && oldSim.paid < newTotal,
      longer: newSim.months > oldSim.months
    };
  }

  var api = {
    RS: RS, KINDS: KINDS, REPAY: REPAY, MAX_LOANS: MAX_LOANS, MAX_MONTHS: MAX_MONTHS,
    parseMoney: parseMoney, parseRate: parseRate, divRound: divRound, toDecimalString: toDecimalString,
    monthlyRate: monthlyRate, levelInstallment: levelInstallment, impliedAnnualRate: impliedAnnualRate,
    chargeOn: chargeOn, maxPrepayWithin: maxPrepayWithin, parseLoan: parseLoan, lookalikes: lookalikes,
    orderFor: orderFor, simulate: simulate, blendedRate: blendedRate, summary: summary,
    prepay: prepay, prepayAcross: prepayAcross, refinance: refinance
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Debt = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
