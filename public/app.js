(function () {
  'use strict';

  var POLL_MS = 3000;
  var CODE_KEY = 'dhaba_entry_code';

  var el = {
    nowNumber: document.getElementById('nowNumber'),
    nowSub: document.getElementById('nowSub'),
    liveBadge: document.getElementById('liveBadge'),
    liveDot: document.getElementById('liveDot'),
    liveText: document.getElementById('liveText'),
    scanCard: document.getElementById('scanCard'),
    pausedCard: document.getElementById('pausedCard'),
    myCard: document.getElementById('myCard'),
    myLabel: document.getElementById('myLabel'),
    myNumber: document.getElementById('myNumber'),
    myPill: document.getElementById('myPill'),
    myAhead: document.getElementById('myAhead'),
    myOrder: document.getElementById('myOrder'),
    menuCard: document.getElementById('menuCard'),
    menuLabel: document.getElementById('menuLabel'),
    menuTotal: document.getElementById('menuTotal'),
    menuList: document.getElementById('menuList'),
    menuEmpty: document.getElementById('menuEmpty'),
    subziLine: document.getElementById('subziLine'),
    rotiNote: document.getElementById('rotiNote'),
    receipt: document.getElementById('receipt'),
    receiptMeta: document.getElementById('receiptMeta'),
    receiptLines: document.getElementById('receiptLines'),
    receiptTotal: document.getElementById('receiptTotal'),
    printReceiptBtn: document.getElementById('printReceiptBtn'),
    getCard: document.getElementById('getCard'),
    getBtn: document.getElementById('getTokenBtn'),
    getHint: document.getElementById('getHint'),
    alertBox: document.getElementById('alertBox'),
    stamp: document.getElementById('stamp')
  };

  /* ---------- device id ---------- */

  function deviceId() {
    var key = 'dhaba_device_id';
    var id = null;
    try { id = localStorage.getItem(key); } catch (e) { id = null; }
    if (!id) {
      id = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID().replace(/-/g, '')
        : 'dev' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      try { localStorage.setItem(key, id); } catch (e) {}
    }
    return id;
  }

  /* ---------- entry code from the QR ---------- */

  function codeFromUrl() {
    try { return new URLSearchParams(window.location.search).get('k') || ''; } catch (e) { return ''; }
  }

  function codeSaved() {
    try {
      var s = JSON.parse(localStorage.getItem(CODE_KEY) || 'null');
      return (s && s.code) || '';
    } catch (e) { return ''; }
  }

  function rememberCode(code) {
    try { localStorage.setItem(CODE_KEY, JSON.stringify({ code: code })); } catch (e) {}
  }

  function forgetCode() {
    try { localStorage.removeItem(CODE_KEY); } catch (e) {}
  }

  var DEVICE = deviceId();
  var CODE = codeFromUrl() || codeSaved();
  var busy = false;
  var timer = null;
  var delay = POLL_MS;

  var subzi = { name: '' };
  var rotiLimit = 10;
  var myRotis = 0;          // rotis already on my token
  var menu = [];            // dishes from the server
  var menuSignature = '';   // rebuild the list only when the menu really changed
  var picked = {};          // dishId -> qty

  /* ---------- small helpers ---------- */

  function money(n) {
    var v = Math.round((Number(n) || 0) * 100) / 100;
    return '\u20b9' + (v % 1 === 0 ? String(v) : v.toFixed(2));
  }

  function pickedTotal() {
    var sum = 0;
    for (var i = 0; i < menu.length; i++) {
      var q = picked[menu[i].id] || 0;
      if (q) sum += menu[i].price * q;
    }
    return Math.round(sum * 100) / 100;
  }

  function pickedItems() {
    var out = [];
    for (var i = 0; i < menu.length; i++) {
      var q = picked[menu[i].id] || 0;
      if (q > 0) out.push({ id: menu[i].id, qty: q });
    }
    return out;
  }

  function rotiInPick() {
    var n = 0;
    for (var i = 0; i < menu.length; i++) {
      if (menu[i].isRoti) n += picked[menu[i].id] || 0;
    }
    return n;
  }

  function rotiLeft() {
    return Math.max(0, rotiLimit - myRotis);
  }

  function paintRotiNote() {
    var hasRoti = menu.some(function (d) { return d.isRoti; });
    if (!hasRoti) { el.rotiNote.className = 'roti-note hidden'; return; }
    var used = myRotis + rotiInPick();
    var left = Math.max(0, rotiLimit - used);
    el.rotiNote.className = 'roti-note' + (left === 0 ? ' full' : '');
    el.rotiNote.textContent = 'Rotis: ' + used + ' of ' + rotiLimit +
      (left === 0 ? ' - limit reached' : ' (' + left + ' left)');
  }

  function clearPicked() {
    picked = {};
    var nums = el.menuList.querySelectorAll('.qty-num');
    for (var i = 0; i < nums.length; i++) nums[i].textContent = '0';
    var rows = el.menuList.querySelectorAll('.menu-row');
    for (var j = 0; j < rows.length; j++) rows[j].className = 'menu-row';
    paintTotal();
  }

  function setBar(on) {
    el.getCard.className = 'action-bar' + (on ? '' : ' hidden');
  }

  /* ---------- "it's your turn" alert: beep, buzz, notification ---------- */

  var audioCtx = null;
  var lastStatusSeen = null;
  var alertsWanted = false;

  function ensureAudio() {
    try {
      if (!audioCtx) {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) audioCtx = new Ctx();
      }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {}
  }

  function chime() {
    if (!audioCtx) return;
    try {
      var t = audioCtx.currentTime;
      [880, 1174, 880].forEach(function (freq, i) {
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        var start = t + i * 0.24;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.28, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(start);
        osc.stop(start + 0.24);
      });
    } catch (e) {}
  }

  function pushNote(title, body) {
    try {
      if (window.Notification && Notification.permission === 'granted') {
        new Notification(title, { body: body, tag: 'dhaba-token' });
      }
    } catch (e) {}
  }

  function askForAlerts() {
    try {
      if (window.Notification && Notification.permission === 'default') {
        Notification.requestPermission().then(function (p) {
          alertsWanted = (p === 'granted');
        });
      }
    } catch (e) {}
  }

  function fireTurnAlert(mine) {
    if (navigator.vibrate) navigator.vibrate([220, 120, 220, 120, 380]);
    chime();
    pushNote('Token #' + mine.number + ' - it is your turn', "Aunty's Dhaba: please come to the counter now.");
  }

  function showAlert(msg) {
    if (!msg) { el.alertBox.className = 'alert'; el.alertBox.textContent = ''; return; }
    el.alertBox.className = 'alert show';
    el.alertBox.textContent = msg;
  }

  function setLive(ok, text) {
    el.liveBadge.className = ok ? 'live' : 'live off';
    el.liveDot.className = ok ? 'dot' : 'dot off';
    el.liveText.textContent = text;
  }

  function statusText(status) {
    if (status === 'waiting') return 'Waiting';
    if (status === 'serving') return 'Your turn - come to the counter';
    if (status === 'served') return 'Served - thank you';
    if (status === 'skipped') return 'Skipped';
    if (status === 'cancelled') return 'Cancelled';
    return status;
  }

  function statusClass(status) {
    if (status === 'serving') return 'pill serving';
    if (status === 'served') return 'pill done';
    if (status === 'skipped' || status === 'cancelled') return 'pill bad';
    return 'pill';
  }

  /* ---------- menu list ---------- */

  function buildMenu(list) {
    el.menuList.textContent = '';
    if (!list.length) {
      el.menuEmpty.className = 'hint';
      return;
    }
    el.menuEmpty.className = 'hint hidden';

    list.forEach(function (dish) {
      var row = document.createElement('div');
      row.className = 'menu-row';
      row.setAttribute('data-id', dish.id);

      var info = document.createElement('div');
      info.className = 'menu-info';
      var name = document.createElement('div');
      name.className = 'menu-name';
      name.textContent = dish.name;
      var price = document.createElement('div');
      price.className = 'menu-price';
      price.textContent = money(dish.price);
      info.appendChild(name);
      info.appendChild(price);

      var qty = document.createElement('div');
      qty.className = 'qty';
      var dec = document.createElement('button');
      dec.type = 'button';
      dec.className = 'qty-btn';
      dec.setAttribute('data-act', 'dec');
      dec.textContent = '\u2212';
      var num = document.createElement('span');
      num.className = 'qty-num';
      num.textContent = String(picked[dish.id] || 0);
      var inc = document.createElement('button');
      inc.type = 'button';
      inc.className = 'qty-btn';
      inc.setAttribute('data-act', 'inc');
      inc.textContent = '+';
      qty.appendChild(dec);
      qty.appendChild(num);
      qty.appendChild(inc);

      row.appendChild(info);
      row.appendChild(qty);
      el.menuList.appendChild(row);
    });
  }

  el.menuList.addEventListener('click', function (e) {
    var btn = e.target.closest('.qty-btn');
    if (!btn) return;
    var row = btn.closest('.menu-row');
    if (!row) return;
    var id = row.getAttribute('data-id');
    var act = btn.getAttribute('data-act');
    var dish = null;
    for (var i = 0; i < menu.length; i++) if (menu[i].id === id) dish = menu[i];
    var q = picked[id] || 0;

    if (act === 'inc' && dish && dish.isRoti && rotiInPick() + 1 > rotiLeft()) {
      if (navigator.vibrate) navigator.vibrate([12, 40, 12]);
      showAlert('Roti limit is ' + rotiLimit + ' per token - you cannot add more rotis.');
      paintRotiNote();
      return;
    }
    if (act !== 'inc') showAlert('');

    q = act === 'inc' ? Math.min(30, q + 1) : Math.max(0, q - 1);
    if (q === 0) delete picked[id]; else picked[id] = q;
    row.querySelector('.qty-num').textContent = String(q);
    row.className = 'menu-row' + (q > 0 ? ' on' : '');
    if (navigator.vibrate) navigator.vibrate(8);
    paintTotal();
  });

  /* ---------- button label ---------- */

  var mode = 'none';   // none | get | add

  function paintTotal() {
    var total = pickedTotal();
    var count = pickedItems().length;
    el.menuTotal.textContent = 'Total ' + money(total);

    if (mode === 'none') return;
    var base = mode === 'add' ? 'Add to my order' : 'Get My Token';
    el.getBtn.textContent = total > 0 ? base + ' \u00b7 ' + money(total) : base;
    el.getBtn.disabled = total <= 0 || !el.getBtn.getAttribute('data-open');
    if (mode === 'get') {
      el.getHint.textContent = total > 0
        ? 'One token per phone per day. Pick your dishes, then tap the button.'
        : 'Pick at least one dish to get a token.';
    } else {
      el.getHint.textContent = total > 0
        ? 'These dishes will be added to your token. Pay at the counter.'
        : 'We will beep your phone when it is your turn. Add more dishes if you want.';
    }
    if (count === 0 && mode === 'get') el.getBtn.disabled = true;
    paintRotiNote();
  }

  /* ---------- render ---------- */

  function renderOrder(mine) {
    el.myOrder.textContent = '';
    var items = mine.items || [];
    if (!items.length) return;
    items.forEach(function (it) {
      var line = document.createElement('div');
      line.className = 'order-line';
      var l = document.createElement('span');
      l.textContent = it.qty + ' \u00d7 ' + it.name;
      var r = document.createElement('span');
      r.textContent = money(it.price * it.qty);
      line.appendChild(l);
      line.appendChild(r);
      el.myOrder.appendChild(line);
    });
    var total = document.createElement('div');
    total.className = 'order-total';
    var a = document.createElement('span');
    a.textContent = 'Total';
    var b = document.createElement('span');
    b.textContent = money(mine.total || 0);
    total.appendChild(a);
    total.appendChild(b);
    el.myOrder.appendChild(total);
  }

  function renderReceipt(mine) {
    if (!mine || mine.status !== 'served') {
      el.receipt.className = 'receipt hidden';
      el.myOrder.className = 'order-lines';
      return;
    }
    el.receipt.className = 'receipt';
    // the receipt repeats the order, so hide the plain list once it is served
    el.myOrder.className = 'order-lines hidden';

    var when = '';
    try {
      when = new Date(mine.orderUpdatedAt || Date.now()).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: true
      });
    } catch (e) { when = ''; }

    el.receiptMeta.textContent = 'Token #' + mine.number + ' \u00b7 ' + when;

    el.receiptLines.textContent = '';
    (mine.items || []).forEach(function (it) {
      var line = document.createElement('div');
      line.className = 'receipt-line';
      var l = document.createElement('span');
      l.textContent = it.qty + ' \u00d7 ' + it.name;
      var r = document.createElement('span');
      r.textContent = money(it.price * it.qty);
      line.appendChild(l);
      line.appendChild(r);
      el.receiptLines.appendChild(line);
    });

    el.receiptTotal.textContent = money(mine.total || 0);
  }

  function render(state) {
    if (!state || !state.ok) return;

    el.stamp.textContent = "Aunty's Dhaba  \u00b7  " + state.stamp;
    el.pausedCard.className = 'card paused-card hidden';

    if (state.nowServing) {
      el.nowNumber.textContent = '#' + state.nowServing;
      el.nowNumber.className = 'now-number';
      el.nowSub.textContent = state.waitingCount
        ? state.waitingCount + ' more waiting'
        : 'No one else in the queue';
    } else {
      el.nowNumber.textContent = state.isOpen ? '--' : 'Closed';
      el.nowNumber.className = 'now-number empty';
      el.nowSub.textContent = state.isOpen ? 'Nobody is being served yet' : 'Closed for today';
    }

    var paused = !!state.paused;
    setLive(state.isOpen && !paused, !state.isOpen ? 'Closed' : (paused ? 'Paused' : 'Live'));

    // the scanned code is good for today only
    if (state.scanOk) {
      if (CODE) rememberCode(CODE);
    } else if (CODE) {
      CODE = '';
      forgetCode();
    }

    subzi = state.subzi || { name: '' };
    rotiLimit = typeof state.rotiLimit === 'number' ? state.rotiLimit : 10;

    if (subzi.name) {
      el.subziLine.className = 'subzi-line';
      el.subziLine.textContent = "Today's subzi: " + subzi.name;
    } else {
      el.subziLine.className = 'subzi-line hidden';
    }

    menu = state.menu || [];
    var sig = JSON.stringify(menu);
    if (sig !== menuSignature) {
      menuSignature = sig;
      buildMenu(menu);
    }

    var mine = state.myToken;
    var editable = !!mine && (mine.status === 'waiting' || mine.status === 'serving');

    /* ---- my token card ---- */
    myRotis = 0;
    if (mine) {
      (mine.items || []).forEach(function (it) { if (it.isRoti) myRotis += it.qty; });
      el.myCard.className = 'card my-card';
      el.myLabel.textContent = 'Your Token';
      el.myNumber.textContent = '#' + mine.number;
      el.myPill.className = statusClass(mine.status);
      el.myPill.textContent = statusText(mine.status);

      if (mine.status === 'serving') {
        el.myAhead.innerHTML = '<strong>It is your turn.</strong> Please come to the counter now.';
        if (lastStatusSeen !== null && lastStatusSeen !== 'serving') fireTurnAlert(mine);
      } else if (mine.status === 'waiting') {
        el.myAhead.innerHTML = mine.ahead > 0
          ? '<strong>' + mine.ahead + '</strong> ' +
            (mine.ahead === 1 ? 'person is' : 'people are') + ' ahead of you.<br>Stay close - we call one at a time.'
          : 'You are next in line.';
      } else if (mine.status === 'served') {
        el.myAhead.innerHTML = 'Hope you enjoyed your meal.<br>This order is closed - nothing more can be added.<br>One token per phone per day.';
      } else if (mine.status === 'skipped') {
        el.myAhead.innerHTML = 'You were marked as not present.<br>Please ask at the counter.';
      } else {
        el.myAhead.innerHTML = 'This token was cancelled.<br>Please ask at the counter.';
      }
      renderOrder(mine);
      renderReceipt(mine);
      lastStatusSeen = mine.status;
    } else {
      lastStatusSeen = null;
      el.receipt.className = 'receipt hidden';
      el.myCard.className = 'card my-card hidden';
    }

    /* ---- counter paused: no new orders, the queue is kept ---- */
    if (state.isOpen && paused) {
      el.pausedCard.className = 'card paused-card';
      el.scanCard.className = 'card scan-card hidden';
      el.menuCard.className = 'card hidden';
      setBar(true);
      mode = 'none';
      el.getBtn.disabled = true;
      el.getBtn.removeAttribute('data-open');
      el.getBtn.textContent = 'Ordering paused';
      el.getHint.textContent = mine
        ? 'You can add dishes when the counter resumes. Your token stays as it is.'
        : 'Please wait a moment - ordering will open again shortly.';
      showAlert('');
      return;
    }

    /* ---- scan gate / closed ---- */
    if (!state.isOpen) {
      el.scanCard.className = 'card scan-card hidden';
      el.menuCard.className = 'card hidden';
      setBar(true);
      mode = 'none';
      el.getBtn.disabled = true;
      el.getBtn.removeAttribute('data-open');
      el.getBtn.textContent = 'Counter Closed';
      el.getHint.textContent = 'The counter is closed for today.';
      showAlert('');
      return;
    }

    if (!state.scanOk && !mine) {
      el.scanCard.className = 'card scan-card';
      el.menuCard.className = 'card hidden';
      setBar(false);
      return;
    }
    el.scanCard.className = 'card scan-card hidden';

    /* ---- menu + action button ---- */
    var showMenu = editable || (!mine && menu.length > 0);
    if (!menu.length) {
      // nothing on the menu yet: no token can be taken
      el.menuCard.className = 'card';
      el.menuEmpty.className = 'hint';
      setBar(true);
      mode = 'none';
      el.getBtn.disabled = true;
      el.getBtn.removeAttribute('data-open');
      el.getBtn.textContent = 'Menu not ready';
      el.getHint.textContent = 'The counter has not put dishes on the menu yet.';
      showAlert('');
      return;
    }

    el.menuCard.className = showMenu ? 'card' : 'card hidden';
    el.menuEmpty.className = 'hint hidden';

    if (!mine) {
      mode = 'get';
      el.menuLabel.textContent = 'Menu';
      setBar(true);
      el.getBtn.setAttribute('data-open', '1');
      el.getBtn.disabled = pickedTotal() <= 0;
      paintTotal();
      showAlert('');
      return;
    }

    if (editable) {
      mode = 'add';
      el.menuLabel.textContent = 'Add more dishes';
      setBar(true);
      el.getBtn.setAttribute('data-open', '1');
      el.getBtn.disabled = pickedTotal() <= 0;
      paintTotal();
      showAlert('');
      return;
    }

    // token cancelled or skipped: order is closed
    mode = 'none';
    el.menuCard.className = 'card hidden';
    setBar(false);
  }

  /* ---------- network ---------- */

  function fetchState() {
    var url = '/api/state?device=' + encodeURIComponent(DEVICE) + '&k=' + encodeURIComponent(CODE);
    return fetch(url, { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        setLive(true, 'Live');
        render(data);
        delay = POLL_MS;
        return data;
      })
      .catch(function () {
        delay = Math.min(Math.round(delay * 2), 30000);
        setLive(false, 'Offline');
        el.nowSub.textContent = 'Reconnecting...';
      });
  }

  function submit() {
    if (busy) return;
    var items = pickedItems();
    if (!items.length) return;

    // a tap is a user gesture: unlock sound and ask for notification permission
    ensureAudio();
    askForAlerts();

    busy = true;
    el.getBtn.disabled = true;
    var label = el.getBtn.textContent;
    el.getBtn.textContent = 'Please wait...';
    showAlert('');

    var path = mode === 'add' ? '/api/order/add' : '/api/token';
    fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device: DEVICE, key: CODE, items: items })
    })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
      .then(function (res) {
        busy = false;
        el.getBtn.textContent = label;
        if (!res.body.ok) {
          if (res.body.error === 'scan_required') {
            CODE = '';
            forgetCode();
            fetchState();
            return;
          }
          showAlert(res.body.message || 'Could not do that. Please try again.');
          el.getBtn.disabled = false;
          return;
        }
        if (navigator.vibrate) navigator.vibrate(40);
        clearPicked();
        render(res.body.state);
      })
      .catch(function () {
        busy = false;
        el.getBtn.disabled = false;
        el.getBtn.textContent = label;
        showAlert('No internet. Please try again.');
      });
  }

  function loop() {
    if (timer) { clearTimeout(timer); timer = null; }
    fetchState().then(function () {
      timer = setTimeout(loop, delay);
    });
  }

  el.getBtn.addEventListener('click', submit);

  el.printReceiptBtn.addEventListener('click', function () {
    document.body.classList.add('print-receipt');
    window.print();
  });

  window.addEventListener('afterprint', function () {
    document.body.classList.remove('print-receipt');
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (timer) clearTimeout(timer);
      timer = null;
    } else {
      delay = POLL_MS;
      loop();
    }
  });

  loop();
})();
