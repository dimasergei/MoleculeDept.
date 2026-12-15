'use strict';

const fs = require('node:fs');
const path = require('node:path');

const directory = path.resolve(__dirname, '../../supabase/migrations');
const accounts = new Set(['pure_passwordless_admin_sessions', 'pure_admin_password_setup',
  'pure_admin_team_accounts', 'pure_admin_team_management']);

// Read from the same file list for fast PGlite tests and the standalone
// multi-connection PostgreSQL regression. New Studio migrations run in order.
function migrations() {
  const names = fs.readdirSync(directory).sort().filter(file => {
    if (!/^\d{14}_[a-z0-9_]+\.sql$/.test(file)) return false;
    const slug = file.slice(15, -4);
    return accounts.has(slug) || /^(?:pure_admin_studio$|(?:pure_)?studio_)/.test(slug);
  });
  for (const slug of accounts) {
    if (names.filter(file => file.slice(15, -4) === slug).length !== 1) throw new Error('Missing or duplicate account migration for ' + slug);
  }
  return names;
}
const bootstrap = 'create role anon; create role authenticated; create role service_role bypassrls; ' +
  'alter default privileges in schema public grant execute on functions to anon,authenticated;';
module.exports = { migrations, directory, bootstrap };
