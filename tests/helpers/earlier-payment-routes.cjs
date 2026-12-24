'use strict';
// The store takes new payments through Stripe only (tests/stripe-only.test.cjs).
// The earlier routes still settle, refund and report what was paid through them,
// and share the pricing and order code. These tests open them to cover that code.
require('../../config/checkout.json').payments.accepted.push('rampex', 'polygon_usdc', 'base_usdc', 'ethereum_usdc', 'nmi', 'payerurl', 'peptidepay',
  'interac', 'bank_transfer', 'paypal', 'btcpay', 'nowpayments', 'custom');
