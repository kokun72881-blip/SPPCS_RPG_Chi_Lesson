/**
 * HK Park classroom helpers (loaded before main IIFE).
 * Pure constants / validators / session-state helpers only.
 * DOM, Firebase listeners, transactions, and UI stay in index.html.
 */
(function (global) {
  'use strict';

  var LOG_PREFIX = '[HKPark Sync]';

  var ROOM_IDS = ['4001', '4002', '4003', '4004', '4005', '4006', '4007', '4008'];
  var FIELD_IDS = ['move', 'obsOverall', 'obsDetail', 'feeling', 'feelTemplate', 'senses'];
  var TEXT_FIELD_IDS = ['move', 'obsOverall', 'obsDetail', 'feeling'];
  var ROLE_IDS = ['role1', 'role2', 'role3', 'role4'];

  var FIELD_OWNER_ROLE = {
    move: 'role1',
    obsOverall: 'role2',
    obsDetail: 'role3',
    feeling: 'role4',
    feelTemplate: 'role4',
    senses: null
  };

  var SESSION_STATES = {
    WAITING: 'waiting_for_connections',
    ROLE_SELECTION: 'role_selection',
    READY: 'ready_to_start',
    IN_PROGRESS: 'in_progress',
    PAUSED: 'paused',
    COMPLETED: 'completed',
    CLOSED: 'closed'
  };

  /** fromStatus -> allowed next statuses */
  var SESSION_TRANSITIONS = {};
  SESSION_TRANSITIONS[SESSION_STATES.WAITING] = [SESSION_STATES.ROLE_SELECTION];
  SESSION_TRANSITIONS[SESSION_STATES.ROLE_SELECTION] = [
    SESSION_STATES.READY,
    SESSION_STATES.WAITING
  ];
  SESSION_TRANSITIONS[SESSION_STATES.READY] = [
    SESSION_STATES.IN_PROGRESS,
    SESSION_STATES.ROLE_SELECTION
  ];
  SESSION_TRANSITIONS[SESSION_STATES.IN_PROGRESS] = [
    SESSION_STATES.PAUSED,
    SESSION_STATES.COMPLETED
  ];
  SESSION_TRANSITIONS[SESSION_STATES.PAUSED] = [SESSION_STATES.IN_PROGRESS];
  SESSION_TRANSITIONS[SESSION_STATES.COMPLETED] = [SESSION_STATES.CLOSED];
  SESSION_TRANSITIONS[SESSION_STATES.CLOSED] = [];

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

  function makeDeviceSessionId() {
    var raw = '';
    try {
      if (global.crypto && global.crypto.getRandomValues) {
        var buf = new Uint8Array(6);
        global.crypto.getRandomValues(buf);
        for (var i = 0; i < buf.length; i++) raw += buf[i].toString(16).padStart(2, '0');
      } else {
        raw = String(Date.now()) + Math.random().toString(16).slice(2);
      }
    } catch (e) {
      raw = String(Date.now());
    }
    return 'ds_' + raw.slice(0, 16);
  }

  function serverTs() {
    return firebase.database.ServerValue.TIMESTAMP;
  }

  function shortUid(uid) {
    var s = String(uid || '');
    return s.length <= 6 ? s : s.slice(-6);
  }

  function isValidSessionId(id) {
    return /^[A-Za-z0-9_-]{6,32}$/.test(String(id || ''));
  }

  function isValidRoomId(id) {
    return ROOM_IDS.indexOf(String(id || '')) >= 0;
  }

  function isValidSessionStatus(status) {
    var s = String(status || '');
    for (var k in SESSION_STATES) {
      if (SESSION_STATES[k] === s) return true;
    }
    return false;
  }

  function canTransitionSession(fromStatus, toStatus) {
    var allowed = SESSION_TRANSITIONS[fromStatus] || [];
    return allowed.indexOf(toStatus) >= 0;
  }

  function canClaimRoles(status) {
    return status === SESSION_STATES.ROLE_SELECTION || status === SESSION_STATES.READY;
  }

  function canWriteFields(status) {
    return status === SESSION_STATES.IN_PROGRESS;
  }

  function isSessionLockedForStudents(status) {
    return status === SESSION_STATES.PAUSED ||
      status === SESSION_STATES.COMPLETED ||
      status === SESSION_STATES.CLOSED ||
      status === SESSION_STATES.WAITING;
  }

  function ownerRoleForField(fieldId) {
    return Object.prototype.hasOwnProperty.call(FIELD_OWNER_ROLE, fieldId)
      ? FIELD_OWNER_ROLE[fieldId]
      : undefined;
  }

  function sessionStatusLabel(status) {
    var map = {};
    map[SESSION_STATES.WAITING] = '等候學生連線';
    map[SESSION_STATES.ROLE_SELECTION] = '角色認領中';
    map[SESSION_STATES.READY] = '準備開始';
    map[SESSION_STATES.IN_PROGRESS] = '活動進行中';
    map[SESSION_STATES.PAUSED] = '已暫停';
    map[SESSION_STATES.COMPLETED] = '已完成';
    map[SESSION_STATES.CLOSED] = '已關閉';
    return map[status] || String(status || '-');
  }

  global.HKParkCloud = {
    LOG_PREFIX: LOG_PREFIX,
    log: log,
    makeSessionId: makeSessionId,
    makeDeviceSessionId: makeDeviceSessionId,
    serverTs: serverTs,
    shortUid: shortUid,
    ROOM_IDS: ROOM_IDS,
    FIELD_IDS: FIELD_IDS,
    TEXT_FIELD_IDS: TEXT_FIELD_IDS,
    ROLE_IDS: ROLE_IDS,
    FIELD_OWNER_ROLE: FIELD_OWNER_ROLE,
    SESSION_STATES: SESSION_STATES,
    SESSION_TRANSITIONS: SESSION_TRANSITIONS,
    isValidSessionId: isValidSessionId,
    isValidRoomId: isValidRoomId,
    isValidSessionStatus: isValidSessionStatus,
    canTransitionSession: canTransitionSession,
    canClaimRoles: canClaimRoles,
    canWriteFields: canWriteFields,
    isSessionLockedForStudents: isSessionLockedForStudents,
    ownerRoleForField: ownerRoleForField,
    sessionStatusLabel: sessionStatusLabel
  };
})(window);
