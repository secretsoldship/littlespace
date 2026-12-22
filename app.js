(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const themeKey = 'littlespace-theme';
  const densityKey = 'littlespace-density';
  const previewsKey = 'littlespace-link-previews';
  const motionKey = 'littlespace-reduce-motion';
  const cacheKey = 'littlespace-link-cache-v2';
  const configured = Boolean(
    window.SUPABASE_URL && window.SUPABASE_ANON_KEY &&
    !window.SUPABASE_URL.includes('YOUR_') &&
    !window.SUPABASE_ANON_KEY.includes('YOUR_')
  );

  let supabaseClient = null;
  let currentUser = null;
  let selectedFile = null;
  let selectedAvatarFile = null;
  let avatarPreviewObjectUrl = null;
  let latestPosts = [];
  let latestProfiles = [];
  let latestBookmarks = new Set();
  let presenceChannel = null;
  let currentPresenceView = 'timeline';
  let previousPostIds = null;
  let presenceUserRecords = [];
  let savedOnly = false;
  let feedFilter = localStorage.getItem('littlespace-filter') || 'all';
  let feedResizeObserver = null;
  let feedLayoutFrame = 0;

  // The feed now uses native CSS multi-column flow. Do not assign grid rows or
  // columns in JavaScript: doing so can create implicit tracks and push cards
  // outside the viewport at certain widths.
  function layoutFeedMasonry() {}
  function scheduleFeedLayout() {}
  function observeFeedCards() {}

  function themePreference() {
    const saved = localStorage.getItem(themeKey) || 'system';
    return ['system', 'light', 'dark'].includes(saved) ? saved : 'system';
  }

  function applyTheme(preference = themePreference()) {
    const next = preference === 'system'
      ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : preference;
    document.documentElement.dataset.theme = next;
    $('themeToggle').textContent = next === 'dark' ? 'light' : 'dark';
    $('themeToggle').setAttribute('aria-label', `Switch to ${next === 'dark' ? 'light' : 'dark'} mode`);
    $('themeToggle').setAttribute('aria-pressed', String(next === 'dark'));
    document.querySelector('meta[name="theme-color"]').content = next === 'dark' ? '#191a17' : '#f5f4f0';
    if ($('appearanceMode')) $('appearanceMode').value = preference;
  }

  function applyViewPreferences() {
    const compact = localStorage.getItem(densityKey) === 'compact';
    const previews = localStorage.getItem(previewsKey) !== 'false';
    const reduceMotion = localStorage.getItem(motionKey) === 'true';
    $('feed')?.classList.toggle('feed--compact', compact);
    document.documentElement.classList.toggle('reduce-motion', reduceMotion);
    if ($('feedDensity')) $('feedDensity').value = compact ? 'compact' : 'comfortable';
    if ($('linkPreviewsToggle')) $('linkPreviewsToggle').checked = previews;
    if ($('reduceMotionToggle')) $('reduceMotionToggle').checked = reduceMotion;
    if ($('cardCorners')) $('cardCorners').value = localStorage.getItem('littlespace-corners') || 'soft';
    if ($('feedColumns')) $('feedColumns').value = localStorage.getItem('littlespace-columns') || 'auto';
    if ($('accentColor')) $('accentColor').value = localStorage.getItem('littlespace-accent') || 'blue';
    if ($('compactPreviews')) $('compactPreviews').checked = localStorage.getItem('littlespace-compact-previews') === 'true';
    document.documentElement.dataset.corners = localStorage.getItem('littlespace-corners') || 'soft';
    document.documentElement.dataset.accent = localStorage.getItem('littlespace-accent') || 'blue';
    document.documentElement.dataset.columns = localStorage.getItem('littlespace-columns') || 'auto';
    document.documentElement.classList.toggle('compact-previews', localStorage.getItem('littlespace-compact-previews') === 'true');
  }

  function saveViewPreferences() {
    const density = $('feedDensity')?.value === 'compact' ? 'compact' : 'comfortable';
    const previews = Boolean($('linkPreviewsToggle')?.checked);
    const previewsChanged = (localStorage.getItem(previewsKey) !== 'false') !== previews;
    const reduceMotion = Boolean($('reduceMotionToggle')?.checked);
    const appearance = $('appearanceMode')?.value || 'system';
    localStorage.setItem('littlespace-corners', $('cardCorners')?.value || 'soft');
    localStorage.setItem('littlespace-columns', $('feedColumns')?.value || 'auto');
    localStorage.setItem('littlespace-accent', $('accentColor')?.value || 'blue');
    localStorage.setItem('littlespace-compact-previews', String(Boolean($('compactPreviews')?.checked)));
    localStorage.setItem(densityKey, density);
    localStorage.setItem(previewsKey, String(previews));
    localStorage.setItem(motionKey, String(reduceMotion));
    localStorage.setItem(themeKey, ['system', 'light', 'dark'].includes(appearance) ? appearance : 'system');
    applyTheme(themePreference());
    applyViewPreferences();
    if (previewsChanged && currentUser) loadPosts(false);
  }

  document.addEventListener('load', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    // YouTube may serve a tiny placeholder when maxres is unavailable.
    if (img.dataset.youtubeThumbId && img.naturalWidth < 300) {
      const levels = ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault'];
      const next = Number(img.dataset.youtubeThumbLevel || 0) + 1;
      if (next < levels.length) {
        img.dataset.youtubeThumbLevel = String(next);
        img.src = `https://i.ytimg.com/vi/${encodeURIComponent(img.dataset.youtubeThumbId)}/${levels[next]}.jpg`;
        return;
      }
    }
    if (!img.closest('.generic-preview,.direct-image-preview,.youtube-preview,.music-card-song')) return;
    const post = img.closest('.post');
    if (!post || post.dataset.richColorSampled === 'true' || !img.naturalWidth) return;
    try {
      // Sample a central crop so letterboxing, borders, and thumbnail overlays
      // have less influence on the tile color.
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 36;
      const ctx = canvas.getContext('2d', { willReadFrequently:true });
      const sourceRatio = img.naturalWidth / img.naturalHeight;
      let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
      if (sourceRatio > 1) { sw = img.naturalHeight; sx = (img.naturalWidth - sw) / 2; }
      else if (sourceRatio < 1) { sh = img.naturalWidth; sy = (img.naturalHeight - sh) / 2; }
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 36, 36);
      const pixels = ctx.getImageData(0, 0, 36, 36).data;
      let r = 0, g = 0, b = 0, count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 96) continue;
        r += pixels[i]; g += pixels[i + 1]; b += pixels[i + 2]; count++;
      }
      if (!count) return;
      r /= count; g /= count; b /= count;
      // Boost saturation and keep the result in a visible mid-tone range. This
      // preserves the thumbnail's hue while making the tile tint noticeable.
      const max = Math.max(r, g, b) / 255;
      const min = Math.min(r, g, b) / 255;
      let h = 0, sat = 0;
      const light = (max + min) / 2;
      const delta = max - min;
      if (delta !== 0) {
        sat = delta / (1 - Math.abs(2 * light - 1));
        if (max === r / 255) h = 60 * (((g - b) / 255 / delta) % 6);
        else if (max === g / 255) h = 60 * (((b - r) / 255 / delta) + 2);
        else h = 60 * (((r - g) / 255 / delta) + 4);
      }
      h = (h + 360) % 360;
      sat = Math.max(0.48, Math.min(0.82, sat * 1.65));
      const lightness = Math.max(0.42, Math.min(0.68, light));
      const sampledColor = `hsl(${Math.round(h)} ${Math.round(sat * 100)}% ${Math.round(lightness * 100)}%)`;
      post.style.setProperty('--rich-card-image-color', sampledColor);

      // Choose foreground text from the actual blended tile color, not merely
      // the thumbnail: pale tiles get near-black text; dark tiles get white.
      const hue = h / 60, chroma = (1 - Math.abs(2 * lightness - 1)) * sat;
      const x = chroma * (1 - Math.abs(hue % 2 - 1));
      let rgb = hue < 1 ? [chroma,x,0] : hue < 2 ? [x,chroma,0] : hue < 3 ? [0,chroma,x] : hue < 4 ? [0,x,chroma] : hue < 5 ? [x,0,chroma] : [chroma,0,x];
      const m = lightness - chroma / 2;
      rgb = rgb.map(v => (v + m) * 255);
      const darkMode = document.documentElement.dataset.theme === 'dark';
      const mix = darkMode ? 0.48 : 0.62;
      const base = darkMode ? [21,22,20] : [248,247,243];
      const blended = rgb.map((v,i) => v * mix + base[i] * (1 - mix));
      const linear = blended.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
      const foreground = luminance > 0.42 ? '#171817' : '#ffffff';
      post.style.setProperty('--rich-card-foreground', foreground);
      post.style.setProperty('--rich-card-secondary', luminance > 0.42 ? 'rgba(23,24,23,.76)' : 'rgba(255,255,255,.82)');
      post.dataset.richColorSampled = 'true';
    } catch {
      // Cross-origin image hosts may block canvas sampling; keep the normal
      // neutral tile rather than preventing the thumbnail from displaying.
    }
  }, true);

  // Try YouTube's high-resolution 16:9 thumbnails first, then fall back for
  // videos that do not have a max-resolution image available.
  document.addEventListener('error', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    if (img.dataset.youtubeThumbId) {
      const levels = ['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault'];
      const current = Number(img.dataset.youtubeThumbLevel || 0);
      const next = current + 1;
      if (next < levels.length) {
        img.dataset.youtubeThumbLevel = String(next);
        img.src = `https://i.ytimg.com/vi/${encodeURIComponent(img.dataset.youtubeThumbId)}/${levels[next]}.jpg`;
        return;
      }
    }
    // If an image host rejects an anonymous CORS request, retry without CORS.
    if (img.crossOrigin === 'anonymous' && img.dataset.corsRetried !== 'true') {
      const src = img.currentSrc || img.src;
      img.dataset.corsRetried = 'true';
      img.removeAttribute('crossorigin');
      img.src = src;
    }
  }, true);

  applyTheme();
  applyViewPreferences();
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (themePreference() === 'system') applyTheme('system');
  });
  $('themeToggle').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(themeKey, next);
    applyTheme(next);
  });

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function isHttpUrl(value) {
    try { return ['http:', 'https:'].includes(new URL(value).protocol); }
    catch { return false; }
  }

  function initials(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2)
      .map(part => part[0] || '').join('').toUpperCase() || '?';
  }

  function avatarMarkup(name, url) {
    const content = url && isHttpUrl(url)
      ? `<img src="${escapeHtml(url)}" alt="" referrerpolicy="no-referrer">`
      : escapeHtml(initials(name));
    return `<span class="avatar" aria-hidden="true">${content}</span>`;
  }

  function userName(user) {
    return user?.user_metadata?.display_name || (user?.email || 'Your person').split('@')[0];
  }

  function userAvatar(user) { return user?.user_metadata?.avatar_url || ''; }


  function updateProfileUI() {
    if (!currentUser) return;
    $('displayName').value = userName(currentUser);
    selectedAvatarFile = null;
    $('avatarFile').value = '';
    $('avatarFileName').textContent = 'JPG, PNG, GIF or WebP · up to 5 MB';
    if (avatarPreviewObjectUrl) URL.revokeObjectURL(avatarPreviewObjectUrl);
    avatarPreviewObjectUrl = null;
    renderAvatarPreview(userName(currentUser), userAvatar(currentUser));
    const menuAvatar = $('menuAvatar'); if (menuAvatar) { const url = userAvatar(currentUser); menuAvatar.innerHTML = url && isHttpUrl(url) ? `<img src="${escapeHtml(url)}" alt="">` : escapeHtml(initials(userName(currentUser))); }
  }

  function renderAvatarPreview(name, url) {
    const node = $('avatarPreview');
    if (!node) return;
    node.innerHTML = url && (isHttpUrl(url) || String(url).startsWith('blob:'))
      ? `<img src="${escapeHtml(url)}" alt="" referrerpolicy="no-referrer">`
      : escapeHtml(initials(name));
  }

  function showLogin(message = '') {
    currentUser = null;
    $('loginView').classList.remove('hidden');
    $('appView').classList.add('hidden');
    $('settingsButton').classList.add('hidden');
    $('presenceStatus').classList.add('hidden');
    $('loginError').textContent = message;
  }

  function showApp() {
    $('loginView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    $('settingsButton').classList.remove('hidden');
    $('presenceStatus').classList.remove('hidden');
  }

  function timeLabel(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (seconds < 60) return 'now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}d`;
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function extractUrls(text) {
    const matches = String(text || '').match(/https?:\/\/[^\s<>"']+/g) || [];
    return [...new Set(matches.map(value => value.replace(/[),.!?]+$/, '')).filter(isHttpUrl))].slice(0, 5);
  }

  function youtubeId(value) {
    try {
      const url = new URL(value);
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      if (host === 'youtu.be') return url.pathname.split('/').filter(Boolean)[0] || null;
      if (host.endsWith('youtube.com')) {
        if (url.searchParams.get('v')) return url.searchParams.get('v');
        const parts = url.pathname.split('/').filter(Boolean);
        if (['shorts', 'embed', 'live'].includes(parts[0]) && parts[1]) return parts[1];
      }
    } catch { /* invalid URL */ }
    return null;
  }

  function isYoutubeMusicUrl(value) {
    try { return new URL(value).hostname.toLowerCase().replace(/^www\./, '') === 'music.youtube.com'; }
    catch { return false; }
  }

  function appleMusicIds(value) {
    try {
      const url = new URL(value);
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      if (!host.endsWith('music.apple.com') && !host.endsWith('itunes.apple.com')) return null;
      const parts = url.pathname.split('/').filter(Boolean);
      const queryTrackId = url.searchParams.get('i');
      const numericParts = parts.filter(part => /^\d+$/.test(part));
      const trackId = queryTrackId || (parts.includes('song') ? numericParts.at(-1) : null);
      const collectionId = numericParts.at(-1) || null;
      return { trackId, collectionId, url: value, country: /^[a-z]{2}$/i.test(parts[0] || '') ? parts[0].toLowerCase() : 'us' };
    } catch { return null; }
  }

  function isAppleMusicUrl(value) { return Boolean(appleMusicIds(value)); }

  function isDirectImageUrl(value) {
    try { return /\.(avif|gif|jpe?g|png|webp)(?:$|\?)/i.test(new URL(value).pathname + new URL(value).search); }
    catch { return false; }
  }

  function postTextMarkup(text) {
    let visibleText = String(text || '');
    if (localStorage.getItem(previewsKey) !== 'false') {
      // Rich previews already represent the URL, so do not print it again in the text block.
      // Preserve trailing punctuation while removing every URL, including links beyond the preview limit.
      visibleText = visibleText.replace(/https?:\/\/[^\s<>"']+/gi, rawUrl => {
        return rawUrl.match(/[),.!?;:]+$/)?.[0] || '';
      });
      visibleText = visibleText
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/ *\n */g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }
    return visibleText ? `<div class="post-text">${linkifyText(visibleText)}</div>` : '';
  }

  function linkifyText(text) {
    let output = escapeHtml(text || '');
    for (const url of extractUrls(text)) {
      const safe = escapeHtml(url);
      let label = url;
      try { label = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep URL */ }
      const replacement = youtubeId(url) ? '' : `<a href="${safe}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
      output = output.replaceAll(safe, replacement);
    }
    return output.replace(/\n/g, '<br>');
  }

  function fileCategory(file) {
    if (file.type.startsWith('image/')) return 'image';
    if (file.type.startsWith('audio/')) return 'audio';
    if (file.type.startsWith('video/')) return 'video';
    return 'file';
  }

  function fileAttachment(post) {
    if (!post.file_url || !isHttpUrl(post.file_url)) return '';
    const url = escapeHtml(post.file_url);
    const name = escapeHtml(post.file_name || 'Shared file');
    const type = post.file_type || 'file';
    if (type === 'image') return `<a class="post-attachment" href="${url}" target="_blank" rel="noopener noreferrer"><img class="post-media-image" src="${url}" alt="${name}" loading="lazy"></a>`;
    if (type === 'audio') return `<audio class="post-attachment post-media-audio" controls preload="none" src="${url}">Audio playback is not supported in this browser.</audio>`;
    if (type === 'video') return `<video class="post-attachment post-media-video" controls preload="metadata" src="${url}">${name}</video>`;
    return `<a class="post-attachment file-download" href="${url}" target="_blank" rel="noopener noreferrer" download="${name}">${name}<span class="file-size">open file ↗</span></a>`;
  }


  function richLinkMarkup(text) {
    const urls = extractUrls(text);
    if (localStorage.getItem(previewsKey) === 'false') {
      return urls.filter(url => youtubeId(url)).map(url => `<p class="plain-link-row"><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">YouTube ↗</a></p>`).join('');
    }
    return urls.map(url => {
      const safe = escapeHtml(url);
      if (isAppleMusicUrl(url)) return `<div class="apple-preview" data-apple-url="${safe}"><span class="preview-loading">Loading Apple Music…</span></div>`;
      const id = youtubeId(url);
      if (id) return `<div class="youtube-preview" data-youtube-url="${safe}"><span class="preview-loading">Loading video…</span></div>`;
      if (isDirectImageUrl(url)) return `<a class="direct-image-preview" href="${safe}" target="_blank" rel="noopener noreferrer"><img class="generic-image" crossorigin="anonymous" src="${safe}" alt="Shared image" loading="lazy"></a>`;
      return `<div class="generic-preview" data-rich-url="${safe}"><span class="preview-loading">Loading link…</span></div>`;
    }).join('');
  }

  function iconMarkup(name) {
    if (name === 'bookmark') return '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.3 3.2h9.4v13.2L10 13.2l-4.7 3.2z"/></svg>';
    if (name === 'star') return '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m10 2.1 2.35 4.8 5.3.77-3.83 3.73.9 5.28L10 14.2l-4.72 2.48.9-5.28L2.35 7.67l5.3-.77z"/></svg>';
    return '';
  }

  function renderPost(post) {
    const mine = post.user_id === currentUser.id;
    const name = mine ? userName(currentUser) : (post.author_name || 'Your person');
    const avatar = mine ? userAvatar(currentUser) : (post.author_avatar || '');
    const urls = extractUrls(post.body);
    const hasMedia = urls.length > 0 || ['image', 'video'].includes(post.file_type);
    const classes = ['post'];
    if (hasMedia) classes.push('post--media');
    if (post.file_type === 'image' || post.file_type === 'video') classes.push('post--full');
    const bodyLength = String(post.body || '').trim().length;
    if (!hasMedia && bodyLength > 0 && bodyLength <= 65) classes.push('post--short');
    if (!hasMedia && bodyLength >= 220) classes.push('post--wide');
    if (post.__arrived) classes.push('post--new');
    const body = postTextMarkup(post.body);
    const bookmarkActive = latestBookmarks.has(String(post.id));
    const attention = Boolean(post.attention_for_other);
    const attentionControl = mine
      ? `<button class="post-icon-button attention-toggle${attention ? ' is-selected' : ''}" data-attention="${escapeHtml(post.id)}" type="button" aria-label="${attention ? 'Remove attention marker' : 'Mark this for your person'}" aria-pressed="${attention}">${iconMarkup('star')}</button>`
      : (attention ? `<span class="attention-indicator" title="They want you to see this">${iconMarkup('star')}<span>for you</span></span>` : '');
    return `<article class="${classes.join(' ')}" data-post-id="${escapeHtml(post.id)}">
      <div class="post-topline">
        <div class="post-meta">${avatarMarkup(name, avatar)}<span class="post-author">${escapeHtml(name)}</span>
          <time class="post-time" datetime="${escapeHtml(post.created_at)}" title="${new Date(post.created_at).toLocaleString()}">${escapeHtml(timeLabel(post.created_at))}</time>
        </div>
        <div class="post-actions post-actions-top">
          ${attentionControl}
          <button class="post-icon-button bookmark-toggle${bookmarkActive ? ' is-selected' : ''}" data-bookmark="${escapeHtml(post.id)}" type="button" aria-label="${bookmarkActive ? 'Remove bookmark' : 'Save post'}" aria-pressed="${bookmarkActive}">${iconMarkup('bookmark')}</button>
          ${mine ? `<button class="edit-button" data-edit="${escapeHtml(post.id)}" type="button" aria-label="Edit your post">Edit</button><button class="delete-button" data-delete="${escapeHtml(post.id)}" data-confirm="false" type="button" aria-label="Delete your post">Delete</button>` : ''}
        </div>
      </div>
      ${body}${richLinkMarkup(post.body || '')}${fileAttachment(post)}
    </article>`;
  }

  async function loadProfiles() {
    const result = await supabaseClient.from('profiles').select('id,display_name,avatar_url,last_seen_at').order('display_name');
    if (result.error) {
      latestProfiles = [{ id: currentUser.id, display_name: userName(currentUser), avatar_url: userAvatar(currentUser) }];
      return;
    }
    latestProfiles = result.data || [];
    if (!latestProfiles.some(profile => profile.id === currentUser.id)) {
      latestProfiles.push({ id: currentUser.id, display_name: userName(currentUser), avatar_url: userAvatar(currentUser) });
    }
  }


  function attachFeedHandlers() {
    $('feed').querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => openPostEditor(button)));
    $('feed').querySelectorAll('[data-delete]').forEach(button => button.addEventListener('click', async () => {
      if (button.dataset.confirm === 'true') {
        button.disabled = true;
        await deletePost(button.dataset.delete);
        return;
      }
      button.dataset.confirm = 'true';
      button.textContent = 'Confirm';
      button.classList.add('is-confirming');
      window.setTimeout(() => {
        if (!button.isConnected || button.dataset.confirm !== 'true') return;
        button.dataset.confirm = 'false';
        button.textContent = 'Delete';
        button.classList.remove('is-confirming');
      }, 3500);
    }));
    $('feed').querySelectorAll('[data-bookmark]').forEach(button => button.addEventListener('click', () => toggleBookmark(button.dataset.bookmark)));
    $('feed').querySelectorAll('[data-attention]').forEach(button => button.addEventListener('click', () => toggleAttention(button.dataset.attention)));
  }


  function openPostEditor(button) {
    const postId = String(button.dataset.edit);
    const post = latestPosts.find(item => String(item.id) === postId && item.user_id === currentUser.id);
    const article = button.closest('.post');
    const topline = article?.querySelector('.post-topline');
    if (!post || !article || !topline || article.querySelector('.post-edit-form')) return;

    const existingContent = [...article.children].filter(node => node !== topline);
    existingContent.forEach(node => { node.hidden = true; });

    const editor = document.createElement('div');
    editor.className = 'post-edit-form';

    const textarea = document.createElement('textarea');
    textarea.className = 'post-edit-input';
    textarea.rows = 4;
    textarea.maxLength = 5000;
    textarea.value = post.body || '';
    textarea.setAttribute('aria-label', 'Edit post text');

    const error = document.createElement('p');
    error.className = 'post-edit-error';
    error.setAttribute('role', 'alert');
    error.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'post-edit-actions';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'menu-button post-edit-cancel';
    cancel.textContent = 'Cancel';

    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'solid-button post-edit-save';
    save.textContent = 'Save';

    actions.append(cancel, save);
    editor.append(textarea, error, actions);
    topline.insertAdjacentElement('afterend', editor);

    const closeEditor = () => {
      editor.remove();
      existingContent.forEach(node => { node.hidden = false; });
    };

    cancel.addEventListener('click', closeEditor);
    save.addEventListener('click', async () => {
      const nextBody = textarea.value.trim();
      if (!nextBody && !post.file_url) {
        error.textContent = 'A post needs text or an attachment.';
        error.hidden = false;
        textarea.focus();
        return;
      }

      save.disabled = true;
      cancel.disabled = true;
      save.textContent = 'Saving…';
      error.hidden = true;

      const { error: updateError } = await supabaseClient
        .from('posts')
        .update({ body: nextBody })
        .eq('id', postId)
        .eq('user_id', currentUser.id);

      if (updateError) {
        error.textContent = updateError.message || 'The post could not be updated.';
        error.hidden = false;
        save.disabled = false;
        cancel.disabled = false;
        save.textContent = 'Save';
        return;
      }

      await loadPosts(false);
    });

    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }

  async function toggleBookmark(postId) {
    const key = String(postId);
    const exists = latestBookmarks.has(key);
    const result = exists
      ? await supabaseClient.from('post_bookmarks').delete().eq('post_id', postId).eq('user_id', currentUser.id)
      : await supabaseClient.from('post_bookmarks').insert({ post_id: postId, user_id: currentUser.id });
    if (result.error) { window.alert(result.error.message); return; }
    if (exists) latestBookmarks.delete(key); else latestBookmarks.add(key);
    await loadPosts(false);
  }

  async function toggleAttention(postId) {
    const post = latestPosts.find(item => String(item.id) === String(postId));
    if (!post || post.user_id !== currentUser.id) return;
    const { error } = await supabaseClient.from('posts').update({ attention_for_other: !post.attention_for_other })
      .eq('id', postId).eq('user_id', currentUser.id);
    if (error) { window.alert(error.message); return; }
    await loadPosts(false);
  }

  function normalizeLink(url) {
    try {
      const parsed = new URL(url);
      parsed.hash = '';
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'si', 'feature'].forEach(key => parsed.searchParams.delete(key));
      if (parsed.hostname.includes('youtu.be')) return `youtube:${parsed.pathname.split('/').filter(Boolean)[0] || ''}`;
      const videoId = youtubeId(url);
      if (videoId) return `youtube:${videoId}`;
      const apple = appleMusicIds(url);
      if (apple?.trackId) return `apple:${apple.trackId}`;
      parsed.searchParams.sort();
      return `${parsed.hostname.toLowerCase()}${parsed.pathname.replace(/\/$/, '')}${parsed.search}`.toLowerCase();
    } catch { return String(url).toLowerCase(); }
  }

  function renderTimelineGroups(posts) {
    if (!posts.length) return '<p class="empty-state">Nothing here yet.</p>';
    return posts.map(post => renderPost(post)).join('');
  }

  async function loadPosts(animateNew = true) {
    if (!currentUser || !supabaseClient) return;
    const { data, error } = await supabaseClient.from('posts').select('*').order('created_at', { ascending: false }).limit(500);
    if (error) {
      $('feed').innerHTML = `<p class="empty-state error">Could not load the timeline. ${escapeHtml(error.message)}</p>`;
      return;
    }
    const freshPosts = data || [];
    const knownIds = new Set((previousPostIds || []).map(String));
    latestPosts = freshPosts.map(post => ({ ...post, __arrived: animateNew && previousPostIds !== null && !knownIds.has(String(post.id)) }));
    previousPostIds = latestPosts.map(post => post.id);
    const postIds = latestPosts.map(post => post.id);
    const bookmarkResult = postIds.length
      ? await supabaseClient.from('post_bookmarks').select('post_id').eq('user_id', currentUser.id).in('post_id', postIds)
      : { data: [], error: null };
    latestBookmarks = new Set((bookmarkResult.error ? [] : (bookmarkResult.data || [])).map(row => String(row.post_id)));
    const composerDraft = $('postText')?.value || '';
    if (!['all', 'saved', 'songs'].includes(feedFilter)) feedFilter = 'all';
    localStorage.setItem('littlespace-filter', feedFilter);
    let visiblePosts = latestPosts;
    if (feedFilter === 'saved') visiblePosts = latestPosts.filter(post => latestBookmarks.has(String(post.id)));
    if (feedFilter === 'songs') visiblePosts = latestPosts.filter(post => extractUrls(post.body || '').some(url => isAppleMusicUrl(url) || youtubeId(url)));
    savedOnly = feedFilter === 'saved';
    const composer = savedOnly ? '' : renderComposerBento();
    $('feed').innerHTML = composer + renderTimelineGroups(visiblePosts);
    observeFeedCards();
    const filterButton = $('feedFilterButton');
    if (filterButton) {
      filterButton.textContent = `${feedFilter}...`;
      filterButton.classList.toggle('is-active', feedFilter !== 'all');
      filterButton.setAttribute('aria-label', `Timeline filter: ${feedFilter}`);
    }
    $('feedFilterMenu')?.querySelectorAll('[data-filter]').forEach(item => item.setAttribute('aria-checked', String(item.dataset.filter === feedFilter)));
    attachComposerHandlers(composerDraft);
    attachFeedHandlers();
    hydrateRichLinks();
    checkDuplicateLink();
  }

  async function deletePost(id) {
    const { error } = await supabaseClient.from('posts').delete().eq('id', id).eq('user_id', currentUser.id);
    if (error) window.alert(error.message);
    else await loadPosts();
  }


  function readCache() {
    try { return JSON.parse(localStorage.getItem(cacheKey) || '{}'); }
    catch { return {}; }
  }
  function cachedValue(key) {
    const entry = readCache()[key];
    return entry && entry.expires > Date.now() ? entry.value : null;
  }
  function saveCache(key, value, ttl = 7 * 24 * 60 * 60 * 1000) {
    const cache = readCache();
    cache[key] = { value, expires: Date.now() + ttl };
    const entries = Object.entries(cache).sort((a, b) => b[1].expires - a[1].expires).slice(0, 100);
    try { localStorage.setItem(cacheKey, JSON.stringify(Object.fromEntries(entries))); }
    catch { /* cache is optional */ }
  }

  function jsonp(url, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const callback = `__littleSpaceJsonp_${Math.random().toString(36).slice(2)}`;
      const script = document.createElement('script');
      let finished = false;
      const timer = setTimeout(() => finish(new Error('Music lookup timed out.')), timeoutMs);
      function finish(error, value) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        delete window[callback];
        script.remove();
        error ? reject(error) : resolve(value);
      }
      window[callback] = payload => finish(null, payload);
      script.onerror = () => finish(new Error('Music lookup failed.'));
      script.src = `${url}${url.includes('?') ? '&' : '?'}callback=${callback}`;
      document.head.appendChild(script);
    });
  }

  async function appleMusicMetadata(url) {
    const parsed = appleMusicIds(url);
    if (!parsed) return null;
    const lookupId = parsed.trackId || parsed.collectionId;
    if (!lookupId) return null;
    const cacheKeyForApple = `apple-link:${lookupId}:${parsed.country}`;
    const cached = cachedValue(cacheKeyForApple);
    if (cached) return cached;
    try {
      const endpoint = `https://itunes.apple.com/lookup?id=${encodeURIComponent(lookupId)}&country=${encodeURIComponent(parsed.country)}&entity=song`;
      const payload = await jsonp(endpoint);
      const results = Array.isArray(payload.results) ? payload.results : [];
      const track = results.find(item => String(item.trackId) === String(parsed.trackId)) ||
        results.find(item => item.wrapperType === 'track' && item.kind === 'song') ||
        results[0];
      if (!track) throw new Error('Apple Music did not return a matching song.');
      const result = {
        title: track.trackName || track.collectionName || 'Apple Music song',
        artist: track.artistName || '',
        album: track.collectionName || '',
        artwork: String(track.artworkUrl100 || '').replace(/\d+x\d+bb\./, '1200x1200bb.'),
        appleUrl: track.trackViewUrl || parsed.url,
        youtubeUrl: `https://music.youtube.com/search?q=${encodeURIComponent(`${track.trackName || track.collectionName || ''} ${track.artistName || ''}`.trim())}`,
        kind: track.kind || 'album'
      };
      saveCache(cacheKeyForApple, result, 30 * 24 * 60 * 60 * 1000);
      return result;
    } catch {
      return {
        title: appleSlugTitle(url), artist: '', album: '', artwork: '', appleUrl: parsed.url,
        youtubeUrl: `https://music.youtube.com/search?q=${encodeURIComponent(appleSlugTitle(url))}`,
        kind: 'song'
      };
    }
  }

  function appleSlugTitle(url) {
    try {
      const part = new URL(url).pathname.split('/').filter(Boolean).at(-2) || 'Apple Music song';
      return part.replace(/-\d+$/, '').replace(/-/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
    } catch { return 'Apple Music song'; }
  }

  function cleanTrackQuery(value) {
    return String(value || '')
      .replace(/\s*[-|–]\s*(official audio|official video|official music video|lyrics?|visuali[sz]er|4k|hd).*$/i, '')
      .replace(/\((official[^)]*|lyrics?|visuali[sz]er|audio|video)\)/ig, '')
      .replace(/\[(official[^\]]*|lyrics?|visuali[sz]er|audio|video)\]/ig, '')
      .replace(/\s+/g, ' ').trim();
  }
  function tokens(value) {
    return cleanTrackQuery(value).toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
      .split(/\s+/).filter(word => word.length > 1 && !['the', 'and', 'official', 'audio', 'video', 'music'].includes(word));
  }
  function overlapScore(left, right) {
    const a = new Set(tokens(left));
    const b = new Set(tokens(right));
    if (!a.size || !b.size) return 0;
    let common = 0;
    for (const token of a) if (b.has(token)) common++;
    return common / Math.max(a.size, b.size);
  }
  function selectAppleTrack(results, title, artist) {
    if (!Array.isArray(results) || !results.length) return null;
    const ranked = results.map(item => ({ item, score: overlapScore(title, item.trackName) * 2 + overlapScore(artist, item.artistName) }))
      .sort((a, b) => b.score - a.score);
    return ranked[0] && ranked[0].score >= 0.55 ? ranked[0].item : null;
  }
  async function appleMusicTrack(title, artist = '') {
    const query = `${cleanTrackQuery(title)} ${artist}`.trim();
    if (!query) return null;
    const key = `apple-search:${query.toLowerCase()}`;
    const cached = cachedValue(key);
    if (cached) return cached;
    try {
      const endpoint = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&country=us&limit=10`;
      const payload = await jsonp(endpoint);
      const track = selectAppleTrack(payload.results, title, artist);
      if (!track) return null;
      const result = {
        title: track.trackName, artist: track.artistName, album: track.collectionName || '',
        artwork: String(track.artworkUrl100 || '').replace(/\d+x\d+bb\./, '1200x1200bb.'),
        appleUrl: track.trackViewUrl || track.collectionViewUrl || `https://music.apple.com/us/search?term=${encodeURIComponent(query)}`
      };
      saveCache(key, result, 30 * 24 * 60 * 60 * 1000);
      return result;
    } catch { return null; }
  }

  function youtubeSearchUrl(title, artist) {
    return `https://music.youtube.com/search?q=${encodeURIComponent(`${title || ''} ${artist || ''}`.trim())}`;
  }
  async function youtubeMetadata(url) {
    const id = youtubeId(url);
    if (!id) return null;
    const key = `youtube:${id}`;
    const cached = cachedValue(key);
    if (cached) return cached;
    const canonical = `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    const fallback = {
      id, title: 'YouTube video', author: 'YouTube',
      thumbnail: `https://i.ytimg.com/vi/${encodeURIComponent(id)}/maxresdefault.jpg`,
      youtubeUrl: canonical, youtubeMusicUrl: `https://music.youtube.com/watch?v=${encodeURIComponent(id)}`
    };
    try {
      const endpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(canonical)}`;
      const response = await fetch(endpoint);
      if (!response.ok) throw new Error('YouTube metadata unavailable.');
      const data = await response.json();
      const result = { ...fallback, title: data.title || fallback.title, author: data.author_name || fallback.author, thumbnail: fallback.thumbnail };
      saveCache(key, result);
      return result;
    } catch {
      saveCache(key, fallback, 12 * 60 * 60 * 1000);
      return fallback;
    }
  }
  function likelyMusic(meta, originalUrl) {
    const joined = `${meta?.title || ''} ${meta?.author || ''}`.toLowerCase();
    return isYoutubeMusicUrl(originalUrl) || /official audio|official music video|\blyrics?\b|\bmusic\b|\bvevo\b| - topic|provided to youtube|visualizer|audio only|full album/.test(joined);
  }

  async function genericLinkMetadata(url) {
    const key = `link:${url}`;
    const cached = cachedValue(key);
    if (cached) return cached;
    try {
      const response = await fetch(`https://api.microlink.io/?url=${encodeURIComponent(url)}`);
      if (!response.ok) throw new Error('Link preview unavailable.');
      const payload = await response.json();
      if (payload.status !== 'success' || !payload.data) throw new Error('No preview metadata.');
      const data = {
        title: payload.data.title || new URL(url).hostname,
        description: payload.data.description || '',
        image: payload.data.image?.url || '',
        domain: new URL(url).hostname.replace(/^www\./, '')
      };
      saveCache(key, data, 14 * 24 * 60 * 60 * 1000);
      return data;
    } catch {
      const fallback = { title: new URL(url).hostname.replace(/^www\./, ''), description: '', image: '', domain: new URL(url).hostname.replace(/^www\./, '') };
      saveCache(key, fallback, 3 * 60 * 60 * 1000);
      return fallback;
    }
  }

  async function hydrateAppleCard(element) {
    const url = element.dataset.appleUrl;
    const track = await appleMusicMetadata(url);
    const artwork = track.artwork ? `<a class="music-art-link" href="${escapeHtml(track.appleUrl)}" target="_blank" rel="noopener noreferrer"><img class="music-artwork" crossorigin="anonymous" src="${escapeHtml(track.artwork)}" alt="Album artwork" loading="lazy"></a>` : '';
    element.innerHTML = `<div class="music-card music-card-song">${artwork ? artwork.replace('class="music-art-link"','class="music-art-link music-art-link-full"') : ''}<div class="music-card-copy">
      <a class="music-card-title" href="${escapeHtml(track.appleUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(track.title)}</a>
      <span class="music-card-artist">${escapeHtml(track.artist || 'Apple Music')}</span>
      <div class="music-actions"><a href="${escapeHtml(track.appleUrl)}" target="_blank" rel="noopener noreferrer">Apple Music ↗</a><a href="${escapeHtml(track.youtubeUrl || youtubeSearchUrl(track.title, track.artist))}" target="_blank" rel="noopener noreferrer">YouTube Music ↗</a></div>
    </div></div>`;
  }

  async function hydrateYoutubeCard(element) {
    const url = element.dataset.youtubeUrl;
    const meta = await youtubeMetadata(url);
    const music = likelyMusic(meta, url);
    const apple = music ? await appleMusicTrack(meta.title, meta.author) : null;
    if (music) {
      const art = apple?.artwork || `https://i.ytimg.com/vi/${encodeURIComponent(meta.id)}/maxresdefault.jpg`;
      const appleUrl = apple?.appleUrl || `https://music.apple.com/us/search?term=${encodeURIComponent(`${meta.title} ${meta.author}`)}`;
      const youtubeFallbackArt = !apple?.artwork;
      element.innerHTML = `<div class="music-card music-card-song"><a class="music-art-link music-art-link-full" href="${escapeHtml(meta.youtubeUrl)}" target="_blank" rel="noopener noreferrer"><img class="music-artwork${youtubeFallbackArt ? ' music-artwork-youtube' : ''}" crossorigin="anonymous" ${youtubeFallbackArt ? `data-youtube-thumb-id="${escapeHtml(meta.id)}" data-youtube-thumb-level="0"` : ''} src="${escapeHtml(art)}" alt="Album artwork or video thumbnail" loading="lazy"></a><div class="music-card-copy">
        <a class="music-card-title" href="${escapeHtml(meta.youtubeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(apple?.title || meta.title)}</a>
        <span class="music-card-artist">${escapeHtml(apple?.artist || meta.author)}</span>
        <div class="music-actions"><a href="${escapeHtml(appleUrl)}" target="_blank" rel="noopener noreferrer">Apple Music ↗</a><a href="${escapeHtml(meta.youtubeMusicUrl)}" target="_blank" rel="noopener noreferrer">YouTube Music ↗</a></div>
      </div></div>`;
    } else {
      element.innerHTML = `<a class="youtube-image-link" href="${escapeHtml(meta.youtubeUrl)}" target="_blank" rel="noopener noreferrer"><img class="youtube-image" crossorigin="anonymous" data-youtube-thumb-id="${escapeHtml(meta.id)}" data-youtube-thumb-level="0" src="https://i.ytimg.com/vi/${encodeURIComponent(meta.id)}/maxresdefault.jpg" alt="" loading="lazy"></a><a class="youtube-title" href="${escapeHtml(meta.youtubeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(meta.title)}</a>`;
    }
  }

  async function hydrateGenericCard(element) {
    const url = element.dataset.richUrl;
    const data = await genericLinkMetadata(url);
    element.innerHTML = `${data.image ? `<a class="generic-thumbnail-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><img class="generic-image" crossorigin="anonymous" src="${escapeHtml(data.image)}" alt="" loading="lazy"></a>` : ''}
      <a class="generic-title" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(data.title)}</a><span class="generic-domain">${escapeHtml(data.domain)}</span>`;
  }
  function hydrateRichLinks() {
    if (localStorage.getItem(previewsKey) === 'false') return;
    $('feed').querySelectorAll('[data-apple-url]').forEach(node => hydrateAppleCard(node).catch(() => { node.textContent = 'Apple Music link'; }));
    $('feed').querySelectorAll('[data-youtube-url]').forEach(node => hydrateYoutubeCard(node).catch(() => { node.textContent = 'YouTube link'; }));
    $('feed').querySelectorAll('[data-rich-url]').forEach(node => hydrateGenericCard(node).catch(() => { node.textContent = 'Link preview unavailable'; }));
  }

  function renderComposerBento() {
    return `<section class="compose-bento" aria-labelledby="composeHeading">
      <div class="compose-bento-heading"><strong id="composeHeading">New Post</strong></div>
      <form id="postForm" class="compose-form">
        <label class="visually-hidden" for="postText">Write a post</label>
        <textarea id="postText" rows="3" maxlength="5000" placeholder="What did you find?"></textarea>
        <div id="filePreview" class="file-preview" hidden></div>
        <p id="duplicateNotice" class="duplicate-notice" role="status" aria-live="polite"></p>
        <div class="compose-footer">
          <span><button id="chooseFile" class="menu-button" type="button">Attach file</button><input id="fileInput" type="file" hidden></span>
          <button id="postButton" class="solid-button" type="submit">Post</button>
        </div>
        <p id="postError" class="error" role="alert"></p>
      </form>
    </section>`;
  }

  function renderFilePreview() {
    const preview = $('filePreview');
    if (!preview) return;
    preview.hidden = !selectedFile;
    preview.innerHTML = selectedFile
      ? `<span>${escapeHtml(selectedFile.name)} · ${(selectedFile.size / 1024 / 1024).toFixed(1)} MB</span><button class="remove-file" type="button">Remove</button>`
      : '';
    preview.querySelector('.remove-file')?.addEventListener('click', clearFile);
  }
  function clearFile() {
    selectedFile = null;
    if ($('fileInput')) $('fileInput').value = '';
    renderFilePreview();
  }
  function chooseFile(file) {
    if (!file) return;
    if (file.size > 35 * 1024 * 1024) {
      $('postError').textContent = 'Files must be smaller than 35 MB.';
      $('fileInput').value = '';
      return;
    }
    selectedFile = file;
    $('postError').textContent = '';
    renderFilePreview();
  }

  async function submitPost(event) {
    event.preventDefault();
    const body = $('postText').value.trim();
    if (!body && !selectedFile) return;
    const button = $('postButton');
    button.disabled = true;
    button.textContent = 'Posting…';
    $('postError').textContent = '';
    let uploadedPath = null;
    try {
      let fileUrl = null, fileName = null, fileType = null;
      if (selectedFile) {
        const safeName = selectedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const uuid = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        uploadedPath = `${currentUser.id}/${uuid}-${safeName}`;
        const { error: uploadError } = await supabaseClient.storage.from('post-files').upload(uploadedPath, selectedFile, {
          upsert: false, contentType: selectedFile.type || 'application/octet-stream'
        });
        if (uploadError) throw uploadError;
        fileUrl = supabaseClient.storage.from('post-files').getPublicUrl(uploadedPath).data.publicUrl;
        fileName = selectedFile.name;
        fileType = fileCategory(selectedFile);
      }
      const { error } = await supabaseClient.from('posts').insert({
        user_id: currentUser.id, body, file_url: fileUrl, file_name: fileName, file_type: fileType,
        author_name: userName(currentUser), author_avatar: userAvatar(currentUser) || null
      });
      if (error) throw error;
      $('postText').value = '';
      clearFile();
        await loadPosts();
    } catch (error) {
      if (uploadedPath) await supabaseClient.storage.from('post-files').remove([uploadedPath]).catch(() => {});
      $('postError').textContent = error?.message || 'The post could not be shared.';
    } finally {
      button.disabled = false;
      button.textContent = 'Post';
    }
  }

  function attachComposerHandlers(draftText = '') {
    const form = $('postForm');
    if (!form) return;
    $('postText').value = draftText;
    $('chooseFile').addEventListener('click', () => $('fileInput').click());
    $('fileInput').addEventListener('change', event => chooseFile(event.target.files?.[0]));
    $('postText').addEventListener('input', checkDuplicateLink);
    renderFilePreview();
    form.addEventListener('submit', submitPost);
    checkDuplicateLink();
  }

  function checkDuplicateLink() {
    const notice = $('duplicateNotice');
    const textarea = $('postText');
    if (!notice || !textarea) return;
    const urls = extractUrls(textarea.value);
    if (!urls.length) { notice.textContent = ''; notice.hidden = true; return; }
    const normalized = new Set(urls.map(normalizeLink));
    const duplicate = latestPosts.find(post => extractUrls(post.body).some(url => normalized.has(normalizeLink(url))));
    if (!duplicate) { notice.textContent = ''; notice.hidden = true; return; }
    const author = duplicate.user_id === currentUser?.id ? userName(currentUser) : (duplicate.author_name || 'Your person');
    notice.innerHTML = `Already shared by <strong>${escapeHtml(author)}</strong> · ${escapeHtml(timeLabel(duplicate.created_at))}`;
    notice.hidden = false;
  }

  function openDialog(id) {
    const dialog = $(id);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
  document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => $(button.dataset.close).close()));
  function positionFeedFilterMenu() {
    const button = $('feedFilterButton');
    const menu = $('feedFilterMenu');
    if (!button || !menu || menu.hidden) return;
    const rect = button.getBoundingClientRect();
    const menuWidth = menu.offsetWidth || 132;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${Math.min(window.innerHeight - menu.offsetHeight - 8, rect.bottom + 8)}px`;
  }
  $('feedFilterButton').addEventListener('click', () => {
    const menu = $('feedFilterMenu');
    menu.hidden = !menu.hidden;
    $('feedFilterButton').setAttribute('aria-expanded', String(!menu.hidden));
    if (!menu.hidden) requestAnimationFrame(positionFeedFilterMenu);
  });
  window.addEventListener('resize', positionFeedFilterMenu);
  window.addEventListener('scroll', positionFeedFilterMenu, true);
  $('feedFilterMenu').querySelectorAll('[data-filter]').forEach(item => item.addEventListener('click', () => {
    feedFilter = item.dataset.filter;
    localStorage.setItem('littlespace-filter', feedFilter);
    $('feedFilterMenu').hidden = true;
    $('feedFilterButton').setAttribute('aria-expanded', 'false');
    loadPosts(false);
  }));
  document.addEventListener('click', event => {
    if (!event.target.closest('.filter-menu-wrap')) {
      $('feedFilterMenu').hidden = true;
      $('feedFilterButton').setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      $('feedFilterMenu').hidden = true;
      $('feedFilterButton').setAttribute('aria-expanded', 'false');
    }
  });
  $('profileButton').addEventListener('click', () => $('settingsButton').click());
  $('settingsButton').addEventListener('click', () => {
    setPresenceView('settings');
    updateProfileUI(); applyTheme(themePreference()); applyViewPreferences(); $('settingsError').textContent = ''; openDialog('settingsDialog');
  });
  $('settingsDialog').addEventListener('close', () => setPresenceView('timeline'));
  $('settingsDialog').addEventListener('click', event => { if (event.target === $('settingsDialog')) $('settingsDialog').close(); });
  ['appearanceMode', 'feedDensity', 'linkPreviewsToggle', 'reduceMotionToggle', 'cardCorners', 'feedColumns', 'accentColor', 'compactPreviews'].forEach(id => {
    $(id).addEventListener('change', saveViewPreferences);
  });
  $('chooseAvatar').addEventListener('click', () => $('avatarFile').click());
  $('avatarFile').addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > 5 * 1024 * 1024) {
      $('settingsError').textContent = 'Choose an image smaller than 5 MB.';
      $('avatarFile').value = '';
      return;
    }
    selectedAvatarFile = file;
    if (avatarPreviewObjectUrl) URL.revokeObjectURL(avatarPreviewObjectUrl);
    avatarPreviewObjectUrl = URL.createObjectURL(file);
    renderAvatarPreview(userName(currentUser), avatarPreviewObjectUrl);
    $('avatarFileName').textContent = file.name;
    $('settingsError').textContent = '';
  });
  $('settingsForm').addEventListener('submit', async event => {
    event.preventDefault();
    const name = $('displayName').value.trim();
    if (!name) { $('settingsError').textContent = 'Enter a name.'; return; }
    const button = $('saveProfile'); button.disabled = true; button.textContent = 'Saving…'; $('settingsError').textContent = '';
    try {
      let avatar = userAvatar(currentUser);
      if (selectedAvatarFile) {
        const extension = (selectedAvatarFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
        const uuid = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const path = `${currentUser.id}/avatars/${uuid}.${extension}`;
        const { error: uploadError } = await supabaseClient.storage.from('post-files').upload(path, selectedAvatarFile, { upsert: false, contentType: selectedAvatarFile.type || 'image/jpeg' });
        if (uploadError) throw uploadError;
        avatar = supabaseClient.storage.from('post-files').getPublicUrl(path).data.publicUrl;
      }
      const { data, error } = await supabaseClient.auth.updateUser({ data: { display_name: name, avatar_url: avatar || null } });
      if (error) throw error;
      currentUser = data.user;
      selectedAvatarFile = null;
      const profileResult = await supabaseClient.from('profiles').upsert({ id: currentUser.id, display_name: name, avatar_url: avatar || null, last_seen_at: new Date().toISOString() }, { onConflict: 'id' });
      if (profileResult.error) throw profileResult.error;
      const { error: postProfileError } = await supabaseClient.from('posts').update({ author_name: name, author_avatar: avatar || null }).eq('user_id', currentUser.id);
      $('settingsDialog').close();
      if (postProfileError) $('settingsError').textContent = `Profile saved. Older posts could not be updated: ${postProfileError.message}`;
      await loadProfiles(); await loadPosts(false);
    } catch (error) {
      $('settingsError').textContent = error?.message || 'Profile could not be saved.';
    } finally { button.disabled = false; button.textContent = 'Save'; }
  });
  $('logoutBtn').addEventListener('click', async () => {
    const { error } = await supabaseClient.auth.signOut();
    if (error) $('settingsError').textContent = error.message;
    else { $('settingsDialog').close(); showLogin(); }
  });

  $('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!configured) { $('loginError').textContent = 'Add your Supabase URL and publishable key to config.js.'; return; }
    const button = event.submitter; button.disabled = true; button.textContent = 'Signing in…';
    const { error } = await supabaseClient.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
    button.disabled = false; button.textContent = 'Continue';
    if (error) $('loginError').textContent = error.message;
  });

  async function ensureCurrentProfile() {
    const profile = { id: currentUser.id, display_name: userName(currentUser), avatar_url: userAvatar(currentUser) || null, last_seen_at: new Date().toISOString() };
    const { error } = await supabaseClient.from('profiles').upsert(profile, { onConflict: 'id' });
    if (error) console.warn('Could not sync profile:', error.message);
    await loadProfiles();
  }

  function setPresenceView(view) {
    currentPresenceView = view;
    if (presenceChannel) presenceChannel.track({ user_id: currentUser?.id, view, active_at: new Date().toISOString() }).catch(() => {});
  }

  function updatePresenceUI() {
    const other = presenceUserRecords.find(record => record.user_id !== currentUser?.id);
    const label = other ? (other.view && other.view !== 'timeline' ? `online · ${other.view}` : 'online · here now') : (latestProfiles.some(profile => profile.id !== currentUser?.id) ? 'offline' : 'just you');
    $('presenceText').textContent = label;
    $('presenceStatus').classList.toggle('is-online', Boolean(other));
    $('presenceStatus').title = other ? 'Your person is online in LittleSpace' : 'Your person is not online right now';
  }

  function startPresence() {
    if (presenceChannel) supabaseClient.removeChannel(presenceChannel);
    presenceChannel = supabaseClient.channel('little-space-presence', { config: { presence: { key: currentUser.id } } });
    presenceChannel.on('presence', { event: 'sync' }, () => {
      const state = presenceChannel.presenceState();
      presenceUserRecords = Object.values(state).flat().filter(Boolean);
      updatePresenceUI();
    }).subscribe(async status => {
      if (status === 'SUBSCRIBED') {
        await presenceChannel.track({ user_id: currentUser.id, view: currentPresenceView, active_at: new Date().toISOString() });
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && presenceChannel) setPresenceView(currentPresenceView);
    });
  }

  function enterApp(user) {
    const changedUser = currentUser?.id !== user?.id;
    currentUser = user;
    showApp();
    updateProfileUI();
    if (changedUser) {
      previousPostIds = null;
      ensureCurrentProfile().then(() => { startPresence(); loadPosts(false); });
    }
  }

  async function start() {
    if (!configured || !window.supabase) {
      showLogin(!configured ? 'Supabase is not configured. Check config.js.' : 'The sign-in service could not load. Check your connection.');
      return;
    }
    supabaseClient = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    const { data: { session }, error } = await supabaseClient.auth.getSession();
    if (error) showLogin(error.message);
    else if (session?.user) enterApp(session.user);
    else showLogin();
    supabaseClient.auth.onAuthStateChange((_event, nextSession) => {
      if (nextSession?.user) enterApp(nextSession.user);
      else {
        if (presenceChannel) supabaseClient.removeChannel(presenceChannel);
        presenceChannel = null; presenceUserRecords = []; previousPostIds = null;
        showLogin();
      }
    });
    supabaseClient.channel('little-space-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, () => loadPosts())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'post_bookmarks' }, () => loadPosts(false))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, async () => { await loadProfiles(); updatePresenceUI(); })
      .subscribe();
  }
  start();
})();
