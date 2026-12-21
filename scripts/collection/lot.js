(() => {
  'use strict';
  // One matcher for typed labels and the server-rendered QR destination.
  // Preserve punctuation, leading zeros and interior spaces. Only fold ASCII.
  function lotKey(raw) {
    if (typeof raw !== 'string' || raw.length > 180 || /[\p{Cc}\p{Cf}]/u.test(raw)) return '';
    const key = raw.trim().replace(/[a-z]/g, c=>c.toUpperCase());
    return key.length < 2 || /^(?:N\/?A|UNKNOWN|PENDING|NONE|NOT PROVIDED)$/.test(key) ? '' : key;
  }
  function match({products, certificates}, params) {
    const product = params.get('product') || '';
    const size = params.get('size') || '';
    const lot = lotKey(params.get('lot'));
    const selected = products.find(p=>p.id === product);
    if (!lot || ['product','size','lot'].some(key=>params.getAll(key).length > 1) ||
        (product && !selected) || (size && !selected?.options.includes(size))) {
      return {state:'invalid', rows:[]};
    }
    const rows = certificates.filter(row=>lotKey(row.lot) === lot &&
      (!product || row.product_id === product) && (!size || row.size === size));
    if (new Set(rows.map(r=>r.sku_key)).size > 1) return {state:'ambiguous',rows:[]};
    return {state:rows.length ? 'matched' : 'missing', rows};
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = {lotKey, match};
    return;
  }
  const index = document.getElementById('pure-lot-index');
  if (!index) return;
  const data = JSON.parse(index.textContent);
  const params = new URLSearchParams(location.search);
  const fr = document.documentElement.lang.startsWith('fr');
  const t = (en, french) => fr ? french : en;
  const create = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };
  const name = id=>data.products.find(p=>p.id === id)?.name;
  const messages = {
    invalid:t('Check the product, size and full lot number.','Vérifiez le produit, le format et le numéro de lot complet.'),
    missing:t('No verified Pure certificate found for this lot.','Aucun certificat Pure vérifié pour ce lot.'),
    ambiguous:t('Several labels share this lot number. Choose the product and size.','Plusieurs étiquettes portent ce numéro de lot. Choisissez le produit et le format.'),
    matched:t('Verified Pure inventory lot','Lot de stock Pure vérifié')
  };
  function show(parent, values) {
    parent.replaceChildren();
    if (!values.get('lot')?.trim()) return;
    const {state,rows} = match(data, values);
    parent.append(create('strong',messages[state]));
    for (const row of rows) {
      const label = [name(row.product_id),row.size,'Lot '+row.lot].join(' · ');
      const link = create('a',t('Open certificate','Ouvrir le certificat')+' ↗');
      link.href = row.document_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      parent.append(create('span',label),create('span',[row.lab_name,row.report_id,row.report_date].join(' · ')),link);
    }
    if (state === 'missing') {
      const help = create('a',t('Request a report','Demander un rapport'));
      help.href = '/customer-care';
      parent.append(help);
    }
  }
  function mount(host, fixed, serverForm) {
    const form = serverForm || create('form');
    const output = create('div');
    output.className = 'lot-response';
    output.setAttribute('role','status');
    output.setAttribute('aria-atomic','true');
    const product = data.products.find(p=>p.id === host.dataset.product);
    if (fixed && !product?.options.includes(host.dataset.size)) return;
    if (!serverForm) {
      host.classList.add('lot-check');
      form.action = '/coas';
      form.method = 'get';
      const field = (key,label,value) => {
        const control = create(value !== undefined || key === 'lot' ? 'input' : 'select');
        control.name = key;
        if (value !== undefined) {
          control.type = 'hidden';
          control.value = value;
          form.append(control);
        } else {
          const wrap = create('label',label);
          wrap.append(control);
          form.append(wrap);
        }
        return control;
      };
      const id = field('product',t('Product','Produit'),fixed ? product.id : undefined);
      field('size',t('Size or pack','Format'),fixed ? host.dataset.size : undefined);
      if (!fixed) {
        id.add(new Option(t('All products','Tous les produits'),''));
        for (const item of data.products) id.add(new Option(item.name,item.id));
      }
      const lot = field('lot',t('Printed lot number','Numéro de lot imprimé'));
      lot.maxLength = 180;
      lot.required = true;
      lot.autocomplete = 'off';
      lot.spellcheck = false;
      form.append(create('button',t('View details','Voir les détails')));
      host.replaceChildren(create('h3',t('Match your lot','Vérifiez votre lot')),form,create('p',
        t('Only verified Pure inventory certificates can match. Supplier reports describe separate samples.',
          'Seuls les certificats de stock Pure vérifiés peuvent correspondre. Les rapports des fournisseurs concernent des échantillons distincts.')));
    }
    form.after(output);
    const {product:id,size,lot} = form.elements;
    const options = preferred => {
      if (fixed) return;
      const sizes = data.products.find(p=>p.id === id.value)?.options || [];
      size.replaceChildren(new Option(t('All sizes','Tous les formats'),''));
      for (const value of sizes) size.add(new Option(value,value));
      size.value = sizes.includes(preferred) ? preferred : '';
      size.disabled = !sizes.length;
    };
    const refresh = () => {
      const previous = host.querySelector('[data-lot-response]');
      if (previous) previous.hidden = true;
      show(output,new URLSearchParams(new FormData(form)));
    };
    if (!fixed) id.addEventListener('change',()=>{options();refresh()});
    size.addEventListener('change',refresh);
    lot.addEventListener('input',refresh);
    if (serverForm) return;
    if (!fixed) {
      const filter = document.querySelector('#report-product');
      form.addEventListener('submit', event=>{
        if (id.value) return;
        const {rows} = match(data,new URLSearchParams(new FormData(form)));
        if (rows.length) {
          id.value = rows[0].product_id;
          options(rows[0].size);
        } else {
          event.preventDefault();
          id.focus();
          output.append(create('span',t('Choose a product to view details.','Choisissez un produit pour voir les détails.')));
        }
      });
      const sync = () => {
        id.value = filter?.value || '';
        options(document.querySelector('#report-size')?.value);
        refresh();
      };
      filter?.addEventListener('change',sync);
      document.querySelector('#report-size')?.addEventListener('change',sync);
      id.value = params.get('product') || filter?.value || '';
      options(params.get('size'));
    }
    if (params.has('lot') && (!fixed || ((!params.has('product') || params.get('product') === id.value) &&
        (!params.has('size') || params.get('size') === size.value)))) {
      if (match(data,params).state === 'invalid') output.append(create('strong',messages.invalid));
      else { lot.value = params.get('lot'); refresh(); }
    }
  }
  const server = document.querySelector('[data-coa-lot-lookup]');
  const filters = document.querySelector('.report-filters');
  if (server) mount(server,false,server.querySelector('form'));
  else if (filters) {
    const host = create('section');
    const help = document.querySelector('.pl-lot-help');
    help?.querySelector('form')?.remove();
    (help || filters).before(host);
    mount(host,false);
  } else {
    // Wait for the native dialog to open so React can finish hydration.
    const mounted = new WeakMap();
    const scan = () => {
      for (const host of document.querySelectorAll('dialog[open] [data-pure-lot]')) {
        const key = JSON.stringify([host.dataset.product,host.dataset.size]);
        if (mounted.get(host) === key) continue;
        mounted.set(host,key);
        host.replaceChildren();
        mount(host,true);
      }
    };
    new MutationObserver(scan).observe(document.body,{
      subtree:true, attributes:true,attributeFilter:['open','data-product','data-size']
    });
    scan();
  }
})();
