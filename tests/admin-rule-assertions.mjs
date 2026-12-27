import assert from 'node:assert/strict';

export function assertAdminRule(rule, description = 'expected an explicit administrator-only rule') {
  assert.equal(typeof rule, 'string', description);
  assert.match(rule, /auth != null/, description);
  assert.match(rule, /root\.child\('admins'\)\.child\(auth\.uid\)\.val\(\) === true/, description);
  assert.match(rule, /root\.child\('admins'\)\.child\(auth\.uid\)\.child\('role'\)\.val\(\) === 'admin'/, description);
  assert.match(rule, /root\.child\('admins'\)\.child\(auth\.uid\)\.child\('permissions'\)\.child\('admin'\)\.val\(\) === true/, description);
}
