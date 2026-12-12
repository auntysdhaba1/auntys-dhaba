(function () {
  'use strict';

  var POLL_MS = 3000;
  var SESSION_KEY = 'dhaba_admin_session';

  var $ = function (id) { return document.getElementById(id); };

  var pinScreen = $('pinScreen');
  var dashScreen = $('dashScreen');
  var pinDots = $('pinDots').children;
  var pinError = $('pinError');
  var keypad = $('keypad');

  var session = null;
  var pin = '';
  var filter = 'queue';
  var timer = null;
  var lastState = null;
  var busy = false;

  /* ------------------------------------------------------------------ */
  /* api                                                                 */
  /* ------------------------------------------------------------------ */

  function api(path, method, body) {
    var opts = {
      method: method || 'GET',
      headers: { 'x-admin-token': session || '' },
      cache: 'no-store'
    };
    if (body) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (r) {
      if (r.status === 401) { lock(); throw new Error('unauthorized'); }
      return r.json().then(function (b) { return { status: r.status, body: b }; });
    });
  }

  /* ------------------------------------------------------------------ */
  /* pin screen                                                          */
  /* ------------------------------------------------------------------ */

  function paintDots() {
    for (var i = 0; i < pinDots.length; i++) {
      pinDots[i].className = i < pin.length ? 'pin-dot filled' : 'pin-dot';
    }
  }

  function lock(msg) {
    session = null;
    pin = '';
    paintDots();
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    if (timer) { clearInterval(timer); timer = null; }
    dashScreen.className = 'wrap admin-wrap hidden';
    pinScreen.className = 'pin-screen';
    pinError.textContent = msg || '';
    $('pinError').style.color = '';
  }

  function unlock(sess) {
    session = sess;
    try { sessionStorage.setItem(SESSION_KEY, sess); } catch (e) {}
    pinScreen.className = 'pin-screen hidden';
    dashScreen.className = 'wrap admin-wrap';
    pinError.textContent = '';
    refresh();
    if (timer) clearInterval(timer);
    timer = setInterval(refresh, POLL_MS);
  }

  function submitPin() {
    pinError.textContent = '';
    var value = pin;
    pin = '';
    paintDots();
    fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: value })
    })
      .then(function (r) { return r.json(); })
      .then(function (b) {
        if (!b.ok) {
          pinError.textContent = b.error === 'too_many'
            ? 'Too many wrong attempts. Try again in 10 minutes.'
            : 'Wrong PIN. Try again.';
          var box = document.querySelector('.pin-box');
          box.classList.add('shake');
          setTimeout(function () { box.classList.remove('shake'); }, 340);
          return;
        }
        unlock(b.session);
      })
      .catch(function () {
        pinError.textContent = 'No internet. Try again.';
      });
  }

  keypad.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-k]');
    if (!btn) return;
    var k = btn.getAttribute('data-k');
    if (k === 'clear') { pin = ''; paintDots(); return; }
    if (k === 'back') { pin = pin.slice(0, -1); paintDots(); return; }
    if (pin.length >= 4) return;
    pin += k;
    paintDots();
    if (pin.length === 4) setTimeout(submitPin, 120);
  });

  /* ------------------------------------------------------------------ */
  /* render                                                              */
  /* ------------------------------------------------------------------ */

  function fmtTime(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true
      });
    } catch (e) { return ''; }
  }

  function fmtDay(d) {
    if (!d) return '';
    var parts = String(d).split('-').map(Number);
    try {
      return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
        .toLocaleDateString('en-IN', {
          timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
        });
    } catch (e) { return String(d); }
  }

  function money(n) {
    var v = Math.round((Number(n) || 0) * 100) / 100;
    return '\u20b9' + (v % 1 === 0 ? String(v) : v.toFixed(2));
  }

  function statusPill(status) {
    var map = {
      waiting: ['pill', 'Waiting'],
      serving: ['pill serving', 'Serving'],
      served: ['pill done', 'Served'],
      skipped: ['pill bad', 'Skipped'],
      cancelled: ['pill bad', 'Cancelled']
    };
    var m = map[status] || ['pill', status];
    var span = document.createElement('span');
    span.className = m[0];
    span.textContent = m[1];
    span.style.fontSize = '11.5px';
    span.style.padding = '4px 10px';
    return span;
  }

  function actionBtn(label, cls, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-sm ' + cls;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function doAction(path, id, confirmText) {
    if (busy) return;
    var run = function () {
      busy = true;
      api(path, 'POST', { id: id }).then(function (res) {
        busy = false;
        if (res.body && res.body.ok) {
          render(res.body);
        } else {
          toast((res.body && res.body.message) || 'Could not do that.');
          refresh();
        }
      }).catch(function () { busy = false; toast('No internet. Try again.'); });
    };
    if (confirmText) askConfirm('Are you sure?', confirmText, 'Yes, do it', run);
    else run();
  }

  function renderRow(t) {
    var row = document.createElement('div');
    row.className = 'token-row' + (t.status === 'serving' ? ' serving' : '') +
      (t.status === 'served' || t.status === 'skipped' || t.status === 'cancelled' ? ' muted' : '');

    var num = document.createElement('div');
    num.className = 'token-num';
    num.textContent = '#' + t.number;
    row.appendChild(num);

    var meta = document.createElement('div');
    meta.className = 'token-meta';
    meta.appendChild(statusPill(t.status));
    var time = document.createElement('div');
    time.className = 'token-time';
    time.textContent = 'in at ' + fmtTime(t.createdAt);
    meta.appendChild(time);

    if (t.items && t.items.length) {
      var order = document.createElement('div');
      order.className = 'token-order';
      order.textContent = t.items.map(function (i) { return i.qty + ' \u00d7 ' + i.name; }).join(', ');
      var amt = document.createElement('span');
      amt.className = 'token-amount';
      amt.textContent = money(t.total);
      order.appendChild(amt);
      meta.appendChild(order);
    }
    row.appendChild(meta);

    var actions = document.createElement('div');
    actions.className = 'row-actions';

    if (t.status === 'waiting') {
      actions.appendChild(actionBtn('Serve', 'btn-serve', function () { doAction('/api/admin/serve', t.id); }));
      actions.appendChild(actionBtn('Skip', 'btn-skip', function () { doAction('/api/admin/skip', t.id); }));
      actions.appendChild(actionBtn('Cancel', 'btn-cancel', function () {
        doAction('/api/admin/cancel', t.id, 'Cancel token #' + t.number + '? It will be removed from the queue.');
      }));
    } else if (t.status === 'serving') {
      actions.appendChild(actionBtn('Done', 'btn-serve', function () { doAction('/api/admin/serve', t.id); }));
      actions.appendChild(actionBtn('Skip', 'btn-skip', function () { doAction('/api/admin/skip', t.id); }));
      actions.appendChild(actionBtn('Cancel', 'btn-cancel', function () {
        doAction('/api/admin/cancel', t.id, 'Cancel token #' + t.number + '? It is being served right now.');
      }));
    }
    if (actions.children.length) row.appendChild(actions);
    return row;
  }

  function visibleTokens(state) {
    if (filter === 'queue') return state.tokens.filter(function (t) { return t.status === 'waiting' || t.status === 'serving'; });
    if (filter === 'done') return state.tokens.filter(function (t) { return t.status === 'served' || t.status === 'skipped' || t.status === 'cancelled'; });
    return state.tokens;
  }

  function render(state) {
    lastState = state;
    $('stamp').textContent = "Aunty's Dhaba  \u00b7  " + state.stamp;
    $('dayLabel').textContent = fmtDay(state.day) + (state.isOpen ? '' : ' \u00b7 closed');

    if (state.nowServing) {
      $('nowNumber').textContent = '#' + state.nowServing.number;
      $('nowNumber').className = 'now-number';
      $('nowSub').textContent = state.counters.waiting
        ? state.counters.waiting + ' waiting in the queue'
        : 'No one else waiting';
    } else {
      $('nowNumber').textContent = state.isOpen ? '--' : 'Closed';
      $('nowNumber').className = 'now-number empty';
      $('nowSub').textContent = state.isOpen ? 'No token called yet' : 'Day closed. Press Open Shop to start.';
    }

    $('stWaiting').textContent = state.counters.waiting;
    $('stServed').textContent = state.counters.served;
    $('stSkipped').textContent = state.counters.skipped;
    $('stCancelled').textContent = state.counters.cancelled;

    // the big action lives in the top card so it can never be missed
    $('openControls').className = state.isOpen ? '' : 'hidden';
    $('closedControls').className = state.isOpen ? 'hidden' : '';
    $('nextBtn').disabled = !state.isOpen || state.counters.waiting === 0;
    $('doneBtn').disabled = !state.isOpen || !state.nowServing;
    $('closeDayBtn').className = 'btn btn-cancel' + (state.isOpen ? '' : ' hidden');
    $('closeDayBtn').disabled = false;

    var banner = $('banner');
    if (state.dayIsStale) {
      banner.className = 'banner';
      banner.textContent = 'This queue is from ' + fmtDay(state.day) + '. Close the day to start fresh with token #1.';
    } else if (!state.isOpen) {
      banner.className = 'banner';
      banner.textContent = 'The counter is closed. Press the green "Open Shop" button above to start today\'s queue.';
    } else {
      banner.className = 'banner hidden';
    }

    var list = $('tokenList');
    list.textContent = '';
    var rows = visibleTokens(state);
    if (!rows.length) {
      var empty = document.createElement('div');
      empty.className = 'empty-row';
      empty.textContent = filter === 'queue'
        ? (state.isOpen ? 'No one is waiting. Ask the customer to scan the QR.' : 'Counter is closed for today.')
        : 'Nothing here yet.';
      list.appendChild(empty);
    } else {
      rows.forEach(function (t) { list.appendChild(renderRow(t)); });
    }

    var warn = $('urlWarn');
    if (state.publicUrl || !isLocalOrigin()) {
      warn.className = 'banner hidden';
    } else {
      warn.className = 'banner';
      warn.textContent = 'This page is open on a local address (' + window.location.origin +
        '), so the QR will only work on your own Wi-Fi. Host the app on the internet and set PUBLIC_URL ' +
        'to the live address - then the printed QR works on customers\' mobile data.';
    }

    renderMenu(state);

    $('adminNote').textContent = state.history.length
      ? 'Last closed day: ' + fmtDay(state.history[0].day) + ' \u00b7 ' + state.history[0].counters.total + ' tokens issued.'
      : 'No day closed yet.';
  }

  function refresh() {
    if (!session) return;
    return api('/api/admin/state').then(function (res) {
      if (res.body && res.body.ok) render(res.body);
    }).catch(function () {});
  }

  /* ------------------------------------------------------------------ */
  /* modals                                                              */
  /* ------------------------------------------------------------------ */

  var confirmCb = null;

  function askConfirm(title, text, yesLabel, cb) {
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmYes').textContent = yesLabel || 'Yes';
    confirmCb = cb;
    $('confirmModal').className = 'modal-backdrop';
  }

  $('confirmNo').addEventListener('click', function () {
    $('confirmModal').className = 'modal-backdrop hidden';
    confirmCb = null;
  });

  $('confirmYes').addEventListener('click', function () {
    $('confirmModal').className = 'modal-backdrop hidden';
    var cb = confirmCb;
    confirmCb = null;
    if (cb) cb();
  });

  function toast(msg) {
    askConfirm('Heads up', msg, 'OK', null);
    $('confirmNo').classList.add('hidden');
    setTimeout(function () { $('confirmNo').classList.remove('hidden'); }, 60);
  }

  /* ------------------------------------------------------------------ */
  /* actions                                                             */
  /* ------------------------------------------------------------------ */

  $('nextBtn').addEventListener('click', function () {
    if (busy) return;
    busy = true;
    api('/api/admin/next', 'POST').then(function (res) {
      busy = false;
      if (res.body && res.body.ok) render(res.body);
    }).catch(function () { busy = false; });
  });

  $('doneBtn').addEventListener('click', function () {
    if (!lastState || !lastState.nowServing || busy) return;
    busy = true;
    api('/api/admin/serve', 'POST', { id: lastState.nowServing.id }).then(function (res) {
      busy = false;
      if (res.body && res.body.ok) render(res.body);
    }).catch(function () { busy = false; });
  });

  $('closeDayBtn').addEventListener('click', function () {
    askConfirm(
      'Close the day?',
      'The queue will be cleared and token numbers restart from 1. Today\'s list is saved in history.',
      'Close day',
      function () {
        api('/api/admin/close-day', 'POST').then(function (res) {
          if (res.body && res.body.ok) render(res.body);
        });
      }
    );
  });

  $('openShopBtn').addEventListener('click', function () {
    if (busy) return;
    busy = true;
    api('/api/admin/start-day', 'POST').then(function (res) {
      busy = false;
      if (res.body && res.body.ok) render(res.body);
    }).catch(function () { busy = false; });
  });

  $('chips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    filter = chip.getAttribute('data-filter');
    Array.prototype.forEach.call($('chips').children, function (c) { c.className = 'chip'; });
    chip.className = 'chip on';
    if (lastState) render(lastState);
  });

  $('logoutBtn').addEventListener('click', function () { lock(''); });

  /* ------------------------------------------------------------------ */
  /* menu tab                                                            */
  /* ------------------------------------------------------------------ */

  var editingDish = null;

  function menuAlert(msg, ok) {
    var box = $('menuAlert');
    if (!msg) { box.className = 'alert'; box.textContent = ''; return; }
    box.className = 'alert show';
    box.style.color = ok ? '#1f7a4d' : '';
    box.style.background = ok ? '#e8f5ec' : '';
    box.style.borderColor = ok ? '#cfe9d8' : '';
    box.textContent = msg;
    setTimeout(function () { if (box.textContent === msg) menuAlert(''); }, 4000);
  }

  function dishRow(dish) {
    var row = document.createElement('div');
    row.className = 'dish-row' + (dish.available ? '' : ' off');

    if (editingDish === dish.id) {
      var edit = document.createElement('div');
      edit.className = 'dish-edit';
      var nameIn = document.createElement('input');
      nameIn.type = 'text';
      nameIn.value = dish.name;
      nameIn.maxLength = 60;
      var priceIn = document.createElement('input');
      priceIn.type = 'number';
      priceIn.inputMode = 'decimal';
      priceIn.min = '0';
      priceIn.step = '1';
      priceIn.value = String(dish.price);
      var save = document.createElement('button');
      save.type = 'button';
      save.className = 'btn btn-sm btn-serve';
      save.textContent = 'Save';
      save.addEventListener('click', function () {
        api('/api/admin/menu/update', 'POST', {
          id: dish.id,
          name: nameIn.value,
          price: priceIn.value
        }).then(function (res) {
          if (res.body && res.body.ok) {
            editingDish = null;
            render(res.body);
            menuAlert('Saved.', true);
          } else {
            menuAlert((res.body && res.body.message) || 'Could not save that dish.');
          }
        });
      });
      var cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn btn-sm';
      cancel.textContent = 'Cancel';
      cancel.addEventListener('click', function () {
        editingDish = null;
        if (lastState) render(lastState);
      });
      edit.appendChild(nameIn);
      edit.appendChild(priceIn);
      edit.appendChild(save);
      edit.appendChild(cancel);
      row.appendChild(edit);
      return row;
    }

    var info = document.createElement('div');
    info.className = 'dish-info';
    var nm = document.createElement('div');
    nm.className = 'dish-name';
    nm.textContent = dish.name;
    var pr = document.createElement('div');
    pr.className = 'dish-price';
    pr.textContent = money(dish.price) + (dish.available ? '' : ' \u00b7 sold out');
    info.appendChild(nm);
    info.appendChild(pr);

    var actions = document.createElement('div');
    actions.className = 'dish-actions';

    actions.appendChild(actionBtn(dish.available ? 'Sold out' : 'Available', 'btn-skip', function () {
      api('/api/admin/menu/update', 'POST', { id: dish.id, available: !dish.available }).then(function (res) {
        if (res.body && res.body.ok) render(res.body);
      });
    }));
    actions.appendChild(actionBtn('Edit', '', function () {
      editingDish = dish.id;
      if (lastState) render(lastState);
    }));
    actions.appendChild(actionBtn('Delete', 'btn-cancel', function () {
      askConfirm('Remove ' + dish.name + '?', 'It disappears from the customer menu. Tokens already taken keep their order.', 'Remove', function () {
        api('/api/admin/menu/delete', 'POST', { id: dish.id }).then(function (res) {
          if (res.body && res.body.ok) render(res.body);
        });
      });
    }));

    row.appendChild(info);
    row.appendChild(actions);
    return row;
  }

  function renderMenu(state) {
    var list = $('dishList');
    var menu = state.menu || [];
    $('dishCount').textContent = menu.length + (menu.length === 1 ? ' dish' : ' dishes');

    if (editingDish && !menu.some(function (d) { return d.id === editingDish; })) editingDish = null;

    list.textContent = '';
    if (!menu.length) {
      var empty = document.createElement('div');
      empty.className = 'empty-row';
      empty.textContent = 'No dishes yet. Add your first dish above - customers cannot take a token until the menu has at least one dish.';
      list.appendChild(empty);
      return;
    }
    menu.forEach(function (d) { list.appendChild(dishRow(d)); });
  }

  $('addDishBtn').addEventListener('click', function () {
    var name = $('dishName').value.trim();
    var price = $('dishPrice').value.trim();
    if (!name) { menuAlert('Enter the dish name.'); $('dishName').focus(); return; }
    if (price === '') { menuAlert('Enter the price.'); $('dishPrice').focus(); return; }
    api('/api/admin/menu/add', 'POST', { name: name, price: price }).then(function (res) {
      if (res.body && res.body.ok) {
        $('dishName').value = '';
        $('dishPrice').value = '';
        render(res.body);
        menuAlert('Added ' + name + ' to the menu.', true);
        $('dishName').focus();
      } else {
        menuAlert((res.body && res.body.message) || 'Could not add that dish.');
      }
    }).catch(function () { menuAlert('No internet. Try again.'); });
  });

  $('dishPrice').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('addDishBtn').click();
  });
  $('dishName').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('dishPrice').focus();
  });

  $('tabs').addEventListener('click', function (e) {
    var tab = e.target.closest('.tab');
    if (!tab) return;
    var which = tab.getAttribute('data-tab');
    Array.prototype.forEach.call($('tabs').children, function (c) { c.className = 'tab'; });
    tab.className = 'tab on';
    $('queuePanel').className = which === 'queue' ? '' : 'hidden';
    $('menuPanel').className = which === 'menu' ? '' : 'hidden';
    if (lastState) render(lastState);
  });

  /* ------------------------------------------------------------------ */
  /* QR                                                                  */
  /* ------------------------------------------------------------------ */

  function customerUrl() {
    var base = (lastState && lastState.publicUrl) || window.location.origin;
    base = String(base).replace(/\/+$/, '');
    var code = (lastState && lastState.entryCode) || '';
    return base + '/' + (code ? '?k=' + encodeURIComponent(code) : '');
  }

  function entryCode() {
    return (lastState && lastState.entryCode) || '';
  }

  function isLocalOrigin() {
    var o = window.location.origin;
    return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|^https?:\/\/[^/]+\.local(:|\/|$)/i.test(o);
  }

  function buildQr(text) {
    var qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  }

  $('qrBtn').addEventListener('click', function () {
    var url = customerUrl();
    $('qrUrl').textContent = url;
    $('qrCodeLine').innerHTML = 'Today\'s code: <b>' + entryCode() + '</b>';
    $('qrBox').innerHTML = buildQr(url);
    $('qrModal').className = 'modal-backdrop';
  });

  $('qrCloseBtn').addEventListener('click', function () {
    $('qrModal').className = 'modal-backdrop hidden';
  });

  $('qrPrintBtn').addEventListener('click', function () {
    var url = customerUrl();
    var svg = buildQr(url);
    var w = window.open('', '_blank', 'width=520,height=680');
    if (!w) { toast('Allow pop-ups to print the QR code.'); return; }
    w.document.write(
      '<!DOCTYPE html><html><head><title>QR - Aunty\'s Dhaba</title>' +
      '<style>body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;text-align:center;padding:28px;color:#2b1a12;}' +
      'h1{font-size:22px;margin:0 0 4px;}p{color:#7d6555;font-size:14px;margin:0 0 18px;}' +
      'svg{width:300px;height:300px;}.u{font-size:12px;color:#7d6555;margin-top:14px;word-break:break-all;}' +
      '.t{font-size:15px;font-weight:700;margin-top:10px;}' +
      '.c{font-size:13px;color:#7d6555;margin-top:6px;letter-spacing:.1em;}</style></head><body>' +
      '<h1>Aunty\'s Dhaba</h1><p>Scan to get your token</p>' + svg +
      '<div class="t">Scan &rarr; Get My Token</div>' +
      '<div class="c">Today\'s code: ' + entryCode() + '</div>' +
      '<div class="u">' + url + '</div>' +
      '</body></html>'
    );
    w.document.close();
    setTimeout(function () { w.focus(); w.print(); }, 350);
  });

  $('newCodeBtn').addEventListener('click', function () {
    askConfirm('Issue a new QR code?',
      'The code inside the QR changes. Any sheet printed before this stops working - print a fresh one after.',
      'New code',
      function () {
        api('/api/admin/new-code', 'POST').then(function (res) {
          if (res.body && res.body.ok) {
            render(res.body);
            $('qrUrl').textContent = customerUrl();
            $('qrCodeLine').innerHTML = 'Today\'s code: <b>' + entryCode() + '</b>';
            $('qrBox').innerHTML = buildQr(customerUrl());
          }
        });
      });
  });

  /* ------------------------------------------------------------------ */
  /* boot                                                                */
  /* ------------------------------------------------------------------ */

  var saved = null;
  try { saved = sessionStorage.getItem(SESSION_KEY); } catch (e) {}
  if (saved) {
    session = saved;
    api('/api/admin/state').then(function (res) {
      if (res.body && res.body.ok) { unlock(saved); render(res.body); }
      else lock('');
    }).catch(function () { lock(''); });
  } else {
    lock('');
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (timer) { clearInterval(timer); timer = null; }
    } else if (session) {
      refresh();
      if (!timer) timer = setInterval(refresh, POLL_MS);
    }
  });
})();
