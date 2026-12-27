(function () {
  'use strict';

  var params = new URLSearchParams(window.location.search);
  var POLL_MS = 3000;
  var ALERT_MS = 4200;
  var MAX_ALERTS = 6;
  var ICONS = { boost: 'i-bolt', welcome: 'i-star', goal: 'i-trophy' };

  function el(id) {
    return document.getElementById(id);
  }

  function clampInt(value, min, max, fallback) {
    var n = Number.parseInt(String(value == null ? '' : value), 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function cleanSlug(raw) {
    return String(raw == null ? '' : raw)
      .trim()
      .replace(/^https?:\/\/(www\.)?kick\.com\//i, '')
      .replace(/^[#@/]+/, '')
      .replace(/\/+$/, '')
      .toLowerCase();
  }

  function cleanText(value, max) {
    return String(value == null ? '' : value)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max || 80);
  }

  function cleanChatText(value) {
    return cleanText(
      String(value == null ? '' : value).replace(/\[emote:\d+:[^\]]*\]/g, ' '),
      180,
    );
  }

  function normalizeHex(value) {
    var hex = String(value == null ? '' : value).trim();
    if (/^#?[0-9a-f]{6}$/i.test(hex)) {
      return (hex.charAt(0) === '#' ? hex : '#' + hex).toLowerCase();
    }
    if (/^#?[0-9a-f]{3}$/i.test(hex)) {
      var bare = hex.replace('#', '');
      return (
        '#' +
        bare
          .split('')
          .map(function (part) {
            return part + part;
          })
          .join('')
      ).toLowerCase();
    }
    return '';
  }

  function hexToRgb(hex) {
    var n = Number.parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function formatNumber(value) {
    return Number(value).toLocaleString('en-US');
  }

  // ----- config from the Browser Source link -----
  var channel = cleanSlug(params.get('channel'));
  var goal = clampInt(params.get('goal'), 1, 100000, 20);
  var title = (cleanText(params.get('title'), 28) || 'Boost meter').toUpperCase();
  var accent = normalizeHex(params.get('accent')) || '#53fc18';
  var showAlerts = params.get('alerts') !== '0';
  var showMeter = params.get('meter') !== '0';

  var fatalEl = el('fatal');
  var fatalText = el('fatalText');
  var overlay = el('overlay');
  var alertWrap = el('alertWrap');
  var alertCard = el('alertCard');
  var alertUse = el('alertUse');
  var alertHeading = el('alertHeading');
  var alertName = el('alertName');
  var alertText = el('alertText');
  var meter = el('meter');
  var meterTitle = el('meterTitle');
  var statusEl = el('status');
  var statusText = el('statusText');
  var countNow = el('countNow');
  var countGoal = el('countGoal');
  var bar = el('bar');
  var barFill = el('barFill');

  function showFatal(message) {
    if (message && fatalText) {
      fatalText.textContent = '';
      fatalText.appendChild(document.createTextNode(message + ' '));
      var link = document.createElement('a');
      link.href = 'setup.html';
      link.textContent = 'Open the overlay setup page';
      fatalText.appendChild(link);
      fatalText.appendChild(document.createTextNode(' to make your OBS link.'));
    }
    if (fatalEl) fatalEl.hidden = false;
  }

  if (!channel || !/^[a-z0-9_]{2,50}$/.test(channel)) {
    showFatal('Add your Kick channel name to the link.');
    return;
  }
  if (!showAlerts && !showMeter) {
    showFatal('Turn on the boost meter or alerts in the setup page.');
    return;
  }

  var rgb = hexToRgb(accent);
  var root = document.documentElement;
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-soft', 'rgba(' + rgb.join(', ') + ', 0.18)');
  root.style.setProperty('--accent-glow', 'rgba(' + rgb.join(', ') + ', 0.5)');

  if (meterTitle) meterTitle.textContent = title;
  if (countGoal) countGoal.textContent = '/ ' + formatNumber(goal);
  if (bar) {
    bar.setAttribute('aria-valuemax', String(goal));
    bar.setAttribute('aria-valuenow', '0');
  }
  if (meter) meter.hidden = !showMeter;
  if (alertWrap) alertWrap.hidden = !showAlerts;
  if (overlay) overlay.hidden = false;

  // ----- state -----
  var total = 0;
  var goalHit = false;
  var channelId = 0;
  var isLive = false;
  var primed = false;
  var failures = 0;
  var pollCount = 0;
  var pollTimer = 0;
  var seenIds = new Set();
  var seenUsers = new Set();
  var alertQueue = [];
  var alertBusy = false;
  var alertTimer = 0;
  var alertGapTimer = 0;

  function setStatus(state, label) {
    if (!statusEl || !statusText) return;
    statusEl.setAttribute('data-state', state);
    statusText.textContent = label;
  }

  function updateMeter(bump) {
    if (!countNow || !barFill) return;
    countNow.textContent = formatNumber(total);
    var percent = Math.min(100, Math.round((total / goal) * 100));
    barFill.style.width = percent + '%';
    if (bar) bar.setAttribute('aria-valuenow', String(total));
    if (bump) {
      countNow.classList.remove('bump');
      void countNow.offsetWidth;
      countNow.classList.add('bump');
    }
  }

  // ----- alerts -----
  function queueAlert(kind, heading, name, text) {
    if (!showAlerts || !alertCard) return;
    alertQueue.push({ kind: kind, heading: heading, name: name || '', text: text || '' });
    if (alertQueue.length > MAX_ALERTS) {
      alertQueue.splice(0, alertQueue.length - MAX_ALERTS);
    }
    if (!alertBusy) nextAlert();
  }

  function nextAlert() {
    var item = alertQueue.shift();
    if (!item) {
      alertBusy = false;
      return;
    }
    alertBusy = true;
    alertCard.setAttribute('data-kind', item.kind);
    if (alertUse) alertUse.setAttribute('href', '#' + (ICONS[item.kind] || 'i-bolt'));
    if (alertHeading) alertHeading.textContent = item.heading;
    if (alertName) alertName.textContent = item.name;
    if (alertText) alertText.textContent = item.text;
    alertCard.classList.remove('show', 'leaving');
    void alertCard.offsetWidth;
    alertCard.classList.add('show');

    alertTimer = window.setTimeout(function () {
      alertCard.classList.add('leaving');
      alertCard.classList.remove('show');
      alertGapTimer = window.setTimeout(function () {
        alertCard.classList.remove('leaving');
        nextAlert();
      }, 300);
    }, ALERT_MS);
  }

  // ----- chat handling -----
  function messageOf(entry) {
    if (!entry || typeof entry !== 'object') return null;
    var id = entry.id == null ? '' : String(entry.id);
    if (!id) return null;
    var sender = entry.sender && typeof entry.sender === 'object' ? entry.sender : {};
    var username = cleanText(sender.username || entry.username || '', 32) || 'viewer';
    var content = cleanChatText(entry.content != null ? entry.content : entry.message);
    return { id: id, username: username, content: content };
  }

  function processMessage(msg) {
    var lower = msg.username.toLowerCase();
    var known = seenUsers.has(lower);
    if (!known) seenUsers.add(lower);

    var boostMatch = /^!boost(?:\s+(\d{1,2}))?$/i.exec(msg.content.trim());
    if (boostMatch) {
      var amount = clampInt(boostMatch[1], 1, 10, 1);
      total += amount;
      updateMeter(true);
      if (!goalHit && total >= goal) {
        goalHit = true;
        if (meter) meter.classList.add('goal');
        queueAlert(
          'goal',
          'Goal reached!',
          '',
          formatNumber(total) + ' boosts. Goal: ' + formatNumber(goal) + '.',
        );
      } else {
        queueAlert(
          'boost',
          'Boost +' + amount,
          msg.username,
          'raised the meter to ' + formatNumber(total) + ' / ' + formatNumber(goal) + '.',
        );
      }
      return;
    }

    if (!known && lower !== channel && msg.content) {
      queueAlert('welcome', 'New chatter', msg.username, msg.content);
    }
  }

  function handleMessages(list) {
    var fresh = [];
    var i;
    var msg;

    if (!primed) {
      // Mark today's existing chat as seen so old lines never replay as live.
      for (i = 0; i < list.length; i += 1) {
        msg = messageOf(list[i]);
        if (!msg) continue;
        seenIds.add(msg.id);
        seenUsers.add(msg.username.toLowerCase());
      }
      primed = true;
      return;
    }

    // Kick lists newest first; walk backwards so lines are handled in order.
    for (i = list.length - 1; i >= 0; i -= 1) {
      msg = messageOf(list[i]);
      if (!msg || seenIds.has(msg.id)) continue;
      seenIds.add(msg.id);
      fresh.push(msg);
    }

    if (seenIds.size > 1500) {
      seenIds = new Set(Array.from(seenIds).slice(-1000));
    }
    if (seenUsers.size > 2000) {
      seenUsers = new Set(Array.from(seenUsers).slice(-1500));
    }

    for (i = 0; i < fresh.length; i += 1) processMessage(fresh[i]);
  }

  // ----- Kick API (same-origin helper, no keys in the page) -----
  function apiGet(path) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller
      ? window.setTimeout(function () {
          controller.abort();
        }, 8000)
      : 0;
    var options = { cache: 'no-store', headers: { Accept: 'application/json' } };
    if (controller) options.signal = controller.signal;

    return fetch(path, options)
      .then(function (response) {
        if (timer) window.clearTimeout(timer);
        return response
          .json()
          .catch(function () {
            return null;
          })
          .then(function (payload) {
            if (!response.ok) {
              var note = payload && payload.message ? String(payload.message) : 'HTTP ' + response.status;
              throw new Error(note);
            }
            return payload;
          });
      })
      .catch(function (error) {
        if (timer) window.clearTimeout(timer);
        throw error;
      });
  }

  function lookupChannel(quiet) {
    if (!quiet) setStatus('connecting', 'CONNECTING');
    return apiGet('/api/kick?channel=' + encodeURIComponent(channel))
      .then(function (payload) {
        var info = payload && payload.channel && typeof payload.channel === 'object' ? payload.channel : null;
        var id = info ? Number(info.id) : NaN;
        if (!Number.isFinite(id) || id <= 0) throw new Error('Channel not found');
        channelId = id;
        isLive = Boolean(info.live);
        failures = 0;
        setStatus(isLive ? 'live' : 'standby', isLive ? 'LIVE' : 'STANDBY');
        return true;
      })
      .catch(function () {
        if (!quiet) setStatus('error', 'RECONNECTING');
        return false;
      });
  }

  function scheduleNext(delay) {
    window.clearTimeout(pollTimer);
    pollTimer = window.setTimeout(function () {
      if (!channelId) connect();
      else poll();
    }, delay);
  }

  function poll() {
    pollCount += 1;
    if (pollCount > 1 && pollCount % 20 === 0) {
      // Refresh live/offline state about once a minute without touching the meter.
      void lookupChannel(true);
    }
    apiGet('/api/kick?messages=' + encodeURIComponent(String(channelId)))
      .then(function (payload) {
        failures = 0;
        setStatus(isLive ? 'live' : 'standby', isLive ? 'LIVE' : 'STANDBY');
        var data = payload && payload.data && typeof payload.data === 'object' ? payload.data : payload || {};
        var list = Array.isArray(data.messages) ? data.messages : [];
        handleMessages(list);
        scheduleNext(POLL_MS);
      })
      .catch(function () {
        failures += 1;
        setStatus('error', 'RECONNECTING');
        if (failures >= 5) channelId = 0;
        scheduleNext(failures >= 3 ? 9000 : 4000);
      });
  }

  function connect() {
    setStatus('connecting', 'CONNECTING');
    lookupChannel(false).then(function (ok) {
      if (!ok) {
        failures += 1;
        scheduleNext(6000);
        return;
      }
      poll();
    });
  }

  updateMeter(false);
  connect();
})();
