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
    dashScreen.className = 'shell hidden';
    pinScreen.className = 'pin-screen';
    pinError.textContent = msg || '';
    $('pinError').style.color = '';
  }

  function unlock(sess) {
    session = sess;
    try { sessionStorage.setItem(SESSION_KEY, sess); } catch (e) {}
    pinScreen.className = 'pin-screen hidden';
    dashScreen.className = 'shell';
    pinError.textContent = '';
    refresh();
    if (timer) clearInterval(timer);
    timer = setInterval(refresh, POLL_MS);
  }

  function submitPin() {
    pinError.textContent = 'Unlocking...';
    pinError.style.color = '#7c8798';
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
          pinError.style.color = '';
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
        pinError.style.color = '';
        pinError.textContent = 'No internet. Try again.';
      });
  }

  function pressKey(k) {
    if (pinScreen.className.indexOf('hidden') !== -1) return;   // only on the PIN screen
    if (k === 'clear') { pin = ''; paintDots(); pinError.textContent = ''; return; }
    if (k === 'back') { pin = pin.slice(0, -1); paintDots(); pinError.textContent = ''; return; }
    if (!/^[0-9]$/.test(k)) return;
    if (pin.length >= 4) return;
    pin += k;
    paintDots();
    // unlock the moment the fourth digit is in - no button to press
    if (pin.length === 4) submitPin();
  }

  keypad.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-k]');
    if (!btn) return;
    pressKey(btn.getAttribute('data-k'));
  });

  // typing 2030 on a keyboard unlocks it too
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { pin = ''; paintDots(); return; }
    if (e.key === 'Backspace') { pressKey('back'); return; }
    if (/^[0-9]$/.test(e.key)) pressKey(e.key);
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
      (t.special ? ' special' : '') +
      (t.status === 'served' || t.status === 'skipped' || t.status === 'cancelled' ? ' muted' : '');

    var num = document.createElement('div');
    num.className = 'token-num';
    num.textContent = '#' + t.number;
    row.appendChild(num);

    var meta = document.createElement('div');
    meta.className = 'token-meta';
    meta.appendChild(statusPill(t.status));
    if (t.special) {
      var sp = document.createElement('span');
      sp.className = 'pill special';
      sp.textContent = '\u2605 Paneer';
      sp.style.marginLeft = '6px';
      meta.appendChild(sp);
    }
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
    if (filter === 'waiting' || filter === 'serving' || filter === 'served') {
      return state.tokens.filter(function (t) { return t.status === filter; });
    }
    if (filter === 'cancelled') {
      return state.tokens.filter(function (t) { return t.status === 'cancelled' || t.status === 'skipped'; });
    }
    return state.tokens;
  }

  function render(state) {
    lastState = state;
    $('stamp').textContent = "Aunty's Dhaba  \u00b7  " + state.stamp;

    /* header: shop status + date */
    var pill = $('shopPill');
    var off = !state.isOpen || state.paused;
    pill.className = 'shop-pill' + (off ? ' paused' : '');
    $('shopPillLabel').textContent = !state.isOpen ? 'Shop: Closed' : (state.paused ? 'Shop: Paused' : 'Shop: Open');
    $('shopStateNote').textContent = !state.isOpen
      ? 'Closed for today - press Open shop'
      : (state.paused ? 'Paused - QR not accepting orders' : 'Open - QR accepting orders');
    $('shopMeta').textContent = state.counters.waiting + ' waiting \u00b7 ' + fmtDay(state.day);

    var show = function (id, on) { $(id).className = 'dropdown-item' + (on ? '' : ' hidden'); };
    var pauseBtn = $('pauseToggleBtn');
    pauseBtn.className = 'btn-pause' + (state.paused ? ' on' : '') + (state.isOpen ? '' : ' hidden');
    $('pauseToggleLabel').textContent = state.paused ? 'Resume QR' : 'Pause QR';
    $('pauseIcon').innerHTML = state.paused ? '&#9654;' : '&#10074;&#10074;';
    show('shopPauseBtn', state.isOpen && !state.paused);
    show('shopResumeBtn', state.isOpen && state.paused);
    show('shopOpenBtn', !state.isOpen);
    show('shopCloseBtn', state.isOpen);

    /* now serving */
    if (state.nowServing) {
      $('nowBadge').textContent = state.nowServing.number;
      $('nowBadge').className = 'now-badge';
      $('nowNumber').textContent = 'Token #' + state.nowServing.number;
      $('nowNumber').className = 'now-number';
      $('nowSub').textContent = state.counters.waiting
        ? state.counters.waiting + ' waiting in the queue'
        : 'No one else waiting';
    } else {
      $('nowBadge').textContent = '\u2013';
      $('nowBadge').className = 'now-badge empty';
      $('nowNumber').textContent = state.isOpen ? 'No one waiting' : 'Shop closed';
      $('nowNumber').className = 'now-number empty';
      $('nowSub').textContent = state.isOpen
        ? 'Tokens will appear here as customers scan'
        : 'Press Open shop to start the day';
    }

    /* chip counters */
    $('chipAll').textContent = state.counters.total;
    $('chipWaiting').textContent = state.counters.waiting;
    $('chipServing').textContent = state.counters.serving;
    $('chipServed').textContent = state.counters.served;
    $('chipCancelled').textContent = state.counters.skipped + state.counters.cancelled;
    $('queueCount').textContent = (state.counters.waiting + state.counters.serving) + ' in queue';

    /* summary cards */
    var servedTotal = 0;
    var queuedTotal = 0;
    state.tokens.forEach(function (t) {
      if (t.status === 'served') servedTotal += Number(t.total) || 0;
      if (t.status === 'waiting' || t.status === 'serving') queuedTotal += Number(t.total) || 0;
    });
    $('sumWaiting').textContent = state.counters.waiting;
    $('sumWaitingText').textContent = state.counters.waiting
      ? state.counters.waiting + ' token' + (state.counters.waiting === 1 ? '' : 's') + ' in the queue right now.'
      : 'Nobody is waiting right now.';
    $('sumRevenue').textContent = money(servedTotal);
    $('sumRevenueText').textContent = (state.counters.served || queuedTotal)
      ? state.counters.served + ' served \u00b7 ' + money(queuedTotal) + ' in the queue'
      : 'No served tokens yet today.';

    $('stWaiting').textContent = state.counters.waiting;
    $('stServed').textContent = state.counters.served;
    $('stSkipped').textContent = state.counters.skipped;
    $('stCancelled').textContent = state.counters.cancelled;

    // the big action lives in the top card so it can never be missed
    $('openControls').className = state.isOpen ? '' : 'hidden';
    $('closedControls').className = state.isOpen ? 'hidden' : '';
    $('nextBtn').disabled = !state.isOpen || state.counters.waiting === 0;
    $('doneBtn').disabled = !state.isOpen || !state.nowServing;
    $('closeDayBtn').className = 'btn btn-outline' + (state.isOpen ? '' : ' hidden');
    $('closeDayBtn').disabled = false;

    var banner = $('banner');
    if (state.dayIsStale) {
      banner.className = 'banner';
      banner.textContent = 'This queue is from ' + fmtDay(state.day) + '. Close the day to start fresh with token #1.';
    } else if (!state.isOpen) {
      banner.className = 'banner';
      banner.textContent = 'The counter is closed. Press the green "Open Shop" button above to start today\'s queue.';
    } else if (state.paused) {
      banner.className = 'banner';
      banner.textContent = 'Ordering is paused - the QR is not taking new orders. The queue below is kept exactly as it is. Press the green "Resume QR" button at the top to take orders again.';
    } else {
      banner.className = 'banner hidden';
    }

    var list = $('tokenList');
    list.textContent = '';
    var rows = visibleTokens(state);
    if (!rows.length) {
      var empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.textContent = !state.isOpen
        ? 'Shop is closed for today. Press Open shop to start.'
        : (filter === 'all'
          ? 'All tokens completed, well done.'
          : 'Nothing in this list right now.');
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
    if (currentTab === 'collection') renderCollections();

    /* today's special + roti limit */
    var subziInput = $('subziName');
    var subziName = (state.subzi && state.subzi.name) || '';
    if (document.activeElement !== subziInput) subziInput.value = subziName;
    $('subziNote').textContent = subziName ? 'Live on the customer menu' : 'Not set';

    var rotiInput = $('rotiLimit');
    var limit = state.settings ? state.settings.rotiLimit : 10;
    if (document.activeElement !== rotiInput) rotiInput.value = String(limit);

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
  var toastMode = false;

  function askConfirm(title, text, yesLabel, cb) {
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmYes').textContent = yesLabel || 'Yes';
    confirmCb = cb;
    toastMode = false;
    $('confirmNo').classList.remove('hidden');
    $('confirmModal').className = 'modal-backdrop';
  }

  $('confirmNo').addEventListener('click', function () {
    $('confirmModal').className = 'modal-backdrop hidden';
    confirmCb = null;
  });

  $('confirmYes').addEventListener('click', function () {
    $('confirmModal').className = 'modal-backdrop hidden';
    if (toastMode) { toastMode = false; $('confirmNo').classList.remove('hidden'); }
    var cb = confirmCb;
    confirmCb = null;
    if (cb) cb();
  });

  function toast(msg) {
    askConfirm('Heads up', msg, 'OK', null);
    toastMode = true;
    $('confirmNo').classList.add('hidden');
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
          if (res.body && res.body.ok) {
            render(res.body);
            if (currentTab === 'history') loadHistory();
          }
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
    Array.prototype.forEach.call($('chips').children, function (c) {
      c.className = 'chip' + (c === chip ? ' on' : '');
    });
    if (lastState) render(lastState);
  });

  $('logoutBtn').addEventListener('click', function () { lock(''); });

  /* ------------------------------------------------------------------ */
  /* header: clock, dropdowns, shop controls                             */
  /* ------------------------------------------------------------------ */

  function tickClock() {
    var el = $('clock');
    if (!el) return;
    try {
      el.textContent = new Date().toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true
      });
    } catch (e) {}
  }
  tickClock();
  setInterval(tickClock, 1000);

  function closeDropdowns() {
    $('shopMenu').className = 'dropdown hidden';
    $('adminMenu').className = 'dropdown hidden';
  }

  function toggleDropdown(id) {
    var box = $(id);
    var open = box.className.indexOf('hidden') === -1;
    closeDropdowns();
    if (!open) box.className = 'dropdown';
  }

  $('shopPill').addEventListener('click', function (e) {
    e.stopPropagation();
    toggleDropdown('shopMenu');
  });

  $('adminMenuBtn').addEventListener('click', function (e) {
    e.stopPropagation();
    toggleDropdown('adminMenu');
  });

  document.addEventListener('click', function (e) {
    if (!e.target.closest('.dropdown-wrap')) closeDropdowns();
  });

  $('shopResumeBtn').addEventListener('click', function () {
    api('/api/admin/start-day', 'POST').then(function (res) {
      if (res.body && res.body.ok) render(res.body);
      closeDropdowns();
    });
  });

  $('shopOpenBtn').addEventListener('click', function () {
    api('/api/admin/start-day', 'POST').then(function (res) {
      if (res.body && res.body.ok) render(res.body);
      closeDropdowns();
    });
  });

  $('shopPauseBtn').addEventListener('click', function () {
    api('/api/admin/pause', 'POST', { paused: true }).then(function (res) {
      if (res.body && res.body.ok) {
        render(res.body);
        closeDropdowns();
        menuAlert('QR paused - customers cannot order. The queue is untouched.', true);
      }
    });
  });

  $('shopResumeBtn').addEventListener('click', function () {
    api('/api/admin/pause', 'POST', { paused: false }).then(function (res) {
      if (res.body && res.body.ok) {
        render(res.body);
        closeDropdowns();
        menuAlert('QR live again - customers can order.', true);
      }
    });
  });

  $('shopRotateBtn').addEventListener('click', function () {
    askConfirm('Rotate the QR code?',
      'The code inside the QR changes and any sheet printed before this stops working. Print a fresh one after.',
      'Rotate', function () {
        api('/api/admin/new-code', 'POST').then(function (res) {
          if (res.body && res.body.ok) {
            render(res.body);
            closeDropdowns();
            toast('New QR code issued. Print it from Print QR.');
          }
        });
      });
  });

  $('shopCloseBtn').addEventListener('click', function () {
    closeDropdowns();
    $('closeDayBtn').click();
  });

  $('menuPrintQr').addEventListener('click', function () {
    closeDropdowns();
    $('qrBtn').click();
  });

  $('pauseToggleBtn').addEventListener('click', function () {
    if (busy) return;
    var toPause = !(lastState && lastState.paused);
    busy = true;
    api('/api/admin/pause', 'POST', { paused: toPause }).then(function (res) {
      busy = false;
      if (res.body && res.body.ok) {
        render(res.body);
        menuAlert(toPause
          ? 'QR paused - customers cannot order. The queue is untouched.'
          : 'QR live again - customers can order.', true);
      }
    }).catch(function () { busy = false; });
  });

  $('menuCloseDay').addEventListener('click', function () {
    closeDropdowns();
    if (lastState && !lastState.isOpen) $('openShopBtn').click();
    else $('closeDayBtn').click();
  });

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
    actions.appendChild(actionBtn(dish.isRoti ? 'Roti \u2713' : 'Roti', dish.isRoti ? 'btn-serve' : '', function () {
      api('/api/admin/menu/update', 'POST', { id: dish.id, isRoti: !dish.isRoti }).then(function (res) {
        if (res.body && res.body.ok) {
          render(res.body);
          menuAlert(dish.isRoti ? 'Removed from the roti count.' : 'Counted towards the roti limit.', true);
        }
      });
    }));
    actions.appendChild(actionBtn(dish.highlight ? 'Highlight \u2713' : 'Highlight', dish.highlight ? 'btn-serve' : '', function () {
      api('/api/admin/menu/update', 'POST', { id: dish.id, highlight: !dish.highlight }).then(function (res) {
        if (res.body && res.body.ok) {
          render(res.body);
          menuAlert(dish.highlight ? 'No longer highlighted.' : 'Orders with this dish now show green in the queue.', true);
        }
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

  $('saveSubziBtn').addEventListener('click', function () {
    var name = $('subziName').value.trim();
    api('/api/admin/subzi', 'POST', { name: name }).then(function (res) {
      if (res.body && res.body.ok) {
        render(res.body);
        menuAlert(name ? 'Today\'s subzi saved: ' + name : 'Subzi cleared.', true);
      } else {
        menuAlert((res.body && res.body.message) || 'Could not save the subzi.');
      }
    }).catch(function () { menuAlert('No internet. Try again.'); });
  });

  $('subziName').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('saveSubziBtn').click();
  });

  $('saveRotiBtn').addEventListener('click', function () {
    var val = $('rotiLimit').value.trim();
    if (val === '') { menuAlert('Enter the roti limit.'); return; }
    api('/api/admin/settings', 'POST', { rotiLimit: val }).then(function (res) {
      if (res.body && res.body.ok) {
        render(res.body);
        menuAlert('Roti limit set to ' + res.body.settings.rotiLimit + ' per token.', true);
      } else {
        menuAlert((res.body && res.body.message) || 'Could not save the limit.');
      }
    }).catch(function () { menuAlert('No internet. Try again.'); });
  });

  $('rotiLimit').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') $('saveRotiBtn').click();
  });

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

  var currentTab = 'queue';

  function showTab(which) {
    currentTab = which;
    Array.prototype.forEach.call(document.querySelectorAll('#adminMenu .tab'), function (c) {
      c.className = 'dropdown-item tab' + (c.getAttribute('data-tab') === which ? ' on' : '');
    });
    $('queuePanel').className = which === 'queue' ? '' : 'hidden';
    $('menuPanel').className = which === 'menu' ? '' : 'hidden';
    $('historyPanel').className = which === 'history' ? '' : 'hidden';
    $('collectionPanel').className = 'hisab theme-' + colTheme + (which === 'collection' ? '' : ' hidden');
    if (which === 'history') loadHistory();
    else if (which === 'collection') {
      applyColTheme();
      showColLock(!colUnlocked);
      if (colUnlocked) renderCollections();
    }
    else if (lastState) render(lastState);
    closeDropdowns();
  }

  $('adminMenu').addEventListener('click', function (e) {
    var tab = e.target.closest('.tab');
    if (!tab) return;
    showTab(tab.getAttribute('data-tab'));
  });

  /* ------------------------------------------------------------------ */
  /* history tab                                                         */
  /* ------------------------------------------------------------------ */

  var histRows = null;
  var histTokens = null;
  var histFrom = '';
  var histTo = '';
  var histStatus = 'served';
  var histCounts = 'day';
  var histDay = '';
  var histSearch = '';
  var graphsOpen = true;

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function niceMax(v) {
    if (!v || v <= 0) return 4;
    var exp = Math.floor(Math.log(v) / Math.LN10);
    var base = Math.pow(10, exp);
    var f = v / base;
    var nice = f <= 1 ? 1 : (f <= 2 ? 2 : (f <= 2.5 ? 2.5 : (f <= 5 ? 5 : 10)));
    return nice * base;
  }

  function tickLabel(v) {
    if (v >= 100000) return Math.round(v / 1000) + 'k';
    if (v >= 1000) return (Math.round(v / 100) / 10) + 'k';
    return String(Math.round(v));
  }

  /**
   * buckets: [{ key, total, parts: {served: 3, ...} }]
   * opts: { box, stack: [[key, colour], ...], labelFn, showLine, money }
   */
  function drawBarChart(opts) {
    var box = $(opts.box);
    box.textContent = '';
    var buckets = opts.buckets || [];
    var anyBar = buckets.some(function (b) { return Number(b.total) > 0; });
    if (!buckets.length || !anyBar) {
      emptyChart(box, opts.empty || 'No data in this range.');
      return;
    }

    var W = 640, H = 260, L = 46, R = 12, T = 18, B = 46;
    var iw = W - L - R, ih = H - T - B;
    var top = Math.max.apply(null, buckets.map(function (b) { return b.total; })) || 1;
    var steps = 5;
    var stepVal = niceMax(top / steps);      // round step, so every tick reads cleanly
    var max = stepVal * steps;
    var slot = iw / buckets.length;
    var barW = Math.max(10, Math.min(40, slot * 0.52));
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img' });

    /* horizontal grid + y labels */
    for (var i = 0; i <= steps; i++) {
      var val = stepVal * i;
      var y = T + ih - (ih * i) / steps;
      svg.appendChild(svgEl('line', {
        x1: L, y1: y, x2: W - R, y2: y,
        stroke: i === 0 ? '#dbe2ea' : '#eef1f5',
        'stroke-width': 1
      }));
      var lab = svgEl('text', {
        x: L - 10, y: y + 4, 'text-anchor': 'end',
        'font-size': 11, fill: '#98a2b3'
      });
      lab.textContent = opts.money ? '\u20b9' + tickLabel(val) : tickLabel(val);
      svg.appendChild(lab);
    }

    var tops = [];
    buckets.forEach(function (b, idx) {
      var cx = L + slot * idx + slot / 2;
      var bottom = T + ih;
      (opts.stack || []).forEach(function (part) {
        var v = (b.parts && b.parts[part[0]]) || 0;
        if (!v) return;
        var h = (v / max) * ih;
        bottom -= h;
        svg.appendChild(svgEl('rect', {
          x: cx - barW / 2, y: bottom, width: barW, height: h,
          fill: part[1], rx: 3
        }));
      });
      tops.push([cx, T + ih - (b.total / max) * ih]);

      /* value on top when there is room */
      if (buckets.length <= 8 && b.total > 0) {
        var vt = svgEl('text', {
          x: cx, y: T + ih - (b.total / max) * ih - 7,
          'text-anchor': 'middle', 'font-size': 10, 'font-weight': 700, fill: '#48566b'
        });
        vt.textContent = opts.money ? money(b.total) : b.total;
        svg.appendChild(vt);
      }

      /* hover tooltip */
      var tip = svgEl('title', {});
      tip.textContent = opts.labelFn(b.key) + ': ' +
        (opts.stack || []).map(function (part) {
          var v = (b.parts && b.parts[part[0]]) || 0;
          return part[2] + ' ' + (opts.money ? money(v) : v);
        }).join(', ');
      var hit = svgEl('rect', {
        x: cx - slot / 2, y: T, width: slot, height: ih, fill: 'transparent'
      });
      hit.appendChild(tip);
      svg.appendChild(hit);

      /* x label, thinned from the right so the newest always shows */
      var step = Math.max(1, Math.ceil(buckets.length / 8));
      if ((buckets.length - 1 - idx) % step === 0) {
        var lb = svgEl('text', {
          x: cx, y: H - 18, 'text-anchor': 'middle', 'font-size': 10.5, fill: '#7c8798'
        });
        lb.textContent = opts.labelFn(b.key);
        svg.appendChild(lb);
      }
    });

    if (opts.showLine !== false) {
      var d = tops.map(function (pt, i) { return (i ? 'L' : 'M') + pt[0].toFixed(1) + ' ' + pt[1].toFixed(1); }).join(' ');
      svg.appendChild(svgEl('path', {
        d: d, fill: 'none', stroke: '#e0913c', 'stroke-width': 1.8,
        'stroke-dasharray': '5 4', 'stroke-linejoin': 'round'
      }));
      tops.forEach(function (pt) {
        svg.appendChild(svgEl('circle', { cx: pt[0], cy: pt[1], r: 3, fill: '#fff', stroke: '#e0913c', 'stroke-width': 1.8 }));
      });
    }

    box.appendChild(svg);
  }

  function shortDate(dayStr) {
    var p = String(dayStr).split('-');
    return Number(p[2]) + ' ' + (MONTHS[Number(p[1]) - 1] || '');
  }

  function svgEl(name, attrs) {
    var e = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (var k in attrs) if (attrs.hasOwnProperty(k)) e.setAttribute(k, attrs[k]);
    return e;
  }

  function emptyChart(box, msg) {
    box.textContent = '';
    var d = document.createElement('div');
    d.className = 'empty-chart';
    d.textContent = msg;
    box.appendChild(d);
  }

  function istToday() {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  }

  function shiftDay(day, delta) {
    var d = new Date(day + 'T00:00:00Z');
    return new Date(d.getTime() + delta * 86400000).toISOString().slice(0, 10);
  }

  function dayLabel(day) {
    try {
      return new Date(day + 'T00:00:00Z').toLocaleDateString('en-IN', {
        timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short'
      });
    } catch (e) { return day; }
  }

  function longDay(day) {
    try {
      return new Date(day + 'T00:00:00Z').toLocaleDateString('en-IN', {
        timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
      });
    } catch (e) { return day; }
  }

  function applyPreset(preset) {
    var today = istToday();
    if (preset === 'today') { histFrom = today; histTo = today; }
    else if (preset === 'yesterday') { histFrom = shiftDay(today, -1); histTo = histFrom; }
    else if (preset === '7') { histFrom = shiftDay(today, -6); histTo = today; }
    else if (preset === 'month') { histFrom = today.slice(0, 8) + '01'; histTo = today; }
    $('histFrom').value = histFrom;
    $('histTo').value = histTo;
  }

  function tokenStatusOk(t) {
    if (histStatus === 'all') return true;      // everything, including tokens still in the queue
    return t.status === histStatus;
  }

  function searchTokens() {
    var q = histSearch.replace(/\D/g, '');
    return (histTokens || []).filter(function (t) {
      if (q && String(t.number).indexOf(q) === -1) return false;
      return true;
    });
  }

  function filteredTokens() {
    return searchTokens().filter(tokenStatusOk);
  }

  function scopeTokens() {
    var list = filteredTokens();
    if (histCounts === 'range') return list;
    return list.filter(function (t) { return t.day === histDay; });
  }

  function waitMinutes(t) {
    if (!t.createdAt || !t.servedAt) return null;
    var ms = new Date(t.servedAt) - new Date(t.createdAt);
    return ms > 0 ? ms / 60000 : null;
  }

  function sumOf(list, key) {
    return list.reduce(function (n, t) { return n + (Number(t[key]) || 0); }, 0);
  }

  /* ---------- drawing ---------- */

  function drawStatusChart(list) {
    var byDay = {};
    list.forEach(function (t) {
      if (!byDay[t.day]) byDay[t.day] = { key: t.day, total: 0, parts: { served: 0, waiting: 0, skipped: 0, cancelled: 0 } };
      var st = (t.status === 'serving' || t.status === 'waiting') ? 'waiting' : t.status;
      byDay[t.day].parts[st] = (byDay[t.day].parts[st] || 0) + 1;
      byDay[t.day].total++;
    });
    var buckets = Object.keys(byDay).sort().map(function (k) { return byDay[k]; });
    $('gTokensTotal').textContent = list.length + ' total';
    drawBarChart({
      box: 'statusChart',
      buckets: buckets,
      stack: [['served', '#2f8f5b', 'served'], ['waiting', '#9fb6cf', 'waiting'], ['skipped', '#e0a13c', 'skipped'], ['cancelled', '#c0392b', 'cancelled']],
      labelFn: shortDate,
      empty: 'No tokens in this range.'
    });
  }

  function drawCollections() {
    var box = $('collectionsChart');
    box.textContent = '';
    $('gCollections').textContent = money(0);
    emptyChart(box, 'No collections saved in this range. UPI and cash are recorded once the payment setup is added.');
  }

  function drawTable(list) {
    var box = $('histTable');
    box.textContent = '';
    $('histCount').textContent = list.length + (list.length === 1 ? ' token' : ' tokens');
    if (!list.length) {
      emptyChart(box, 'Nothing here yet.');
      paintBulkBar();
      return;
    }
    var table = document.createElement('table');
    table.className = 'hist-table hist-tokens';
    var head = document.createElement('tr');

    var thSel = document.createElement('th');
    thSel.className = 'sel-cell';
    var all = document.createElement('input');
    all.type = 'checkbox';
    all.id = 'histSelectAll';
    all.checked = list.length > 0 && list.every(function (t) { return selected.has(t.day + '#' + t.number); });
    all.addEventListener('change', function () {
      list.forEach(function (t) {
        var key = t.day + '#' + t.number;
        if (all.checked) selected.add(key); else selected.delete(key);
      });
      drawTable(list);
    });
    thSel.appendChild(all);
    head.appendChild(thSel);

    ['Token', 'Time', 'Status', 'Order', 'Total', 'Wait', ''].forEach(function (h) {
      var th = document.createElement('th');
      th.textContent = h;
      head.appendChild(th);
    });
    table.appendChild(head);

    list.slice().sort(function (a, b) { return b.number - a.number; }).forEach(function (t) {
      var tr = document.createElement('tr');
      var key = t.day + '#' + t.number;
      if (selected.has(key)) tr.className = 'picked';

      var cSel = document.createElement('td');
      cSel.className = 'sel-cell';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selected.has(key);
      cb.addEventListener('change', function () {
        if (cb.checked) selected.add(key); else selected.delete(key);
        tr.className = cb.checked ? 'picked' : '';
        paintBulkBar();
      });
      cSel.appendChild(cb);
      tr.appendChild(cSel);

      var c1 = document.createElement('td');
      c1.textContent = '#' + t.number;
      c1.className = 'strong';
      var c2 = document.createElement('td');
      c2.textContent = fmtTime(t.createdAt);
      var c3 = document.createElement('td');
      var pill = statusPill(t.status);
      c3.appendChild(pill);
      if (t.special) {
        var sp = document.createElement('span');
        sp.className = 'pill special';
        sp.textContent = '\u2605';
        sp.style.marginLeft = '4px';
        c3.appendChild(sp);
      }
      var c4 = document.createElement('td');
      c4.className = 'order-cell';
      c4.textContent = (t.items || []).map(function (i) { return i.qty + ' \u00d7 ' + i.name; }).join(', ');
      var c5 = document.createElement('td');
      c5.textContent = money(t.total);
      var c6 = document.createElement('td');
      var w = waitMinutes(t);
      c6.textContent = w === null ? '-' : (w < 1 ? '<1 min' : Math.round(w) + ' min');
      var cDel = document.createElement('td');
      cDel.className = 'del-cell';
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'row-del';
      del.innerHTML = '&times;';
      del.title = 'Delete token #' + t.number;
      del.addEventListener('click', function () { deleteTokens([t]); });
      cDel.appendChild(del);

      [c1, c2, c3, c4, c5, c6, cDel].forEach(function (c) { tr.appendChild(c); });
      table.appendChild(tr);
    });
    box.appendChild(table);
    paintBulkBar();
  }

  /* ---------- selection + delete ---------- */

  var selected = new Set();

  function paintBulkBar() {
    var bar = $('bulkBar');
    var n = selected.size;
    bar.className = 'bulk-bar' + (n ? '' : ' hidden');
    $('bulkCount').textContent = n + ' selected';
  }

  function deleteTokens(list) {
    if (!list.length) return;
    var label = list.length === 1 ? 'token #' + list[0].number : list.length + ' tokens';
    askConfirm('Delete ' + label + '?',
      'They are removed from the records for that day and the counts and totals change with them. This cannot be undone.',
      'Delete', function () {
        var byDay = {};
        list.forEach(function (t) {
          if (!byDay[t.day]) byDay[t.day] = [];
          byDay[t.day].push(t.number);
        });
        var days = Object.keys(byDay);
        Promise.all(days.map(function (day) {
          return api('/api/admin/history/delete', 'POST', { day: day, numbers: byDay[day] });
        })).then(function (results) {
          selected.clear();
          var last = results[results.length - 1];
          if (last && last.body && last.body.ok) {
            render(last.body);
            histFlash('Deleted ' + label + '.', true);
          }
          reloadRange();
        }).catch(function () { histFlash('Could not delete. Try again.'); });
      });
  }

  $('bulkDeleteBtn').addEventListener('click', function () {
    var list = scopeTokens().filter(function (t) { return selected.has(t.day + '#' + t.number); });
    deleteTokens(list);
  });

  $('bulkClearBtn').addEventListener('click', function () {
    selected.clear();
    renderHistory();
  });

  function drawDays() {
    var box = $('dayChips');
    box.textContent = '';
    var days = (histRows || []).filter(function (r) { return r.total > 0; })
      .map(function (r) { return r.day; });
    if (!days.length) {
      $('daysNote').textContent = 'No days in range.';
      return;
    }
    $('daysNote').textContent = days.length + (days.length === 1 ? ' day' : ' days') + ' in range';
    days.sort();
    if (days.indexOf(histDay) === -1) histDay = days[days.length - 1];

    days.forEach(function (d) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (d === histDay ? ' on' : '');
      b.textContent = dayLabel(d);
      b.addEventListener('click', function () {
        histDay = d;
        renderHistory();
      });
      box.appendChild(b);
    });
  }

  function renderHistory() {
    var list = filteredTokens();
    var scope = scopeTokens();

    /* KPIs */
    var served = scope.filter(function (t) { return t.status === 'served'; }).length;
    var skipped = scope.filter(function (t) { return t.status === 'skipped'; }).length;
    var cancelled = scope.filter(function (t) { return t.status === 'cancelled'; }).length;
    var waits = scope.map(waitMinutes).filter(function (w) { return w !== null; });
    var avg = waits.length ? waits.reduce(function (a, b) { return a + b; }, 0) / waits.length : null;

    $('kTokens').textContent = scope.length;
    $('kServed').textContent = served;
    $('kSkipped').textContent = skipped;
    $('kCancelled').textContent = cancelled;
    $('kAvgWait').textContent = avg === null ? '-' : (avg < 1 ? '<1 min' : Math.round(avg) + ' min');

    /* graphs */
    var days = (histRows || []).filter(function (r) { return r.total > 0; }).map(function (r) { return r.day; }).sort();
    var span = days.length ? (longDay(days[0]) + ' \u2013 ' + longDay(days[days.length - 1])) : 'no days in range';
    $('graphsTitle').textContent = 'Graphs \u00b7 ' + span;
    drawStatusChart(searchTokens());
    drawCollections();
    drawDays();
    drawTable(scope);

    $('histNote').textContent = 'A day is filed when you press Close day. Today is shown live. Showing ' +
      (histCounts === 'day' ? 'the selected day' : 'the whole range') + '.';
  }

  function loadHistory() {
    applyPreset($('rangeChips').querySelector('.chip.on') ? $('rangeChips').querySelector('.chip.on').getAttribute('data-preset') : 'today');
    return api('/api/admin/history?from=' + histFrom + '&to=' + histTo).then(function (res) {
      if (res.body && res.body.ok) {
        histRows = res.body.rows || [];
        histTokens = res.body.tokens || [];
        var days = histRows.filter(function (r) { return r.total > 0; }).map(function (r) { return r.day; }).sort();
        if (days.indexOf(histDay) === -1) histDay = days.length ? days[days.length - 1] : '';
        renderHistory();
      }
    }).catch(function () {});
  }

  function reloadRange() {
    api('/api/admin/history?from=' + histFrom + '&to=' + histTo).then(function (res) {
      if (res.body && res.body.ok) {
        histRows = res.body.rows || [];
        histTokens = res.body.tokens || [];
        var days = histRows.filter(function (r) { return r.total > 0; }).map(function (r) { return r.day; }).sort();
        histDay = days.length ? days[days.length - 1] : '';
        renderHistory();
      }
    }).catch(function () {});
  }

  /* ---------- filters ---------- */

  $('histFiltersBtn').addEventListener('click', function () {
    var panel = $('filterPanel');
    var open = panel.className.indexOf('hidden') === -1;
    panel.className = 'card filter-panel' + (open ? ' hidden' : '');
    $('histFiltersBtn').className = 'btn btn-sm ' + (open ? 'btn-navy' : 'btn-outline');
  });

  $('statusChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    histStatus = chip.getAttribute('data-status');
    Array.prototype.forEach.call($('statusChips').children, function (c) {
      c.className = 'chip' + (c === chip ? ' on' : '');
    });
    renderHistory();
  });

  $('rangeChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    Array.prototype.forEach.call($('rangeChips').children, function (c) {
      c.className = 'chip' + (c === chip ? ' on' : '');
    });
    applyPreset(chip.getAttribute('data-preset'));
    reloadRange();
  });

  $('countChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    histCounts = chip.getAttribute('data-counts');
    Array.prototype.forEach.call($('countChips').children, function (c) {
      c.className = 'chip' + (c === chip ? ' on' : '');
    });
    renderHistory();
  });

  $('histFrom').addEventListener('change', function () {
    histFrom = $('histFrom').value || histFrom;
    if (histFrom > histTo) histTo = histFrom;
    $('histTo').value = histTo;
    Array.prototype.forEach.call($('rangeChips').children, function (c) { c.className = 'chip'; });
    reloadRange();
  });

  $('histTo').addEventListener('change', function () {
    histTo = $('histTo').value || histTo;
    if (histTo < histFrom) histFrom = histTo;
    $('histFrom').value = histFrom;
    Array.prototype.forEach.call($('rangeChips').children, function (c) { c.className = 'chip'; });
    reloadRange();
  });

  $('histSearch').addEventListener('input', function () {
    histSearch = $('histSearch').value.trim();
    renderHistory();
  });

  $('graphsToggle').addEventListener('click', function () {
    graphsOpen = !graphsOpen;
    $('graphsBody').className = graphsOpen ? '' : 'hidden';
    $('graphsChev').innerHTML = graphsOpen ? '&#9662;' : '&#9656;';
  });

  $('histQueueBtn').addEventListener('click', function () { showTab('queue'); });

  /* ---------- exports ---------- */

  function histFlash(msg, ok) {
    var box = $('histAlert');
    if (!msg) { box.className = 'alert'; box.textContent = ''; return; }
    box.className = 'alert show';
    box.style.color = ok ? '#1f7a4d' : '';
    box.style.background = ok ? '#e8f5ec' : '';
    box.style.borderColor = ok ? '#cfe9d8' : '';
    box.textContent = msg;
    setTimeout(function () { if (box.textContent === msg) histFlash(''); }, 4000);
  }

  function csvCell(v) {
    var s = String(v == null ? '' : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  $('histCsvBtn').addEventListener('click', function () {
    var list = scopeTokens();
    if (!list.length) { histFlash('Nothing to export for this scope.'); return; }
    var lines = [['Date', 'Token', 'Status', 'Order', 'Total', 'Issued', 'Served', 'Wait (min)'].join(',')];
    list.slice().sort(function (a, b) { return a.day === b.day ? a.number - b.number : (a.day < b.day ? -1 : 1); })
      .forEach(function (t) {
        var w = waitMinutes(t);
        lines.push([
          t.day,
          t.number,
          t.status,
          (t.items || []).map(function (i) { return i.qty + ' x ' + i.name; }).join(' | '),
          t.total,
          fmtTime(t.createdAt),
          t.servedAt ? fmtTime(t.servedAt) : '',
          w === null ? '' : Math.round(w)
        ].map(csvCell).join(','));
      });
    var blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'token-history-' + histFrom + '-to-' + histTo + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    histFlash('CSV downloaded - ' + list.length + ' tokens.', true);
  });

  $('histPdfBtn').addEventListener('click', function () {
    if (!scopeTokens().length) { histFlash('Nothing to export for this scope.'); return; }
    document.body.classList.add('print-history');
    window.print();
  });

  window.addEventListener('afterprint', function () {
    document.body.classList.remove('print-history');
  });

  /* ------------------------------------------------------------------ */
  /* collections - Daily Hisab Book                                      */
  /* ------------------------------------------------------------------ */

  var colMode = 'both';        // both | upi | cash
  var colPreset = 'month';     // week | month | year
  var trendPreset = 'month';   // week | month | year
  var colFrom = '';
  var colTo = '';
  var colTarget = 9000;
  var colTargetAuto = true;
  var colTargetMode = 'both';
  var benchFrom = '';
  var benchTo = '';
  var benchPreset = '30';
  var colEditing = '';

  var COL_PALETTES = {
    green: { main: '#2f8f5b', alt: '#3d5a80', soft: '#e8f5ec' },
    navy: { main: '#3d5a80', alt: '#2f8f5b', soft: '#eaf0f7' },
    amber: { main: '#d98c1f', alt: '#8c5a12', soft: '#fdf3e3' },
    violet: { main: '#6d5bd0', alt: '#8f7ae6', soft: '#f1eefc' }
  };

  var colTheme = localStorage.getItem('dhaba_col_theme') || 'green';
  var colUnlocked = sessionStorage.getItem('dhaba_col_unlocked') === '1';

  function colPal() { return COL_PALETTES[colTheme] || COL_PALETTES.green; }

  function applyColTheme() {
    var panel = $('collectionPanel');
    var hidden = panel.className.indexOf('hidden') > -1;
    panel.className = 'hisab theme-' + colTheme + (hidden ? ' hidden' : '');
    Array.prototype.forEach.call($('colThemeChips').children, function (c) {
      c.className = 'chip theme ' + c.getAttribute('data-theme') +
        (c.getAttribute('data-theme') === colTheme ? ' on' : '');
    });
  }

  function showColLock(show) {
    $('colLock').className = 'col-lock' + (show ? '' : ' hidden');
    $('colBody').className = show ? 'hidden' : '';
  }

  function colEntries() {
    return (lastState && lastState.collections) || [];
  }

  function mondayOf(day) {
    var d = new Date(day + 'T00:00:00Z');
    var dow = (d.getUTCDay() + 6) % 7;
    return new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10);
  }

  function inr(n) {
    var v = Number(n) || 0;
    return '\u20b9' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }

  function dayAdd(day, delta) {
    var d = new Date(day + 'T00:00:00Z');
    return new Date(d.getTime() + delta * 86400000).toISOString().slice(0, 10);
  }

  function dayDiff(a, b) {
    return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
  }

  function weekdayName(day) {
    return new Date(day + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short' });
  }

  function monthLabel(key) {
    var p = key.split('-');
    return MONTHS[Number(p[1]) - 1] + " '" + p[0].slice(2);
  }

  function entryFor(day) {
    return colEntries().filter(function (c) { return c.day === day; })[0] || null;
  }

  function valueOf(entry, mode) {
    if (!entry) return 0;
    if (mode === 'upi') return entry.upi;
    if (mode === 'cash') return entry.cash;
    return entry.upi + entry.cash;
  }

  /** one row per day for the range, with collections and token counts */
  function dailySeries(from, to, sourceRows) {
    var out = [];
    if (!from || !to || from > to) return out;
    var rowsByDay = {};
    (sourceRows || histRows || []).forEach(function (r) { rowsByDay[r.day] = r; });
    var total = Math.min(400, dayDiff(from, to) + 1);
    for (var i = 0; i < total; i++) {
      var day = dayAdd(from, i);
      var e = entryFor(day);
      var r = rowsByDay[day];
      out.push({
        day: day,
        upi: e ? e.upi : 0,
        cash: e ? e.cash : 0,
        total: e ? e.upi + e.cash : 0,
        tokens: r ? r.total : 0,
        served: r ? (r.byStatus ? r.byStatus.served : 0) : 0
      });
    }
    return out;
  }

  function seriesValue(row, mode) {
    if (mode === 'upi') return row.upi;
    if (mode === 'cash') return row.cash;
    if (mode === 'tokens') return row.tokens;
    return row.total;
  }

  /* ---------- chart: one or more lines, optional area fill ---------- */

  function lineChart(boxId, opts) {
    var box = $(boxId);
    box.textContent = '';
    var labels = opts.labels || [];
    var series = (opts.series || []).filter(function (x) { return x.values && x.values.length; });
    var hasData = series.some(function (sr) {
      return sr.values.some(function (v) { return Number(v) > 0; });
    });
    if (!labels.length || !series.length || !hasData) {
      emptyChart(box, opts.empty || 'No data in this range.');
      return;
    }

    var W = 640, H = 240, L = 58, R = 14, T = 18, B = 38;
    var iw = W - L - R, ih = H - T - B;
    var top = 0;
    series.forEach(function (sr) {
      sr.values.forEach(function (v) { if (v > top) top = v; });
    });
    var steps = 4;
    var stepVal = niceMax((top || 1) / steps);
    var max = stepVal * steps;

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img' });

    var defs = svgEl('defs', {});
    var grad = svgEl('linearGradient', { id: boxId + '-fill', x1: '0', y1: '0', x2: '0', y2: '1' });
    var g1 = svgEl('stop', { offset: '0%', 'stop-color': opts.color || '#2f8f5b', 'stop-opacity': '0.28' });
    var g2 = svgEl('stop', { offset: '100%', 'stop-color': opts.color || '#2f8f5b', 'stop-opacity': '0.02' });
    grad.appendChild(g1);
    grad.appendChild(g2);
    defs.appendChild(grad);
    svg.appendChild(defs);

    for (var i = 0; i <= steps; i++) {
      var y = T + ih - (ih * i) / steps;
      svg.appendChild(svgEl('line', {
        x1: L, y1: y, x2: W - R, y2: y,
        stroke: i === 0 ? '#dbe2ea' : '#eef1f5', 'stroke-width': 1
      }));
      var lab = svgEl('text', { x: L - 10, y: y + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: '#98a2b3' });
      lab.textContent = opts.money === false ? tickLabel(stepVal * i) : '\u20b9' + tickLabel(stepVal * i);
      svg.appendChild(lab);
    }

    var n = labels.length;
    var stepX = n > 1 ? iw / (n - 1) : 0;

    function smoothPath(pts) {
      if (!pts.length) return '';
      if (pts.length < 3) {
        return pts.map(function (pt, i) { return (i ? 'L' : 'M') + pt[0].toFixed(1) + ' ' + pt[1].toFixed(1); }).join(' ');
      }
      var d = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
      var t = 0.18;
      for (var i = 0; i < pts.length - 1; i++) {
        var p0 = pts[i - 1] || pts[i];
        var p1 = pts[i];
        var p2 = pts[i + 1];
        var p3 = pts[i + 2] || p2;
        var c1x = p1[0] + (p2[0] - p0[0]) * t;
        var c1y = p1[1] + (p2[1] - p0[1]) * t;
        var c2x = p2[0] - (p3[0] - p1[0]) * t;
        var c2y = p2[1] - (p3[1] - p1[1]) * t;
        d += ' C' + c1x.toFixed(1) + ' ' + c1y.toFixed(1) + ', ' +
             c2x.toFixed(1) + ' ' + c2y.toFixed(1) + ', ' +
             p2[0].toFixed(1) + ' ' + p2[1].toFixed(1);
      }
      return d;
    }
    var xAt = function (idx) { return L + stepX * idx; };
    var yAt = function (v) { return T + ih - (v / max) * ih; };

    series.forEach(function (sr) {
      var pts = sr.values.map(function (v, idx) { return [xAt(idx), yAt(v)]; });
      var d = sr.smooth === false
        ? pts.map(function (pt, idx) { return (idx ? 'L' : 'M') + pt[0].toFixed(1) + ' ' + pt[1].toFixed(1); }).join(' ')
        : smoothPath(pts);
      if (sr.fill) {
        var area = d + ' L ' + xAt(n - 1).toFixed(1) + ' ' + (T + ih) + ' L ' + xAt(0).toFixed(1) + ' ' + (T + ih) + ' Z';
        svg.appendChild(svgEl('path', { d: area, fill: 'url(#' + boxId + '-fill)', stroke: 'none' }));
      }
      svg.appendChild(svgEl('path', {
        d: d, fill: 'none', stroke: sr.color || '#2f8f5b',
        'stroke-width': sr.width || 2,
        'stroke-dasharray': sr.dashed ? '5 4' : 'none',
        'stroke-linejoin': 'round', 'stroke-linecap': 'round'
      }));
      if (sr.dots !== false) {
        pts.forEach(function (pt, idx) {
          var c = svgEl('circle', { cx: pt[0], cy: pt[1], r: n > 40 ? 1.6 : 2.6, fill: '#fff', stroke: sr.color || '#2f8f5b', 'stroke-width': 1.6 });
          var tip = svgEl('title', {});
          tip.textContent = labels[idx] + ': ' + (opts.money === false ? sr.values[idx] : inr(sr.values[idx]));
          c.appendChild(tip);
          svg.appendChild(c);
        });
      }
    });

    if (opts.markPeak && series.length) {
      var main = series[0];
      var peakIdx = 0;
      main.values.forEach(function (v, i) { if (v > main.values[peakIdx]) peakIdx = i; });
      var peakVal = main.values[peakIdx];
      if (peakVal > 0) {
        var px = xAt(peakIdx);
        var py = yAt(peakVal);
        svg.appendChild(svgEl('circle', { cx: px, cy: py, r: 5.5, fill: '#2f8f5b', stroke: '#fff', 'stroke-width': 2 }));
        var capX = Math.min(W - R - 6, Math.max(L + 6, px));
        var capAnchor = px > W - 110 ? 'end' : (px < L + 70 ? 'start' : 'middle');
        var cap = svgEl('text', {
          x: capAnchor === 'end' ? W - R - 6 : (capAnchor === 'start' ? L + 6 : capX),
          y: Math.max(T + 10, py - 12),
          'text-anchor': capAnchor, 'font-size': 10.5, 'font-weight': 800, fill: '#1f7a4d'
        });
        cap.textContent = 'Highest ' + (opts.money === false ? peakVal : inr(peakVal));
        svg.appendChild(cap);
      }
    }

    var labelStep = Math.max(1, Math.ceil(n / 9));
    labels.forEach(function (lb, idx) {
      if ((n - 1 - idx) % labelStep !== 0) return;
      var t = svgEl('text', { x: xAt(idx), y: H - 14, 'text-anchor': 'middle', 'font-size': 10, fill: '#7c8798' });
      t.textContent = lb;
      svg.appendChild(t);
    });

    box.appendChild(svg);
  }

  /* ---------- chart: weekday bars ---------- */

  function weekdayBars(boxId, buckets, opts) {
    var box = $(boxId);
    box.textContent = '';
    if (!buckets.length || buckets.every(function (b) { return !b.value; })) {
      emptyChart(box, 'No collections yet.');
      return;
    }
    var W = 640, H = 220, L = 52, R = 12, T = 22, B = 34;
    var iw = W - L - R, ih = H - T - B;
    var steps = 4;
    var stepVal = niceMax((Math.max.apply(null, buckets.map(function (b) { return b.value; })) || 1) / steps);
    var max = stepVal * steps;
    var slot = iw / buckets.length;
    var barW = Math.min(46, slot * 0.5);

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img' });
    for (var i = 0; i <= steps; i++) {
      var y = T + ih - (ih * i) / steps;
      svg.appendChild(svgEl('line', { x1: L, y1: y, x2: W - R, y2: y, stroke: i === 0 ? '#dbe2ea' : '#eef1f5', 'stroke-width': 1 }));
      var lab = svgEl('text', { x: L - 10, y: y + 4, 'text-anchor': 'end', 'font-size': 10.5, fill: '#98a2b3' });
      lab.textContent = '\u20b9' + tickLabel(stepVal * i);
      svg.appendChild(lab);
    }

    buckets.forEach(function (b, idx) {
      var cx = L + slot * idx + slot / 2;
      var h = (b.value / max) * ih;
      var y = T + ih - h;
      var rect = svgEl('rect', { x: cx - barW / 2, y: y, width: barW, height: Math.max(h, b.value ? 2 : 0), fill: (opts && opts.color) || '#3d5a80', rx: 3 });
      var tip = svgEl('title', {});
      tip.textContent = b.key + ': ' + inr(b.value);
      rect.appendChild(tip);
      svg.appendChild(rect);
      if (b.value) {
        var vt = svgEl('text', { x: cx, y: y - 6, 'text-anchor': 'middle', 'font-size': 9.5, 'font-weight': 700, fill: '#48566b' });
        vt.textContent = tickLabel(b.value);
        svg.appendChild(vt);
      }
      var lb = svgEl('text', { x: cx, y: H - 12, 'text-anchor': 'middle', 'font-size': 10, fill: '#7c8798' });
      lb.textContent = b.key;
      svg.appendChild(lb);
    });

    box.appendChild(svg);
  }

  /* ---------- chart: payment mix donut ---------- */

  function mixDonut(upi, cash, pal) {
    pal = pal || { main: '#2f8f5b', alt: '#3d5a80' };
    var wrap = $('colMixChart');
    wrap.textContent = '';
    var total = upi + cash;
    if (!total) {
      emptyChart(wrap, 'No collections yet.');
      return;
    }
    var parts = [
      { k: 'UPI', v: upi, c: pal.main },
      { k: 'Cash', v: cash, c: pal.alt }
    ].filter(function (p) { return p.v > 0; });

    var R = 56, C = 2 * Math.PI * R;
    var svg = svgEl('svg', { viewBox: '0 0 150 150' });
    var off = 0;
    parts.forEach(function (p) {
      var frac = p.v / total;
      svg.appendChild(svgEl('circle', {
        cx: 75, cy: 75, r: R, fill: 'none', stroke: p.c, 'stroke-width': 22,
        'stroke-dasharray': (frac * C).toFixed(2) + ' ' + C.toFixed(2),
        'stroke-dashoffset': (-off).toFixed(2),
        transform: 'rotate(-90 75 75)'
      }));
      off += frac * C;
    });
    var t1 = svgEl('text', { x: 75, y: 74, 'text-anchor': 'middle', 'font-size': 15, 'font-weight': 800, fill: '#1f2a37' });
    t1.textContent = tickLabel(total);
    var t2 = svgEl('text', { x: 75, y: 90, 'text-anchor': 'middle', 'font-size': 8.5, fill: '#7c8798' });
    t2.textContent = 'TOTAL';
    svg.appendChild(t1);
    svg.appendChild(t2);
    wrap.appendChild(svg);

    var legend = document.createElement('div');
    legend.className = 'donut-legend';
    parts.forEach(function (p) {
      var row = document.createElement('div');
      var i = document.createElement('i');
      i.style.background = p.c;
      var s = document.createElement('span');
      s.textContent = p.k;
      var b = document.createElement('b');
      b.textContent = Math.round((p.v / total) * 100) + '%';
      row.appendChild(i); row.appendChild(s); row.appendChild(b);
      legend.appendChild(row);
    });
    wrap.appendChild(legend);
  }

  /* ---------- sections ---------- */

  function renderTracked() {
    var entries = colEntries().slice().sort(function (a, b) { return a.day < b.day ? 1 : -1; });
    var upi = entries.reduce(function (n, c) { return n + c.upi; }, 0);
    var cash = entries.reduce(function (n, c) { return n + c.cash; }, 0);
    $('tkUpi').textContent = inr(upi);
    $('tkCash').textContent = inr(cash);
    $('tkUpiNote').textContent = entries.length + ' day' + (entries.length === 1 ? '' : 's') + ' tracked';
    $('tkCashNote').textContent = 'Not tracked \u00b7 ' + inr(0);

    var box = $('trackedTable');
    box.textContent = '';
    if (!entries.length) {
      emptyChart(box, 'No collections recorded yet. Add the first day on the left.');
      return;
    }
    var rowsByDay = {};
    (histRows || []).forEach(function (r) { rowsByDay[r.day] = r; });
    var table = document.createElement('table');
    table.className = 'hist-table col-table';
    var head = document.createElement('tr');
    ['Date', 'UPI', 'Cash', 'Tokens'].forEach(function (h) {
      var th = document.createElement('th');
      th.textContent = h;
      head.appendChild(th);
    });
    table.appendChild(head);
    entries.forEach(function (c) {
      var tr = document.createElement('tr');
      var d = document.createElement('td');
      d.textContent = c.day;
      var u = document.createElement('td');
      u.textContent = inr(c.upi);
      var ca = document.createElement('td');
      ca.textContent = inr(c.cash);
      var tk = document.createElement('td');
      tk.textContent = rowsByDay[c.day] ? rowsByDay[c.day].total : 0;
      [d, u, ca, tk].forEach(function (x) { tr.appendChild(x); });
      tr.addEventListener('click', function () { loadDay(c.day); });
      table.appendChild(tr);
    });
    box.appendChild(table);
  }

  function renderSummaryCards() {
    var today = istToday();
    var weekStart = mondayOf(today);
    var monthStart = today.slice(0, 8) + '01';

    var tEntry = entryFor(today);
    $('colKToday').textContent = inr(tEntry ? tEntry.upi + tEntry.cash : 0);
    $('colKTodaySub').textContent = 'UPI ' + inr(tEntry ? tEntry.upi : 0) + ' \u00b7 Cash ' + inr(tEntry ? tEntry.cash : 0);

    var weekTotal = 0;
    colEntries().forEach(function (c) { if (c.day >= weekStart && c.day <= today) weekTotal += c.upi + c.cash; });
    $('colKWeek').textContent = inr(weekTotal);
    $('colKWeekSub').textContent = dayLabel(weekStart) + ' \u2013 ' + dayLabel(dayAdd(weekStart, 6));

    var monthTotal = 0;
    colEntries().forEach(function (c) { if (c.day.slice(0, 7) === monthStart.slice(0, 7)) monthTotal += c.upi + c.cash; });
    $('colKMonth').textContent = inr(monthTotal);
    $('colKMonthSub').textContent = monthLabel(monthStart.slice(0, 7)) + ' \u00b7 1 to ' +
      new Date(new Date(monthStart + 'T00:00:00Z').getFullYear(), new Date(monthStart + 'T00:00:00Z').getMonth() + 1, 0).getDate();
  }

  function renderRegister() {
    var box = $('colRegister');
    box.textContent = '';
    var entries = colEntries().slice().sort(function (a, b) { return a.day < b.day ? 1 : -1; });
    if (!entries.length) {
      emptyChart(box, 'No days saved yet.');
      return;
    }
    entries.forEach(function (c) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'register-row' + (c.day === colEditing ? ' on' : '');
      var d = document.createElement('span');
      d.className = 'reg-day';
      d.textContent = dayLabel(c.day);
      var v = document.createElement('b');
      v.textContent = inr(c.upi + c.cash);
      row.appendChild(d);
      row.appendChild(v);
      row.addEventListener('click', function () { loadDay(c.day); });
      box.appendChild(row);
    });
  }

  function loadDay(day) {
    colEditing = day;
    $('colDate').value = day;
    var e = entryFor(day);
    $('colDeleteDayBtn').className = 'btn btn-sm btn-ghost' + (e ? '' : ' hidden');
    $('colUpi').value = e ? e.upi : '';
    $('colCash').value = e ? e.cash : '';
    $('colEntryNote').textContent = e ? 'Editing ' + dayLabel(day) : 'New entry for ' + dayLabel(day);
    paintEntryTotal();
    renderRegister();
  }

  function paintEntryTotal() {
    var upi = Number($('colUpi').value || 0);
    var cash = Number($('colCash').value || 0);
    $('colEntryTotal').textContent = inr(upi + cash);
  }

  function analyticsRange() {
    var today = istToday();
    if (colFrom && colTo) return { from: colFrom, to: colTo };
    return { from: dayAdd(today, -29), to: today };
  }

  function renderAnalytics() {
    var range = analyticsRange();
    var rows = dailySeries(range.from, range.to);
    var mode = colMode;

    var upi = rows.reduce(function (n, r) { return n + r.upi; }, 0);
    var cash = rows.reduce(function (n, r) { return n + r.cash; }, 0);
    var total = upi + cash;
    var active = rows.filter(function (r) { return r.total > 0; }).length;

    var modeTotal = mode === 'upi' ? upi : (mode === 'cash' ? cash : total);

    $('aUpi').textContent = inr(upi);
    $('aCash').textContent = inr(cash);
    $('aAvgDay').textContent = inr(rows.length ? modeTotal / rows.length : 0);
    $('aAvgActive').textContent = inr(active ? modeTotal / active : 0);
    $('aTotal').textContent = inr(modeTotal);

    /* trend chart */
    var trendRows;
    if (trendPreset === 'year') {
      var byMonth = {};
      rows.forEach(function (r) {
        var k = r.day.slice(0, 7);
        if (!byMonth[k]) byMonth[k] = { upi: 0, cash: 0, total: 0, tokens: 0 };
        byMonth[k].upi += r.upi;
        byMonth[k].cash += r.cash;
        byMonth[k].total += r.total;
        byMonth[k].tokens += r.tokens;
      });
      trendRows = Object.keys(byMonth).sort().map(function (k) {
        return { label: monthLabel(k), value: seriesValue(byMonth[k], mode) };
      });
    } else {
      trendRows = rows.map(function (r) {
        return { label: shortDate(r.day), value: seriesValue(r, mode) };
      });
      if (trendPreset === 'week') trendRows = trendRows.slice(-7);
    }
    $('aTrendTotal').textContent = inr(trendRows.reduce(function (n, r) { return n + r.value; }, 0));
    lineChart('colTrendChart', {
      labels: trendRows.map(function (r) { return r.label; }),
      series: [{ values: trendRows.map(function (r) { return r.value; }), color: colPal().main, fill: true, smooth: true }],
      color: colPal().main,
      markPeak: true
    });

    /* payment mix */
    mixDonut(upi, cash, colPal());

    /* weekday averages */
    var wd = { Mon: [], Tue: [], Wed: [], Thu: [], Fri: [], Sat: [], Sun: [] };
    rows.forEach(function (r) {
      var k = weekdayName(r.day);
      if (!wd[k]) wd[k] = [];
      wd[k].push(seriesValue(r, mode));
    });
    var order = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    weekdayBars('colWeekdayChart', order.map(function (k) {
      var list = wd[k] || [];
      var avg = list.length ? list.reduce(function (a, b) { return a + b; }, 0) / list.length : 0;
      return { key: k, value: avg };
    }), { color: colPal().alt });

    /* UPI vs Cash by day */
    drawBarChart({
      box: 'colStackChart',
      buckets: rows.slice(-31).map(function (r) {
        return { key: r.day, total: r.upi + r.cash, parts: { upi: r.upi, cash: r.cash } };
      }),
      stack: [['upi', colPal().main, 'UPI'], ['cash', colPal().alt, 'cash']],
      labelFn: shortDate,
      money: true,
      showLine: false,
      empty: 'No collections yet.'
    });

    /* trend with 7-day average */
    var vals = rows.map(function (r) { return seriesValue(r, mode); });
    var avg7 = vals.map(function (_, idx) {
      var from = Math.max(0, idx - 6);
      var slice = vals.slice(from, idx + 1);
      return slice.reduce(function (a, b) { return a + b; }, 0) / slice.length;
    });
    lineChart('colAvgChart', {
      labels: rows.map(function (r) { return shortDate(r.day); }),
      series: [
        { values: vals, color: colPal().main, width: 1.8, dots: false },
        { values: avg7, color: '#e0913c', width: 1.8, dashed: true, dots: false }
      ]
    });

    /* month pace: this month vs last month, cumulative */
    var today = istToday();
    var thisMonthKey = today.slice(0, 7);
    var lastKey = monthLabel(shiftMonth(thisMonthKey, -1));
    var thisDays = rows.filter(function (r) { return r.day.slice(0, 7) === thisMonthKey; });
    var lastDays = rows.filter(function (r) { return r.day.slice(0, 7) === monthLabelToKey(lastKey); });
    var cum = function (list) {
      var run = 0;
      return list.map(function (r) { run += seriesValue(r, mode); return run; });
    };
    var thisCum = cum(thisDays);
    var lastCum = cum(lastDays);
    var thisSum = thisCum.length ? thisCum[thisCum.length - 1] : 0;
    var lastSum = lastCum.length ? lastCum[lastCum.length - 1] : 0;
    var diff = thisSum - lastSum;
    $('colPaceBadge').textContent = lastSum
      ? (diff >= 0 ? '+' : '') + inr(diff) + ' (' + (diff >= 0 ? '+' : '') + Math.round((diff / lastSum) * 100) + '%)'
      : inr(thisSum);
    $('colPaceBadge').className = diff >= 0 ? 'pace-badge up' : 'pace-badge down';

    var labelsPace = [];
    for (var d = 1; d <= 31; d++) labelsPace.push(String(d));
    lineChart('colPaceChart', {
      labels: labelsPace,
      series: [
        { values: thisCum, color: colPal().main, fill: true, smooth: true },
        { values: lastCum, color: '#98a2b3', dashed: true, dots: false, smooth: true }
      ],
      color: colPal().main,
      empty: 'No collections in this month yet.'
    });

    /* benchmark table (its own date range) */
    renderBenchmark();
  }

  function shiftMonth(key, delta) {
    var p = key.split('-');
    var d = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1 + delta, 1));
    return d.toISOString().slice(0, 7);
  }

  function monthLabelToKey(label) {
    var p = label.replace("'", '').split(' ');
    var idx = MONTHS.indexOf(p[0]);
    return '20' + p[1] + '-' + String(idx + 1).padStart(2, '0');
  }

  var colBenchAll = false;

  var benchHistRows = null;

  function benchSeries() {
    var today = istToday();
    if (!benchFrom || !benchTo) {
      benchFrom = dayAdd(today, -29);
      benchTo = today;
    }
    return dailySeries(benchFrom, benchTo, benchHistRows || histRows);
  }

  function loadBenchRange(then) {
    if (!benchFrom || !benchTo) { if (then) then(); return; }
    api('/api/admin/history?from=' + benchFrom + '&to=' + benchTo).then(function (res) {
      if (res.body && res.body.ok) benchHistRows = res.body.rows || [];
      if (then) then();
    }).catch(function () { if (then) then(); });
  }

  function syncBenchChips() {
    var len = (benchFrom && benchTo) ? dayDiff(benchFrom, benchTo) + 1 : 0;
    var match = String(len);
    var found = false;
    Array.prototype.forEach.call($('benchPresetChips').children, function (c) {
      var bp = c.getAttribute('data-bp');
      var on = bp === match;
      if (on) found = true;
      c.className = 'chip' + (on ? ' on' : '');
    });
    if (!found) {
      Array.prototype.forEach.call($('benchPresetChips').children, function (c) { c.className = 'chip'; });
    }
  }

  function setBenchRange(from, to, then) {
    benchFrom = from;
    benchTo = to;
    $('benchFrom').value = from;
    $('benchTo').value = to;
    syncBenchChips();
    loadBenchRange(function () {
      renderBenchmark();
      if (then) then();
    });
  }

  /**
   * Auto target = the money taken divided by the number of days in the range
   * (calendar days, so empty days count as zero). That is the figure a shop
   * owner means by "average per day".
   */
  function autoTarget(rows) {
    if (!rows.length) return 0;
    var sum = rows.reduce(function (n, r) { return n + r.total; }, 0);
    if (!sum) return 0;
    return Math.round((sum / rows.length) / 100) * 100;
  }

  function autoTargetActive(rows) {
    var withData = rows.filter(function (r) { return r.total > 0; });
    if (!withData.length) return 0;
    var sum = withData.reduce(function (n, r) { return n + r.total; }, 0);
    return Math.round((sum / withData.length) / 100) * 100;
  }

  function renderBenchmark() {
    var box = $('colBenchTable');
    box.textContent = '';
    var rows = benchSeries();
    var target = colTargetAuto ? autoTarget(rows) : colTarget;
    var targetText = colTargetMode === 'tokens' ? target + ' tokens' : inr(target);

    var totalInRange = rows.reduce(function (n, r) { return n + r.total; }, 0);
    var activeDays = rows.filter(function (r) { return r.total > 0; }).length;

    $('colTargetNote').textContent = 'Comparing with ' + targetText + ' a day' + (colTargetAuto ? ' (your average)' : '');
    $('colBenchNote').textContent = colTargetAuto
      ? 'Your average: ' + inr(totalInRange) + ' over ' + rows.length + ' day' + (rows.length === 1 ? '' : 's') +
        ' = ' + inr(rows.length ? totalInRange / rows.length : 0) + ' a day' +
        (activeDays && activeDays < rows.length
          ? ' (counting only the ' + activeDays + ' day' + (activeDays === 1 ? '' : 's') + ' with takings: ' +
            inr(totalInRange / activeDays) + ' a day)'
          : '')
      : 'Every day is compared with the fixed figure of ' + targetText + ' a day.';

    /* only days that actually have a figure - a day with no entry is not "below target" */
    var list = rows.filter(function (r) { return seriesValue(r, colTargetMode) > 0; }).reverse();
    var shown = colBenchAll ? list : list.slice(0, 10);
    $('colBenchMore').className = 'btn btn-sm btn-ghost bench-more' + (list.length > 10 ? '' : ' hidden');
    $('colBenchMore').textContent = colBenchAll
      ? 'Show fewer rows'
      : 'Show all ' + list.length + ' rows';
    var values = list.map(function (r) { return seriesValue(r, colTargetMode); });
    if (!rows.length || !list.length) {
      emptyChart(box, 'No collections in this range yet - save a day above and it appears here.');
      return;
    }
    var maxDev = Math.max.apply(null, values.map(function (v) { return Math.abs(v - target); })) || 1;

    var wrap = document.createElement('div');
    wrap.className = 'bench-list';

    shown.forEach(function (r, idx) {
      var v = seriesValue(r, colTargetMode);
      var prev = idx > 0 ? seriesValue(shown[idx - 1], colTargetMode) : null;
      var dev = v - target;
      var above = dev >= 0;

      var row = document.createElement('div');
      row.className = 'bench-row';

      var day = document.createElement('span');
      day.className = 'bench-day';
      day.textContent = new Date(r.day + 'T00:00:00Z').toLocaleDateString('en-IN', {
        timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
      });

      var track = document.createElement('div');
      track.className = 'bench-track';
      var mid = document.createElement('i');
      mid.className = 'bench-mid';
      track.appendChild(mid);
      var bar = document.createElement('i');
      bar.className = 'bench-bar ' + (above ? 'above' : 'below');
      var widthPct = Math.min(50, (Math.abs(dev) / maxDev) * 50);
      if (above) {
        bar.style.left = '50%';
        bar.style.width = widthPct + '%';
      } else {
        bar.style.right = '50%';
        bar.style.width = widthPct + '%';
      }
      if (widthPct >= 14) {
        var val = document.createElement('span');
        val.className = 'bench-val';
        val.textContent = colTargetMode === 'tokens' ? String(v) : inr(v);
        bar.appendChild(val);
      }
      track.appendChild(bar);

      var label = document.createElement('span');
      label.className = 'bench-label ' + (above ? 'above' : 'below');
      label.textContent = above ? 'Above average' : 'Below average';

      var delta = document.createElement('span');
      delta.className = 'bench-delta';
      if (prev === null) {
        delta.textContent = '\u2013';
      } else {
        var d = v - prev;
        delta.innerHTML = (colTargetMode === 'tokens' ? String(v) : inr(v)) + ' <em class="' +
          (d >= 0 ? 'up' : 'down') + '">(' + (d >= 0 ? '\u2191' : '\u2193') +
          (colTargetMode === 'tokens' ? Math.abs(d) : inr(Math.abs(d))) + ')</em>';
      }

      row.appendChild(day);
      row.appendChild(track);
      row.appendChild(label);
      row.appendChild(delta);
      wrap.appendChild(row);
    });

    box.appendChild(wrap);
  }

  function renderCollections() {
    if (!$('colFrom').value && !colFrom) {
      var today = istToday();
      colFrom = dayAdd(today, -29);
      colTo = today;
      $('colFrom').value = colFrom;
      $('colTo').value = colTo;
    }
    if (!$('colDate').value) $('colDate').value = istToday();
    if (!colEditing) colEditing = $('colDate').value;

    if (!benchFrom || !benchTo) {
      var t0 = istToday();
      benchFrom = dayAdd(t0, -29);
      benchTo = t0;
      $('benchFrom').value = benchFrom;
      $('benchTo').value = benchTo;
    }

    $('colDeleteDayBtn').className = 'btn btn-sm btn-ghost' +
      (entryFor($('colDate').value) ? '' : ' hidden');

    renderTracked();
    renderSummaryCards();
    renderRegister();
    renderAnalytics();
    paintEntryTotal();
  }

  /* ---------- events ---------- */

  function unlockCollections() {
    var pin = ($('colPinInput').value || '').trim();
    if (!/^\d{4}$/.test(pin)) {
      $('colPinError').textContent = 'Enter the 4-digit PIN.';
      return;
    }
    $('colPinError').textContent = 'Checking...';
    /* plain fetch: a wrong PIN is a 401 and must NOT log the whole admin out */
    fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: pin })
    }).then(function (r) {
      return r.json().then(function (b) { return { status: r.status, body: b }; });
    }).then(function (res) {
      if (res.body && res.body.ok) {
        session = res.body.session || session;
        sessionStorage.setItem(SESSION_KEY, session);
        colUnlocked = true;
        sessionStorage.setItem('dhaba_col_unlocked', '1');
        $('colPinInput').value = '';
        $('colPinError').textContent = '';
        showColLock(false);
        renderCollections();
      } else {
        $('colPinError').textContent = 'Wrong PIN.';
        $('colPinInput').value = '';
      }
    }).catch(function () { $('colPinError').textContent = 'No internet. Try again.'; });
  }

  $('colUnlockBtn').addEventListener('click', unlockCollections);
  $('colPinInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') unlockCollections();
  });

  $('colLockBtn').addEventListener('click', function () {
    colUnlocked = false;
    sessionStorage.removeItem('dhaba_col_unlocked');
    showColLock(true);
    $('colPinInput').value = '';
    $('colPinError').textContent = '';
  });

  $('colThemeChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    colTheme = chip.getAttribute('data-theme');
    localStorage.setItem('dhaba_col_theme', colTheme);
    applyColTheme();
    renderCollections();
  });

  $('colDate').addEventListener('change', function () { loadDay($('colDate').value); });
  $('colTodayBtn').addEventListener('click', function () { loadDay(istToday()); });
  $('colUpi').addEventListener('input', paintEntryTotal);
  $('colCash').addEventListener('input', paintEntryTotal);

  $('colDeleteDayBtn').addEventListener('click', function () {
    var day = $('colDate').value;
    if (!day) return;
    askConfirm('Delete the collection for ' + dayLabel(day) + '?',
      'That day is removed from the hisab book. This cannot be undone.',
      'Delete', function () {
        api('/api/admin/collection/delete', 'POST', { day: day }).then(function (res) {
          if (res.body && res.body.ok) {
            render(res.body);
            $('colUpi').value = '';
            $('colCash').value = '';
            paintEntryTotal();
            renderCollections();
            colFlash('Deleted ' + dayLabel(day) + '.', true);
          }
        });
      });
  });

  $('colSaveBtn').addEventListener('click', function () {
    var day = $('colDate').value;
    if (!day) { colFlash('Pick the date first.'); return; }
    var upi = Number($('colUpi').value || 0);
    var cash = Number($('colCash').value || 0);
    if (upi < 0 || cash < 0) { colFlash('Amounts cannot be negative.'); return; }
    api('/api/admin/collection', 'POST', { day: day, upi: upi, cash: cash }).then(function (res) {
      if (res.body && res.body.ok) {
        render(res.body);
        colEditing = day;
        $('colDeleteDayBtn').className = 'btn btn-sm btn-ghost';
        renderCollections();
        colFlash('Saved ' + inr(upi + cash) + ' for ' + dayLabel(day) + '.', true);
      } else {
        colFlash((res.body && res.body.message) || 'Could not save that.');
      }
    }).catch(function () { colFlash('No internet. Try again.'); });
  });

  function colFlash(msg, ok) {
    var box = $('colAlert');
    if (!msg) { box.className = 'alert'; box.textContent = ''; return; }
    box.className = 'alert show';
    box.style.color = ok ? '#1f7a4d' : '';
    box.style.background = ok ? '#e8f5ec' : '';
    box.style.borderColor = ok ? '#cfe9d8' : '';
    box.textContent = msg;
    setTimeout(function () { if (box.textContent === msg) colFlash(''); }, 4000);
  }

  function setChips(container, chip) {
    Array.prototype.forEach.call(container.children, function (c) {
      if (c.tagName === 'BUTTON') c.className = 'chip' + (c === chip ? ' on' : '');
    });
  }

  $('colRangeChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    colPreset = chip.getAttribute('data-r');
    setChips($('colRangeChips'), chip);
    var today = istToday();
    if (colPreset === 'week') { colFrom = dayAdd(today, -6); colTo = today; }
    else if (colPreset === 'month') { colFrom = today.slice(0, 8) + '01'; colTo = today; }
    else { colFrom = today.slice(0, 4) + '-01-01'; colTo = today; }
    $('colFrom').value = colFrom;
    $('colTo').value = colTo;
    /* keep the benchmark on the same window unless the admin set its dates by hand */
    benchFrom = colFrom;
    benchTo = colTo;
    $('benchFrom').value = benchFrom;
    $('benchTo').value = benchTo;
    benchHistRows = null;
    syncBenchChips();
    reloadColRange(function () {
      loadBenchRange(function () { renderCollections(); });
    });
  });

  $('colModeChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    colMode = chip.getAttribute('data-m');
    setChips($('colModeChips'), chip);
    renderAnalytics();
  });

  $('colTrendChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    trendPreset = chip.getAttribute('data-t');
    setChips($('colTrendChips'), chip);
    renderAnalytics();
  });

  $('colFrom').addEventListener('change', function () {
    colFrom = $('colFrom').value;
    reloadColRange(function () { renderCollections(); });
  });
  $('colTo').addEventListener('change', function () {
    colTo = $('colTo').value;
    reloadColRange(function () { renderCollections(); });
  });

  $('colResetBtn').addEventListener('click', function () {
    var today = istToday();
    colMode = 'both';
    colFrom = dayAdd(today, -29);
    colTo = today;
    $('colFrom').value = colFrom;
    $('colTo').value = colTo;
    setChips($('colModeChips'), $('colModeChips').querySelector('[data-m="both"]'));
    reloadColRange(function () { renderCollections(); });
  });

  $('colTargetChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    var val = chip.getAttribute('data-target');
    colTargetAuto = val === 'auto';
    if (!colTargetAuto) colTarget = Number(val);
    $('colTargetInput').value = '';
    setChips($('colTargetChips'), chip);
    renderBenchmark();
  });

  $('colTargetInput').addEventListener('input', function () {
    var v = Number($('colTargetInput').value || 0);
    if (v > 0) {
      colTarget = v;
      colTargetAuto = false;
      Array.prototype.forEach.call($('colTargetChips').children, function (c) { c.className = 'chip'; });
      renderBenchmark();
    }
  });

  $('benchPresetChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    benchPreset = chip.getAttribute('data-bp');
    setChips($('benchPresetChips'), chip);
    var today = istToday();
    if (benchPreset === 'all') {
      var days = colEntries().map(function (c) { return c.day; }).sort();
      setBenchRange(days.length ? days[0] : dayAdd(today, -29), today);
    } else {
      setBenchRange(dayAdd(today, -(Number(benchPreset) - 1)), today);
    }
  });

  $('benchFrom').addEventListener('change', function () {
    if ($('benchFrom').value) setBenchRange($('benchFrom').value, benchTo || istToday());
  });

  $('benchTo').addEventListener('change', function () {
    if ($('benchTo').value) setBenchRange(benchFrom || dayAdd(istToday(), -29), $('benchTo').value);
  });

  $('colBenchMore').addEventListener('click', function () {
    colBenchAll = !colBenchAll;
    renderAnalytics();
  });

  $('colTargetModeChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    colTargetMode = chip.getAttribute('data-tm');
    setChips($('colTargetModeChips'), chip);
    renderAnalytics();
  });

  $('colAnalyticsHead').addEventListener('click', function () {
    var body = $('colAnalyticsBody');
    var open = body.className.indexOf('hidden') === -1;
    body.className = open ? 'hidden' : '';
    $('colAnalyticsChev').innerHTML = open ? '&#9656;' : '&#9662;';
  });

  $('colQueueBtn').addEventListener('click', function () { showTab('queue'); });

  /* ---------- upload an Excel / CSV of past days ---------- */

  var pendingRows = null;

  function loadXlsx() {
    if (window.XLSX) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var sc = document.createElement('script');
      sc.src = '/vendor/xlsx.full.min.js?v=1';
      sc.onload = function () { resolve(); };
      sc.onerror = function () { reject(new Error('lib')); };
      document.head.appendChild(sc);
    });
  }

  function pad2(v) { return String(v).padStart(2, '0'); }

  function ymdLocal(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function ymdUtc(d) {
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  /**
   * Excel hands us dates as Date objects. A date-only cell (18/12/2026) arrives
   * either as local midnight or as UTC midnight, and converting it with
   * toISOString() shifts it a day backwards for anyone east of UTC - that is why
   * the 18th landed under the 17th. So: read the day in the same clock the value
   * was built in.
   */
  function dateOnly(v) {
    var isUtcMidnight = v.getUTCHours() === 0 && v.getUTCMinutes() === 0 && v.getUTCSeconds() === 0;
    return isUtcMidnight ? ymdUtc(v) : ymdLocal(v);
  }

  function parseDay(v) {
    if (v === null || v === undefined || v === '') return '';
    if (v instanceof Date && !isNaN(v)) return dateOnly(v);
    if (typeof v === 'string' && /^\d{5}(\.\d+)?$/.test(v.trim())) {
      var serial = Number(v.trim());
      if (serial > 20000 && serial < 60000) {
        return ymdUtc(new Date(Date.UTC(1899, 11, 30) + Math.round(serial) * 86400000));
      }
    }
    if (typeof v === 'number' && v > 20000 && v < 60000) {
      return ymdUtc(new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000));
    }
    var str = String(v).trim();
    var m = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) return m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
    m = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (m) {
      var y = m[3].length === 2 ? '20' + m[3] : m[3];
      return y + '-' + pad2(m[2]) + '-' + pad2(m[1]);
    }
    m = str.match(/^(\d{1,2})[\s-]([A-Za-z]{3,})[\s-](\d{2,4})$/);
    if (m) {
      var idx = MONTHS.map(function (x) { return x.toLowerCase(); }).indexOf(m[2].slice(0, 3).toLowerCase());
      if (idx > -1) {
        var yy = m[3].length === 2 ? '20' + m[3] : m[3];
        return yy + '-' + pad2(idx + 1) + '-' + pad2(m[1]);
      }
    }
    var t = Date.parse(str);
    if (!isNaN(t)) return dateOnly(new Date(t));
    return '';
  }

  function parseMoney(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var clean = String(v).replace(/[^0-9.\-]/g, '');
    var n = parseFloat(clean);
    return isFinite(n) ? n : 0;
  }

  function rowsFromSheet(matrix) {
    if (!matrix || !matrix.length) return { rows: [], skipped: 0 };

    var headerIdx = -1;
    var cols = { day: 0, upi: 1, cash: 2 };
    for (var r = 0; r < Math.min(6, matrix.length); r++) {
      var cells = matrix[r].map(function (c) { return String(c == null ? '' : c).toLowerCase(); });
      var dIdx = cells.findIndex(function (c) { return /^(date|day|din|tarikh|date of sale)/.test(c); });
      if (dIdx > -1) {
        headerIdx = r;
        cols.day = dIdx;
        var uIdx = cells.findIndex(function (c) { return /upi|online|gpay|phonepe|paytm/.test(c); });
        var cIdx = cells.findIndex(function (c) { return /cash|nakad/.test(c); });
        var tIdx = cells.findIndex(function (c) { return /^(total|amount|collection|sale)/.test(c); });
        if (uIdx === -1 && cIdx === -1 && tIdx > -1) {
          cols.upi = -1;
          cols.cash = tIdx;
          cols.single = true;
        } else {
          cols.upi = uIdx > -1 ? uIdx : (dIdx === 0 ? 1 : 0);
          cols.cash = cIdx > -1 ? cIdx : (cols.upi === 1 ? 2 : cols.upi + 1);
        }
        break;
      }
    }

    var startRow = headerIdx > -1 ? headerIdx + 1 : 0;
    var byDay = {};
    var skipped = 0;
    var noDate = 0;
    var zeroAmount = 0;
    var entries = 0;

    for (var i = startRow; i < matrix.length; i++) {
      var row = matrix[i] || [];
      if (!row.length) continue;
      var day = parseDay(row[cols.day]);
      if (!day) {
        if (String(row.join('')).trim()) { skipped++; noDate++; }
        continue;
      }
      var upi = cols.upi > -1 ? parseMoney(row[cols.upi]) : 0;
      var cash = parseMoney(row[cols.cash]);
      if (upi <= 0 && cash <= 0) { skipped++; zeroAmount++; continue; }
      /* several rows can belong to the same date - add them up */
      if (!byDay[day]) byDay[day] = { day: day, upi: 0, cash: 0 };
      byDay[day].upi += Math.max(0, upi);
      byDay[day].cash += Math.max(0, cash);
      entries++;
    }

    return {
      rows: Object.keys(byDay).sort().map(function (k) { return byDay[k]; }),
      skipped: skipped,
      noDate: noDate,
      zeroAmount: zeroAmount,
      entries: entries,
      single: cols.single
    };
  }

  function esc(txt) {
    return String(txt == null ? '' : txt)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showPreview(parsed, fileName) {
    fileName = esc(fileName);
    pendingRows = parsed.rows;
    var box = $('colPreview');
    var txt = $('colPreviewText');

    if (!parsed.rows.length) {
      box.className = 'upload-preview';
      txt.textContent = 'No usable rows found in ' + fileName +
        '. The file needs a Date column and UPI / Cash columns.';
      $('colImportBtn').className = 'btn btn-sm btn-serve hidden';
      return;
    }

    var upi = parsed.rows.reduce(function (n, r) { return n + r.upi; }, 0);
    var cash = parsed.rows.reduce(function (n, r) { return n + r.cash; }, 0);
    var first = parsed.rows[0].day;
    var last = parsed.rows[parsed.rows.length - 1].day;

    box.className = 'upload-preview';
    $('colImportBtn').className = 'btn btn-sm btn-serve';
    txt.innerHTML = '<b>' + parsed.rows.length + ' day' + (parsed.rows.length === 1 ? '' : 's') + '</b> found in ' +
      fileName + ' &middot; ' + dayLabel(first) + ' to ' + dayLabel(last) + '<br>' +
      (parsed.entries > parsed.rows.length
        ? '<b>' + parsed.entries + ' rows</b> added up into those days<br>'
        : '') +
      'UPI ' + inr(upi) + ' &middot; Cash ' + inr(cash) + ' &middot; Total ' + inr(upi + cash) +
      (parsed.single ? '<br><b>No UPI / Cash split in this file</b> - the single amount column is recorded as cash.' : '') +
      (parsed.skipped
        ? '<br>' + parsed.skipped + ' row(s) skipped' +
          (parsed.noDate ? ' &middot; ' + parsed.noDate + ' with no readable date' : '') +
          (parsed.zeroAmount ? ' &middot; ' + parsed.zeroAmount + ' with zero amount' : '')
        : '') +
      '<br><small>Days already saved will be replaced by the file.</small>';
  }

  $('colUploadBtn').addEventListener('click', function () {
    $('colFile').click();
  });

  $('colFile').addEventListener('change', function (e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    colFlash('Reading ' + file.name + '...', true);

    loadXlsx().then(function () {
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var wb = XLSX.read(new Uint8Array(reader.result), { type: 'array', cellDates: true });
          var ws = wb.Sheets[wb.SheetNames[0]];
          /* raw:false gives the text as shown in Excel ("18/12/2026"), which cannot
             drift by a day the way a Date object can when the timezone changes */
          var matrix = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: null, blankrows: false });
          showPreview(rowsFromSheet(matrix), file.name);
          colFlash('');
        } catch (err) {
          colFlash('Could not read that file. Save it as .xlsx or .csv and try again.');
        }
      };
      reader.onerror = function () { colFlash('Could not read that file.'); };
      reader.readAsArrayBuffer(file);
    }).catch(function () {
      colFlash('Could not load the spreadsheet reader. Check your internet and try again.');
    });

    e.target.value = '';
  });

  $('colCancelImportBtn').addEventListener('click', function () {
    pendingRows = null;
    $('colPreview').className = 'upload-preview hidden';
    $('colFile').value = '';
  });

  $('colImportBtn').addEventListener('click', function () {
    if (!pendingRows || !pendingRows.length) return;
    var rows = pendingRows;
    $('colImportBtn').disabled = true;
    api('/api/admin/collection/import', 'POST', { rows: rows }).then(function (res) {
      $('colImportBtn').disabled = false;
      if (res.body && res.body.ok) {
        render(res.body);
        pendingRows = null;
        $('colPreview').className = 'upload-preview hidden';

        /* widen both ranges so the imported days are on every chart */
        var days = rows.map(function (r) { return r.day; }).sort();
        if (days.length) {
          var today = istToday();
          if (!colFrom || days[0] < colFrom) colFrom = days[0];
          if (!colTo || days[days.length - 1] > colTo) colTo = days[days.length - 1];
          if (colTo > today) colTo = today;
          $('colFrom').value = colFrom;
          $('colTo').value = colTo;

          if (!benchFrom || days[0] < benchFrom) benchFrom = days[0];
          if (!benchTo || days[days.length - 1] > benchTo) benchTo = days[days.length - 1];
          if (benchTo > today) benchTo = today;
          $('benchFrom').value = benchFrom;
          $('benchTo').value = benchTo;
          benchHistRows = null;
          loadBenchRange();
        }

        reloadColRange(function () { renderCollections(); });
        colFlash('Imported ' + res.body.imported + ' day' + (res.body.imported === 1 ? '' : 's') +
          (res.body.skipped ? ' - ' + res.body.skipped + ' row(s) skipped' : '') + '.', true);
      } else {
        colFlash((res.body && res.body.message) || 'Import failed.');
      }
    }).catch(function () {
      $('colImportBtn').disabled = false;
      colFlash('No internet. Try again.');
    });
  });

  $('colCsvBtn').addEventListener('click', function () {
    var entries = colEntries().slice().sort(function (a, b) { return a.day < b.day ? -1 : 1; });
    if (!entries.length) { colFlash('Nothing to export yet.'); return; }
    var lines = [['Date', 'UPI', 'Cash', 'Total'].join(',')];
    entries.forEach(function (c) {
      lines.push([c.day, c.upi, c.cash, c.upi + c.cash].join(','));
    });
    var blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'collections-' + entries[0].day + '-to-' + entries[entries.length - 1].day + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    colFlash('CSV downloaded - ' + entries.length + ' days.', true);
  });

  $('colPdfBtn').addEventListener('click', function () {
    document.body.classList.add('print-collections');
    window.print();
  });

  window.addEventListener('afterprint', function () {
    document.body.classList.remove('print-collections');
  });

  function reloadColRange(then) {
    api('/api/admin/history?from=' + colFrom + '&to=' + colTo).then(function (res) {
      if (res.body && res.body.ok) {
        histRows = res.body.rows || [];
        histTokens = res.body.tokens || [];
      }
      if (then) then();
    }).catch(function () { if (then) then(); });
  }

  /* ------------------------------------------------------------------ */
  /* QR                                                                  */  /* ------------------------------------------------------------------ */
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
