// Posts: the AI writes one about a page of ours, the owner reads and changes it, copies it and posts it by
// hand. This page posts nothing. Loaded before admin-marketing.js, which keeps the last posts with the list.
window.MoleculePosts = {mount(ctx) {
  'use strict';
  const {$, elem, clean, uid, endpoint} = ctx, a = id => $('mk-post-' + id), KEEP = 20;
  // Where the owner posts it. X and Reddit take the text along in their address.
  const OPEN = {X: text => 'https://x.com/intent/post?text=' + encodeURIComponent(text), Instagram: () => 'https://www.instagram.com/', TikTok: () => 'https://www.tiktok.com/tiktokstudio/upload', Reddit: (text, title) => 'https://www.reddit.com/submit?type=TEXT&title=' + encodeURIComponent(title || '') + '&text=' + encodeURIComponent(text)};
  const FIELDS = ['title', 'text', 'outline'];
  let server = {platforms: {}, subjects: []}, current = '', busy = false;
  const posts = () => ctx.data().posts || [], open = () => posts().find(row => row.id === current);
  const say = (text, error = false) => { a('status').textContent = text || ''; a('status').classList.toggle('is-error', error); };
  // The assistant answers the start word only while it is on and Instagram is connected.
  const answering = () => ctx.data().outreach?.autopilot === true && ctx.instagram().connected === true;
  // The texts for X that the daily run posts by itself: 'waiting', 'asked', 'posted' or 'unsure'. They are only read here, because it posts
  // what was checked, and the owner posting one too would put it on X twice.
  const itself = post => ctx.daily()?.posting?.texts?.[post.id] || '';
  const label = post => post.platform === 'Instagram' || post.platform === 'TikTok' ? 'Caption' : 'Text';
  function rule() {
    const row = server.platforms[a('platform').value];
    a('rule').textContent = !row ? '' : row.off && !answering() ? row.off : row.notice;
  }
  function count(post) {
    const limits = server.platforms[post.platform] || {}, over = [['text', limits.limit], ['title', limits.title]].filter(([name, limit]) => limit && post[name].length > limit);
    a('count').textContent = post.text.length + (limits.limit ? ' of ' + limits.limit : '') + ' characters.' + (over.length ? ' Shorten the ' + (over[0][0] === 'title' ? 'title' : label(post).toLowerCase()) + ' before you post it.' : '');
    a('count').classList.toggle('mk-out-warning', over.length > 0);
  }
  function editor() {
    const post = open(); a('editor').hidden = !post; if (!post) return;
    a('heading').textContent = 'Your ' + post.platform + ' post'; a('about').textContent = 'About ' + post.name;
    a('text-label').textContent = label(post); a('open').textContent = 'Open ' + post.platform;
    for (const name of FIELDS) {
      const field = a(name), used = name === 'text' || Boolean(post[name]) || name === 'title' && post.platform === 'Reddit' || name === 'outline' && post.platform === 'TikTok';
      a(name + '-box').hidden = !used; if (name !== 'text') a('copy-' + name).hidden = !used;
      // Never write over what the owner is typing right now.
      if (field.value !== post[name] && (document.activeElement !== field || field.dataset.post !== post.id)) field.value = post[name];
      field.dataset.post = post.id;
    }
    const alone = itself(post); a('itself').hidden = !alone; a('actions').hidden = Boolean(alone); for (const name of FIELDS) a(name).readOnly = Boolean(alone);
    a('itself').textContent = alone === 'posted' ? 'This one is on X already.' : alone === 'asked' ? 'This one is on its way to X.' : alone === 'unsure' ? 'This one was sent to X, but nobody confirmed that it is there. Look at your X account. It is not sent again.' : alone ? 'This one goes out on X by itself. You do not need to do anything.' : '';
    count(post);
  }
  // By hand means the owner copies it and posts it. Those are the only ones that wait for somebody.
  function title() { const wait = posts().filter(post => !itself(post)).length; $('mk-posts-title').textContent = 'Post texts (' + posts().length + ')' + (wait ? ', ' + wait + ' to post by your own hand' : ''); }
  function list() {
    const rows = posts(), at = document.activeElement?.dataset?.openPost || ''; a('saved').hidden = !rows.length; a('none').hidden = rows.length > 0; a('saved-title').textContent = 'Texts (' + rows.length + ')';
    a('saved-help').textContent = 'Instagram pictures go out by themselves and are not in this list. Reddit opens with the post filled in, so you only press Post. TikTok needs a video, so those texts are for when you record one.';
    a('rows').replaceChildren(...rows.map(post => {
      const row = elem('div', undefined, 'mk-ai-row mk-out-row'), text = elem('p'), when = new Date(post.at), again = elem('button', post.id === current ? 'Open now' : 'Open', 'mk-button mk-outline');
      text.append(elem('strong', post.platform + ', ' + post.name), elem('br'), elem('span', (Number.isNaN(when.getTime()) ? '' : when.toLocaleDateString() + '. ') + ({waiting: 'Goes out by itself. ', asked: 'On its way to X. ', posted: 'Posted. ', unsure: 'Not confirmed on X. '}[itself(post)] || '') + clean((post.title || post.text).replace(/\s+/g, ' '), 90), 'mk-muted'));
      again.type = 'button'; again.disabled = post.id === current; again.dataset.openPost = post.id; again.setAttribute('aria-label', 'Open the ' + post.platform + ' post about ' + post.name);
      again.addEventListener('click', () => { current = post.id; say(''); render(); a('text').focus(); a('editor').scrollIntoView?.({block: 'start'}); });
      row.append(text, again); return row;
    }));
    if (at) [...a('rows').querySelectorAll('button')].find(item => item.dataset.openPost === at)?.focus();
  }
  function render() {
    const ready = ctx.engine().available === true;
    a('write').disabled = busy || !ready || !server.subjects.length; a('write').textContent = busy ? 'Writing…' : 'Write the post';
    a('off').hidden = ready; if (!ready) a('off').textContent = ctx.engine().reason || 'Connect Venice AI in Studio first.';
    a('write-box').hidden = ctx.automatic();
    rule(); editor(); list(); title();
  }
  a('platform').addEventListener('change', rule);
  a('form').addEventListener('submit', async event => {
    event.preventDefault(); if (busy || a('write').disabled || ctx.automatic()) return;
    const epoch = ctx.epoch(), platform = a('platform').value; busy = true; render(); say('Writing a post for ' + platform + '. This can take a minute…');
    try {
      const result = await endpoint({action: 'post_write', platform, subject: a('subject').value, note: clean(a('note').value, 400)}); if (ctx.epoch() !== epoch) return;
      const now = new Date().toISOString(), post = {id: uid(), at: now, updated: now, platform: result.platform, subject: clean(result.subject, 80), name: clean(result.name, 80), title: clean(result.title, 300), text: clean(result.text, 2000), outline: clean(result.outline, 1000)};
      ctx.data().posts = [post, ...posts()].slice(0, KEEP); current = post.id; ctx.save(); say('The post is ready. Read it before you use it.');
    } catch (error) { if (ctx.epoch() === epoch) say(error.message, true); }
    finally { busy = false; if (ctx.epoch() === epoch) render(); }
  });
  for (const name of FIELDS) {
    // Looked up by its id each time: a save from another device can put a new copy of the post in the list.
    a(name).addEventListener('input', () => {
      const post = open(), value = a(name).value; if (!post || itself(post) || a(name).dataset.post !== post.id) return;
      // An empty post cannot be kept, so its last text stays saved until there is a new one.
      if (name !== 'text' || value.trim()) { post[name] = value; post.updated = new Date().toISOString(); }
      count({...post, [name]: value});
    });
    // The list below is not drawn again here: that would swallow the press on one of its buttons that ended the typing.
    a(name).addEventListener('change', () => { if (open() && a(name).dataset.post === current) ctx.save(); });
  }
  const copy = (name, done) => a(name === 'text' ? 'copy' : 'copy-' + name).addEventListener('click', () => {
    const field = a(name); navigator.clipboard.writeText(field.value).then(() => say(done()), () => { field.focus(); field.select(); say('Select and copy the text by hand.', true); });
  });
  copy('text', () => 'Copied. Paste it on ' + (open()?.platform || 'the platform') + ' and post it yourself.'); copy('title', () => 'Title copied.'); copy('outline', () => 'Lines for the video copied.');
  a('open').addEventListener('click', () => { const post = open(); if (!post) return; const tab = window.open(OPEN[post.platform](post.text, post.title), '_blank'); if (tab) tab.opener = null; });
  return {
    render, title,
    status(value) {
      server = value?.posts || server; const kept = [a('platform').value, a('subject').value];
      a('platform').replaceChildren(...Object.keys(server.platforms).map(name => new Option(name, name))); a('subject').replaceChildren(...server.subjects.map(row => new Option(row.name, row.id)));
      if (server.platforms[kept[0]]) a('platform').value = kept[0]; if (server.subjects.some(row => row.id === kept[1])) a('subject').value = kept[1];
    },
    // Signed out: the texts leave the page.
    reset() { current = ''; busy = false; a('note').value = ''; for (const name of FIELDS) { a(name).value = ''; delete a(name).dataset.post; } a('rows').replaceChildren(); a('editor').hidden = a('saved').hidden = true; say(''); }
  };
}};
