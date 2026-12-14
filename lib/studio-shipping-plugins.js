'use strict';

const network = require('./studio-network');

const RATE_LIMIT = 20;
const SHIPMENT_PAGE_SIZE = 10;
const TRACKING_EVENT_LIMIT = 15;
const CARRIERS = Object.freeze({
  'chit-chats': { id: 'chit-chats', name: 'Chit Chats', version: '1' },
  'stallion-express': { id: 'stallion-express', name: 'Stallion Express', version: '5' }
});
const CHIT_STATUSES = [
  'canceled', 'pending', 'ready', 'in_transit', 'received', 'released', 'inducted',
  'resolved', 'delivered', 'exception', 'voided'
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

const schema = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const pageSchema = { type: 'integer', minimum: 1, maximum: 10000 };
const chitShipmentId = { type: 'string', pattern: '^[A-Za-z0-9]{10}$', description: 'The ten-character Chit Chats shipment ID.' };
const stallionShipmentId = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, description: 'The Stallion v5 shipment ID.' };

function readTool(name, title, description, input_schema, run) {
  return { definition: { name, title, description, input_schema, read_only: true, destructive: false, idempotent: true }, run };
}

function invalidResponse() {
  return network.problem('INVALID_RESPONSE', 'The shipping carrier returned an unexpected response.', 502);
}

function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidResponse();
  return Object.fromEntries(keys.flatMap(key => {
    const field = value[key];
    if (typeof field === 'string') return [[key, field.slice(0, 200)]];
    if ((typeof field === 'number' && Number.isFinite(field)) || field === null || typeof field === 'boolean') return [[key, field]];
    return [];
  }));
}

function chitShipment(value) {
  const data = fields(value, ['id', 'status', 'order_id', 'carrier', 'carrier_tracking_code',
    'postage_type', 'ship_date', 'created_at', 'to_country_code', 'purchase_amount']);
  if (typeof data.id !== 'string' || !/^[A-Za-z0-9]{10}$/.test(data.id) || typeof data.status !== 'string') throw invalidResponse();
  return data;
}

function stallionShipment(value) {
  const data = fields(value, ['id', 'status', 'order_id', 'store_order_id', 'ship_code', 'tracking_code',
    'service', 'created_at', 'updated_at', 'rate', 'tax', 'total_paid', 'currency']);
  if (!Number.isSafeInteger(data.id) || data.id < 1 || typeof data.status !== 'string') throw invalidResponse();
  return data;
}

function rows(value, classify, limit) {
  if (!Array.isArray(value)) throw invalidResponse();
  return value.slice(0, limit).map(classify);
}

async function get({ carrier, token }, path, deps) {
  const url = new URL(path, carrier.endpoint);
  if (!url.href.startsWith(carrier.endpoint)) throw invalidResponse();
  const response = await (deps.request || network.request)(url.href, {
    method: 'GET',
    headers: { Authorization: carrier.id === 'chit-chats' ? token : 'Bearer ' + token },
    accept: 'application/json',
    maxBytes: 1048576,
    timeoutMs: 30000,
    signal: deps.signal
  }, deps);
  if (response.status === 401) throw network.problem('CONNECTION_AUTH_REQUIRED', 'The shipping token was rejected. Replace it in Plugins.', 409);
  if (response.status === 403) throw network.problem('CONNECTION_AUTH_REQUIRED', 'The shipping token lacks access. Check the account and token scopes in Plugins.', 409);
  if (response.status === 404) throw network.problem('SHIPPING_RECORD_NOT_FOUND', 'The shipping account or shipment was not found.', 404);
  if (response.status === 429) throw network.problem('SHIPPING_RATE_LIMITED', 'The shipping carrier is limiting requests. Try again shortly.', 429);
  if (response.status !== 200) throw network.problem('SHIPPING_UNAVAILABLE', 'The shipping carrier could not complete this request.', 502);
  try { return JSON.parse(response.text); } catch { throw invalidResponse(); }
}

function withQuery(path, args) {
  const query = new URLSearchParams(Object.entries(args).filter(([, value]) => value !== undefined));
  return query.size ? path + '?' + query : path;
}

function chitRate(value) {
  return fields(value, ['postage_type', 'postage_carrier_type', 'postage_description',
    'delivery_time_description', 'tracking_type_description', 'postage_fee', 'payment_amount']);
}

function stallionRate(value) {
  const data = fields(value, ['service', 'service_name', 'subtotal', 'tax', 'total', 'currency', 'estimated_delivery_date']);
  if (value.carrier && typeof value.carrier === 'object') data.carrier = fields(value.carrier, ['name', 'service_code']);
  return data;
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
      return { shipment, tracking_events: events == null ? [] : rows(events,
        row => fields(row, ['type', 'title', 'created_at', 'status']), TRACKING_EVENT_LIMIT) };
    }),
    readTool('get_shipment_rates', 'Compare shipment rates', 'Read the rate options already returned for an existing Chit Chats shipment.', schema({
      shipment_id: chitShipmentId
    }, ['shipment_id']), async (config, { shipment_id }, deps) => {
      const data = await get(config, 'shipments/' + shipment_id, deps);
      const shipment = chitShipment(data?.shipment);
      return { shipment_id: shipment.id, rates: data.shipment.rates == null ? [] : rows(data.shipment.rates, chitRate, RATE_LIMIT) };
    })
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
    readTool('get_shipment_rates', 'Compare shipment rates', 'Quote rates for an existing Stallion Express shipment. Requires rates:read.', schema({
      shipment_id: stallionShipmentId
    }, ['shipment_id']), async (config, { shipment_id }, deps) => {
      const data = await get(config, 'rates/' + shipment_id, deps);
      const result = { shipment_id, rates: rows(data?.data, stallionRate, RATE_LIMIT) };
      if (data.meta?.excluded_services) {
        result.excluded_services = rows(data.meta.excluded_services,
          row => fields(row, ['service', 'carrier', 'service_name', 'reason']), RATE_LIMIT);
      }
      return result;
    })
  ]
};

async function listTools(config) {
  const { carrier } = connection(config);
  return { tools: tools[carrier.id].map(tool => structuredClone(tool.definition)),
    server: { name: carrier.name, version: carrier.version } };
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
  if (!tool) throw network.problem('TOOL_NOT_ALLOWED', 'Choose a read-only shipping tool from this connection.', 403);
  require('./studio-agent').validateArgs(args, tool.definition.input_schema);
  const data = redact(await tool.run(bound, args, deps), bound.token);
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false };
}

module.exports = { byEndpoint, listTools, test, callTool };
