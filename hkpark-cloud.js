/**
 * HK Park classroom cloud sync helpers (loaded before main IIFE).
 * Provides session ids, diagnostics logging, and server timestamp alias.
 * Main room logic remains in index.html but calls these utilities.
 */
(function (global) {
  'use strict';

  var LOG_PREFIX = '[HKPark Sync]';

  function log() {
    try {
      var args = Array.prototype.slice.call(arguments);
      args.unshift(LOG_PREFIX);
      console.log.apply(console, args);
    } catch (e) {}
  }

  function makeSessionId() {
    var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var out = '';
    var i;
    if (global.crypto && global.crypto.getRandomValues) {
      var buf = new Uint8Array(8);
      global.crypto.getRandomValues(buf);
      for (i = 0; i < 8; i++) out += alphabet[buf[i] % alphabet.length];
    } else {
      for (i = 0; i < 8; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    return out;
  }

  function serverTs() {
    return firebase.database.ServerValue.TIMESTAMP;
  }

  function shortUid(uid) {
    var s = String(uid || '');
    return s.length <= 6 ? s : s.slice(-6);
  }

  global.HKParkCloud = {
    LOG_PREFIX: LOG_PREFIX,
    log: log,
    makeSessionId: makeSessionId,
    serverTs: serverTs,
    shortUid: shortUid,
    ROOM_IDS: ['4001', '4002', '4003', '4004', '4005', '4006', '4007', '4008'],
    FIELD_IDS: ['move', 'obsOverall', 'obsDetail', 'feeling', 'feelTemplate', 'senses'],
    TEXT_FIELD_IDS: ['move', 'obsOverall', 'obsDetail', 'feeling'],
    ROLE_IDS: ['role1', 'role2', 'role3', 'role4']
  };
})(window);
