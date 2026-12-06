/**
 * Firebase Emulator Rules tests for teacher-controlled classroom flow.
 *
 * Prerequisites:
 *   npm install
 *   Firebase CLI + Java (for RTDB emulator)
 *
 * Run (preferred):
 *   npm run test:rules
 *
 * Or with emulators already up:
 *   FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000 \
 *   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
 *   node --test tests/database.rules.test.mjs
 *
 * If emulators are not available, this file exits with a clear "未執行" message
 * rather than inventing pass results.
 */

import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const PROJECT_ID = 'hkpark-rules-test';
const ROOM_A = '4001';
const ROOM_B = '4002';

let rulesTesting;
let assertSucceeds;
let assertFails;
let initializeTestEnvironment;
let testEnv;

function emulatorConfigured() {
  return Boolean(process.env.FIREBASE_DATABASE_EMULATOR_HOST);
}

async function loadSdk() {
  rulesTesting = await import('@firebase/rules-unit-testing');
  assertSucceeds = rulesTesting.assertSucceeds;
  assertFails = rulesTesting.assertFails;
  initializeTestEnvironment = rulesTesting.initializeTestEnvironment;
}

async function bootEnv() {
  const rules = readFileSync(join(root, 'database.rules.json'), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    database: { rules, host: '127.0.0.1', port: 9000 }
  });
}

function authedDb(uid) {
  return testEnv.authenticatedContext(uid).database();
}

function unauthedDb() {
  return testEnv.unauthenticatedContext().database();
}

async function seedSession(status = 'waiting_for_connections', teacherUid = 'teacher1') {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.database();
    await db.ref('sessions/TESTSESS').set({
      meta: {
        createdAt: 1,
        createdBy: teacherUid,
        teacherUid,
        status,
        title: 'test',
        updatedAt: 1,
        statusUpdatedAt: 1,
        excludedRooms: {}
      },
      rooms: {
        [ROOM_A]: {
          meta: {
            started: false,
            startedAt: 0,
            phase: 'lobby',
            selectedStation: '',
            activeStep: 1,
            completedStation: '',
            revision: 0
          },
          players: {},
          roles: {},
          fields: {
            move: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            obsOverall: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            obsDetail: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            feeling: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            feelTemplate: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            senses: { value: [], updatedAt: 0, updatedBy: teacherUid, revision: 0 }
          },
          updatedAt: 0
        },
        [ROOM_B]: {
          meta: {
            started: false,
            startedAt: 0,
            phase: 'lobby',
            selectedStation: '',
            activeStep: 1,
            completedStation: '',
            revision: 0
          },
          players: {},
          roles: {},
          fields: {
            move: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            obsOverall: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            obsDetail: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            feeling: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            feelTemplate: { value: '', updatedAt: 0, updatedBy: teacherUid, revision: 0 },
            senses: { value: [], updatedAt: 0, updatedBy: teacherUid, revision: 0 }
          },
          updatedAt: 0
        }
      }
    });
  });
}

async function setStatus(status) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.database().ref('sessions/TESTSESS/meta/status').set(status);
  });
}

async function setMember(uid, roomId) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.database().ref(`sessions/TESTSESS/members/${uid}`).set({
      roomId,
      role: 'student',
      joinedAt: 1,
      deviceSessionId: 'ds_test_' + uid.slice(-4)
    });
  });
}

async function setRole(roomId, roleId, ownerId) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.database().ref(`sessions/TESTSESS/rooms/${roomId}/roles/${roleId}`).set({
      ownerId,
      claimedAt: 1
    });
  });
}

const canRun = emulatorConfigured() && existsSync(join(root, 'database.rules.json'));

