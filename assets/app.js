/* Page wiring for the debt-stack planner. Logic lives in debt.js. No network; loans stay in localStorage. */
(function () {
  "use strict";
  var D = window.Debt;
  var KEY = "omsme-debt-stack-v1";
  var LOCALE = { INR: "en-IN", PHP: "en-PH" };
  var SYM = { INR: "₹", PHP: "₱" };
  var FIELDS = ["name", "kind", "repay", "balance", "rate", "ratePer", "emi", "months", "chgPct", "chgFixed", "chgTax"];
  var PLANS = { avalanche: "Avalanche", snowball: "Snowball", none: "EMIs only" };

  var nextId = 1;
  function blankLoan() {
    var l = { id: "L" + nextId++ };
    FIELDS.forEach(function (f) { l[f] = ""; });
    l.repay = "emi";
    return l;
  }
  function blankState() {
    return { cur: "INR", loans: [blankLoan()], extra: "", plan: "avalanche",
      lump: { loan: "", amount: "", mode: "shorten" }, refi: { sel: [], rate: "", months: "", fees: "", added: false } };
  }
  function str(v) { return typeof v === "string" ? v : ""; }

  // Stored state is untrusted: keep only known fields, as strings. A damaged copy is set aside, never silently lost.
  var storageProblem = "";
  function load() {
    var text = null;
    try { text = localStorage.getItem(KEY); } catch (e) { storageProblem = "This browser blocks local storage, so your loans will not be kept after you close the page."; return blankState(); }
    if (text === null) return blankState();
    try {
      var s = JSON.parse(text);
      if (!s || !Array.isArray(s.loans)) throw new Error("shape");
      var st = blankState();
      st.cur = SYM[s.cur] ? s.cur : "INR";
      st.loans = s.loans.slice(0, D.MAX_LOANS).map(function (raw) {
        var l = blankLoan();
        FIELDS.forEach(function (f) { if (raw && typeof raw[f] === "string") l[f] = raw[f]; });
        return l;
      });
      if (!st.loans.length) st.loans = [blankLoan()];
      st.extra = str(s.extra);
      st.plan = PLANS[s.plan] ? s.plan : "avalanche";
      // Saved selections point at loan positions; ids are re-issued on load.
      var ids = st.loans.map(function (l) { return l.id; });
      if (s.lump) {
        st.lump.amount = str(s.lump.amount);
        st.lump.mode = s.lump.mode === "lower" ? "lower" : "shorten";
        var li = parseInt(s.lump.loanAt, 10);
        st.lump.loan = li >= 0 && li < ids.length ? ids[li] : "";
      }
      if (s.refi) {
        st.refi.rate = str(s.refi.rate); st.refi.months = str(s.refi.months); st.refi.fees = str(s.refi.fees);
        st.refi.added = s.refi.added === true;
        st.refi.sel = (Array.isArray(s.refi.selAt) ? s.refi.selAt : []).filter(function (i) { return Number.isInteger(i) && i >= 0 && i < ids.length; })
          .map(function (i) { return ids[i]; });
      }
      return st;
    } catch (e) {
      try { localStorage.setItem(KEY + "-damaged", text); } catch (e2) { /* nothing more we can do */ }
      storageProblem = "Your saved loans could not be read, so the page has started empty. The damaged copy is kept in this browser under \u201c" + KEY + "-damaged\u201d. Re-enter your loans from your statements.";
      return blankState();
    }
  }
  function save() {
    var ids = state.loans.map(function (l) { return l.id; });
    var out = { cur: state.cur, extra: state.extra, plan: state.plan,
      loans: state.loans.map(function (l) { var o = {}; FIELDS.forEach(function (f) { o[f] = l[f]; }); return o; }),
      lump: { amount: state.lump.amount, mode: state.lump.mode, loanAt: ids.indexOf(state.lump.loan) },
      refi: { rate: state.refi.rate, months: state.refi.months, fees: state.refi.fees, added: state.refi.added,
        selAt: state.refi.sel.map(function (id) { return ids.indexOf(id); }).filter(function (i) { return i >= 0; }) } };
    try { localStorage.setItem(KEY, JSON.stringify(out)); }
    catch (e) { showStorage("Your loans could not be saved in this browser. They will be lost when you close the page."); }
  }

  var state = load();

  /* ---------- formatting and DOM helpers ---------- */
  function money(p) {
    return new Intl.NumberFormat(LOCALE[state.cur], { style: "currency", currency: state.cur }).format(D.toDecimalString(p, 2));
  }
  function rate(v4) {
    return new Intl.NumberFormat(LOCALE[state.cur], { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(D.toDecimalString(D.divRound(v4, 100n), 2)) + "%";
  }
  function months(n) { return n === 1 ? "1 month" : n + " months"; }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function add(parent) {
    for (var k = 1; k < arguments.length; k++) {
      var c = arguments[k];
      if (c == null || c === false) continue;
      parent.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return parent;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function p(text, cls) { return el("p", cls || null, text); }
  function noteList(cls, items, lead) {
    var box = el("div", "note " + cls);
    if (lead) add(box, el("strong", null, lead));
    var ul = el("ul", "msgs");
    items.forEach(function (t) { add(ul, el("li", null, t)); });
    return add(box, ul);
  }
  // Table that stacks into labelled blocks on a phone (unless flat: short tables fit as they are). cells: string | Node.
  function table(heads, rows, numCols, cls, flat) {
    var t = el("table", "breakdown" + (flat ? "" : " stack") + (cls ? " " + cls : "")), th = el("thead"), tr = el("tr"), tb = el("tbody");
    heads.forEach(function (h, i) { var c = el("th", numCols.indexOf(i) >= 0 ? "num" : null, h); c.scope = "col"; tr.appendChild(c); });
    add(t, add(th, tr), tb);
    rows.forEach(function (r) {
      var row = el("tr", r.cls || null);
      r.cells.forEach(function (c, i) {
        var td = el("td", numCols.indexOf(i) >= 0 ? "num" : null);
        td.setAttribute("data-label", heads[i]);
        add(td, c);
        row.appendChild(td);
      });
      tb.appendChild(row);
    });
    var wrap = el("div", "tablewrap" + (cls === "plan" ? " plan-wrap" : ""));
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", heads.join(", "));
    return add(wrap, t);
  }
  function lines(arr) { var d = el("div", "lines"); arr.forEach(function (t) { add(d, el("div", null, t)); }); return d; }
  function kpi(k, v, s, main) { return add(el("div", "kpi" + (main ? " main" : "")), el("div", "k", k), el("div", "v", v), s ? el("div", "s", s) : null); }

  /* ---------- loan cards ---------- */
  var $loans = document.getElementById("loans");

  function field(loan, key, text, opts) {
    var o = opts || {}, id = loan.id + "-" + key;
    var wrap = el("div", "field");
    wrap.dataset.f = key;
    var lab = el("label", null, text);
    lab.htmlFor = id;
    if (o.hint) add(lab, " ", el("span", "hint", o.hint));
    var box = el("div", "inp" + (o.pre ? " has-pre" : "") + (o.suf ? " has-suf" : ""));
    var input;
    if (o.options) {
      input = el("select");
      o.options.forEach(function (pair) { var opt = el("option", null, pair[1]); opt.value = pair[0]; input.appendChild(opt); });
    } else {
      input = el("input");
      input.type = "text";
      input.inputMode = o.whole ? "numeric" : "decimal";
      input.autocomplete = "off";
      if (o.ph) input.placeholder = o.ph;
    }
    input.id = id;
    input.value = loan[key];
    input.dataset.id = loan.id;
    input.dataset.k = key;
    add(box, o.pre ? el("span", "pre cursym", SYM[state.cur]) : null, input, o.suf ? el("span", "suf", o.suf) : null);
    return add(wrap, lab, box);
  }

  function loanCard(loan, idx) {
    var card = el("section", "card loan");
    card.dataset.card = loan.id;
    card.setAttribute("aria-label", "Loan " + (idx + 1));
    var name = el("input");
    name.type = "text"; name.value = loan.name; name.maxLength = 60;
    name.placeholder = "Loan " + (idx + 1) + " name, e.g. Bank term loan";
    name.setAttribute("aria-label", "Name of loan " + (idx + 1));
    name.dataset.id = loan.id; name.dataset.k = "name";
    var rm = el("button", "btn ghost rm", "Remove");
    rm.type = "button"; rm.dataset.rm = loan.id;
    rm.setAttribute("aria-label", "Remove loan " + (idx + 1));
    var kinds = [["", "Choose\u2026"]].concat(Object.keys(D.KINDS).map(function (k) { return [k, D.KINDS[k]]; }));
    var repays = Object.keys(D.REPAY).map(function (k) { return [k, D.REPAY[k]]; });
    var fs = add(el("fieldset"), el("legend", null, "To prepay or close it early"),
      add(el("div", "row2"),
        field(loan, "chgPct", "Charge, % of amount prepaid", { suf: "%", ph: "0" }),
        field(loan, "chgFixed", "Fixed fee per prepayment", { pre: true, ph: "0" })),
      add(el("div", "row2"),
        field(loan, "chgTax", "Tax on the charge", { suf: "%", ph: "0", hint: "e.g. GST, check current rate" })),
      p("From your sanction letter or foreclosure statement. In India many floating-rate business loans to individuals and micro and small enterprises sanctioned or renewed from 1 January 2026 may carry no charge at all: see the rules below, and enter 0 if so.", "fine"));
    return add(card,
      add(el("div", "lhead"), name, rm),
      add(el("div", "row2"),
        field(loan, "kind", "Kind", { options: kinds }),
        field(loan, "repay", "Repaid as", { options: repays })),
      field(loan, "balance", "Balance still owed today", { pre: true, ph: "e.g. 2,50,000" }),
      add(el("div", "row2"),
        field(loan, "rate", "Interest rate", { suf: "%", ph: "e.g. 14", hint: "reducing balance" }),
        field(loan, "ratePer", "Rate is", { options: [["", "Choose\u2026"], ["year", "per year"], ["month", "per month"]] })),
      add(el("div", "row2"),
        field(loan, "emi", "EMI you pay each month", { pre: true, ph: "blank = work it out" }),
        field(loan, "months", "Months left", { whole: true, ph: "e.g. 24" })),
      fs,
      add(el("div", "msgbox"), null));
  }

  function renderCards() {
    clear($loans);
    state.loans.forEach(function (l, i) { $loans.appendChild(loanCard(l, i)); });
    document.getElementById("add").disabled = state.loans.length >= D.MAX_LOANS;
  }

  $loans.addEventListener("input", onLoanInput);
  $loans.addEventListener("change", onLoanInput);
  function onLoanInput(e) {
    var t = e.target, id = t.dataset && t.dataset.id, k = t.dataset && t.dataset.k;
    if (!id || FIELDS.indexOf(k) < 0) return;
    var loan = state.loans.filter(function (l) { return l.id === id; })[0];
    if (!loan || loan[k] === t.value) return;
    loan[k] = t.value;
    if (k === "repay" && t.value === "bullet") { loan.emi = ""; var emiIn = document.getElementById(id + "-emi"); if (emiIn) emiIn.value = ""; }
    save(); update();
  }
  $loans.addEventListener("click", function (e) {
    var id = e.target.dataset && e.target.dataset.rm;
    if (!id) return;
    var loan = state.loans.filter(function (l) { return l.id === id; })[0];
    var who = (loan && loan.name.trim()) || "this loan";
    if (!window.confirm("Remove " + who + "? Its figures will be deleted.")) return;
    state.loans = state.loans.filter(function (l) { return l.id !== id; });
    if (!state.loans.length) state.loans = [blankLoan()];
    if (state.lump.loan === id) state.lump.loan = "";
    state.refi.sel = state.refi.sel.filter(function (s) { return s !== id; });
    save(); renderCards(); update();
  });

  /* ---------- computed sections ---------- */
  var $sum = document.getElementById("sum-body"), $ord = document.getElementById("ord-body"),
    $plan = document.getElementById("plan-body"), $pre = document.getElementById("pre-body"),
    $ref = document.getElementById("ref-body"), $refPick = document.getElementById("ref-pick"),
    $lumpLoan = document.getElementById("lump-loan");

  function labels(parsed) { return parsed.map(function (x) { return x.label; }); }

  function update() {
    var parsed = state.loans.map(function (raw, i) { return D.parseLoan(raw, i, money); });
    // Per-card messages, and the EMI field only where it applies.
    state.loans.forEach(function (raw, i) {
      var card = $loans.querySelector('[data-card="' + raw.id + '"]');
      if (!card) return;
      var bullet = raw.repay === "bullet";
      card.querySelector('[data-f="emi"]').hidden = bullet;
      card.querySelector('[data-f="months"] label').firstChild.nodeValue = bullet ? "Months until the principal is due" : "Months left";
      var box = card.querySelector(".msgbox"), x = parsed[i];
      clear(box);
      if (x.errors.length) box.appendChild(noteList("errs", x.errors));
      else if (x.warnings.length) box.appendChild(noteList("warn", x.warnings));
      else if (raw.repay === "bullet") box.appendChild(p("Interest " + money(x.firstPayment) + " a month, then " + money(x.P) + " plus that month's interest in month " + x.months + ".", "fine"));
      else box.appendChild(p("Clears in " + months(x.months) + " at " + money(x.emi) + " a month.", "fine"));
    });
    var bad = parsed.map(function (x, i) { return x.errors.length ? x.label + " (" + x.errors[0] + ")" : null; }).filter(Boolean);
    var loans = bad.length ? null : parsed;
    // A fresh node per section: one node appended five times would end up in the last section only.
    var blocked = function () { return noteList("errs", bad, "Totals are held back until every loan is complete, so a missing loan cannot make the stack look smaller:"); };

    renderSummary(loans, blocked);
    renderOrder(loans, blocked);
    renderPlan(loans, blocked);
    renderPrepay(parsed, loans, blocked);
    renderRefi(parsed, loans, blocked);
  }

  function renderSummary(loans, blocked) {
    clear($sum);
    if (!loans) return add($sum, blocked());
    var s = D.summary(loans), base = s.base;
    var never = loans.filter(function (l) { return l.never; });
    var bulletMax = loans.filter(function (l) { return l.repay === "bullet"; });
    add($sum, add(el("div", "kpis"),
      kpi("Blended rate", rate(s.blended4) + " a year", "weighted by balance owed", true),
      kpi("Total owed", money(s.balance), loans.length + (loans.length === 1 ? " loan" : " loans")),
      kpi("Paid each month now", money(s.monthly), bulletMax.length ? "plus principal of interest-only loans when due" : "EMIs and interest"),
      base.done
        ? kpi("Interest still to pay", money(base.interest), "on EMIs alone, last payment in month " + base.months)
        : kpi("Interest still to pay", "No end", never.length + " loan(s) never paid off at today's EMI")));
    var rows = loans.map(function (l, i) {
      var pl = base.perLoan[i];
      var share = s.balance > 0n ? rate(D.divRound(l.P * 100n * D.RS, s.balance)) : "";
      return { cells: [l.label, rate(l.annual4), money(l.P), share,
        l.repay === "bullet" ? lines([money(l.firstPayment) + " interest", "+ " + money(l.P) + " in month " + l.months]) : money(l.firstPayment),
        l.never ? el("span", "tag-bad", "never at this EMI") : months(pl.closedAt),
        l.never ? el("span", "tag-bad", "no end") : money(pl.interest)] };
    });
    add($sum, table(["Loan", "Rate a year", "Balance", "Share", "Monthly payment", "Clears in", "Interest to go"], rows, [1, 2, 3, 4, 6]));
    var groups = D.lookalikes(labels(loans));
    if (groups.length) add($sum, noteList("warn", groups.map(function (g) {
      return "These loans have nearly the same name: " + g.map(function (i) { return "\u201c" + loans[i].label + "\u201d"; }).join(" and ") + ". If they are the same loan, remove one, or it is counted twice.";
    })));
    add($sum, p("Blended rate = \u03a3(balance \u00d7 yearly rate) \u00f7 \u03a3 balance, using the rate as entered; a monthly rate counts as 12 \u00d7 per year. It leaves out fees already paid.", "fine"));
  }

  function extraAmount() {
    var e = D.parseMoney(state.extra);
    return e;
  }

  function stratRow(name, r, best) {
    var orderTxt = r.strategy === "none" ? "Each loan on its own EMI" : r.order.map(function (i) { return currentLoans[i].label; }).join(" \u2192 ");
    return { cls: best ? "best" : null, cells: [
      add(el("span"), name, best ? el("span", "tag-ok", " \u2014 lowest total") : null), orderTxt,
      r.done ? months(r.months) : el("span", "tag-bad", "not within " + D.MAX_MONTHS + " months"),
      money(r.interest), money(r.charges),
      r.done ? money(r.paid) : add(el("span"), money(r.paid) + " and still owing ", el("span", "tag-bad", money(r.balanceLeft)))] };
  }

  var currentLoans = null;
  function renderOrder(loans, blocked) {
    clear($ord);
    currentLoans = loans;
    if (!loans) return add($ord, blocked());
    var extra = extraAmount();
    if (extra === null) return add($ord, noteList("errs", ["Extra each month \u201c" + state.extra.trim() + "\u201d is not a number. Write 5,000 or 5000, with a point for decimals."]));
    var none = D.simulate(loans, { strategy: "none" });
    var av = D.simulate(loans, { strategy: "avalanche", extra: extra });
    var sb = D.simulate(loans, { strategy: "snowball", extra: extra });
    var cands = [none, av, sb].filter(function (r) { return r.done; });
    var best = cands.reduce(function (b, r) { return b === null || r.paid < b.paid ? r : b; }, null);
    add($ord, p("Monthly budget for both plans: " + money(av.budget) + " (today's payments " + money(av.budget - extra) + " + extra " + money(extra) + ").", "fine"));
    add($ord, table(["Plan", "Order for spare money", "Debt-free in", "Interest", "Prepayment charges", "Total paid from today"],
      [stratRow("EMIs only", none, best === none), stratRow("Avalanche", av, best === av), stratRow("Snowball", sb, best === sb)], [3, 4, 5]));
    var v;
    if (!av.done && !sb.done) v = el("p", "verdict bad", "Neither plan clears all the loans within " + D.MAX_MONTHS + " months at this budget. Pay more each month, or fix a loan whose EMI does not cover its interest.");
    else if (av.done && sb.done) {
      var d = sb.paid - av.paid;
      v = el("p", "verdict", d === 0n ? "Avalanche and snowball cost the same here." :
        (d > 0n ? "Avalanche costs " + money(d) + " less than snowball" : "Snowball costs " + money(-d) + " less than avalanche") +
        " in interest and charges together" + (av.months !== sb.months ? "; avalanche is debt-free in " + months(av.months) + ", snowball in " + months(sb.months) + "." : ", and both are debt-free in " + months(av.months) + "."));
    } else v = el("p", "verdict", (av.done ? "Only avalanche" : "Only snowball") + " clears every loan within " + D.MAX_MONTHS + " months.");
    add($ord, v);
    var notes = [];
    [av, sb].forEach(function (r) {
      var n = r.strategy === "avalanche" ? "Avalanche" : "Snowball";
      if (r.shortfall > 0n) notes.push(n + ": interest-only loans fall due in months where the payments are more than your monthly budget, " + money(r.shortfall) + " in all. Plan that cash; the month-by-month table shows when.");
      if (r.unused > 0n) notes.push(n + ": " + money(r.unused) + " of spare money was not used, because a loan's fixed prepayment fee was more than the money left that month.");
    });
    if (none.shortfall > 0n) notes.push("EMIs only: interest-only loans need their principal in the month it is due.");
    if (notes.length) add($ord, noteList("warn", notes));
    add($ord, p("Prepayment charges are paid out of the spare money. Snowball and avalanche orders are fixed at the start. Ties: avalanche takes the smaller balance first, snowball the higher rate.", "fine"));
  }

  function renderPlan(loans, blocked) {
    clear($plan);
    document.querySelectorAll("#plan-pick [data-plan]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.plan === state.plan)); });
    if (!loans) return add($plan, blocked());
    var extra = extraAmount();
    if (extra === null) return add($plan, p("Fix the extra-each-month figure above first.", "fine"));
    var r = D.simulate(loans, { strategy: state.plan, extra: extra });
    var rows = r.rows.map(function (row) {
      var ls = [];
      row.items.forEach(function (it, i) {
        if (!it.open) return;
        var t = loans[i].label + ": " + money(it.pay);
        if (it.extra > 0n) t += " + " + money(it.extra) + " extra";
        if (row.closed.indexOf(i) >= 0) t += " \u2014 closed";
        ls.push(t);
      });
      if (row.shortfall > 0n) ls.push("Needs " + money(row.shortfall) + " beyond the monthly budget");
      if (row.unused > 0n) ls.push(money(row.unused) + " spare, not used");
      return { cells: ["Month " + row.k, lines(ls), money(row.interest), money(row.charges), money(row.balance)] };
    });
    add($plan, p(PLANS[state.plan] + (r.done ? ": debt-free in " + months(r.months) + ", " + money(r.paid) + " paid in all." :
      ": not debt-free within " + D.MAX_MONTHS + " months; " + money(r.balanceLeft) + " still owed at the end."), r.done ? "verdict" : "verdict bad"));
    if (r.shortfall > 0n) {
      var when = r.rows.filter(function (row) { return row.shortfall > 0n; }).map(function (row) { return "month " + row.k; });
      add($plan, noteList("warn", ["This plan needs " + money(r.shortfall) + " beyond the monthly budget, in " + when.join(", ") + ", when interest-only loans fall due. Without that cash the plan does not hold."]));
    }
    add($plan, table(["Month", "Payments", "Interest", "Charges", "Balance left"], rows, [2, 3, 4], "plan"));
  }

  // Rebuilt only when the choices change, so a keyboard user does not lose focus mid-choice.
  function setOptions(select, pairs, value) {
    var sig = JSON.stringify(pairs);
    if (select.dataset.sig === sig) { select.value = value; if (select.value !== value) select.value = ""; return; }
    select.dataset.sig = sig;
    clear(select);
    pairs.forEach(function (pr) { var o = el("option", null, pr[1]); o.value = pr[0]; select.appendChild(o); });
    select.value = pairs.some(function (pr) { return pr[0] === value; }) ? value : "";
  }

  function renderPrepay(parsed, loans, blocked) {
    clear($pre);
    setOptions($lumpLoan, [["", "Choose a loan\u2026"]].concat(state.loans.map(function (raw, i) { return [raw.id, parsed[i].label]; })), state.lump.loan);
    if (state.lump.loan !== $lumpLoan.value) state.lump.loan = $lumpLoan.value;
    document.querySelectorAll("#lump-mode [data-mode]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.mode === state.lump.mode)); });
    if (!loans) return add($pre, blocked());
    var amt = D.parseMoney(state.lump.amount);
    if (amt === null) return add($pre, noteList("errs", ["Lump sum \u201c" + state.lump.amount.trim() + "\u201d is not a number. Write 1,00,000 or 100,000, with a point for decimals."]));
    if (amt <= 0n) return add($pre, p("Enter a lump sum to see what it saves.", "fine"));
    var idx = state.loans.map(function (l) { return l.id; }).indexOf(state.lump.loan);
    if (idx >= 0) {
      var l = loans[idx], r = D.prepay(l, amt, state.lump.mode);
      if (!r.comparable) add($pre, el("p", "verdict bad", l.label + " is never paid off at its EMI, so what a prepayment saves cannot be worked out. Fix its EMI or enter it as interest-only with a due month."));
      else {
        add($pre, el("p", r.net > 0n ? "verdict" : "verdict bad", r.net > 0n
          ? "Saves " + money(r.net) + " net, after a " + money(r.charge.total) + " charge."
          : "Costs " + money(-r.net) + " more than it saves: the " + money(r.charge.total) + " charge is bigger than the " + money(r.saved) + " interest saved."));
        if (r.capped) add($pre, p("Only " + money(r.amount) + " is needed to close " + l.label + "; the rest of the lump sum is not used here.", "fine"));
        var kv = [
          ["Cash needed now", money(r.cash), "prepayment " + money(r.amount) + " + charge " + money(r.charge.total)],
          ["Charge", money(r.charge.total), money(r.charge.base) + " + tax " + money(r.charge.tax)],
          ["Interest still to pay", money(r.interestBefore) + " \u2192 " + money(r.interestAfter), ""],
          ["Interest saved", money(r.saved), ""],
          ["Net saving", money(r.net), "interest saved \u2212 charge"],
          ["Months left", months(r.monthsBefore) + " \u2192 " + (r.full ? "closed today" : months(r.monthsAfter)), ""]];
        if (r.emiBefore !== null && !r.full) kv.push(["EMI", money(r.emiBefore) + " \u2192 " + money(r.emiAfter), ""]);
        add($pre, table(["Item", "Figure"], kv.map(function (x) {
          return { cells: [x[0], x[2] ? add(el("div"), x[1], el("div", "fine", x[2])) : x[1]] };
        }), [1], "kv", true));
      }
    } else add($pre, p("Choose a loan above to see the full effect on it.", "fine"));
    if (loans.length > 1) {
      var list = D.prepayAcross(loans, amt);
      add($pre, el("h3", null, "Where this lump sum saves the most"));
      add($pre, table(["Loan", "Amount used", "Charge", "Interest saved", "Net saving"], list.map(function (x, k) {
        var lbl = loans[x.index].label;
        return { cls: k === 0 && x.comparable ? "best" : null, cells: [
          add(el("span"), lbl, k === 0 && x.comparable ? el("span", "tag-ok", " \u2014 most") : null),
          money(x.amount), money(x.charge.total),
          x.comparable ? money(x.saved) : el("span", "tag-bad", "never paid off, cannot compare"),
          x.comparable ? money(x.net) : "" ] };
      }), [1, 2, 3, 4]));
      add($pre, p("Each row pays the lump sum (or the whole balance, if smaller) off that loan alone and keeps its EMI. The highest rate does not always win: a charge, or a loan with only a few months left, can change the order.", "fine"));
    }
  }

  function renderRefi(parsed, loans, blocked) {
    var sig = JSON.stringify(state.loans.map(function (raw, i) { return [raw.id, parsed[i].label]; }));
    if ($refPick.dataset.sig !== sig) { $refPick.dataset.sig = sig; clear($refPick); }
    else $refPick.querySelectorAll("input").forEach(function (b) { b.checked = state.refi.sel.indexOf(b.dataset.ref) >= 0; });
    if (!$refPick.firstChild) state.loans.forEach(function (raw, i) {
      var id = "ref-" + raw.id, box = el("input");
      box.type = "checkbox"; box.id = id; box.dataset.ref = raw.id;
      box.checked = state.refi.sel.indexOf(raw.id) >= 0;
      var lab = add(el("label"), box, " " + parsed[i].label);
      lab.htmlFor = id;
      $refPick.appendChild(lab);
    });
    clear($ref);
    if (!loans) return add($ref, blocked());
    var anyInput = state.refi.rate.trim() || state.refi.months.trim() || state.refi.fees.trim() || state.refi.sel.length;
    if (!anyInput) return add($ref, p("Tick the loans and enter the offer to compare.", "fine"));
    var ids = state.loans.map(function (l) { return l.id; });
    var sel = state.refi.sel.map(function (id) { return ids.indexOf(id); }).filter(function (i) { return i >= 0; }).sort(function (a, b) { return a - b; });
    var r = D.refinance(loans, sel, { rate: state.refi.rate, months: state.refi.months, fees: state.refi.fees, feesAdded: state.refi.added });
    if (r.errors.length) return add($ref, noteList("errs", r.errors));
    if (!r.comparable) return add($ref, el("p", "verdict bad", "At least one ticked loan is never paid off at its EMI, so the totals cannot be compared. Fix that loan first."));
    var v = r.saving > 0n
      ? "Saves " + money(r.saving) + " in total" + (r.longer ? ", but you pay for " + months(r.newMonths - r.oldMonths) + " longer." : ".")
      : "Costs " + money(-r.saving) + " more in total" + (r.lowerEmiCostsMore ? ". The EMI is lower, but you pay for longer or at a higher rate, and that costs more than it saves." : ".");
    add($ref, el("p", r.saving > 0n ? "verdict" : "verdict bad", v));
    add($ref, table(["Item", "Keep these loans", "Take the new loan"], [
      { cells: ["Paid each month", money(r.oldMonthly), money(r.newEmi)] },
      { cells: ["Months until clear", months(r.oldMonths), months(r.newMonths)] },
      { cells: ["Amount borrowed", "\u2014", money(r.newPrincipal)] },
      { cells: ["Interest", money(r.oldInterest), money(r.newInterest)] },
      { cells: ["Foreclosure charges + new fees", "\u2014", money(r.closingTotal + r.fees) + (state.refi.added ? " (in the loan)" : " (paid now)")] },
      { cells: ["Total paid from today", money(r.oldTotal), money(r.newTotal)], cls: "best" }], [1, 2], "kv", true));
    add($ref, p("Foreclosure charges: " + sel.map(function (i, k) { return loans[i].label + " " + money(r.closing[k]); }).join(", ") + ". Totals are not discounted for the time value of money.", "fine"));
  }

  /* ---------- controls ---------- */
  function showStorage(msg) { var n = document.getElementById("storage-note"); n.textContent = msg; n.hidden = !msg; }

  function setCurrency(cur) {
    state.cur = cur;
    document.querySelectorAll("[data-cur]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.cur === cur)); });
    document.querySelectorAll(".cursym").forEach(function (s) { s.textContent = SYM[cur]; });
  }
  document.querySelectorAll("[data-cur]").forEach(function (b) {
    b.addEventListener("click", function () { setCurrency(b.dataset.cur); save(); update(); });
  });
  document.getElementById("add").addEventListener("click", function () {
    if (state.loans.length >= D.MAX_LOANS) return;
    state.loans.push(blankLoan()); save(); renderCards(); update();
    $loans.lastElementChild.querySelector("input").focus();
  });
  document.getElementById("print").addEventListener("click", function () { window.print(); });
  document.getElementById("clear").addEventListener("click", function () {
    if (!window.confirm("Delete every loan and figure on this page? This cannot be undone.")) return;
    var cur = state.cur;
    state = blankState(); state.cur = cur;
    save(); bindStatic(); renderCards(); update();
  });
  document.querySelectorAll("#plan-pick [data-plan]").forEach(function (b) {
    b.addEventListener("click", function () { state.plan = b.dataset.plan; save(); update(); });
  });
  document.querySelectorAll("#lump-mode [data-mode]").forEach(function (b) {
    b.addEventListener("click", function () { state.lump.mode = b.dataset.mode; save(); update(); });
  });
  function bindInput(id, get, set) {
    var n = document.getElementById(id);
    n.value = get();
    n.oninput = function () { set(n.value); save(); update(); };
  }
  function bindStatic() {
    bindInput("extra", function () { return state.extra; }, function (v) { state.extra = v; });
    bindInput("lump", function () { return state.lump.amount; }, function (v) { state.lump.amount = v; });
    bindInput("ref-rate", function () { return state.refi.rate; }, function (v) { state.refi.rate = v; });
    bindInput("ref-months", function () { return state.refi.months; }, function (v) { state.refi.months = v; });
    bindInput("ref-fees", function () { return state.refi.fees; }, function (v) { state.refi.fees = v; });
    var added = document.getElementById("ref-added");
    added.checked = state.refi.added;
    added.onchange = function () { state.refi.added = added.checked; save(); update(); };
    setCurrency(state.cur);
  }
  $lumpLoan.addEventListener("change", function () { state.lump.loan = $lumpLoan.value; save(); update(); });
  $refPick.addEventListener("change", function (e) {
    var id = e.target.dataset && e.target.dataset.ref;
    if (!id) return;
    state.refi.sel = state.refi.sel.filter(function (s) { return s !== id; });
    if (e.target.checked) state.refi.sel.push(id);
    save(); update();
  });

  showStorage(storageProblem);
  bindStatic();
  renderCards();
  update();
})();
