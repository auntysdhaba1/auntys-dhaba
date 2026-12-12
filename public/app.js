(function () {
  'use strict';

  var POLL_MS = 3000;

  var el = {
    nowNumber: document.getElementById('nowNumber'),
    nowSub: document.getElementById('nowSub'),
    liveBadge: document.getElementById('liveBadge'),
    liveDot: document.getElementById('liveDot'),
    liveText: document.getElementById('liveText'),
    getCard: document.getElementById('getCard'),
    getBtn: document.getElementById('getTokenBtn'),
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

  var DEVICE = deviceId();
  var busy = false;
  var timer = null;
  var delay = POLL_MS;
  var lastStatus = null;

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
    if (status === 'skipped') return 'Missed - please ask at the counter';
    if (status === 'cancelled') return 'Cancelled';
    return status;
  }

  function statusClass(status) {
    if (status === 'serving') return 'pill serving';
    if (status === 'served') return 'pill done';
    if (status === 'skipped' || status === 'cancelled') return 'pill bad';
    return 'pill';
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

    var mine = state.myToken;
    var last = state.myLastToken;

    if (mine) {
      el.getCard.className = 'card hidden';
      el.myCard.className = 'card my-card';
      el.myLabel.textContent = 'Your Token';
      el.myNumber.textContent = '#' + mine.number;
      el.myPill.className = statusClass(mine.status);
      el.myPill.textContent = statusText(mine.status);

      if (mine.status === 'serving') {
        el.myAhead.innerHTML = '<strong>It is your turn.</strong> Please come to the counter now.';
      } else if (mine.ahead > 0) {
        el.myAhead.innerHTML = '<strong>' + mine.ahead + '</strong> ' +
          (mine.ahead === 1 ? 'person is' : 'people are') + ' ahead of you.<br>Stay close - we call one at a time.';
      } else {
        el.myAhead.innerHTML = 'You are next in line.';
      }
      lastStatus = mine.status;
      return;
    }

    // no active token for this phone
    if (last) {
      el.getCard.className = 'card hidden';
      el.myCard.className = 'card my-card';
      el.myLabel.textContent = 'Your Last Token';
      el.myNumber.textContent = '#' + last.number;
      el.myPill.className = statusClass(last.status);
      el.myPill.textContent = statusText(last.status);

      if (last.status === 'served') {
        el.myAhead.innerHTML = 'Hope you enjoyed your meal.' +
          (state.isOpen ? '<br><br><button class="btn btn-dark" id="againBtn" type="button">Get a New Token</button>' : '');
      } else if (last.status === 'skipped') {
        el.myAhead.innerHTML = 'This token was skipped.' +
          (state.isOpen ? '<br><br><button class="btn btn-dark" id="againBtn" type="button">Get a New Token</button>' : '');
      } else {
        el.myAhead.innerHTML = 'This token was cancelled. Please ask at the counter.';
      }

      var again = document.getElementById('againBtn');
      if (again) again.addEventListener('click', function () { getToken(); });
    } else {
      el.getCard.className = 'card';
      el.myCard.className = 'card my-card hidden';
      el.getBtn.disabled = !state.isOpen;
      el.getBtn.textContent = state.isOpen ? 'Get My Token' : 'Counter Closed';
    }
  }

  /* ---------- network ---------- */

  function fetchState() {
    return fetch('/api/state?device=' + encodeURIComponent(DEVICE), { cache: 'no-store' })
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
      body: JSON.stringify({ device: DEVICE })
    })
      .then(function (r) { return r.json().then(function (b) { return { ok: r.ok, body: b }; }); })
      .then(function (res) {
        busy = false;
        el.getBtn.textContent = 'Get My Token';
        if (!res.body.ok) {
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
