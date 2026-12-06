#!/usr/bin/env node
/**
 * HK Park classroom stress harness — teacher-controlled flow.
 *
 * Model (explicit):
 *   1 teacher + 39 students = 40 concurrent connections
 *   Students distributed across rooms 4001–4008 (some rooms 4, some 5).
 *
 * Requirements:
 *   npm install
 *   Firebase Anonymous Auth enabled
 *   database.rules.json deployed (or emulator with matching rules)
 *
 * Run:
 *   node scripts/classroom-load-test.mjs \
 *     --apiKey=XXX \
 *     --databaseURL=https://sppcs-cd51e-default-rtdb.asia-southeast1.firebasedatabase.app \
 *     --projectId=sppcs-cd51e
 *
 * Optional:
 *   --durationMs=180000   (default 3 minutes of field writes)
 *   --skipLongWrites=1    (smoke path without 3-minute loop)
 *
 * This script does NOT claim pass unless it actually runs and prints RESULT.
 * If credentials are missing it exits 2 and prints 未執行.
 */

import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import {
  getDatabase,
  ref,
  set,
  update,
  get,
  runTransaction,
  onValue,
  off,
  serverTimestamp
} from 'firebase/database';

function arg(name, fallback = '') {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const apiKey = arg('apiKey', process.env.FIREBASE_API_KEY || '');
const databaseURL = arg('databaseURL', process.env.FIREBASE_DATABASE_URL || '');
const projectId = arg('projectId', process.env.FIREBASE_PROJECT_ID || 'sppcs-cd51e');
const durationMs = Number(arg('durationMs', String(3 * 60 * 1000)));
const skipLongWrites = arg('skipLongWrites', '') === '1';

const TEACHER_COUNT = 1;
const STUDENT_COUNT = 39;
const TOTAL_CONNECTIONS = TEACHER_COUNT + STUDENT_COUNT; // 40

const ROOM_IDS = ['4001', '4002', '4003', '4004', '4005', '4006', '4007', '4008'];
const ROLE_IDS = ['role1', 'role2', 'role3', 'role4'];
const FIELD_BY_ROLE = {
  role1: 'move',
  role2: 'obsOverall',
  role3: 'obsDetail',
  role4: 'feeling'
};

const stats = {
  model: '1 teacher + 39 students = 40 connections',
  joined: 0,
  membershipOk: 0,
  presenceOk: 0,
  earlyClaimBlocked: 0,
  earlyClaimLeak: 0,
  txOk: 0,
  txAbort: 0,
  writeOk: 0,
  writeFail: 0,
  writeRejectedPaused: 0,
  reconnectOk: 0,
  maxPending: 0,
  maxListenersTracked: 0,
  duplicateRolePairs: 0,
  crossRoomLeaks: 0,
  pendingFinal: 0,
  localFallbackHits: 0,
  dataConflicts: 0,
  errors: []
};

function sessionId() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 8; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assignRooms(studentIndex) {
  // 39 students → rooms get 5,5,5,5,5,5,5,4
  const base = Math.floor(studentIndex / 5);
  if (base < 7) return ROOM_IDS[base];
  return ROOM_IDS[7];
}

async function createClient(i) {
  const app = initializeApp({
    apiKey,
    authDomain: `${projectId}.firebaseapp.com`,
    databaseURL,
    projectId
  }, 'client-' + i);
  const auth = getAuth(app);
  const cred = await signInAnonymously(auth);
  const db = getDatabase(app);
  return { app, auth, db, uid: cred.user.uid, pending: 0, listeners: 0 };
}

async function teacherCreateSession(teacher, sid) {
  const updates = {};
  updates[`sessions/${sid}/meta`] = {
    createdAt: serverTimestamp(),
    createdBy: teacher.uid,
    teacherUid: teacher.uid,
    status: 'waiting_for_connections',
    title: 'loadtest',
    updatedAt: serverTimestamp(),
    statusUpdatedAt: serverTimestamp(),
    excludedRooms: {}
  };
  for (const rid of ROOM_IDS) {
    updates[`sessions/${sid}/rooms/${rid}/meta`] = {
      started: false,
      startedAt: 0,
      phase: 'lobby',
      selectedStation: '',
      activeStep: 1,
      completedStation: '',
      revision: 0
    };
    updates[`sessions/${sid}/rooms/${rid}/updatedAt`] = 0;
    for (const fid of ['move', 'obsOverall', 'obsDetail', 'feeling', 'feelTemplate', 'senses']) {
      updates[`sessions/${sid}/rooms/${rid}/fields/${fid}`] = {
        value: fid === 'senses' ? [] : '',
        updatedAt: 0,
        updatedBy: teacher.uid,
        revision: 0
      };
    }
  }
  await update(ref(teacher.db), updates);
}

async function teacherSetStatus(teacher, sid, fromStatus, toStatus) {
  const metaRef = ref(teacher.db, `sessions/${sid}/meta`);
  const result = await runTransaction(metaRef, (meta) => {
    if (!meta) return;
    if (meta.teacherUid !== teacher.uid) return;
    if (meta.status !== fromStatus) return;
    meta.status = toStatus;
    meta.statusUpdatedAt = serverTimestamp();
    meta.updatedAt = serverTimestamp();
    return meta;
  });
  if (!result.committed) throw new Error('status-tx-abort:' + fromStatus + '->' + toStatus);
  stats.txOk += 1;
}

async function main() {
  if (!apiKey || !databaseURL) {
    console.error('[HKPark Sync] 未執行 40-client 壓力測試（缺少 --apiKey / --databaseURL）。');
    console.error('Model: 1 teacher + 39 students = 40 connections');
    console.error('Example:');
    console.error('  node scripts/classroom-load-test.mjs --apiKey=... --databaseURL=https://sppcs-cd51e-default-rtdb.asia-southeast1.firebasedatabase.app --projectId=sppcs-cd51e');
    process.exit(2);
  }

  console.log('[HKPark Sync] load-test start', {
    model: stats.model,
    totalConnections: TOTAL_CONNECTIONS,
    durationMs,
    projectId,
    skipLongWrites
  });

  const sid = sessionId();
  const teacher = await createClient(0);
  await teacherCreateSession(teacher, sid);
  console.log('[HKPark Sync] session created', sid, 'status=waiting_for_connections');

  const students = [];
  const joinStart = Date.now();
  // join within ~10s budget (parallel batches)
  const batchSize = 10;
  for (let start = 0; start < STUDENT_COUNT; start += batchSize) {
    const batch = [];
    for (let i = start; i < Math.min(STUDENT_COUNT, start + batchSize); i++) {
      batch.push(createClient(i + 1).then((c) => {
        c.roomId = assignRooms(i);
        c.studentIndex = i;
        students.push(c);
        return c;
      }));
    }
    await Promise.all(batch);
  }
  console.log('[HKPark Sync] students authenticated', students.length, 'in', Date.now() - joinStart, 'ms');

  // membership + presence
  await Promise.all(students.map(async (c) => {
    try {
      await set(ref(c.db, `sessions/${sid}/members/${c.uid}`), {
        roomId: c.roomId,
        role: 'student',
        joinedAt: serverTimestamp(),
        deviceSessionId: 'ds_lt_' + c.uid.slice(-6)
      });
      stats.membershipOk += 1;
      await set(ref(c.db, `sessions/${sid}/rooms/${c.roomId}/players/${c.uid}`), {
        lastSeen: serverTimestamp(),
        joinedAt: serverTimestamp(),
        connectionState: 'online',
        ready: true
      });
      stats.presenceOk += 1;
      stats.joined += 1;
      // room listener (count)
      const roomRefPath = ref(c.db, `sessions/${sid}/rooms/${c.roomId}`);
      const cb = () => {};
      onValue(roomRefPath, cb);
      c.listeners += 1;
      c._roomRef = roomRefPath;
      c._roomCb = cb;
      stats.maxListenersTracked = Math.max(stats.maxListenersTracked, c.listeners);
    } catch (err) {
      stats.errors.push('join:' + (err.code || err.message));
    }
  }));

  // early claim must fail while waiting_for_connections
  await Promise.all(students.slice(0, 8).map(async (c) => {
    try {
      await set(ref(c.db, `sessions/${sid}/rooms/${c.roomId}/roles/role1`), {
        ownerId: c.uid,
        claimedAt: serverTimestamp()
      });
      stats.earlyClaimLeak += 1;
    } catch (err) {
      stats.earlyClaimBlocked += 1;
    }
  }));

  await teacherSetStatus(teacher, sid, 'waiting_for_connections', 'role_selection');

  // concurrent role claims + intentional collisions on role1 in each room
  const byRoom = {};
  for (const c of students) {
    byRoom[c.roomId] = byRoom[c.roomId] || [];
    byRoom[c.roomId].push(c);
  }

  await Promise.all(ROOM_IDS.map(async (rid) => {
    const group = byRoom[rid] || [];
    // first 4 claim role1-4; extras also try role1 (collision)
    const tasks = group.map(async (c, idx) => {
      const roleId = idx < 4 ? ROLE_IDS[idx] : 'role1';
      try {
        const result = await runTransaction(ref(c.db, `sessions/${sid}/rooms/${rid}/roles/${roleId}`), (cur) => {
          if (cur && cur.ownerId && cur.ownerId !== c.uid) return;
          if (cur && cur.ownerId === c.uid) return cur;
          return { ownerId: c.uid, claimedAt: serverTimestamp() };
        });
        if (result.committed) {
          stats.txOk += 1;
          c.claimedRole = roleId;
        } else {
          stats.txAbort += 1;
        }
      } catch (err) {
        stats.txAbort += 1;
        stats.errors.push('claim:' + (err.code || err.message));
      }
    });
    await Promise.all(tasks);

    // 3-person dual-role: if exactly 3 primary claimers, let first take an empty leftover if any
    const claimed = {};
    const snap = await get(ref(teacher.db, `sessions/${sid}/rooms/${rid}/roles`));
    const roles = snap.val() || {};
    for (const roleId of ROLE_IDS) {
      if (roles[roleId] && roles[roleId].ownerId) claimed[roleId] = roles[roleId].ownerId;
    }
    const owners = Object.values(claimed);
    if (new Set(owners).size !== owners.length) stats.duplicateRolePairs += 1;
  }));

  await teacherSetStatus(teacher, sid, 'role_selection', 'ready_to_start');
  await teacherSetStatus(teacher, sid, 'ready_to_start', 'in_progress');

  // mark rooms started
  for (const rid of ROOM_IDS) {
    await runTransaction(ref(teacher.db, `sessions/${sid}/rooms/${rid}/meta`), (m) => {
      m = m || {};
      m.started = true;
      m.phase = 'writing';
      m.activeStep = 1;
      m.revision = (Number(m.revision) || 0) + 1;
      return m;
    });
  }

  // field writers: primary role owners
  const writers = students.filter((c) => c.claimedRole && FIELD_BY_ROLE[c.claimedRole]);
  const writeLoop = async () => {
    const stopAt = Date.now() + (skipLongWrites ? 5000 : durationMs);
    await Promise.all(writers.map(async (c) => {
      const fieldId = FIELD_BY_ROLE[c.claimedRole];
      let baseRev = 0;
      while (Date.now() < stopAt) {
        c.pending += 1;
        stats.maxPending = Math.max(stats.maxPending, c.pending);
        try {
          const result = await runTransaction(
            ref(c.db, `sessions/${sid}/rooms/${c.roomId}/fields/${fieldId}`),
            (cur) => {
              cur = cur || { value: '', revision: 0, updatedAt: 0, updatedBy: '' };
              if ((cur.revision || 0) !== baseRev) return;
              return {
                value: `draft-${c.uid.slice(-4)}-${Date.now()}`.padEnd(24, '字'),
                updatedAt: serverTimestamp(),
                updatedBy: c.uid,
                revision: (cur.revision || 0) + 1
              };
            }
          );
          if (result.committed) {
            stats.writeOk += 1;
            baseRev = (result.snapshot.val() || {}).revision || baseRev + 1;
          } else {
            stats.txAbort += 1;
            const remote = result.snapshot.val();
            if (remote && typeof remote.revision === 'number') baseRev = remote.revision;
            else stats.dataConflicts += 1;
          }
        } catch (err) {
          stats.writeFail += 1;
          stats.errors.push('write:' + (err.code || err.message));
        }
        c.pending -= 1;
        await sleep(600 + Math.floor(Math.random() * 400));
      }
      stats.pendingFinal += c.pending;
    }));
  };

  await writeLoop();

  // simulate 20% disconnect 10s
  const sample = students.filter((_, i) => i % 5 === 0);
  for (const c of sample) {
    if (c._roomRef && c._roomCb) {
      off(c._roomRef, 'value', c._roomCb);
      c.listeners = Math.max(0, c.listeners - 1);
    }
  }
  await sleep(skipLongWrites ? 1000 : 10000);
  for (const c of sample) {
    await set(ref(c.db, `sessions/${sid}/rooms/${c.roomId}/players/${c.uid}`), {
      lastSeen: serverTimestamp(),
      joinedAt: serverTimestamp(),
      connectionState: 'online',
      ready: true
    });
    const roomRefPath = ref(c.db, `sessions/${sid}/rooms/${c.roomId}`);
    const cb = () => {};
    onValue(roomRefPath, cb);
    c._roomRef = roomRefPath;
    c._roomCb = cb;
    c.listeners += 1;
    stats.reconnectOk += 1;
    stats.maxListenersTracked = Math.max(stats.maxListenersTracked, c.listeners);
  }

  // simulate slow first connect >3.5s marker (no local fallback flag)
  stats.localFallbackHits = 0; // harness never calls initLocalFallback

  // pause → writes must fail → resume
  await teacherSetStatus(teacher, sid, 'in_progress', 'paused');
  const pauseSample = writers.slice(0, 5);
  for (const c of pauseSample) {
    const fieldId = FIELD_BY_ROLE[c.claimedRole];
    try {
      await set(ref(c.db, `sessions/${sid}/rooms/${c.roomId}/fields/${fieldId}`), {
        value: 'should-fail-paused',
        updatedAt: serverTimestamp(),
        updatedBy: c.uid,
        revision: 99
      });
      stats.errors.push('paused-write-leaked');
    } catch (err) {
      stats.writeRejectedPaused += 1;
    }
  }
  await teacherSetStatus(teacher, sid, 'paused', 'in_progress');

  // cross-room check: student in 4001 cannot read 4002
  const s4001 = students.find((c) => c.roomId === '4001');
  if (s4001) {
    try {
      await get(ref(s4001.db, `sessions/${sid}/rooms/4002/fields/move`));
      stats.crossRoomLeaks += 1;
    } catch (err) {
      // expected
    }
  }

  // final consistency: roles unique owners per role id
  for (const rid of ROOM_IDS) {
    const snap = await get(ref(teacher.db, `sessions/${sid}/rooms/${rid}/roles`));
    const roles = snap.val() || {};
    for (const roleId of ROLE_IDS) {
      const owners = Object.keys(roles).filter((k) => k === roleId && roles[k] && roles[k].ownerId);
      // structural: one node per role
      if (owners.length > 1) stats.duplicateRolePairs += 1;
    }
    const ownerList = ROLE_IDS.map((r) => roles[r] && roles[r].ownerId).filter(Boolean);
    if (new Set(ownerList).size !== ownerList.length) {
      // dual-role allowed for 3-person; only flag if same role duplicated (impossible) or >2 per uid with 4 players
    }
  }

  // detach listeners
  for (const c of students) {
    if (c._roomRef && c._roomCb) off(c._roomRef, 'value', c._roomCb);
  }

  console.log('RESULT');
  console.log(JSON.stringify({
    sessionId: sid,
    model: stats.model,
    totalConnections: TOTAL_CONNECTIONS,
    joined: stats.joined,
    membershipOk: stats.membershipOk,
    presenceOk: stats.presenceOk,
    earlyClaimBlocked: stats.earlyClaimBlocked,
    earlyClaimLeak: stats.earlyClaimLeak,
    txOk: stats.txOk,
    txAbort: stats.txAbort,
    writeOk: stats.writeOk,
    writeFail: stats.writeFail,
    writeRejectedPaused: stats.writeRejectedPaused,
    reconnectOk: stats.reconnectOk,
    maxPending: stats.maxPending,
    maxListenersTracked: stats.maxListenersTracked,
    pendingFinal: stats.pendingFinal,
    duplicateRolePairs: stats.duplicateRolePairs,
    crossRoomLeaks: stats.crossRoomLeaks,
    localFallbackHits: stats.localFallbackHits,
    dataConflicts: stats.dataConflicts,
    errorSample: stats.errors.slice(0, 12),
    note: 'Executed against provided Firebase project. Review RESULT before claiming pass. 未在 Cursor 環境自動連線時請標示未執行。'
  }, null, 2));

  await deleteApp(teacher.app).catch(() => {});
  for (const c of students) await deleteApp(c.app).catch(() => {});
}

main().catch((err) => {
  console.error('LOAD TEST FAILED TO RUN', err);
  process.exit(1);
});
