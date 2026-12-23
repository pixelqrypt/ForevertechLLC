(function () {
  'use strict';

  // The catalog uses these three SKUs. Only SKUs that exist in the catalog show a button.
  var TIERS = [
    { sku: 'boost100', label: 'Boost' },
    { sku: 'boost500', label: 'Super Boost' },
    { sku: 'boost1000', label: 'Mega Boost' }
  ];

  var panel = document.getElementById('panel');
  var stateEl = document.getElementById('state');
  var noticeEl = document.getElementById('notice');
  var actionsEl = document.getElementById('actions');
  var buttonsEl = document.getElementById('buttons');
  var statusEl = document.getElementById('status');
  var countEl = document.getElementById('count');
  var ringEl = document.getElementById('ring');
  var countWrap = countEl ? countEl.parentElement : null;

  var boosts = 0;
  var products = [];
  var pendingSku = '';
  var wiringDone = false;
  var featuresWired = false;
  var pulseTimer = 0;
  var seen = {};
  var started = false;
  var lastOn = false;

  function helper() {
    return window.Twitch && window.Twitch.ext ? window.Twitch.ext : null;
  }

  function bits() {
    var ext = helper();
    return ext && ext.bits ? ext.bits : null;
  }

  function setNotice(text) {
    if (!noticeEl) return;
    noticeEl.textContent = text || '';
    noticeEl.hidden = !text;
  }

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text || '';
  }

  function setState(text, on) {
    if (!stateEl) return;
    stateEl.textContent = text;
    stateEl.setAttribute('data-on', on ? 'true' : 'false');
  }

  function showActions(show) {
    if (actionsEl) actionsEl.hidden = !show;
  }

  // Twitch sends these strings through the helper. Keep them as plain text and bound their size.
  function cleanText(value, max) {
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, max || 40);
  }

  function formatAmount(amount) {
    var n = Number(amount);
    if (!isFinite(n) || n <= 0) return cleanText(String(amount || ''), 12);
    return n.toLocaleString('en-US');
  }

  function showBalance() {
    var b = bits();
    if (b && typeof b.showBitsBalance === 'function') {
      try {
        b.showBitsBalance();
      } catch (error) {
        // The helper can refuse this outside Twitch. Nothing to show then.
      }
    }
  }

  function choose(sku) {
    if (pendingSku || !sku) return;
    var b = bits();
    if (!b || typeof b.useBits !== 'function') {
      setStatus('Bits are not ready yet. Try again in a moment.');
      return;
    }
    pendingSku = sku;
    setStatus('Complete the Bits dialog...');
    try {
      b.useBits(sku);
    } catch (error) {
      pendingSku = '';
      setStatus('Could not open the Bits dialog. Try again.');
    }
  }

  function addBoost(product, sku, displayName, mine) {
    boosts += 1;
    if (countEl) countEl.textContent = String(boosts);

    if (ringEl) {
      ringEl.classList.remove('pulse');
      void ringEl.offsetWidth;
      ringEl.classList.add('pulse');
      window.clearTimeout(pulseTimer);
      pulseTimer = window.setTimeout(function () {
        if (ringEl) ringEl.classList.remove('pulse');
      }, 800);
    }

    if (countWrap) {
      countWrap.classList.remove('bump');
      void countWrap.offsetWidth;
      countWrap.classList.add('bump');
    }

    var name = product && product.displayName ? cleanText(product.displayName, 40) : '';
    if (!name) {
      var tier = null;
      for (var i = 0; i < TIERS.length; i += 1) {
        if (TIERS[i].sku === sku) tier = TIERS[i];
      }
      name = tier ? tier.label : 'Boost';
    }

    var who = cleanText(displayName, 32);
    var total = boosts + (boosts === 1 ? ' boost' : ' boosts') + ' this session.';
    if (mine) setStatus('Boost added. ' + total);
    else if (who) setStatus(name + ' by ' + who + '. ' + total);
    else setStatus(name + ' added. ' + total);
  }

  function onComplete(transaction) {
    var sku = pendingSku;
    pendingSku = '';
    if (!transaction || typeof transaction !== 'object') return;

    var id = cleanText(transaction.transactionID, 80);
    if (id) {
      if (seen[id]) return;
      seen[id] = true;
    }

    var product =
      transaction.product && typeof transaction.product === 'object' ? transaction.product : null;
    if (!product) {
      for (var i = 0; i < products.length; i += 1) {
        if (products[i] && products[i].sku === sku) {
          product = products[i];
          break;
        }
      }
    }
    if (product && !product.sku && sku) product.sku = sku;

    addBoost(product, sku, transaction.displayName, transaction.initiator === 'current_user');
  }

  function onCancelled() {
    pendingSku = '';
    setStatus('No boost added.');
  }

  function renderProducts(list) {
    if (!buttonsEl) return;
    while (buttonsEl.firstChild) buttonsEl.removeChild(buttonsEl.firstChild);

    var bySku = {};
    for (var i = 0; i < list.length; i += 1) {
      var item = list[i];
      if (item && typeof item.sku === 'string') bySku[item.sku] = item;
    }

    var shown = 0;
    for (var t = 0; t < TIERS.length; t += 1) {
      var tier = TIERS[t];
      var product = bySku[tier.sku];
      if (!product) continue;

      var amount = formatAmount(product.cost && product.cost.amount);
      var name = cleanText(product.displayName, 36) || tier.label;

      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'boost-btn';
      button.setAttribute('data-tier', String(t + 1));
      button.setAttribute('data-sku', tier.sku);
      button.setAttribute('aria-label', name + ': use ' + amount + ' Bits');

      var nameSpan = document.createElement('span');
      nameSpan.className = 'boost-name';
      nameSpan.textContent = name;

      var amountSpan = document.createElement('span');
      amountSpan.className = 'boost-amount';
      amountSpan.textContent = 'Use ' + amount + ' Bits';

      button.appendChild(nameSpan);
      button.appendChild(amountSpan);
      button.addEventListener('mouseenter', showBalance);
      button.addEventListener('focus', showBalance);
      button.addEventListener('click', function (event) {
        choose(event.currentTarget.getAttribute('data-sku') || '');
      });
      buttonsEl.appendChild(button);
      shown += 1;
    }

    products = list;
    if (shown === 0) {
      showActions(false);
      setNotice('Boosts are not available right now. Check back soon.');
    } else {
      setNotice('');
      showActions(true);
    }
  }

  function loadProducts() {
    var b = bits();
    if (!b || typeof b.getProducts !== 'function') {
      showActions(false);
      setNotice('This version of Twitch cannot use Bits here. Open the channel page on twitch.tv.');
      return;
    }

    b.getProducts()
      .then(function (list) {
        renderProducts(Array.isArray(list) ? list : []);
      })
      .catch(function () {
        showActions(false);
        setNotice('Could not load the Boosts. Reload the page to try again.');
      });
  }

  function refresh() {
    var ext = helper();
    if (!ext) {
      setState('Offline', false);
      showActions(false);
      setNotice('Open this panel on a Twitch channel page to use it.');
      return;
    }

    var bitsOn = !!(ext.features && ext.features.isBitsEnabled);
    if (!bitsOn) {
      setState('Bits off', false);
      showActions(false);
      setNotice(
        'Boost is off on this channel. It is active on Partner and Affiliate channels with Bits on.'
      );
      lastOn = false;
      return;
    }

    if (lastOn === true) return; // Buttons are already loaded; do not rebuild them.
    lastOn = true;
    setState('Bits on', true);
    loadProducts();
  }

  function wire() {
    var b = bits();
    var ext = helper();
    if (!wiringDone && b) {
      if (typeof b.onTransactionComplete === 'function') b.onTransactionComplete(onComplete);
      if (typeof b.onTransactionCancelled === 'function') b.onTransactionCancelled(onCancelled);
      wiringDone = true;
    }
    if (!featuresWired && ext && ext.features && typeof ext.features.onChanged === 'function') {
      ext.features.onChanged(function (changed) {
        if (!changed || changed.indexOf('isBitsEnabled') !== -1) refresh();
      });
      featuresWired = true;
    }
  }

  function boot() {
    var ext = helper();
    if (!ext) {
      setState('Offline', false);
      showActions(false);
      setNotice('Open this panel on a Twitch channel page to use it.');
      return;
    }

    if (typeof ext.onAuthorized === 'function') {
      ext.onAuthorized(function () {
        if (started) return; // Token refreshes must not reset the open panel.
        started = true;
        if (panel) panel.setAttribute('aria-busy', 'false');
        wire();
        refresh();
        // The helper can deliver feature flags just after onAuthorized.
        window.setTimeout(function () {
          if (!pendingSku) refresh();
        }, 700);
      });
    } else {
      setState('Offline', false);
      showActions(false);
      setNotice('Open this panel on a Twitch channel page to use it.');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
