'use strict';
// The part of the Supabase client that the order code uses, over a disposable PostgreSQL (PGlite).
const operators = {eq: '=', lte: '<=', lt: '<', gte: '>=', gt: '>'};
const name = value => {
  if (!/^[a-z_0-9]+$/.test(value)) throw Error('Unexpected name ' + value);
  return '"' + value + '"';
};
const encode = value => value !== null && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value) ? JSON.stringify(value) : value;
const plain = value => value instanceof Date ? value.toISOString() : value;

function supabase(pg, users = new Map()) {
  const run = async (sql, args) => {
    try {
      const {rows} = await pg.query(sql, args);
      return {data: rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, plain(value)]))), error: null};
    } catch (error) {
      return {data: null, error: {code: error.code, message: error.message}};
    }
  };
  function from(table) {
    const args = [], where = [];
    let columns = '*', order = '', limit = '', set = '', one = null, added = null;
    const bind = value => '$' + args.push(encode(value));
    const filter = (column, op, value) => {
      if (op === 'is' && (value === null || value === 'null')) return name(column) + ' is null';
      if (!operators[op]) throw Error('Unsupported filter ' + op);
      return name(column) + operators[op] + bind(value);
    };
    const query = {
      select(list = '*') {columns = list === '*' ? '*' : list.split(',').map(value => name(value.trim())).join(','); return query;},
      update(values) {set = Object.entries(values).map(([key, value]) => name(key) + '=' + bind(value)).join(','); return query;},
      insert(row) {added = Object.entries(row).map(([key, value]) => [name(key), bind(value)]); return query;},
      in(column, values) {where.push(name(column) + '::text=any(' + bind(values) + '::text[])'); return query;},
      not(column, op, value) {where.push('not (' + filter(column, op, value) + ')'); return query;},
      or(text) {
        where.push('(' + text.split(',').map(part => {
          const [column, op, ...rest] = part.split('.');
          return filter(column, op, rest.join('.'));
        }).join(' or ') + ')');
        return query;
      },
      order(column, {ascending = true} = {}) {order += (order ? ',' : ' order by ') + name(column) + (ascending ? '' : ' desc'); return query;},
      range(from, to) {limit = ' limit ' + (Number(to) - Number(from) + 1) + ' offset ' + Number(from); return query;},
      limit(count) {limit = ' limit ' + Number(count); return query;},
      single() {one = 'single'; return query;},
      maybeSingle() {one = 'maybe'; return query;},
      async run() {
        const only = where.length ? ' where ' + where.join(' and ') : '';
        const result = await run(added ? `insert into public.${name(table)}(${added.map(([key]) => key).join(',')}) values(${added.map(([, value]) => value).join(',')}) returning ${columns}` : set ? `update public.${name(table)} set ${set}${only} returning ${columns}` : `select ${columns} from public.${name(table)}${only}${order}${limit}`, args);
        if (result.error || !one) return result;
        if (result.data.length > 1 || one === 'single' && !result.data.length) return {data: null, error: {code: 'PGRST116'}};
        return {data: result.data[0] ?? null, error: null};
      },
      then(resolve, reject) {return query.run().then(resolve, reject);}
    };
    for (const op of [...Object.keys(operators), 'is']) query[op] = (column, value) => {where.push(filter(column, op, value)); return query;};
    return query;
  }
  return {
    from,
    async rpc(routine, values) {
      const keys = Object.keys(values);
      const result = await run(`select public.${name(routine)}(${keys.map((key, index) => name(key) + '=>$' + (index + 1)).join(',')}) result`, keys.map(key => encode(values[key])));
      return result.error ? result : {data: result.data[0].result, error: null};
    },
    auth: {
      getUser: async token => ({data: {user: users.get(token) ?? null}, error: null}),
      admin: {getUserById: async id => ({data: {user: [...users.values()].find(user => user.id === id) ?? null}, error: null})}
    }
  };
}
module.exports = {supabase};
