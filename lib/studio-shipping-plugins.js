'use strict';

const network = require('./studio-network');

const RATE_LIMIT = 20;
const SHIPMENT_PAGE_SIZE = 10;
const TRACKING_EVENT_LIMIT = 15;
const CARRIERS = Object.freeze({
  'chit-chats': { id: 'chit-chats', name: 'Chit Chats', version: '1', supports_writes: true },
  'stallion-express': { id: 'stallion-express', name: 'Stallion Express', version: '5', supports_writes: true }
});
const CHIT_STATUSES = [
  'canceled', 'pending', 'ready', 'in_transit', 'received', 'released', 'inducted',
  'resolved', 'delivered', 'exception', 'voided'
];
const CHIT_PACKAGE_TYPES = [
  'card', 'letter', 'envelope', 'thick_envelope', 'parcel', 'flat_rate_envelope',
  'flat_rate_legal_envelope', 'flat_rate_padded_envelope', 'flat_rate_gift_card_envelope',
  'flat_rate_window_envelope', 'flat_rate_cardboard_envelope', 'small_flat_rate_envelope',
  'small_flat_rate_box', 'medium_flat_rate_box_1', 'medium_flat_rate_box_2', 'large_flat_rate_box'
];

function byEndpoint(endpoint) {
  let url;
  try { url = network.publicUrl(endpoint); } catch { return null; }
  if (url.search) return null;
  let carrier;
  if (['chitchats.com', 'staging.chitchats.com'].includes(url.hostname) &&
      /^\/api\/v1\/clients\/\d{6}\/?$/.test(url.pathname)) carrier = CARRIERS['chit-chats'];
  if (['ship.stallion.ca', 'sandbox.stallion.ca'].includes(url.hostname) &&
      /^\/api\/v5\/?$/.test(url.pathname)) carrier = CARRIERS['stallion-express'];
  return carrier ? { ...carrier, endpoint: url.origin + url.pathname.replace(/\/?$/, '/') } : null;
}

function connection(config) {
  const carrier = byEndpoint(config?.endpoint);
  if (!carrier) throw network.problem('INVALID_CONNECTION', 'Choose a supported shipping API endpoint.');
  const token = config.access_token;
  if (typeof token !== 'string' || !/^[\x21-\x7e]{1,16000}$/.test(token)) {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'Reconnect the shipping account with a valid API token.', 409);
  }
  return { carrier, token };
}

const schema = (properties, required = []) => ({
  type: 'object', properties, required, additionalProperties: false
});
const pageSchema = { type: 'integer', minimum: 1, maximum: 10000 };
const chitShipmentId = {
  type: 'string', pattern: '^[A-Za-z0-9]{10}$',
  description: 'The ten-character Chit Chats shipment ID.'
};
const stallionShipmentId = {
  type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER,
  description: 'The Stallion v5 shipment ID.'
};
const idempotencyPattern = /^[A-Za-z0-9._:-]{8,200}$/;

function actionTool(name, title, description, input_schema, run, options = {}) {
  return {
    definition: {
      name, title, description, input_schema,
      read_only: options.read_only === true,
      destructive: options.destructive === true,
      idempotent: options.idempotent === true
    },
    run
  };
}
function readTool(name, title, description, input_schema, run) {
  return actionTool(name, title, description, input_schema, run, { read_only: true, idempotent: true });
}
function writeTool(name, title, description, input_schema, run, options = {}) {
  return actionTool(name, title, description, input_schema, run, {
    read_only: false,
    destructive: options.destructive === true,
    idempotent: options.idempotent === true
  });
}

function invalidResponse() {
  return network.problem('INVALID_RESPONSE', 'The shipping carrier returned an unexpected response.', 502);
}

function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidResponse();
  return Object.fromEntries(keys.flatMap(key => {
    const field = value[key];
    if (typeof field === 'string') return [[key, field.slice(0, 1200)]];
    if ((typeof field === 'number' && Number.isFinite(field)) || field === null || typeof field === 'boolean') return [[key, field]];
    return [];
  }));
}

function chitShipment(value) {
  const data = fields(value, [
    'id', 'status', 'order_id', 'carrier', 'carrier_tracking_code', 'postage_type',
    'ship_date', 'created_at', 'to_country_code', 'purchase_amount', 'value_currency',
    'postage_fee', 'tracking_url'
  ]);
  if (typeof data.id !== 'string' || !/^[A-Za-z0-9]{10}$/.test(data.id) || typeof data.status !== 'string') throw invalidResponse();
  return data;
}

