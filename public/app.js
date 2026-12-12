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
    getCard: document.getElementById('getCard'),
    getBtn: document.getElementById('getTokenBtn'),
    getHint: document.getElementById('getHint'),
    alertBox: document.getElementById('alertBox'),
    myCard: document.getElementById('myCard'),
    myLabel: document.getElementById('myLabel'),
    myNumber: document.getElementById('myNumber'),
    myPill: document.getElementById('myPill'),
    myAhead: document.getElementById('myAhead'),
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

  /* ---------- ui ---------- */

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

  function showOnly(which) {
    var mine = which === 'mine';
    el.scanCard.className = 'card scan-card' + (which === 'scan' ? '' : ' hidden');
    el.myCard.className = 'card my-card' + (mine ? '' : ' hidden');
    // the button stays on screen once today's token is taken - it just greys out
    el.getCard.className = 'card' + (which === 'get' || mine ? '' : ' hidden');
  }

  function render(state) {
    if (!state || !state.ok) return;

    el.stamp.textContent = "Aunty's Dhaba  \u00b7  " + state.stamp;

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

    setLive(!!state.isOpen, state.isOpen ? 'Live' : 'Closed');

    // the scanned code is good for today only
    if (state.scanOk) {
      if (CODE) rememberCode(CODE);
    } else if (CODE) {
      CODE = '';
      forgetCode();
    }

    var mine = state.myToken;

    if (mine) {
      showOnly('mine');
      el.myLabel.textContent = 'Your Token';
      el.myNumber.textContent = '#' + mine.number;
      el.myPill.className = statusClass(mine.status);
      el.myPill.textContent = statusText(mine.status);

      // one token per day: the button stays visible but greyed out
      el.getBtn.disabled = true;
      el.getBtn.textContent = 'Token #' + mine.number + ' taken for today';
      el.getHint.textContent = 'You already have your token for today. One token per phone per day.';
      showAlert('');
      if (mine.status === 'serving') {
        el.myAhead.innerHTML = '<strong>It is your turn.</strong> Please come to the counter now.';
      } else if (mine.status === 'waiting') {
        el.myAhead.innerHTML = mine.ahead > 0
          ? '<strong>' + mine.ahead + '</strong> ' +
            (mine.ahead === 1 ? 'person is' : 'people are') + ' ahead of you.<br>Stay close - we call one at a time.'
          : 'You are next in line.';
      } else if (mine.status === 'served') {
        el.myAhead.innerHTML = 'Hope you enjoyed your meal.<br>One token per phone per day - see you tomorrow.';
      } else if (mine.status === 'skipped') {
        el.myAhead.innerHTML = 'You were marked as not present.<br>Please ask at the counter.';
      } else {
        el.myAhead.innerHTML = 'This token was cancelled.<br>Please ask at the counter.';
      }
      return;
    }

    // counter shut: say so plainly instead of asking them to scan
    if (!state.isOpen) {
      showOnly('get');
      el.getBtn.disabled = true;
      el.getBtn.textContent = 'Counter Closed';
      el.getHint.textContent = 'The counter is closed for today.';
      showAlert('');
      return;
    }

    if (!state.scanOk) {
      showOnly('scan');
      return;
    }

    showOnly('get');
    el.getBtn.disabled = false;
    el.getBtn.textContent = 'Get My Token';
    el.getHint.textContent = 'One token per phone per day. Keep this screen open to see when it is your turn.';
    showAlert('');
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
        // mobile data drops: back off instead of hammering the network
        delay = Math.min(Math.round(delay * 2), 30000);
        setLive(false, 'Offline');
        el.nowSub.textContent = 'Reconnecting...';
      });
  }

  function getToken() {
    if (busy) return;
    busy = true;
    el.getBtn.disabled = true;
    el.getBtn.textContent = 'Getting your token...';
    showAlert('');

    fetch('/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device: DEVICE, key: CODE })
    })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
      .then(function (res) {
        busy = false;
        el.getBtn.textContent = 'Get My Token';
        if (!res.body.ok) {
          if (res.body.error === 'scan_required') {
            CODE = '';
            forgetCode();
            showOnly('scan');
            return;
          }
          showAlert(res.body.message || 'Could not get a token. Please try again.');
          el.getBtn.disabled = false;
          return;
        }
        if (navigator.vibrate) navigator.vibrate(30);
        render(res.body.state);
      })
      .catch(function () {
        busy = false;
        el.getBtn.disabled = false;
        el.getBtn.textContent = 'Get My Token';
        showAlert('No internet. Please try again.');
      });
  }

  function loop() {
    if (timer) { clearTimeout(timer); timer = null; }
    fetchState().then(function () {
      timer = setTimeout(loop, delay);
    });
  }

  function startPolling() { loop(); }

  el.getBtn.addEventListener('click', getToken);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (timer) clearTimeout(timer);
      timer = null;
    } else {
      delay = POLL_MS;
      loop();
    }
  });

  startPolling();
})();
