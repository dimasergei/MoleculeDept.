(() => {
  'use strict';
  const endpoint = '/api/customer-config';
  const summaries = new Map();
  const loading = new Set();
  const panel = document.querySelector('[data-product-reviews]');
  const pageSize = 10;
  let currentPage = 0;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  async function get(params) {
    const response = await fetch(endpoint + '?' + new URLSearchParams(params), {credentials: 'omit'});
    if (!response.ok) throw Error('Reviews temporarily unavailable.');
    return response.json();
  }

  function validSummary(value) {
    return value && Number.isSafeInteger(value.count) && value.count >= 0 &&
      (value.count ? Number.isFinite(value.rating) && value.rating >= 1 && value.rating <= 5 : value.rating === null);
  }

  function drawSummary(node, value) {
    if (!validSummary(value)) {
      node.textContent = 'Reviews unavailable';
      return;
    }
    if (!value.count) {
      node.textContent = 'No reviews yet';
      return;
    }
    const stars = element('span', '★★★★★', 'pure-rating-stars');
    stars.setAttribute('aria-hidden', 'true');
    const fill = element('span', '★★★★★');
    fill.style.width = (value.rating * 20) + '%';
    stars.append(fill);
    const label = value.rating.toFixed(1) + '/5 · ' + value.count + (value.count === 1 ? ' review' : ' reviews');
    node.replaceChildren(stars, element('span', label));
  }

  function updateLinks() {
    for (const link of document.querySelectorAll('[data-product-rating]')) {
      if (summaries.has(link.dataset.productRating)) drawSummary(link, summaries.get(link.dataset.productRating));
    }
  }

  async function hydrateCards() {
    const ids = new Set();
    for (const link of document.querySelectorAll('[data-product-rating]')) {
      const id = link.dataset.productRating;
      if (summaries.has(id)) drawSummary(link, summaries.get(id));
      else if (!loading.has(id) && panel?.dataset.productReviews !== id) ids.add(id);
    }
    const pending = [...ids];
    for (let i = 0; i < pending.length; i += 60) {
      const batch = pending.slice(i, i + 60);
      batch.forEach(id => loading.add(id));
      try {
        const data = await get({reviews: 'products', ids: batch.join(',')});
        for (const id of batch) summaries.set(id, validSummary(data[id]) ? data[id] : null);
      } catch {
        for (const id of batch) summaries.set(id, null);
      } finally {
        batch.forEach(id => loading.delete(id));
        updateLinks();
      }
    }
  }

  const filters = {sort:'newest', stars:'0'};
  const formPath = '/shop#write-review';

  function reviewControls() {
    const bar = element('div', undefined, 'pure-review-controls');
    for (const [key, label, choices] of [
      ['sort','Sort by',[['newest','Newest first'],['oldest','Oldest first'],['highest','Highest rating'],['lowest','Lowest rating']]],
      ['stars','Rating',[['0','All ratings'], ...[5,4,3,2,1].map(n => [String(n), n + (n === 1 ? ' star' : ' stars')])]]
    ]) {
      const wrap = element('label', label);
      const field = element('select');
      for (const [value, text] of choices) field.add(new Option(text, value));
      field.value = filters[key];
      field.addEventListener('change', () => {
        filters[key] = field.value;
        loadPage(0, true);
      });
      wrap.append(field);
      bar.append(wrap);
    }
    return bar;
  }

  async function encodePhoto(file) {
    if (!file) return null;
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      throw Error('Choose a JPG, PNG or WebP photo up to 5 MB.');
    }
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = element('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      for (const quality of [.8,.58,.4]) {
        const jpeg = canvas.toDataURL('image/jpeg', quality);
        if (jpeg.length < 180000) return jpeg;
      }
    } finally { URL.revokeObjectURL(url); }
    throw Error('Choose a smaller photo.');
  }

  // Private codes use POST. Signed fragments only run on the dedicated
  // tracking-free landing page and are removed before the form opens.
  function openReview() {
    const main = document.querySelector('main');
    const signedPage = main?.hasAttribute('data-signed-review-link');
    if (!signedPage && (location.pathname !== '/shop' || location.hash !== '#write-review')) return;
    let signed = signedPage ? /^#review=([A-Za-z0-9_-]{1,300}\.[A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1] || '' : '';
    if (signedPage && location.hash) history.replaceState(null,'',location.pathname+location.search);
    if (!main || document.getElementById('write-review')) return;
    const box = element('section');
    box.id = 'write-review';
    box.setAttribute('aria-labelledby','review-form-title');
    box.innerHTML = `<h2 id="review-form-title" tabindex="-1">Review a product</h2>
      <p>Use the private code in your PURE Labs email, sent seven days after delivery. No account needed.</p>
      <form autocomplete="off" method="post">
        <label>Review code<input name="code" required autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="48"></label>
        <button type="submit">Find my items</button>
        <button type="button" data-stop>Stop review reminders for this order</button>
      </form>
      <p role="status" tabindex="-1"></p>`;
    main.prepend(box);
    box.querySelector('h2').focus();
    const gate = box.querySelector('form');
    const status = box.querySelector('[role=status]');
    const input = gate.elements.code;
    let code;
    if (signedPage) {
      box.querySelector('p').textContent = 'This optional, unpaid invitation is for one delivered item. Positive and critical feedback are equally welcome.';
      input.required = false;
      input.disabled = true;
      input.closest('label').hidden = true;
      gate.querySelector('[data-stop]').remove();
      gate.querySelector('[type=submit]').textContent = 'Open review form';
      if (!signed) {
        gate.remove();
        status.textContent = 'Open the complete private product review link again.';
        return;
      }
    }
    async function send(form, payload) {
      if (form.getAttribute('aria-busy') === 'true') return;
      form.setAttribute('aria-busy','true');
      form.querySelectorAll('button').forEach(b => b.disabled = true);
      status.textContent = 'Checking…';
      try {
        const response = await fetch(endpoint + '?reviews=guest', {
          method:'POST', credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer',
          headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload,...(signedPage?{review_link:signed}:{code})})
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'Check the code and try again.');
        status.textContent = '';
        return data;
      } catch (error) {
        status.textContent = error.message || 'Please try again in a moment.';
      } finally {
        form.removeAttribute('aria-busy');
        form.querySelectorAll('button').forEach(b => b.disabled = false);
      }
    }
    function finish(message) {
      code = '';
      signed = '';
      input.value = '';
      box.querySelector('form')?.remove();
      status.textContent = message;
      status.focus();
    }
    const stopButton = gate.querySelector('[data-stop]');
    if (stopButton) stopButton.onclick = async () => {
      if (!gate.reportValidity()) return;
      code = input.value.trim();
      if ((await send(gate,{action:'stop'}))?.stopped) finish('Review reminders for this order are off.');
    };
    gate.onsubmit = async event => {
      event.preventDefault();
      code = input.value.trim();
      const data = await send(gate,{action:'items'});
      if (!data) return;
      if (!data.items?.length) return finish('No further items are available for review on this order.');
      input.value = '';
      const form = element('form');
      form.autocomplete = 'off';
      form.method = 'post';
      form.innerHTML = `<label>Verified item<select required name="product"></select></label>
        <fieldset><legend>Rating</legend><div class="review-stars"></div></fieldset>
        <label>Public nickname<input name="nickname" required maxlength="40" autocomplete="off"></label>
        <label>Headline<input name="headline" required maxlength="100"></label>
        <label>Review<textarea name="feedback" rows="5" maxlength="1500" required></textarea></label>
        <label>Optional photo, up to 5 MB<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
        <p>Honest feedback about packaging and documentation is welcome. Omit names, addresses, order numbers and labels showing personal details. Only share a photo you own.</p>
        <label class="review-consent"><input type="checkbox" required> I agree to public display of my nickname, rating, text and any photo after moderation.</label>
        <button type="submit">Submit review</button>`;
      for (const item of data.items) form.elements.product.add(new Option(item.name,item.id));
      for (let i = 1; i <= 5; i++) {
        const label = element('label');
        const radio = element('input');
        radio.type = 'radio';
        radio.name = 'rating';
        radio.value = String(i);
        radio.required = true;
        radio.setAttribute('aria-label', i + (i === 1 ? ' star' : ' stars'));
        label.append(radio,element('span','★'));
        form.querySelector('.review-stars').append(label);
      }
      gate.replaceWith(form);
      form.elements.product.focus();
      const submit = form.querySelector('button');
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        const fields = form.elements;
        try {
          const photo = await encodePhoto(fields.photo.files?.[0]);
          const result = await send(form,{action:'submit',product_id:fields.product.value,
            rating:Number(fields.rating.value),nickname:fields.nickname.value,headline:fields.headline.value,
            feedback:fields.feedback.value,photo,consent:form.querySelector('[type=checkbox]').checked});
          if (result?.status === 'pending') finish('Thank you. Your feedback is awaiting moderation.');
        } catch {
          status.textContent = 'Choose a readable JPG, PNG or WebP photo up to 5 MB or remove it and try again.';
        } finally { submit.disabled = false; }
      };
    };
  }
  openReview();
  window.addEventListener('hashchange', openReview);

  function schema(value) {
    document.getElementById('pure-product-rating-schema')?.remove();
    const url = document.querySelector('link[rel="canonical"]')?.href;
    if (!url || !value.count) return;
    const script = element('script');
    script.type = 'application/ld+json';
    script.id = 'pure-product-rating-schema';
    let target;
    for (const item of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(item.textContent);
        const nodes = data['@graph'] || [data];
        target = nodes.find(n => (n['@type'] === 'ProductGroup' && n['@id'] === url+'#product-group') ||
          (n['@type'] === 'Product' && n['@id'] === url+'#product'));
        if (target) break;
      } catch { /* unrelated structured data */ }
    }
    const review = value.reviews.filter(r => r.nickname && r.headline).map(r => ({
      '@type':'Review', name:r.headline, author:{'@type':'Person',name:r.nickname},
      datePublished:r.date, reviewBody:r.feedback, reviewRating:{'@type':'Rating',ratingValue:r.rating,bestRating:5,worstRating:1}
    }));
    script.textContent = JSON.stringify({'@context': 'https://schema.org', '@type': target?.['@type'] || 'Product',
      '@id': target?.['@id'] || url + '#product', ...(target?.name ? {name:target.name} : {}), ...(review.length ? {review} : {}),
      aggregateRating: {'@type': 'AggregateRating', ratingValue: value.rating, reviewCount: value.count, worstRating: 1, bestRating: 5}});
    document.head.append(script);
  }

  function ratingDistribution(data) {
    const chart = element('dl', undefined, 'pure-rating-distribution');
    chart.setAttribute('aria-label', 'Rating distribution');
    for (let rating = 5; rating >= 1; rating--) {
      const count = data.distribution[rating - 1];
      const row = element('div'), bar = element('meter'), number = element('dd', String(count));
      bar.min = 0;
      bar.max = data.count;
      bar.value = count;
      bar.setAttribute('aria-hidden', 'true');
      number.prepend(bar);
      row.append(element('dt', rating + (rating === 1 ? ' star' : ' stars')), number);
      chart.append(row);
    }
    return chart;
  }

  function actions() {
    const link = element('a', 'Review from my account', 'pure-write-review');
    link.href = '/account/purchases?product_review=' + encodeURIComponent(panel.dataset.productReviews);
    const guest = element('a', 'Write a review', 'pure-guest-review');
    guest.href = formPath;
    const group = element('div', undefined, 'pure-review-controls');
    group.append(guest, link);
    return group;
  }

  function pageButton(label, page) {
    const button = element('button', label);
    button.type = 'button';
    button.addEventListener('click', () => loadPage(page, true));
    return button;
  }

  async function loadPage(page, moveFocus = false) {
    panel.setAttribute('aria-busy', 'true');
    panel.querySelectorAll('button, select').forEach(button => { button.disabled = true; });
    const id = panel.dataset.productReviews;
    try {
      const data = await get({reviews: 'product', id, ...filters, offset: String(page * pageSize)});
      if (!validSummary(data) || !Array.isArray(data.reviews) || data.distribution?.length !== 5) throw Error();
      const matches = data.matches ?? data.count;
      if (!Number.isSafeInteger(matches) || matches < 0 || matches > data.count ||
        data.reviews.some(r => !r || !Number.isInteger(r.rating) || r.rating<1 || r.rating>5 ||
          typeof r.feedback !== 'string' || !r.feedback.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(r.date))) throw Error();
      if (page && page * pageSize >= matches) return loadPage(0, moveFocus);
      currentPage = page;
      summaries.set(id, data);
      const head = element('div', undefined, 'pure-reviews-heading');
      const title = element('h3', data.count ? 'Verified purchase reviews' : 'No reviews yet — be the first');
      head.append(title, actions());
      panel.replaceChildren(head);
      if (data.count) {
        const summary = element('p', undefined, 'pure-review-summary');
        drawSummary(summary, data);
        panel.append(summary, ratingDistribution(data), reviewControls());
        if (!matches) panel.append(element('p', 'No reviews match that rating. Choose another rating or show all.'));
        for (const review of data.reviews) {
          const article = element('article', undefined, 'pure-review-entry');
          const date = element('time', new Intl.DateTimeFormat(document.documentElement.lang || 'en', {dateStyle:'medium', timeZone:'UTC'}).format(new Date(review.date + 'T00:00:00Z')));
          date.dateTime = review.date;
          const meta = element('p', 'Verified purchase · ');
          if (review.nickname) meta.prepend(review.nickname+' · ');
          meta.append(date);
          if (review.headline) article.append(element('h4',review.headline));
          article.append(element('strong', review.rating + ' out of 5'), meta, element('p', review.feedback));
          if (/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(review.photo || '')) {
            const photo = element('img');
            photo.alt = 'Customer photo for ' + review.headline;
            photo.loading = 'lazy';
            photo.src = review.photo;
            article.append(photo);
          }
          panel.append(article);
        }
        if (page || (page + 1) * pageSize < matches) {
          const nav = element('nav', undefined, 'pure-review-pages');
          nav.setAttribute('aria-label', 'Product review pages');
          if (page) nav.append(pageButton('Previous reviews', page - 1));
          if ((page + 1) * pageSize < matches) nav.append(pageButton('Next reviews', page + 1));
          panel.append(nav);
        }
      } else {
        panel.append(element('p', 'Seven days after delivery, eligible buyers can leave an honest review of the item and its documentation. Reviews are optional and may be published.'));
      }
      schema(data);
      if (moveFocus) { title.tabIndex = -1; title.focus(); }
    } catch {
      summaries.set(id, null);
      document.getElementById('pure-product-rating-schema')?.remove();
      const notice = element('p', 'Product reviews are temporarily unavailable.');
      notice.setAttribute('role', 'status');
      panel.replaceChildren(notice, pageButton('Try again', currentPage), actions());
    } finally {
      panel.removeAttribute('aria-busy');
      updateLinks();
    }
  }

  if (panel) {
    panel.textContent = 'Loading product reviews…';
    loadPage(0);
  }
  hydrateCards();
  // Native size changes, sorting and pagination can replace entire card nodes.
  const cardUpdates = new MutationObserver(records => {
    const hasNewRatings = records.some(record => Array.from(record.addedNodes).some(node =>
      node.nodeType === 1 && (node.matches('[data-product-rating]') || node.querySelector('[data-product-rating]'))));
    if (hasNewRatings) hydrateCards();
  });
  cardUpdates.observe(document.querySelector('main') || document.body, {childList:true, subtree:true});
  document.addEventListener('pure:products-rendered', hydrateCards);
})();
