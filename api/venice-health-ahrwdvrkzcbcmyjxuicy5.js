'use strict';

const provider = require('../lib/studio-provider');

const EXPIRES_AT = Date.parse('2026-12-13T15:10:00.000Z');
const DEFAULT_MODEL = 'deepseek-v4-1-flash-uncensored';

function balanceState(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? (value === 0 ? 'zero' : 'positive')
    : 'unknown';
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET' || Date.now() >= EXPIRES_AT) {
    res.setHeader('Allow', 'GET');
    return res.status(404).json({ error: 'Not found.' });
  }

  try {
    const result = await provider.discoverProviders({ env: process.env });
    const status = result.providers.find(row => row.id === 'venice') || null;
    const models = result.models.filter(row => row.provider !== 'openai');
    const limits = status?.limits || null;

    return res.status(200).json({
      checked_at: new Date().toISOString(),
      configured: status?.configured === true,
      connected: status?.connected === true,
      error: status?.error ? {
        code: status.error.code || 'UNKNOWN',
        message: status.error.message || 'Provider check failed.',
        retryable: status.error.retryable === true
      } : null,
      limits: limits ? {
        access_permitted: limits.access_permitted === true,
        api_tier: typeof limits.api_tier === 'string' ? limits.api_tier : 'unknown',
        is_charged: typeof limits.is_charged === 'boolean' ? limits.is_charged : null,
        balances: {
          usd: balanceState(limits.balances?.usd),
          diem: balanceState(limits.balances?.diem),
          bundled_credits: balanceState(limits.balances?.bundled_credits)
        },
        next_reset_at: limits.next_reset_at || null
      } : null,
      text_model_count: models.length,
      default_model_present: models.some(row => row.id === DEFAULT_MODEL)
    });
  } catch (error) {
    return res.status(200).json({
      checked_at: new Date().toISOString(),
      configured: typeof process.env.VENICE_API_KEY === 'string' && Boolean(process.env.VENICE_API_KEY.trim()),
      connected: false,
      error: {
        code: error?.studioSafe ? error.code : 'DIAGNOSTIC_FAILED',
        message: error?.studioSafe ? error.message : 'The provider check failed before a sanitized result was available.',
        retryable: error?.retryable === true
      },
      limits: null,
      text_model_count: 0,
      default_model_present: false
    });
  }
};
