'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {execute} = require('../scripts/studio-sandbox.cjs');

test('sandbox rejects unknown runtimes and oversized code before Docker', () => {
  assert.throws(()=>execute('--privileged','x'));
  assert.throws(()=>execute('node','x'.repeat(65537)));
});
test('local Docker worker isolates code and reports failures', {skip:process.env.STUDIO_DOCKER_TEST !== '1'}, () => {
  process.env.STUDIO_CANARY = 'host';
  const result = execute('python',`
import os, socket
assert os.getuid() == 65534 and 'STUDIO_CANARY' not in os.environ
assert not os.path.exists('/var/run/docker.sock')
assert socket.if_nameindex() == [(1,'lo')]
assert os.statvfs('/').f_flag & os.ST_RDONLY
print(6*7)
`);
  assert.equal(result.exitCode,0,result.stderr);
  assert.equal(result.stdout.trim(),'42');
  assert.equal(execute('node','console.log(21*2)').stdout.trim(),'42');
  assert.equal(execute('shell','exit 7').exitCode,7);
  assert.throws(()=>execute('python','print("x"*1000000)'),/limits/);
});
