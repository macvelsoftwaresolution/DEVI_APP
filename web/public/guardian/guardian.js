// Guardian page: GET /api/guardian/invite?t=, then POST /api/guardian/respond (backend/src/routes/guardian.routes.js)
(function () {
  var local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  var API = local ? 'http://localhost:5005/api' : 'https://devi-api.macvelsoftware.com/api';
  var token = new URLSearchParams(location.search).get('t') || '';

  var $ = function (id) { return document.getElementById(id); };
  var sections = ['loading', 'gone', 'pending', 'active'];

  function showOnly(id) {
    sections.forEach(function (s) { $(s).hidden = s !== id; });
  }

  function message(text, kind) {
    var msg = $('msg');
    msg.textContent = text || '';
    msg.className = 'msg ' + (kind || 'error');
    msg.hidden = !text;
  }

  // Names go in with textContent only, never as HTML
  function fillNames(data) {
    document.querySelectorAll('.who').forEach(function (el) { el.textContent = data.userName || 'A DEVI user'; });
    document.querySelectorAll('.hello').forEach(function (el) {
      el.textContent = data.guardianName ? 'Hello ' + data.guardianName + ', ' : '';
    });
    if (data.expiresAt) {
      var d = new Date(data.expiresAt);
      $('expires').textContent = 'This request expires on ' +
        d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + '.';
    }
  }

  function gone(title, text) {
    $('gone-title').textContent = title;
    $('gone-text').textContent = text || '';
    showOnly('gone');
  }

  function request(method, path, body) {
    return fetch(API + path, {
      method: method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      referrerPolicy: 'no-referrer',
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok && data.success === true, status: res.status, data: data.data, code: data.code, message: data.message };
      });
    }, function () {
      return { ok: false, status: 0, message: 'Could not reach DEVI. Check your internet and try again.' };
    });
  }

  function setBusy(busy) {
    ['accept-btn', 'decline-btn', 'stop-btn', 'stop-active-btn'].forEach(function (id) { $(id).disabled = busy; });
  }

  function respond(action) {
    setBusy(true);
    message('');
    request('POST', '/guardian/respond', { t: token, action: action }).then(function (r) {
      setBusy(false);
      if (!r.ok) {
        if (r.status === 404 || r.status === 410) return gone(r.status === 410 ? 'This request has expired' : 'This link is no longer active', r.message);
        return message(r.message || 'Something went wrong. Please try again.');
      }
      if (action === 'accept') {
        showOnly('active');
        message('Thank you. You are now a guardian.', 'ok');
      } else if (action === 'decline') {
        gone('You declined', 'You will not be their guardian. They may ask you again later; you can always decline.');
      } else {
        gone('You will not be asked again', 'You are not their guardian, and they cannot add you again.');
      }
    });
  }

  function confirmStop() {
    if (window.confirm('Stop for good? You will get no alerts from this person, and they cannot add you again.')) respond('stop');
  }

  $('accept-btn').addEventListener('click', function () { respond('accept'); });
  $('decline-btn').addEventListener('click', function () { respond('decline'); });
  $('stop-btn').addEventListener('click', confirmStop);
  $('stop-active-btn').addEventListener('click', confirmStop);

  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    gone('This link is not complete', 'Open the full link from the WhatsApp message.');
    return;
  }

  request('GET', '/guardian/invite?t=' + encodeURIComponent(token)).then(function (r) {
    if (!r.ok) {
      if (r.status === 410) return gone('This request has expired', r.message);
      if (r.status === 404) return gone('This link is no longer active', r.message);
      showOnly('gone');
      $('gone-title').textContent = 'Could not load this request';
      $('gone-text').textContent = r.message || 'Please try again.';
      return;
    }
    fillNames(r.data);
    showOnly(r.data.state === 'ACTIVE' ? 'active' : 'pending');
  });
})();
