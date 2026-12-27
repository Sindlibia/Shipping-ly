import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('admin actions have a defined fail-closed guard tied to resolved Firebase permission', () => {
  assert.match(html, /function requireAdmin\(\)\{[\s\S]*state\.adminPermissionResolved && state\.isAdmin === true[\s\S]*\}/);
  assert.match(html, /window\.requireAdmin=requireAdmin/);
  assert.match(html, /window\.openAdmin = function\(\)\{\s*if\(!requireAdmin\(\)\) return;/);
  assert.ok(html.includes("يلزم سجل صريح في admins/'+state.user.uid+' بدور مدير أو علامة صلاحية مدير."));
});

test('admin can send either a broadcast notice or an explicitly targeted notice', () => {
  assert.match(html, /id="notif-target-uid"/);
  assert.match(html, /audience:targetUid\?'targeted':'all'/);
  assert.match(html, /notice\.targetUid=targetUid;notice\.targetUids=\[targetUid\];notice\.targetUidsByUid=\{\[targetUid\]:true\}/);
  assert.match(html, /بعد اعتماد حساب، يمكن إرسال إشعار القبول لهذا المستخدم/);
});