if (!canRun) {
  test('rules tests 未執行（缺少 emulator host 或 rules 檔）', () => {
    console.error('[HKPark Sync] 未執行 Firebase Emulator Rules 測試。');
    console.error('請先：npm install && npm run test:rules');
    console.error('或手動啟動 emulator 後設定 FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000');
    assert.equal(canRun, true, 'Emulator not configured — marked 未執行, not passed');
  });
} else {
  test.before(async () => {
    await loadSdk();
    await bootEnv();
  });

  test.after(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  test.beforeEach(async () => {
    await testEnv.clearDatabase();
    await seedSession('waiting_for_connections');
  });

  test('1. 未登入者不能讀取課堂資料', async () => {
    const db = unauthedDb();
    await assertFails(db.ref('sessions/TESTSESS/meta').get());
  });

  test('2. 不存在的 session 不可加入 membership', async () => {
    const db = authedDb('studentA');
    await assertFails(db.ref('sessions/NOSUCHXX/members/studentA').set({
      roomId: ROOM_A,
      role: 'student',
      joinedAt: 1,
      deviceSessionId: 'ds_abc'
    }));
  });

  test('3. 學生只能建立自己的 membership', async () => {
    const db = authedDb('studentA');
    await assertSucceeds(db.ref('sessions/TESTSESS/members/studentA').set({
      roomId: ROOM_A,
      role: 'student',
      joinedAt: 1,
      deviceSessionId: 'ds_a1'
    }));
  });

  test('4. 學生不能建立其他人的 membership', async () => {
    const db = authedDb('studentA');
    await assertFails(db.ref('sessions/TESTSESS/members/studentB').set({
      roomId: ROOM_A,
      role: 'student',
      joinedAt: 1,
      deviceSessionId: 'ds_b1'
    }));
  });

  test('5. 學生不能自行轉房', async () => {
    await setMember('studentA', ROOM_A);
    const db = authedDb('studentA');
    await assertFails(db.ref('sessions/TESTSESS/members/studentA').update({ roomId: ROOM_B }));
  });

  test('6. 學生A不能讀學生B所屬的其他房間', async () => {
    await setMember('studentA', ROOM_A);
    await setMember('studentB', ROOM_B);
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_B}`).get());
  });

  test('7. 學生A不能寫其他房間', async () => {
    await setMember('studentA', ROOM_A);
    await setStatus('in_progress');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_B}/updatedAt`).set(123));
  });

  test('8. 學生不能修改 session.status', async () => {
    await setMember('studentA', ROOM_A);
    const db = authedDb('studentA');
    await assertFails(db.ref('sessions/TESTSESS/meta').update({ status: 'in_progress' }));
  });

  test('9. 學生不能修改 teacherUid', async () => {
    await setMember('studentA', ROOM_A);
    const db = authedDb('studentA');
    await assertFails(db.ref('sessions/TESTSESS/meta').update({ teacherUid: 'studentA' }));
  });

  test('10. 學生不能寫 roomSummaries', async () => {
    await setMember('studentA', ROOM_A);
    const db = authedDb('studentA');
    await assertFails(db.ref('sessions/TESTSESS/roomSummaries/4001').set({ playerCount: 9 }));
  });

  test('11. 學生只能寫自己的 presence', async () => {
    await setMember('studentA', ROOM_A);
    const db = authedDb('studentA');
    await assertSucceeds(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/players/studentA`).set({
      lastSeen: 1,
      joinedAt: 1,
      connectionState: 'online',
      ready: true
    }));
  });

  test('12. 學生不能寫其他人的 presence', async () => {
    await setMember('studentA', ROOM_A);
    await setMember('studentB', ROOM_A);
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/players/studentB`).set({
      lastSeen: 1
    }));
  });

  test('13. waiting_for_connections 時不能認領角色', async () => {
    await setMember('studentA', ROOM_A);
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/roles/role1`).set({
      ownerId: 'studentA',
      claimedAt: 1
    }));
  });

  test('14. role_selection 時可以認領空角色給自己', async () => {
    await setMember('studentA', ROOM_A);
    await setStatus('role_selection');
    const db = authedDb('studentA');
    await assertSucceeds(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/roles/role1`).set({
      ownerId: 'studentA',
      claimedAt: 1
    }));
  });

  test('15. 兩人同時認領同一角色只能一方成功（第二寫入失敗）', async () => {
    await setMember('studentA', ROOM_A);
    await setMember('studentB', ROOM_A);
    await setStatus('role_selection');
    const dbA = authedDb('studentA');
    await assertSucceeds(dbA.ref(`sessions/TESTSESS/rooms/${ROOM_A}/roles/role2`).set({
      ownerId: 'studentA',
      claimedAt: 1
    }));
    const dbB = authedDb('studentB');
    await assertFails(dbB.ref(`sessions/TESTSESS/rooms/${ROOM_A}/roles/role2`).set({
      ownerId: 'studentB',
      claimedAt: 2
    }));
  });

  test('16. 學生不能刪除別人的角色', async () => {
    await setMember('studentA', ROOM_A);
    await setMember('studentB', ROOM_A);
    await setStatus('role_selection');
    await setRole(ROOM_A, 'role3', 'studentB');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/roles/role3`).set(null));
  });

  test('17. role1 owner 可寫 move（in_progress）', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentA');
    await setStatus('in_progress');
    const db = authedDb('studentA');
    await assertSucceeds(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
      value: '這是超過二十個字的移動描寫測試文字內容喔真的夠了',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('18. role1 owner 不能寫 obsOverall', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentA');
    await setStatus('in_progress');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/obsOverall`).set({
      value: 'x',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('19. 非角色 owner 不能寫 move', async () => {
    await setMember('studentA', ROOM_A);
    await setMember('studentB', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentB');
    await setStatus('in_progress');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
      value: 'hack',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('20. role4 owner 可寫 feeling 及 feelTemplate', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role4', 'studentA');
    await setStatus('in_progress');
    const db = authedDb('studentA');
    await assertSucceeds(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/feeling`).set({
      value: '感受文字感受文字感受文字感受文字感受文字感受',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
    await assertSucceeds(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/feelTemplate`).set({
      value: 'tpl',
      updatedAt: 3,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('21. revision 沒有增加 1 時寫入被拒絕', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentA');
    await setStatus('in_progress');
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
        value: 'old',
        updatedAt: 1,
        updatedBy: 'studentA',
        revision: 3
      });
    });
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
      value: 'new',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 5
    }));
  });

  test('22. updatedBy 不是 auth.uid 時被拒絕', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentA');
    await setStatus('in_progress');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
      value: 'x',
      updatedAt: 2,
      updatedBy: 'someoneElse',
      revision: 1
    }));
  });

  test('23. waiting_for_connections 時文章寫入被拒絕', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentA');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
      value: 'x',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('24. role_selection 時文章寫入被拒絕', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentA');
    await setStatus('role_selection');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
      value: 'x',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('25. in_progress 時合法角色寫入成功', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role2', 'studentA');
    await setStatus('in_progress');
    const db = authedDb('studentA');
    await assertSucceeds(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/obsOverall`).set({
      value: '觀察整體文字觀察整體文字觀察整體文字觀察',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('26. paused 時學生寫入被拒絕', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentA');
    await setStatus('paused');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
      value: 'x',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('27. completed 時學生寫入被拒絕', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentA');
    await setStatus('completed');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
      value: 'x',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('28. closed 時學生寫入被拒絕', async () => {
    await setMember('studentA', ROOM_A);
    await setRole(ROOM_A, 'role1', 'studentA');
    await setStatus('closed');
    const db = authedDb('studentA');
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/fields/move`).set({
      value: 'x',
      updatedAt: 2,
      updatedBy: 'studentA',
      revision: 1
    }));
  });

  test('29. 教師可執行合法 session 狀態轉換', async () => {
    const db = authedDb('teacher1');
    const snap = await db.ref('sessions/TESTSESS/meta').get();
    const meta = snap.val();
    meta.status = 'role_selection';
    meta.statusUpdatedAt = 2;
    meta.updatedAt = 2;
    await assertSucceeds(db.ref('sessions/TESTSESS/meta').set(meta));
  });

  test('30. 非法狀態跳轉被拒絕', async () => {
    const db = authedDb('teacher1');
    const snap = await db.ref('sessions/TESTSESS/meta').get();
    const meta = snap.val();
    meta.status = 'closed';
    await assertFails(db.ref('sessions/TESTSESS/meta').set(meta));
  });

  test('31. 非教師不可重置房間（清空 roles）', async () => {
    await setMember('studentA', ROOM_A);
    await setStatus('role_selection');
    await setRole(ROOM_A, 'role1', 'studentA');
    const db = authedDb('studentB');
    await setMember('studentB', ROOM_A);
    await assertFails(db.ref(`sessions/TESTSESS/rooms/${ROOM_A}/roles/role1`).set(null));
  });

  test('32. 未定義額外字段被拒絕', async () => {
    await setMember('studentA', ROOM_A);
    const db = authedDb('studentA');
    await assertFails(db.ref('sessions/TESTSESS/members/studentA').set({
      roomId: ROOM_A,
      role: 'student',
      joinedAt: 1,
      deviceSessionId: 'ds_a1',
      hackerField: true
    }));
  });
}
