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
    if (which === 'history') loadHistory();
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
  var histRange = 'day';
  var RANGE_META = {
    day: { buckets: 14, label: 'last 14 days' },
    week: { buckets: 12, label: 'last 12 weeks' },
    month: { buckets: 12, label: 'last 12 months' },
    year: { buckets: 6, label: 'last 6 years' }
  };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function shortDate(dayStr) {
    var p = String(dayStr).split('-');
    return Number(p[2]) + ' ' + (MONTHS[Number(p[1]) - 1] || '');
  }

  function bucketKey(dayStr, range) {
    if (range === 'day') return dayStr;
    if (range === 'month') return dayStr.slice(0, 7);
    if (range === 'year') return dayStr.slice(0, 4);
    var d = new Date(dayStr + 'T00:00:00Z');
    var dow = (d.getUTCDay() + 6) % 7;           // Monday = 0
    return new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10);
  }

  function bucketLabel(key, range) {
    if (range === 'day' || range === 'week') return shortDate(key);
    if (range === 'month') {
      var p = key.split('-');
      return MONTHS[Number(p[1]) - 1] + " '" + p[0].slice(2);
    }
    return key;
  }

  function aggregate(range) {
    var map = {};
    (histRows || []).forEach(function (r) {
      var k = bucketKey(r.day, range);
      var b = map[k];
      if (!b) {
        b = map[k] = {
          key: k, tokens: 0, revenue: 0, served: 0, skipped: 0,
          cancelled: 0, waiting: 0, days: 0, dishes: {}
        };
      }
      b.tokens += r.total;
      b.revenue += r.revenue;
      b.served += r.byStatus.served || 0;
      b.skipped += r.byStatus.skipped || 0;
      b.cancelled += r.byStatus.cancelled || 0;
      b.waiting += (r.byStatus.waiting || 0) + (r.byStatus.serving || 0);
      b.days += 1;
      for (var name in r.dishes) {
        if (!r.dishes.hasOwnProperty(name)) continue;
        if (!b.dishes[name]) b.dishes[name] = { qty: 0, revenue: 0 };
        b.dishes[name].qty += r.dishes[name].qty;
        b.dishes[name].revenue += r.dishes[name].revenue;
      }
    });
    var list = Object.keys(map).sort().map(function (k) { return map[k]; });
    var keep = RANGE_META[range].buckets;
    return list.slice(Math.max(0, list.length - keep));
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

  function drawMainChart(buckets) {
    var box = $('mainChart');
    box.textContent = '';
    if (!buckets.length) {
      emptyChart(box, 'No tokens recorded for this period yet. Take a token, or press Close Day to file today.');
      return;
    }
    var W = 360, H = 210, L = 6, R = 6, T = 26, B = 34;
    var iw = W - L - R, ih = H - T - B;
    var maxTok = Math.max.apply(null, buckets.map(function (b) { return b.tokens; })) || 1;
    var maxRev = Math.max.apply(null, buckets.map(function (b) { return b.revenue; })) || 1;
    var n = buckets.length;
    var slot = iw / n;
    var barW = Math.max(6, Math.min(26, slot * 0.6));

    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img' });

    [0, 0.5, 1].forEach(function (f) {
      var y = T + ih - ih * f;
      svg.appendChild(svgEl('line', { x1: L, y1: y, x2: W - R, y2: y, stroke: '#e6e9ef', 'stroke-width': 1 }));
    });

    var linePts = [];
    buckets.forEach(function (b, i) {
      var cx = L + slot * i + slot / 2;
      var h = (b.tokens / maxTok) * ih;
      var y = T + ih - h;
      svg.appendChild(svgEl('rect', {
        x: cx - barW / 2, y: y, width: barW, height: Math.max(h, b.tokens ? 2 : 0),
        rx: Math.min(5, barW / 3), fill: '#3d5a80'
      }));
      if (b.tokens && n <= 14) {
        var t = svgEl('text', {
          x: cx, y: y - 5, 'text-anchor': 'middle', 'font-size': 9,
          'font-weight': 700, fill: '#7c8798'
        });
        t.textContent = b.tokens;
        svg.appendChild(t);
      }
      linePts.push([cx, T + ih - (b.revenue / maxRev) * ih * 0.92]);
      // label from the right edge inwards, so the newest bucket always shows and nothing collides
      var step = Math.max(1, Math.ceil(n / 7));
      if ((n - 1 - i) % step === 0) {
        var lb = svgEl('text', {
          x: cx, y: H - 12, 'text-anchor': 'middle', 'font-size': 8.5, fill: '#7c8798'
        });
        lb.textContent = bucketLabel(b.key, histRange);
        svg.appendChild(lb);
      }
    });

    var d = linePts.map(function (p, i) {
      return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1);
    }).join(' ');
    svg.appendChild(svgEl('path', { d: d, fill: 'none', stroke: '#e0913c', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    linePts.forEach(function (p) {
      svg.appendChild(svgEl('circle', { cx: p[0], cy: p[1], r: 2.4, fill: '#e0913c' }));
    });

    box.appendChild(svg);
  }

  function drawDonut(t) {
    var wrap = $('donutWrap');
    wrap.textContent = '';
    var parts = [
      { k: 'Served', v: t.served, c: '#1f7a4d' },
      { k: 'Waiting', v: t.waiting, c: '#e0913c' },
      { k: 'Skipped', v: t.skipped, c: '#c9a227' },
      { k: 'Cancelled', v: t.cancelled, c: '#b3261e' }
    ].filter(function (p) { return p.v > 0; });
    var total = parts.reduce(function (a, p) { return a + p.v; }, 0);
    if (!total) {
      emptyChart(wrap, 'No tokens in this period yet.');
      return;
    }

    var R = 58, C = 2 * Math.PI * R;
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
    var big = svgEl('text', { x: 75, y: 72, 'text-anchor': 'middle', 'font-size': 21, 'font-weight': 800, fill: '#1f2a37' });
    big.textContent = total;
    var small = svgEl('text', { x: 75, y: 90, 'text-anchor': 'middle', 'font-size': 8.5, fill: '#7c8798', 'letter-spacing': '1' });
    small.textContent = 'TOKENS';
    svg.appendChild(big);
    svg.appendChild(small);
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
      b.textContent = p.v + '  (' + Math.round((p.v / total) * 100) + '%)';
      row.appendChild(i); row.appendChild(s); row.appendChild(b);
      legend.appendChild(row);
    });
    wrap.appendChild(legend);
  }

  function drawTopDishes(buckets) {
    var box = $('topDishes');
    box.textContent = '';
    var merged = {};
    buckets.forEach(function (b) {
      for (var name in b.dishes) {
        if (!b.dishes.hasOwnProperty(name)) continue;
        if (!merged[name]) merged[name] = { qty: 0, revenue: 0 };
        merged[name].qty += b.dishes[name].qty;
        merged[name].revenue += b.dishes[name].revenue;
      }
    });
    var list = Object.keys(merged).map(function (k) {
      return { name: k, qty: merged[k].qty, revenue: merged[k].revenue };
    }).sort(function (a, b) { return b.qty - a.qty; }).slice(0, 6);

    if (!list.length) {
      emptyChart(box, 'No dishes served in this period yet.');
      return;
    }
    var max = list[0].qty || 1;
    list.forEach(function (d) {
      var wrap = document.createElement('div');
      wrap.className = 'top-dish';
      var row = document.createElement('div');
      row.className = 'row';
      var nm = document.createElement('span');
      nm.textContent = d.name;
      var val = document.createElement('b');
      val.textContent = d.qty + '  ·  ' + money(d.revenue);
      row.appendChild(nm);
      row.appendChild(val);
      var bar = document.createElement('div');
      bar.className = 'top-bar';
      var fill = document.createElement('span');
      fill.style.width = Math.max(6, Math.round((d.qty / max) * 100)) + '%';
      bar.appendChild(fill);
      wrap.appendChild(row);
      wrap.appendChild(bar);
      box.appendChild(wrap);
    });
  }

  function drawDayTable() {
    var box = $('dayTable');
    box.textContent = '';
    var rows = (histRows || []).slice(0, 12);
    if (!rows.length) {
      emptyChart(box, 'Nothing recorded yet.');
      return;
    }
    var table = document.createElement('table');
    table.className = 'hist-table';
    var head = document.createElement('tr');
    ['Date', 'Tokens', 'Served', 'Revenue'].forEach(function (h) {
      var th = document.createElement('th');
      th.textContent = h;
      head.appendChild(th);
    });
    table.appendChild(head);

    rows.forEach(function (r) {
      var tr = document.createElement('tr');
      if (r.live) tr.className = 'live-row';
      var c1 = document.createElement('td');
      c1.textContent = shortDate(r.day) + (r.live ? ' (today)' : '');
      var c2 = document.createElement('td');
      c2.textContent = r.total;
      var c3 = document.createElement('td');
      c3.textContent = r.byStatus.served || 0;
      var c4 = document.createElement('td');
      c4.textContent = money(r.revenue);
      tr.appendChild(c1); tr.appendChild(c2); tr.appendChild(c3); tr.appendChild(c4);
      table.appendChild(tr);
    });
    box.appendChild(table);
  }

  function renderHistory() {
    var buckets = aggregate(histRange);
    var totals = { tokens: 0, revenue: 0, served: 0, skipped: 0, cancelled: 0, waiting: 0 };
    buckets.forEach(function (b) {
      totals.tokens += b.tokens;
      totals.revenue += b.revenue;
      totals.served += b.served;
      totals.skipped += b.skipped;
      totals.cancelled += b.cancelled;
      totals.waiting += b.waiting;
    });

    $('hTokens').textContent = totals.tokens;
    $('hRevenue').textContent = money(totals.revenue);
    $('hServed').textContent = totals.served;
    $('hLost').textContent = totals.skipped + totals.cancelled;
    $('histRangeNote').textContent = RANGE_META[histRange].label;

    drawMainChart(buckets);
    drawDonut(totals);
    drawTopDishes(buckets);
    drawDayTable();
  }

  function loadHistory() {
    return api('/api/admin/history').then(function (res) {
      if (res.body && res.body.ok) {
        histRows = res.body.rows;
        renderHistory();
      }
    }).catch(function () {});
  }

  $('rangeChips').addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    histRange = chip.getAttribute('data-range');
    Array.prototype.forEach.call($('rangeChips').children, function (c) { c.className = 'chip'; });
    chip.className = 'chip on';
    if (histRows) renderHistory();
    else loadHistory();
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