function stallionShipment(value, requireStatus = true) {
  const data = fields(value, [
    'id', 'status', 'order_id', 'store_order_id', 'ship_code', 'tracking_code',
    'service', 'created_at', 'updated_at', 'rate', 'tax', 'total_paid', 'currency'
  ]);
  if (!Number.isSafeInteger(data.id) || data.id < 1 || (requireStatus && typeof data.status !== 'string')) throw invalidResponse();
  return data;
}

function rows(value, classify, limit) {
  if (!Array.isArray(value)) throw invalidResponse();
  return value.slice(0, limit).map(classify);
}

function safeDownloadUrl(value) {
  if (typeof value !== 'string' || value.length > 4000) return null;
  try {
    const url = network.publicUrl(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

async function request(config, path, options = {}, deps = {}) {
  const { carrier, token } = config;
  const url = new URL(path, carrier.endpoint);
  if (!url.href.startsWith(carrier.endpoint)) throw invalidResponse();
  const headers = {
    Authorization: carrier.id === 'chit-chats' ? token : 'Bearer ' + token
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
  if (options.idempotency === true) {
    const key = deps.idempotency_key;
    if (typeof key !== 'string' || !idempotencyPattern.test(key)) {
      throw network.problem('IDEMPOTENCY_REQUIRED', 'Studio could not establish a safe retry key for this shipping action.', 409);
    }
    headers['Idempotency-Key'] = key;
  }
  const response = await (deps.request || network.request)(url.href, {
    method: options.method || 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    accept: 'application/json',
    maxBytes: 1048576,
    timeoutMs: 30000,
    signal: deps.signal
  }, deps);
  if ([401, 403].includes(response.status)) {
    throw network.problem('CONNECTION_AUTH_REQUIRED', 'The shipping token was rejected or lacks the required API scope. Update its scopes in the carrier dashboard, then reconnect in Plugins.', 409);
  }
  if (response.status === 402) {
    throw network.problem('SHIPPING_CREDITS_REQUIRED', 'The shipping account needs available credits before this label can be purchased.', 409);
  }
  if (response.status === 404) {
    throw network.problem('SHIPPING_RECORD_NOT_FOUND', 'The shipping account or shipment was not found.', 404);
  }
  if (response.status === 409) {
    throw network.problem('SHIPPING_CONFLICT', 'The carrier reports that this shipment or purchase conflicts with its current state. Read the shipment before retrying.', 409);
  }
  if (response.status === 422) {
    throw network.problem('SHIPPING_VALIDATION_FAILED', 'The carrier rejected the shipment details or selected service. Review the address, package and customs fields.', 422);
  }
  if (response.status === 429) {
    throw network.problem('SHIPPING_RATE_LIMITED', 'The shipping carrier is limiting requests. Try again shortly.', 429);
  }
  const accepted = options.acceptStatuses || [200];
  if (!accepted.includes(response.status)) {
    throw network.problem('SHIPPING_UNAVAILABLE', 'The shipping carrier could not complete this request.', 502);
  }
  let data;
  try { data = response.text ? JSON.parse(response.text) : {}; } catch { throw invalidResponse(); }
  if (data?.error) {
    throw network.problem('SHIPPING_PROVIDER_ERROR', 'The carrier rejected this shipping request. Check the shipment details and account settings.', 409);
  }
  return { data, headers: response.headers || {}, status: response.status };
}

async function get(config, path, deps) {
  return (await request(config, path, { method: 'GET' }, deps)).data;
}

function withQuery(path, args) {
  const query = new URLSearchParams(Object.entries(args).filter(([, value]) => value !== undefined));
  return query.size ? path + '?' + query : path;
}

function chitRate(value) {
  return fields(value, [
    'postage_type', 'postage_carrier_type', 'postage_description',
    'delivery_time_description', 'tracking_type_description', 'postage_fee',
    'payment_amount', 'purchase_amount', 'insurance_fee', 'federal_tax', 'provincial_tax'
  ]);
}

function stallionRate(value) {
  const data = fields(value, [
    'service', 'service_name', 'subtotal', 'tax', 'total', 'currency', 'estimated_delivery_date'
  ]);
  if (value.carrier && typeof value.carrier === 'object') data.carrier = fields(value.carrier, ['name', 'service_code']);
  return data;
}

function chitLineItem(value) {
  return {
    type: 'object',
    properties: {
      quantity: { type: 'integer', minimum: 1, maximum: 10000 },
      description: { type: 'string', minLength: 1, maxLength: 200 },
      value_amount: { type: 'string', pattern: '^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,2})?$' },
      currency_code: { type: 'string', enum: ['usd', 'cad'] },
      hs_tariff_code: { type: 'string', minLength: 1, maxLength: 32 },
      sku_code: { type: 'string', minLength: 1, maxLength: 120 },
      manufacturer_internal_id: { type: 'string', minLength: 1, maxLength: 120 },
      manufacturer_global_id: { type: 'string', minLength: 1, maxLength: 120 },
      origin_country: { type: 'string', pattern: '^[A-Z]{2}$' },
      weight: { type: 'number', exclusiveMinimum: 0, maximum: 100000 },
      weight_unit: { type: 'string', enum: ['g', 'kg', 'oz', 'lb'] },
      manufacturer_contact: { type: 'string', maxLength: 200 },
      manufacturer_street: { type: 'string', maxLength: 200 },
      manufacturer_street_2: { type: 'string', maxLength: 200 },
      manufacturer_city: { type: 'string', maxLength: 120 },
      manufacturer_postal_code: { type: 'string', maxLength: 32 },
      manufacturer_province_code: { type: 'string', maxLength: 8 },
      manufacturer_country_code: { type: 'string', pattern: '^[A-Z]{2}$' }
    },
    required: ['quantity', 'description', 'value_amount', 'currency_code', 'origin_country', 'weight', 'weight_unit'],
    additionalProperties: false
  };
}

const chitCreateSchema = schema({
  name: { type: 'string', minLength: 1, maxLength: 120 },
  address_1: { type: 'string', minLength: 1, maxLength: 200 },
  address_2: { type: 'string', maxLength: 200 },
  city: { type: 'string', minLength: 1, maxLength: 120 },
  province_code: { type: 'string', maxLength: 8 },
  postal_code: { type: 'string', maxLength: 32 },
  country_code: { type: 'string', pattern: '^[A-Z]{2}$' },
  phone: { type: 'string', maxLength: 40 },
  email: { type: 'string', maxLength: 254 },
  package_contents: { type: 'string', enum: ['merchandise', 'documents', 'gift', 'returned_goods', 'sample', 'other'] },
  description: { type: 'string', maxLength: 200 },
  value: { type: 'string', pattern: '^(?:0|[1-9][0-9]*)(?:\\.[0-9]{1,2})?$' },
  value_currency: { type: 'string', enum: ['usd', 'cad'] },
  order_id: { type: 'string', maxLength: 120 },
  order_store: { type: 'string', enum: ['adobe_commerce', 'amazon', 'bigcommerce', 'ebay', 'etsy', 'shipstation', 'shopify', 'squarespace', 'woocommerce', 'other'] },
  package_type: { type: 'string', enum: CHIT_PACKAGE_TYPES },
  weight_unit: { type: 'string', enum: ['g', 'kg', 'oz', 'lb'] },
  weight: { type: 'number', exclusiveMinimum: 0, maximum: 100000 },
  size_unit: { type: 'string', enum: ['cm', 'm', 'in'] },
  size_x: { type: 'number', exclusiveMinimum: 0, maximum: 10000 },
  size_y: { type: 'number', exclusiveMinimum: 0, maximum: 10000 },
  size_z: { type: 'number', exclusiveMinimum: 0, maximum: 10000 },
  insurance_requested: { type: 'boolean' },
  signature_requested: { type: 'boolean' },
  hazmat_code: { type: 'string', enum: ['CLASS_8_WET_BATTERY', 'CLASS_9_MARKED_LITHIUM_BATTERY', 'CLASS_9_UNMARKED_LITHIUM_BATTERY', 'GROUND_ONLY', 'LIMITED_QUANTITY'] },
  vat_reference: { type: 'string', maxLength: 120 },
  duties_paid_requested: { type: 'boolean' },
  ship_date: { type: 'string', pattern: '^(today|[0-9]{4}-[0-9]{2}-[0-9]{2})$' },
  line_items: { type: 'array', items: chitLineItem(), minItems: 1, maxItems: 50 }
}, [
  'name', 'address_1', 'city', 'country_code', 'value', 'value_currency',
  'package_type', 'weight_unit', 'weight', 'size_unit', 'size_x', 'size_y', 'size_z', 'line_items'
]);

const chitRefreshSchema = schema({
  shipment_id: chitShipmentId,
  weight_unit: { type: 'string', enum: ['g', 'kg', 'oz', 'lb'] },
  weight: { type: 'number', exclusiveMinimum: 0, maximum: 100000 },
  size_unit: { type: 'string', enum: ['cm', 'm', 'in'] },
  size_x: { type: 'number', exclusiveMinimum: 0, maximum: 10000 },
  size_y: { type: 'number', exclusiveMinimum: 0, maximum: 10000 },
  size_z: { type: 'number', exclusiveMinimum: 0, maximum: 10000 },
  package_type: { type: 'string', enum: CHIT_PACKAGE_TYPES },
  insurance_requested: { type: 'boolean' },
  media_mail_requested: { type: 'boolean' },
  signature_requested: { type: 'boolean' },
  ship_date: { type: 'string', pattern: '^(today|[0-9]{4}-[0-9]{2}-[0-9]{2})$' }
}, ['shipment_id']);

const chitBuySchema = schema({
  shipment_id: chitShipmentId,
  postage_type: { type: 'string', pattern: '^[a-z0-9_]{2,100}$' },
  expected_payment_amount: { type: 'number', exclusiveMinimum: 0, maximum: 100000 }
}, ['shipment_id', 'postage_type', 'expected_payment_amount']);

const stallionAddressSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 120 },
    address1: { type: 'string', minLength: 1, maxLength: 200 },
    address2: { type: 'string', maxLength: 200 },
    city: { type: 'string', minLength: 1, maxLength: 120 },
    province_code: { type: 'string', maxLength: 16 },
    postal_code: { type: 'string', minLength: 1, maxLength: 32 },
    country_code: { type: 'string', pattern: '^[A-Z]{2}$' },
    phone: { type: 'string', maxLength: 40 },
    email: { type: 'string', maxLength: 254 }
  },
  required: ['name', 'address1', 'city', 'postal_code', 'country_code'],
  additionalProperties: false
};
const stallionPackageSchema = {
  type: 'object',
  properties: {
    weight: { type: 'number', exclusiveMinimum: 0, maximum: 100000 },
    weight_unit: { type: 'string', enum: ['lbs', 'kg', 'oz', 'g'] },
    package_contents: { type: 'string', minLength: 1, maxLength: 200 }
  },
  required: ['weight', 'weight_unit', 'package_contents'],
  additionalProperties: false
};
const stallionCreateSchema = schema({
  to_address: stallionAddressSchema,
  packages: { type: 'array', items: stallionPackageSchema, minItems: 1, maxItems: 10 },
  type: { type: 'string', enum: ['parcel', 'courier'] }
}, ['to_address', 'packages']);
const stallionBuySchema = schema({
  shipment_id: stallionShipmentId,
  service_code: { type: 'string', pattern: '^[A-Za-z0-9._-]{2,120}$' },
  expected_total: { type: 'number', minimum: 0, maximum: 100000 },
  expected_currency: { type: 'string', enum: ['CAD', 'USD'] }
}, ['shipment_id', 'service_code', 'expected_total', 'expected_currency']);

function paymentAmount(rate) {
  const value = rate?.payment_amount ?? rate?.purchase_amount;
  const amount = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function shipmentLocationId(value, pattern) {
  if (typeof value !== 'string') return null;
  const match = value.match(pattern);
  return match ? match[1] : null;
}

const tools = {
  'chit-chats': [
    readTool('list_shipments', 'List shipments', 'List recent Chit Chats shipment statuses, optionally filtered by status.', schema({
      page: pageSchema, status: { type: 'string', enum: CHIT_STATUSES }
    }), async (config, { page = 1, status }, deps) => {
      const data = await get(config, withQuery('shipments', { page, limit: SHIPMENT_PAGE_SIZE, status }), deps);
      return { page, shipments: rows(data, chitShipment, SHIPMENT_PAGE_SIZE) };
    }),
    readTool('get_shipment', 'Get shipment tracking', 'Read an existing Chit Chats shipment status and tracking history.', schema({
      shipment_id: chitShipmentId
    }, ['shipment_id']), async (config, { shipment_id }, deps) => {
      const data = await get(config, 'shipments/' + shipment_id, deps);
      const shipment = chitShipment(data?.shipment);
      const events = data.shipment.tracking_events;
      return {
        shipment,
        tracking_events: events == null ? [] : rows(events,
          row => fields(row, ['type', 'title', 'created_at', 'status']), TRACKING_EVENT_LIMIT)
      };
    }),
    readTool('get_shipment_rates', 'Compare shipment rates', 'Read the postage options and quoted payment amounts returned for an existing Chit Chats shipment.', schema({
      shipment_id: chitShipmentId
    }, ['shipment_id']), async (config, { shipment_id }, deps) => {
      const data = await get(config, 'shipments/' + shipment_id, deps);
      const shipment = chitShipment(data?.shipment);
      return {
        shipment_id: shipment.id,
        value_currency: shipment.value_currency || null,
        rates: data.shipment.rates == null ? [] : rows(data.shipment.rates, chitRate, RATE_LIMIT)
      };
    }),
    writeTool('create_shipment', 'Create an unpaid shipment', 'Create a Chit Chats shipment with postage_type set to unknown. This creates the shipment only; it does not purchase postage or create a paid label. Line items are required for US and international customs declarations. Retrieve rates, then use Buy Chit Chats Postage after reviewing the exact quoted payment amount.', chitCreateSchema, async (config, args, deps) => {
      const currencies = new Set(args.line_items.map(item => item.currency_code));
      if (currencies.size !== 1 || !currencies.has(args.value_currency)) {
        throw network.problem('INVALID_SHIPMENT_VALUE', 'The declared shipment value and every line-item currency must match.', 400);
      }
      const body = {
        ...args,
        package_contents: args.package_contents || 'merchandise',
        postage_type: 'unknown',
        ship_date: args.ship_date || 'today',
        description: args.description || args.line_items.map(item => item.description).join('; ')
      };
      const result = await request(config, 'shipments', {
        method: 'POST', body, acceptStatuses: [200, 201]
      }, deps);
      let raw = result.data?.shipment || result.data?.data?.shipment || result.data?.data || result.data;
      if (!raw?.id) {
        const location = result.headers.location || result.headers.Location;
        const id = shipmentLocationId(location, /\/shipments\/([A-Za-z0-9]{10})(?:\/|$)/);
        if (id) raw = (await get(config, 'shipments/' + id, deps))?.shipment;
      }
      const shipment = chitShipment(raw);
      return { shipment, postage_purchased: false };
    }, { idempotent: false }),
    writeTool('refresh_shipment_rates', 'Refresh shipment details and rates', 'Update package dimensions, weight or delivery options and refresh the rates for an existing unpaid Chit Chats shipment. This does not purchase postage.', chitRefreshSchema, async (config, args, deps) => {
      const { shipment_id, ...updates } = args;
      const result = await request(config, 'shipments/' + shipment_id + '/refresh', {
        method: 'PATCH', body: updates
      }, deps);
      const raw = result.data?.shipment || result.data;
      const shipment = chitShipment(raw);
      return {
        shipment,
        rates: raw.rates == null ? [] : rows(raw.rates, chitRate, RATE_LIMIT),
        postage_purchased: false
      };
    }, { idempotent: true }),
    writeTool('buy_postage', 'Buy Chit Chats postage and generate a label', 'PURCHASES POSTAGE FROM THE CHIT CHATS ACCOUNT. Before dispatch, Studio re-reads the shipment and confirms the selected postage type is still available at the exact expected payment amount. Supply the payment_amount shown by Get shipment rates. This action requires owner approval and cannot be automatically retried.', chitBuySchema, async (config, args, deps) => {
      const current = await get(config, 'shipments/' + args.shipment_id, deps);
      const raw = current?.shipment;
      const shipment = chitShipment(raw);
      if (!['unpaid', 'pending', 'postage_purchase_failed'].includes(shipment.status)) {
        throw network.problem('SHIPMENT_NOT_PURCHASABLE', 'This Chit Chats shipment is not in an unpaid or retryable purchase state. Read its current status before taking further action.', 409);
      }
      const rates = rows(raw.rates, chitRate, RATE_LIMIT);
      const rate = rates.find(item => item.postage_type === args.postage_type);
      if (!rate) throw network.problem('SHIPPING_RATE_CHANGED', 'That postage type is no longer available for this shipment. Retrieve rates again and review the new options.', 409);
      const amount = paymentAmount(rate);
      if (amount === null || Math.abs(amount - args.expected_payment_amount) > 0.01) {
        throw network.problem('SHIPPING_RATE_CHANGED', 'The current Chit Chats payment amount differs from the amount approved. Retrieve rates again and approve the updated amount.', 409);
      }
      const result = await request(config, 'shipments/' + args.shipment_id + '/buy', {
        method: 'PATCH', body: { postage_type: args.postage_type }
      }, deps);
      let updated = result.data?.shipment || result.data;
      if (!updated?.id) updated = (await get(config, 'shipments/' + args.shipment_id, deps))?.shipment;
      const finalShipment = chitShipment(updated);
      if (finalShipment.status === 'postage_purchase_failed') {
        throw network.problem('SHIPPING_PURCHASE_FAILED', 'Chit Chats could not complete the postage purchase. Read the shipment before attempting another purchase.', 409);
      }
      return {
        shipment: finalShipment,
        quoted_payment_amount: amount,
        purchase_requested: finalShipment.status === 'postage_requested',
        label_pdf_url: safeDownloadUrl(updated.postage_label_pdf_url),
        label_png_url: safeDownloadUrl(updated.postage_label_png_url),
        tracking_url: safeDownloadUrl(updated.tracking_url)
      };
    }, { destructive: true, idempotent: false })
  ],
  'stallion-express': [
    readTool('list_shipments', 'List shipments', 'List recent Stallion Express shipment statuses and tracking codes. Requires shipments:read.', schema({
      page: pageSchema
    }), async (config, { page = 1 }, deps) => {
      const data = await get(config, withQuery('shipments', { page, per_page: SHIPMENT_PAGE_SIZE }), deps);
      return { page, shipments: rows(data?.data, stallionShipment, SHIPMENT_PAGE_SIZE) };
    }),
    readTool('get_shipment', 'Get shipment status', 'Read the status and tracking code of an existing Stallion Express shipment. Requires shipments:read.', schema({
      shipment_id: stallionShipmentId
    }, ['shipment_id']), async (config, { shipment_id }, deps) => {
      const data = await get(config, 'shipments/' + shipment_id, deps);
      return { shipment: stallionShipment(data?.data) };
    }),
    readTool('get_shipment_rates', 'Compare shipment rates', 'Read the live rates for an existing Stallion Express shipment. Use carrier.service_code from a returned rate when buying a label. Requires rates:read.', schema({
      shipment_id: stallionShipmentId
    }, ['shipment_id']), async (config, { shipment_id }, deps) => {
      const data = await get(config, 'rates/' + shipment_id, deps);
      const result = { shipment_id, rates: rows(data?.data, stallionRate, RATE_LIMIT) };
      if (data.meta?.excluded_services) {
        result.excluded_services = rows(data.meta.excluded_services,
          row => fields(row, ['service', 'carrier', 'service_name', 'reason']), RATE_LIMIT);
      }
      return result;
    }),
    writeTool('create_shipment', 'Create an unpaid Stallion shipment', 'Create a Stallion Express v5 shipment using the supplied recipient and package details. Shipment creation does not purchase postage. Retrieve rates, then use Buy Stallion Label after reviewing the exact service, total and currency. Requires shipments:write; courier shipments may be eligible for pickup.', stallionCreateSchema, async (config, args, deps) => {
      const result = await request(config, 'shipments', {
        method: 'POST', body: args, idempotency: true, acceptStatuses: [200, 201]
      }, deps);
      const raw = result.data?.data?.shipments?.[0] || result.data?.data?.shipment || result.data?.data || result.data;
      const shipment = stallionShipment(raw, false);
      return { shipment, postage_purchased: false };
    }, { idempotent: true }),
    writeTool('buy_label', 'Buy Stallion Express label', 'PURCHASES A SHIPPING LABEL USING STALLION EXPRESS CREDITS. Studio re-reads the shipment and current rates, confirms the selected carrier service and exact approved total/currency, then submits the purchase with an Idempotency-Key to prevent duplicate charges. This action requires owner approval and the labels:create scope.', stallionBuySchema, async (config, args, deps) => {
      const shipmentData = await get(config, 'shipments/' + args.shipment_id, deps);
      const shipment = stallionShipment(shipmentData?.data);
      if (shipment.total_paid !== undefined && shipment.total_paid !== null || shipment.tracking_code) {
        throw network.problem('SHIPMENT_ALREADY_LABELLED', 'This Stallion shipment already has a purchased label or tracking code. Read the existing shipment instead of purchasing again.', 409);
      }
      const rateData = await get(config, 'rates/' + args.shipment_id, deps);
      const rates = rows(rateData?.data, stallionRate, RATE_LIMIT);
      const rate = rates.find(item => item.carrier?.service_code === args.service_code || item.service === args.service_code);
      if (!rate) throw network.problem('SHIPPING_RATE_CHANGED', 'That Stallion service is no longer available. Retrieve rates again and review the current options.', 409);
      const total = Number(rate.total);
      const currency = typeof rate.currency === 'string' ? rate.currency.toUpperCase() : '';
      if (!Number.isFinite(total) || Math.abs(total - args.expected_total) > 0.01 || currency !== args.expected_currency) {
        throw network.problem('SHIPPING_RATE_CHANGED', 'The current Stallion total or currency differs from the amount approved. Retrieve rates again and approve the updated quote.', 409);
      }
      const result = await request(config, 'labels/' + args.shipment_id, {
        method: 'POST',
        body: { service: args.service_code },
        idempotency: true,
        acceptStatuses: [200, 201]
      }, deps);
      const payload = result.data?.data?.label || result.data?.data || result.data?.label || result.data;
      let labelUrl = safeDownloadUrl(payload?.label_url);
      let trackingCode = payload?.tracking_code || payload?.tracking_number || null;
      if (!labelUrl || !trackingCode) {
        const refreshed = await get(config, 'shipments/' + args.shipment_id, deps);
        const refreshedShipment = refreshed?.data || {};
        labelUrl = labelUrl || safeDownloadUrl(refreshedShipment.label_url);
        trackingCode = trackingCode || refreshedShipment.tracking_code || null;
      }
      return {
        shipment_id: args.shipment_id,
        service_code: args.service_code,
        label_url: labelUrl,
        tracking_code: trackingCode,
        total: Number.isFinite(Number(payload?.total)) ? Number(payload.total) : total,
        currency: typeof payload?.currency === 'string' ? payload.currency.toUpperCase() : currency,
        status: typeof payload?.status === 'string' ? payload.status : null
      };
    }, { destructive: true, idempotent: true })
  ]
};

async function listTools(config) {
  const { carrier } = connection(config);
  return {
    tools: tools[carrier.id].map(tool => structuredClone(tool.definition)),
    server: { name: carrier.name, version: carrier.version }
  };
}

async function test(config, deps = {}) {
  const bound = connection(config);
  if (bound.carrier.id === 'chit-chats') {
    const count = await get(bound, 'shipments/count', deps);
    if (!Number.isSafeInteger(count?.count) || count.count < 0) throw invalidResponse();
  } else {
    const result = await get(bound, 'shipments?per_page=1', deps);
    rows(result?.data, stallionShipment, 1);
  }
  return listTools(config);
}

function redact(data, token) {
  if (typeof data === 'string') return data.split(token).join('[redacted]');
  if (Array.isArray(data)) return data.map(value => redact(value, token));
  if (data && typeof data === 'object') return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, redact(value, token)])
  );
  return data;
}

async function callTool(config, name, args, deps = {}) {
  const bound = connection(config);
  const tool = tools[bound.carrier.id].find(item => item.definition.name === name);
  if (!tool) throw network.problem('TOOL_NOT_ALLOWED', 'Choose a supported shipping tool from this connection.', 403);
  require('./studio-agent').validateArgs(args, tool.definition.input_schema);
  const data = redact(await tool.run(bound, args, deps), bound.token);
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    structuredContent: data,
    isError: false
  };
}

module.exports = { byEndpoint, listTools, test, callTool };
