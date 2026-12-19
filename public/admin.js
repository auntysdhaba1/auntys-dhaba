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
    $('collectionPanel').className = which === 'collection' ? '' : 'hidden';
    if (which === 'history') loadHistory();
    else if (which === 'collection') renderCollections();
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
    var box = $('statusChart');
    box.textContent = '';
    var byDay = {};
    list.forEach(function (t) {
      if (!byDay[t.day]) byDay[t.day] = { day: t.day, served: 0, skipped: 0, cancelled: 0, waiting: 0, total: 0 };
      var st = (t.status === 'serving' || t.status === 'waiting') ? 'waiting' : t.status;
      byDay[t.day][st] = (byDay[t.day][st] || 0) + 1;
      byDay[t.day].total++;
    });
    var days = Object.keys(byDay).sort();
    if (!days.length) {
      emptyChart(box, 'No tokens in this range.');
      $('gTokensTotal').textContent = '0 total';
      return;
    }
    $('gTokensTotal').textContent = list.length + ' total';

    var W = 460, H = 230, L = 34, R = 10, T = 14, B = 34;
    var iw = W - L - R, ih = H - T - B;
    var max = Math.max.apply(null, days.map(function (d) { return byDay[d].total; })) || 1;
    max = Math.max(max, 4);
    var slot = iw / days.length;
    var barW = Math.max(8, Math.min(34, slot * 0.5));

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img' });

    // y grid + labels
    var steps = 4;
    for (var i = 0; i <= steps; i++) {
      var val = Math.round((max / steps) * i);
      var y = T + ih - (ih * i) / steps;
      svg.appendChild(svgEl('line', { x1: L, y1: y, x2: W - R, y2: y, stroke: '#eef1f5', 'stroke-width': 1 }));
      var lab = svgEl('text', { x: L - 8, y: y + 3, 'text-anchor': 'end', 'font-size': 9, fill: '#98a2b3' });
      lab.textContent = val;
      svg.appendChild(lab);
    }

    var totals = [];
    days.forEach(function (d, idx) {
      var b = byDay[d];
      var cx = L + slot * idx + slot / 2;
      var bottom = T + ih;
      var parts = [['served', '#2f8f5b'], ['waiting', '#9fb6cf'], ['skipped', '#e0a13c'], ['cancelled', '#c0392b']];
      parts.forEach(function (p) {
        var n = b[p[0]] || 0;
        if (!n) return;
        var h = (n / max) * ih;
        bottom -= h;
        svg.appendChild(svgEl('rect', {
          x: cx - barW / 2, y: bottom, width: barW, height: h,
          fill: p[1], rx: 2
        }));
      });
      totals.push([cx, T + ih - (b.total / max) * ih]);
      var step = Math.max(1, Math.ceil(days.length / 8));
      if ((days.length - 1 - idx) % step === 0) {
        var lb = svgEl('text', { x: cx, y: H - 12, 'text-anchor': 'middle', 'font-size': 9, fill: '#7c8798' });
        lb.textContent = shortDate(d);
        svg.appendChild(lb);
      }
    });

    var d2 = totals.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
    svg.appendChild(svgEl('path', { d: d2, fill: 'none', stroke: '#3d5a80', 'stroke-width': 1.6, 'stroke-dasharray': '4 3' }));
    totals.forEach(function (p) {
      svg.appendChild(svgEl('circle', { cx: p[0], cy: p[1], r: 2.4, fill: '#3d5a80' }));
    });

    box.appendChild(svg);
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
  /* collections tab                                                     */
  /* ------------------------------------------------------------------ */

  function colEntries() {
    return (lastState && lastState.collections) || [];
  }

  function colToday() {
    return istToday();
  }

  function mondayOf(day) {
    var d = new Date(day + 'T00:00:00Z');
    var dow = (d.getUTCDay() + 6) % 7;
    return new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10);
  }

  function colSum(list) {
    return list.reduce(function (n, c) { return n + c.upi + c.cash; }, 0);
  }

  function groupCollections(keyFn) {
    var map = {};
    colEntries().forEach(function (c) {
      var k = keyFn(c.day);
      if (!map[k]) map[k] = { key: k, upi: 0, cash: 0 };
      map[k].upi += c.upi;
      map[k].cash += c.cash;
    });
    return Object.keys(map).sort().map(function (k) {
      var b = map[k];
      b.total = b.upi + b.cash;
      return b;
    });
  }

  function drawColChart(boxId, buckets, labelFn) {
    var box = $(boxId);
    box.textContent = '';
    if (!buckets.length) {
      emptyChart(box, 'No collections yet.');
      return;
    }
    var W = 460, H = 210, L = 40, R = 10, T = 14, B = 32;
    var iw = W - L - R, ih = H - T - B;
    var max = Math.max.apply(null, buckets.map(function (b) { return b.total; })) || 1;
    var slot = iw / buckets.length;
    var barW = Math.max(8, Math.min(34, slot * 0.5));

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img' });
    for (var i = 0; i <= 4; i++) {
      var y = T + ih - (ih * i) / 4;
      svg.appendChild(svgEl('line', { x1: L, y1: y, x2: W - R, y2: y, stroke: '#eef1f5', 'stroke-width': 1 }));
      var lab = svgEl('text', { x: L - 8, y: y + 3, 'text-anchor': 'end', 'font-size': 9, fill: '#98a2b3' });
      lab.textContent = Math.round((max / 4) * i);
      svg.appendChild(lab);
    }

    var tops = [];
    buckets.forEach(function (b, idx) {
      var cx = L + slot * idx + slot / 2;
      var bottom = T + ih;
      [['upi', '#3d5a80'], ['cash', '#2f8f5b']].forEach(function (p) {
        var v = b[p[0]];
        if (!v) return;
        var h = (v / max) * ih;
        bottom -= h;
        svg.appendChild(svgEl('rect', { x: cx - barW / 2, y: bottom, width: barW, height: h, fill: p[1], rx: 2 }));
      });
      tops.push([cx, T + ih - (b.total / max) * ih]);
      var step = Math.max(1, Math.ceil(buckets.length / 8));
      if ((buckets.length - 1 - idx) % step === 0) {
        var lb = svgEl('text', { x: cx, y: H - 11, 'text-anchor': 'middle', 'font-size': 9, fill: '#7c8798' });
        lb.textContent = labelFn(b.key);
        svg.appendChild(lb);
      }
    });

    var d = tops.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
    svg.appendChild(svgEl('path', { d: d, fill: 'none', stroke: '#e0913c', 'stroke-width': 1.6, 'stroke-dasharray': '4 3' }));
    tops.forEach(function (p) { svg.appendChild(svgEl('circle', { cx: p[0], cy: p[1], r: 2.4, fill: '#e0913c' })); });

    box.appendChild(svg);
  }

  function drawColList(boxId, buckets, labelFn, withDelete) {
    var box = $(boxId);
    box.textContent = '';
    if (!buckets.length) return;
    var table = document.createElement('table');
    table.className = 'hist-table col-table';
    var head = document.createElement('tr');
    ['Period', 'UPI', 'Cash', 'Total'].concat(withDelete ? [''] : []).forEach(function (h) {
      var th = document.createElement('th');
      th.textContent = h;
      head.appendChild(th);
    });
    table.appendChild(head);

    buckets.slice().reverse().forEach(function (b) {
      var tr = document.createElement('tr');
      var c1 = document.createElement('td');
      c1.textContent = labelFn(b.key);
      var c2 = document.createElement('td');
      c2.textContent = money(b.upi);
      var c3 = document.createElement('td');
      c3.textContent = money(b.cash);
      var c4 = document.createElement('td');
      c4.textContent = money(b.total);
      c4.className = 'strong';
      [c1, c2, c3, c4].forEach(function (c) { tr.appendChild(c); });

      if (withDelete) {
        var c5 = document.createElement('td');
        c5.className = 'del-cell';
        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'row-del';
        del.innerHTML = '&times;';
        del.title = 'Remove ' + b.key;
        del.addEventListener('click', function () {
          askConfirm('Remove the collection for ' + labelFn(b.key) + '?', 'The day entry is deleted.', 'Remove', function () {
            api('/api/admin/collection/delete', 'POST', { day: b.key }).then(function (res) {
              if (res.body && res.body.ok) { render(res.body); renderCollections(); colFlash('Removed.', true); }
            });
          });
        });
        c5.appendChild(del);
        tr.appendChild(c5);
      }
      table.appendChild(tr);
    });
    box.appendChild(table);
  }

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

  function renderCollections() {
    var entries = colEntries();
    var today = colToday();
    var weekStart = mondayOf(today);
    var monthStart = today.slice(0, 7);

    var todayTotal = 0, weekTotal = 0, monthTotal = 0, upiAll = 0, cashAll = 0;
    entries.forEach(function (c) {
      var t = c.upi + c.cash;
      if (c.day === today) todayTotal += t;
      if (c.day >= weekStart && c.day <= today) weekTotal += t;
      if (c.day.slice(0, 7) === monthStart) monthTotal += t;
      upiAll += c.upi;
      cashAll += c.cash;
    });

    $('colKToday').textContent = money(todayTotal);
    $('colKWeek').textContent = money(weekTotal);
    $('colKMonth').textContent = money(monthTotal);
    $('colKAll').textContent = money(upiAll + cashAll);
    $('colKSplit').textContent = money(upiAll) + ' / ' + money(cashAll);

    var todayEntry = entries.filter(function (c) { return c.day === today; })[0];
    $('colSaved').textContent = todayEntry
      ? 'Today: ' + money(todayEntry.upi + todayEntry.cash) + ' saved'
      : 'Today not saved yet';

    /* day view */
    var byDay = entries.slice().sort(function (a, b) { return a.day < b.day ? -1 : 1; }).map(function (c) {
      return { key: c.day, upi: c.upi, cash: c.cash, total: c.upi + c.cash };
    }).slice(-14);
    drawColChart('colDayChart', byDay, function (k) { return shortDate(k); });
    drawColList('colDayList', byDay, function (k) { return dayLabel(k); }, true);

    /* week view */
    var byWeek = groupCollections(mondayOf).slice(-8);
    drawColChart('colWeekChart', byWeek, function (k) { return shortDate(k); });
    drawColList('colWeekList', byWeek, function (k) { return 'Week of ' + dayLabel(k); }, false);

    /* month view */
    var byMonth = groupCollections(function (d) { return d.slice(0, 7); }).slice(-6);
    drawColChart('colMonthChart', byMonth, function (k) {
      var p = k.split('-');
      return MONTHS[Number(p[1]) - 1] + " '" + p[0].slice(2);
    });
    drawColList('colMonthList', byMonth, function (k) {
      var p = k.split('-');
      return MONTHS[Number(p[1]) - 1] + ' ' + p[0];
    }, false);

    if (!$('colDate').value) $('colDate').value = today;
  }

  /* entry form */
  $('colTodayBtn').addEventListener('click', function () {
    $('colDate').value = colToday();
    var todayEntry = colEntries().filter(function (c) { return c.day === colToday(); })[0];
    $('colUpi').value = todayEntry ? todayEntry.upi : '';
    $('colCash').value = todayEntry ? todayEntry.cash : '';
  });

  $('colDate').addEventListener('change', function () {
    var e = colEntries().filter(function (c) { return c.day === $('colDate').value; })[0];
    $('colUpi').value = e ? e.upi : '';
    $('colCash').value = e ? e.cash : '';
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
        renderCollections();
        colFlash('Saved ' + money(upi + cash) + ' for ' + dayLabel(day) + '.', true);
      } else {
        colFlash((res.body && res.body.message) || 'Could not save that.');
      }
    }).catch(function () { colFlash('No internet. Try again.'); });
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-toggle]'), function (btn) {
    btn.addEventListener('click', function () {
      var body = $(btn.getAttribute('data-toggle'));
      var open = body.className.indexOf('hidden') === -1;
      body.className = open ? 'hidden' : '';
      var chev = btn.querySelector('.chev');
      if (chev) chev.innerHTML = open ? '&#9656;' : '&#9662;';
    });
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
