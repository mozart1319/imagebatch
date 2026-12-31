(function () {
  'use strict';

  var ALLOWED_TYPES = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1 };
  var ALLOWED_EXTS = { jpg: 1, jpeg: 1, png: 1, webp: 1 };

  function clampInt(value, min, max, fallback) {
    var n = Math.round(Number(value));
    if (!isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function computeTargetSize(width, height, settings) {
    var w = Math.max(1, Math.round(Number(width) || 1));
    var h = Math.max(1, Math.round(Number(height) || 1));
    var s = settings || {};
    if (!s.mode || s.mode === 'original') return { width: w, height: h };
    if (s.mode === 'percent') {
      var p = clampInt(s.percent, 1, 400, 100) / 100;
      return { width: Math.max(1, Math.round(w * p)), height: Math.max(1, Math.round(h * p)) };
    }
    if (s.mode === 'maxDimension') {
      var m = clampInt(s.maxDimension, 1, 100000, Math.max(w, h));
      var cur = Math.max(w, h);
      if (cur <= m) return { width: w, height: h };
      var scale = m / cur;
      return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
    }
    if (s.mode === 'width') {
      var tw = clampInt(s.width, 1, 100000, w);
      return { width: tw, height: Math.max(1, Math.round(h * tw / w)) };
    }
    if (s.mode === 'height') {
      var th = clampInt(s.height, 1, 100000, h);
      return { width: Math.max(1, Math.round(w * th / h)), height: th };
    }
    return { width: w, height: h };
  }

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function sanitizePrefix(prefix) {
    return String(prefix == null ? '' : prefix)
      .replace(/[\\/:*?"<>|]/g, '')
      .replace(/^\.+/, '')
      .trim();
  }

  function extFromName(name) {
    var m = String(name || '').match(/\.([A-Za-z0-9]+)$/);
    return m ? m[1].toLowerCase() : '';
  }

  function baseFromName(name) {
    var clean = String(name || 'image').split(/[\\/]/).pop();
    var ext = extFromName(clean);
    if (ext) clean = clean.slice(0, clean.length - ext.length - 1);
    clean = clean.replace(/[\\/:*?"<>|]/g, '').trim().replace(/^\.+/, '');
    return clean || 'image';
  }

  function outputMime(format, item) {
    var type = item && item.type ? String(item.type).toLowerCase() : '';
    var name = item && item.name ? String(item.name) : '';
    if (format === 'jpeg') return 'image/jpeg';
    if (format === 'png') return 'image/png';
    if (format === 'webp') return 'image/webp';
    if (ALLOWED_TYPES[type]) return type;
    var ext = extFromName(name);
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    return 'image/png';
  }

  function extensionForMime(mime) {
    if (mime === 'image/jpeg') return 'jpg';
    if (mime === 'image/webp') return 'webp';
    return 'png';
  }

  function buildOutputNames(items, prefix, format) {
    var cleanPrefix = sanitizePrefix(prefix);
    var used = {};
    var out = [];
    (items || []).forEach(function (raw, index) {
      var item = typeof raw === 'string' ? { name: raw, type: '' } : (raw || {});
      var ext = extensionForMime(outputMime(format, item));
      var base;
      if (cleanPrefix) {
        var num = String(index + 1);
        while (num.length < 3) num = '0' + num;
        base = cleanPrefix + num;
      } else {
        base = baseFromName(item.name);
      }
      var candidate = base + '.' + ext;
      var suffix = 2;
      while (used[candidate.toLowerCase()]) {
        candidate = base + '-' + suffix + '.' + ext;
        suffix += 1;
      }
      used[candidate.toLowerCase()] = 1;
      out.push(candidate);
    });
    return out;
  }

  function sourceSize(source) {
    return {
      width: Math.round(source.width || source.naturalWidth || 1),
      height: Math.round(source.height || source.naturalHeight || 1)
    };
  }

  function encodeImage(source, settings, item) {
    var s = settings || {};
    var size = sourceSize(source);
    var target = computeTargetSize(size.width, size.height, s);
    var mime = outputMime(s.format, item || {});
    var canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    var ctx = canvas.getContext('2d');
    if (mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, target.width, target.height); }
    ctx.drawImage(source, 0, 0, target.width, target.height);
    var quality = clampInt(s.quality, 10, 100, 82) / 100;
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) { reject(new Error('Could not encode image as ' + mime)); return; }
        resolve({ blob: blob, width: target.width, height: target.height, type: blob.type || mime });
      }, mime, quality);
    });
  }

  async function decodeFile(file) {
    return await createImageBitmap(file);
  }

  async function processOne(file, settings, outName) {
    var bitmap = await decodeFile(file);
    var orig = sourceSize(bitmap);
    var encoded = await encodeImage(bitmap, settings, file);
    try { bitmap.close(); } catch (e) {}
    var reopened = await createImageBitmap(encoded.blob);
    var reopenedSize = sourceSize(reopened);
    try { reopened.close(); } catch (e) {}
    return {
      name: outName,
      blob: encoded.blob,
      type: encoded.type,
      size: encoded.blob.size,
      width: encoded.width,
      height: encoded.height,
      origWidth: orig.width,
      origHeight: orig.height,
      reopenedWidth: reopenedSize.width,
      reopenedHeight: reopenedSize.height
    };
  }

  function isSupported(file) {
    var type = String(file.type || '').toLowerCase();
    if (ALLOWED_TYPES[type]) return true;
    if (!type) return !!ALLOWED_EXTS[extFromName(file.name)];
    return false;
  }

  var files = [];
  var previewSeq = 0;
  var lastOutputs = [];
  var resultUrls = [];

  function el(id) { return document.getElementById(id); }
  var fileInput = el('fileInput');
  var dropZone = el('dropZone');
  var previewBody = el('previewBody');
  var resultsBody = el('resultsBody');
  var statusText = el('statusText');
  var processBtn = el('processBtn');

  function readSettings() {
    return {
      mode: el('resizeMode').value,
      percent: Number(el('percentInput').value || 50),
      maxDimension: Number(el('maxInput').value || 1920),
      width: Number(el('widthInput').value || 800),
      height: Number(el('heightInput').value || 600),
      format: el('formatSelect').value,
      quality: Number(el('qualityRange').value || 82),
      prefix: el('prefixInput').value
    };
  }

  function setStatus(text) { statusText.textContent = text; }
  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function updateModeGroups() {
    var mode = el('resizeMode').value;
    el('percentGroup').hidden = mode !== 'percent';
    el('maxGroup').hidden = mode !== 'maxDimension';
    el('widthGroup').hidden = mode !== 'width';
    el('heightGroup').hidden = mode !== 'height';
  }

  async function refreshPreview() {
    var seq = ++previewSeq;
    if (!files.length) {
      previewBody.innerHTML = '<tr><td colspan="7">No images yet.</td></tr>';
      return;
    }
    var settings = readSettings();
    var names = buildOutputNames(files, settings.prefix, settings.format);
    var rows = [];
    for (var i = 0; i < files.length; i++) {
      if (seq !== previewSeq) return;
      var file = files[i];
      var bitmap = null;
      var origText = '?';
      var newText = '?';
      var estText = '…';
      try {
        bitmap = await decodeFile(file);
        var size = sourceSize(bitmap);
        origText = size.width + '×' + size.height;
        var target = computeTargetSize(size.width, size.height, settings);
        newText = target.width + '×' + target.height;
        var encoded = await encodeImage(bitmap, settings, file);
        estText = formatBytes(encoded.blob.size);
      } catch (err) {
        estText = 'decode failed';
      } finally {
        if (bitmap) { try { bitmap.close(); } catch (e) {} }
      }
      if (seq !== previewSeq) return;
      rows.push(
        '<tr class="preview-row">' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + escapeHtml(file.name) + '<br><span class="hint">' + formatBytes(file.size) + '</span></td>' +
        '<td>' + origText + '</td>' +
        '<td>' + newText + '</td>' +
        '<td>' + escapeHtml(names[i]) + '</td>' +
        '<td>' + estText + '</td>' +
        '<td><button type="button" class="remove-btn" data-index="' + i + '">Remove</button></td>' +
        '</tr>'
      );
    }
    if (seq !== previewSeq) return;
    previewBody.innerHTML = rows.join('');
    previewBody.querySelectorAll('.remove-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        files.splice(Number(btn.getAttribute('data-index')), 1);
        setStatus(files.length + ' image(s) in the list.');
        refreshPreview();
      });
    });
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var previewTimer = null;
  function schedulePreview() {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(function () { refreshPreview(); }, 180);
  }

  function addFiles(list) {
    var added = 0;
    var skipped = [];
    Array.prototype.forEach.call(list || [], function (file) {
      if (isSupported(file)) { files.push(file); added += 1; }
      else skipped.push(file.name);
    });
    if (skipped.length) {
      setStatus('Added ' + added + ' image(s). Skipped unsupported file(s): ' + skipped.join(', ') + '. Only JPG/PNG/WebP your browser can decode are accepted.');
    } else {
      setStatus(added + ' image(s) added. Total: ' + files.length + '.');
    }
    if (added) refreshPreview();
  }

  function clearAll() {
    files = [];
    lastOutputs = [];
    resultUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    resultUrls = [];
    if (fileInput) fileInput.value = '';
    previewBody.innerHTML = '<tr><td colspan="7">No images yet.</td></tr>';
    resultsBody.innerHTML = '<tr><td colspan="5">Nothing processed yet.</td></tr>';
    setStatus('No images added yet.');
  }

  async function makeSampleFile(name, w, h, hueBase) {
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext('2d');
    var grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, 'hsl(' + hueBase + ',80%,62%)');
    grad.addColorStop(1, 'hsl(' + ((hueBase + 90) % 360) + ',80%,42%)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
    var seed = hueBase + 7;
    function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
    for (var i = 0; i < 2500; i++) {
      ctx.fillStyle = 'rgba(' + Math.floor(rnd() * 255) + ',' + Math.floor(rnd() * 255) + ',' + Math.floor(rnd() * 255) + ',0.35)';
      ctx.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 5, 2 + rnd() * 5);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath(); ctx.arc(w * 0.72, h * 0.3, Math.min(w, h) * 0.14, 0, Math.PI * 2); ctx.fill();
    var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/png'); });
    return new File([blob], name, { type: 'image/png' });
  }

  async function runProcess() {
    if (!files.length) { setStatus('Add at least one image first.'); return; }
    var settings = readSettings();
    var names = buildOutputNames(files, settings.prefix, settings.format);
    processBtn.disabled = true;
    lastOutputs = [];
    resultUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    resultUrls = [];
    var resultRows = [];
    try {
      for (var i = 0; i < files.length; i++) {
        setStatus('Processing ' + (i + 1) + ' of ' + files.length + ': ' + files[i].name);
        var out = await processOne(files[i], settings, names[i]);
        lastOutputs.push(out);
        var url = URL.createObjectURL(out.blob);
        resultUrls.push(url);
        var a = document.createElement('a');
        a.href = url;
        a.download = out.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        resultRows.push(
          '<tr class="result-row"><td>' + (i + 1) + '</td>' +
          '<td><a href="' + url + '" download="' + escapeHtml(out.name) + '">' + escapeHtml(out.name) + '</a></td>' +
          '<td>' + out.width + '×' + out.height + '</td>' +
          '<td>' + formatBytes(out.size) + '</td>' +
          '<td>' + out.reopenedWidth + '×' + out.reopenedHeight + ' ✓</td></tr>'
        );
        resultsBody.innerHTML = resultRows.join('');
        await delay(180);
      }
      setStatus('Done. ' + lastOutputs.length + ' file(s) processed and downloaded in order.');
    } catch (err) {
      setStatus('Processing stopped: ' + (err && err.message ? err.message : err));
    } finally {
      processBtn.disabled = false;
    }
  }

  fileInput.addEventListener('change', function () { addFiles(fileInput.files); });
  ['dragenter', 'dragover'].forEach(function (name) {
    dropZone.addEventListener(name, function (e) { e.preventDefault(); dropZone.classList.add('drag'); });
  });
  ['dragleave', 'drop'].forEach(function (name) {
    dropZone.addEventListener(name, function (e) { e.preventDefault(); dropZone.classList.remove('drag'); });
  });
  dropZone.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });
  el('clearBtn').addEventListener('click', clearAll);
  el('sampleBtn').addEventListener('click', async function () {
    var a = await makeSampleFile('sample-1.png', 800, 600, 210);
    var b = await makeSampleFile('sample-2.png', 640, 480, 310);
    addFiles([a, b]);
  });
  document.querySelectorAll('.preset-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      el('resizeMode').value = 'maxDimension';
      el('maxInput').value = btn.getAttribute('data-max');
      updateModeGroups();
      schedulePreview();
    });
  });
  ['resizeMode', 'percentInput', 'maxInput', 'widthInput', 'heightInput', 'formatSelect', 'prefixInput'].forEach(function (id) {
    el(id).addEventListener('input', function () { updateModeGroups(); schedulePreview(); });
    el(id).addEventListener('change', function () { updateModeGroups(); schedulePreview(); });
  });
  el('qualityRange').addEventListener('input', function () {
    el('qualityValue').textContent = el('qualityRange').value;
    schedulePreview();
  });
  processBtn.addEventListener('click', runProcess);

  updateModeGroups();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(function () {});
  }

  window.ImageBatchLib = {
    computeTargetSize: computeTargetSize,
    formatBytes: formatBytes,
    sanitizePrefix: sanitizePrefix,
    buildOutputNames: buildOutputNames,
    outputMime: outputMime,
    encodeImage: encodeImage,
    processOne: processOne,
    isSupported: isSupported,
    getFiles: function () { return files.slice(); },
    getLastOutputs: function () { return lastOutputs; }
  };
})();
