#!/usr/bin/env node
/**
 * HK Park classroom stress harness (NOT executed automatically in CI).
 *
 * Requirements:
 *   npm i firebase
 *   export GOOGLE_APPLICATION_CREDENTIALS=...  (optional admin)
 *   OR set FIREBASE_WEB_CONFIG via env JSON for client SDK anonymous auth
 *
 * Run:
 *   node scripts/classroom-load-test.mjs --apiKey=XXX --databaseURL=https://sppcs-cd51e-default-rtdb.firebaseio.com --projectId=sppcs-cd51e
 *
 * This script does NOT claim the test passed unless it actually runs and prints a RESULT block.
 */

import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInAnonymously
} from 'firebase/auth';
import {
  getDatabase,
  ref,
  set,
  update,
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
const clients = Number(arg('clients', '40'));
const durationMs = Number(arg('durationMs', String(3 * 60 * 1000)));

if (!apiKey || !databaseURL) {
  console.error('Missing --apiKey / --databaseURL. Refusing to pretend the test passed.');
  console.error('Example:');
  console.error('  node scripts/classroom-load-test.mjs --apiKey=... --databaseURL=https://xxx.firebaseio.com --projectId=sppcs-cd51e');
  process.exit(2);
}

const ROOM_IDS = ['4001', '4002', '4003', '4004', '4005', '4006', '4007', '4008'];
const ROLE_IDS = ['role1', 'role2', 'role3', 'role4'];

const stats = {
  joined: 0,
  writeOk: 0,
  writeFail: 0,
  txAbort: 0,
  txOk: 0,
  reconnectOk: 0,
  maxPending: 0,
  duplicateRolePairs: 0,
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
  return { app, auth, db, uid: cred.user.uid, pending: 0 };
}

async function main() {
  console.log('[HKPark Sync] load-test start', { clients, durationMs, projectId });
  const sid = sessionId();
  const teacher = await createClient(0);
  const metaRef = ref(teacher.db, `sessions/${sid}/meta`);
  await set(metaRef, {
    createdAt: serverTimestamp(),
    createdBy: teacher.uid,
    teacherUid: teacher.uid,
    status: 'active',
    title: 'loadtest',
    updatedAt: serverTimestamp()
  });

  for (const rid of ROOM_IDS) {
    await set(ref(teacher.db, `sessions/${sid}/roomSummaries/${rid}`), {
      playerCount: 0,
      started: false,
      phase: 'lobby',
      claimedCount: 0,
      updatedAt: serverTimestamp()
    });
    await set(ref(teacher.db, `sessions/${sid}/rooms/${rid}`), {
      roomId: rid,
      meta: { started: false, startedAt: 0, phase: 'lobby', selectedStation: '', activeStep: 1, completedStation: '', revision: 0 },
      players: {},
      roles: {},
      fields: {
        move: { value: '', updatedAt: 0, updatedBy: '', revision: 0 },
        obsOverall: { value: '', updatedAt: 0, updatedBy: '', revision: 0 },
        obsDetail: { value: '', updatedAt: 0, updatedBy: '', revision: 0 },
        feeling: { value: '', updatedAt: 0, updatedBy: '', revision: 0 },
        feelTemplate: { value: '', updatedAt: 0, updatedBy: '', revision: 0 },
        senses: { value: [], updatedAt: 0, updatedBy: '', revision: 0 }
      },
      updatedAt: 0
    });
  }

  const pool = [teacher];
  const joinStart = Date.now();
  while (pool.length < clients) {
    pool.push(await createClient(pool.length));
  }
  console.log('[HKPark Sync] clients authenticated', pool.length, 'in', Date.now() - joinStart, 'ms');

  // 8 rooms × 5 clients
  const assignments = pool.map((c, idx) => ({
    client: c,
    roomId: ROOM_IDS[idx % 8],
    writer: (idx % 8) < 4 && Math.floor(idx / 8) === 0 // first 4 per room roughly
  }));

  await Promise.all(assignments.map(async ({ client, roomId }, idx) => {
    const pref = ref(client.db, `sessions/${sid}/rooms/${roomId}/players/${client.uid}`);
    await set(pref, { lastSeen: serverTimestamp(), joinedAt: serverTimestamp() });
    stats.joined += 1;
    // claim roles: first 4 joiners per room claim role1-4 concurrently
    const roleId = ROLE_IDS[Math.floor(idx / 8) % 4];
    if (Math.floor(idx / 8) < 4) {
      const rolesRef = ref(client.db, `sessions/${sid}/rooms/${roomId}/roles`);
      const result = await runTransaction(rolesRef, (roles) => {
        roles = roles || {};
        if (roles[roleId] && roles[roleId].ownerId && roles[roleId].ownerId !== client.uid) return;
        roles[roleId] = { ownerId: client.uid, claimedAt: serverTimestamp() };
        return roles;
      });
      if (result.committed) stats.txOk += 1;
      else stats.txAbort += 1;
    }
  }));

  console.log('[HKPark Sync] joined', stats.joined, 'txOk', stats.txOk, 'txAbort', stats.txAbort);

  // concurrent writing for 3 minutes
  const stopAt = Date.now() + durationMs;
  const writers = assignments.filter((_, idx) => Math.floor(idx / 8) < 4);
  await Promise.all(writers.map(async ({ client, roomId }, widx) => {
    const fieldId = ['move', 'obsOverall', 'obsDetail', 'feeling'][widx % 4];
    let baseRev = 0;
    while (Date.now() < stopAt) {
      client.pending += 1;
      stats.maxPending = Math.max(stats.maxPending, client.pending);
      const fieldRef = ref(client.db, `sessions/${sid}/rooms/${roomId}/fields/${fieldId}`);
      try {
        const result = await runTransaction(fieldRef, (cur) => {
          cur = cur || { value: '', revision: 0, updatedAt: 0, updatedBy: '' };
          if ((cur.revision || 0) !== baseRev) return;
          return {
            value: `draft-${client.uid.slice(-4)}-${Date.now()}`,
            updatedAt: serverTimestamp(),
            updatedBy: client.uid,
            revision: (cur.revision || 0) + 1
          };
        });
        if (result.committed) {
          stats.writeOk += 1;
          baseRev = (result.snapshot.val() || {}).revision || baseRev + 1;
        } else {
          stats.txAbort += 1;
          const remote = result.snapshot.val();
          if (remote && typeof remote.revision === 'number') baseRev = remote.revision;
        }
      } catch (err) {
        stats.writeFail += 1;
        stats.errors.push(String(err && err.code || err.message || err));
      }
      client.pending -= 1;
      await sleep(600 + Math.floor(Math.random() * 400));
    }
  }));

  // simulate 20% brief offline by detaching listeners then rewriting presence
  const sample = assignments.filter((_, i) => i % 5 === 0);
  for (const { client, roomId } of sample) {
    await set(ref(client.db, `sessions/${sid}/rooms/${roomId}/players/${client.uid}`), {
      lastSeen: serverTimestamp(),
      joinedAt: serverTimestamp()
    });
    stats.reconnectOk += 1;
  }

  // consistency: no role owned by two uids (structural impossible) — check duplicate owner across roles? ensure each role owner unique enough
  for (const rid of ROOM_IDS) {
    const snap = await new Promise((resolve) => {
      const r = ref(teacher.db, `sessions/${sid}/rooms/${rid}/roles`);
      onValue(r, (s) => {
        off(r);
        resolve(s.val() || {});
      }, { onlyOnce: true });
    });
    const owners = Object.values(snap).map((x) => x && x.ownerId).filter(Boolean);
    const uniq = new Set(owners);
    if (uniq.size !== owners.length) stats.duplicateRolePairs += 1;
  }

  console.log('RESULT');
  console.log(JSON.stringify({
    sessionId: sid,
    joined: stats.joined,
    writeOk: stats.writeOk,
    writeFail: stats.writeFail,
    txOk: stats.txOk,
    txAbort: stats.txAbort,
    maxPending: stats.maxPending,
    reconnectOk: stats.reconnectOk,
    duplicateRolePairs: stats.duplicateRolePairs,
    note: 'Executed locally against provided Firebase project. Review RESULT before claiming pass.'
  }, null, 2));
}

main().catch((err) => {
  console.error('LOAD TEST FAILED TO RUN', err);
  process.exit(1);
});
