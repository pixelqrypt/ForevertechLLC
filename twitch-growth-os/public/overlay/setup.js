(function () {
  'use strict';

  function el(id) {
    return document.getElementById(id);
  }

  var channelInput = el('channelInput');
  var channelNote = el('channelNote');
  var titleInput = el('titleInput');
  var goalInput = el('goalInput');
  var accentInput = el('accentInput');
  var alertsInput = el('alertsInput');
  var meterInput = el('meterInput');
  var widgetNote = el('widgetNote');
  var urlBox = el('urlBox');
  var copyBtn = el('copyBtn');
  var copyNote = el('copyNote');
  var openLink = el('openLink');
  var previewFrame = el('previewFrame');
  var previewEmpty = el('previewEmpty');
  var swatches = Array.prototype.slice.call(document.querySelectorAll('.swatch'));

  var currentUrl = '';
  var previewTimer = 0;

  function cleanSlug(raw) {
    return String(raw == null ? '' : raw)
      .trim()
      .replace(/^https?:\/\/(www\.)?kick\.com\//i, '')
      .replace(/^[#@/]+/, '')
      .replace(/\/+$/, '')
      .toLowerCase();
  }

  function validSlug(slug) {
    return /^[a-z0-9_]{2,50}$/.test(slug);
  }

  function syncSwatches() {
    var current = String(accentInput.value || '').toLowerCase();
    for (var i = 0; i < swatches.length; i += 1) {
      var swatch = swatches[i];
      var color = String(swatch.getAttribute('data-color') || '').toLowerCase();
      swatch.setAttribute('aria-pressed', color === current ? 'true' : 'false');
    }
  }

  function buildUrl(slug) {
    var params = new URLSearchParams();
    params.set('channel', slug);

    var goal = Number.parseInt(String(goalInput.value || ''), 10);
    if (!Number.isFinite(goal)) goal = 20;
    goal = Math.min(100000, Math.max(1, goal));
    params.set('goal', String(goal));

    var title = String(titleInput.value || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 28);
    if (title) params.set('title', title);

    var accent = String(accentInput.value || '').toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(accent)) params.set('accent', accent);

    params.set('alerts', alertsInput.checked ? '1' : '0');
    params.set('meter', meterInput.checked ? '1' : '0');

    var base = new URL('overlay.html', window.location.href);
    base.search = params.toString();
    base.hash = '';
    return base.href;
  }

  function setPreview(url) {
    window.clearTimeout(previewTimer);
    if (!url) {
      previewFrame.hidden = true;
      previewFrame.removeAttribute('src');
      previewEmpty.hidden = false;
      return;
    }
    previewTimer = window.setTimeout(function () {
      previewEmpty.hidden = true;
      previewFrame.hidden = false;
      if (previewFrame.getAttribute('src') !== url) previewFrame.src = url;
    }, 450);
  }

  function disableLink() {
    currentUrl = '';
    urlBox.value = '';
    openLink.setAttribute('href', '#');
    openLink.setAttribute('aria-disabled', 'true');
    openLink.setAttribute('tabindex', '-1');
    openLink.classList.add('is-disabled');
  }

  function update() {
    var typed = String(channelInput.value || '').trim();
    var slug = cleanSlug(typed);
    var slugOk = validSlug(slug);
    var anyWidget = alertsInput.checked || meterInput.checked;

    if (channelNote) channelNote.hidden = !typed || slugOk;
    if (widgetNote) widgetNote.hidden = anyWidget;
    syncSwatches();

    if (!slug || slugOk) channelInput.removeAttribute('aria-invalid');
    else channelInput.setAttribute('aria-invalid', 'true');

    if (!slugOk || !anyWidget) {
      disableLink();
      copyBtn.disabled = true;
      copyNote.textContent = '';
      setPreview('');
      return;
    }

    var url = buildUrl(slug);
    currentUrl = url;
    urlBox.value = url;
    openLink.setAttribute('href', url);
    openLink.removeAttribute('aria-disabled');
    openLink.removeAttribute('tabindex');
    openLink.classList.remove('is-disabled');
    copyBtn.disabled = false;
    copyNote.textContent = '';
    setPreview(url);
  }

  function copyUrl() {
    if (!currentUrl) return;
    var done = function () {
      copyNote.textContent = 'Copied. Paste it into the Browser Source URL in OBS.';
    };
    var fallback = function () {
      urlBox.focus();
      urlBox.select();
      var ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (error) {
        ok = false;
      }
      copyNote.textContent = ok
        ? 'Copied. Paste it into the Browser Source URL in OBS.'
        : 'Select the link above and copy it.';
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(currentUrl).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  // Keep the channel field tidy when a full kick.com link is pasted.
  channelInput.addEventListener('blur', function () {
    var typed = String(channelInput.value || '').trim();
    if (!typed) return;
    var slug = cleanSlug(typed);
    if (slug !== typed && validSlug(slug)) channelInput.value = slug;
    update();
  });

  channelInput.addEventListener('input', update);
  titleInput.addEventListener('input', update);
  goalInput.addEventListener('input', update);
  goalInput.addEventListener('change', update);
  accentInput.addEventListener('input', update);
  accentInput.addEventListener('change', update);
  alertsInput.addEventListener('change', update);
  meterInput.addEventListener('change', update);

  for (var i = 0; i < swatches.length; i += 1) {
    swatches[i].addEventListener('click', function (event) {
      var color = event.currentTarget.getAttribute('data-color');
      if (color) accentInput.value = color;
      update();
    });
  }

  copyBtn.addEventListener('click', copyUrl);

  urlBox.addEventListener('focus', function () {
    urlBox.select();
  });

  // Start from the link values if someone shares a setup link with params.
  try {
    var params = new URLSearchParams(window.location.search);
    var slugParam = cleanSlug(params.get('channel') || '');
    if (validSlug(slugParam)) channelInput.value = slugParam;
  } catch (error) {
    // No params: keep the default form.
  }

  update();
})();
