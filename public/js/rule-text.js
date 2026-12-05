import { DAYS } from './conditions.js';

// How a rule reads in words, shared by the Rules page, Home and Activity. The server's side of a
// rule is in src/rules.js.

// What can set a rule off. A battery level is one kind on the server with a direction; here each
// direction is its own choice, because that is how people say it.
export const WHEN_KINDS = [
  ['conditions', 'Something is true', 'The grid or the generator is on, the battery is at a level, it is a time of day, a device is on, a reading is high…'],
  ['level-up', 'The battery reaches a level', 'Once each time the battery charges up to a level you choose.'],
  ['level-down', 'The battery drops to a level', 'Once each time the battery runs down to a level you choose.'],
  ['time', 'It is a time of day', 'Once a day at a set time, on the days you choose.'],
  ['stale', 'The inverter stops reporting', 'No new readings arrive from DeyeCloud for a while.'],
  ['collector', 'Collecting from DeyeCloud fails', 'Several tries in a row fail.'],
  ['offline', 'A smart device goes offline', 'An eWeLink device loses its connection.'],
  ['rule', 'A rule runs or fails', 'Another rule can’t switch its devices, or every time one runs.'],
  ['inverter', 'An inverter setting is changed', 'Someone changes a setting, or a change fails.'],
];

// These start and end, so a rule can do something when they end. The rest are moments.
export const LASTING = new Set(['conditions', 'stale', 'collector', 'offline']);
// Conditions the stored history can answer, so a rule made only of them can be marked in it.
export const REPLAYABLE = ['source', 'soc', 'power', 'battery', 'reading'];

export const kindOf = (when) => (when.type === 'level' ? `level-${when.dir === 'down' ? 'down' : 'up'}` : when.type);
export const canRecord = (when) => when.type === 'conditions' && when.conditions.every((c) => REPLAYABLE.includes(c.type));

const dayText = (days) => (days.length === 7 ? 'every day' : `on ${days.map((d) => DAYS[d - 1]).join(', ')}`);
const mins = (m) => (m >= 60 && m % 60 === 0 ? `${m / 60} h` : `${m} min`);

/**
 * "When Kadisha is on for 2 min". `kit` is conditionKit(…) from conditions.js; `rules` the other
 * rules, for one that watches a rule.
 */
export function whenText(when, kit, rules = []) {
  switch (when.type) {
    case 'conditions': {
      const list = when.conditions.map((c) => kit.condText(c)).join(when.match === 'any' ? ' or ' : ' and ');
      return `When ${list}${when.holdMinutes ? ` for ${mins(when.holdMinutes)}` : ''}`;
    }
    case 'level':
      return `When the battery ${when.dir === 'down' ? 'drops to' : 'reaches'} ${when.levels.map((l) => `${l}%`).join(' or ')}`;
    case 'time':
      return `At ${when.at} ${dayText(when.days)}`;
    case 'stale':
      return `When the inverter sends no readings for ${mins(when.minutes)}`;
    case 'collector':
      return `When collecting from DeyeCloud fails ${when.errors === 1 ? 'once' : `${when.errors} times in a row`}`;
    case 'offline':
      return `When ${when.deviceId ? kit.devName(when.deviceId, null) : 'any smart device'} goes offline${when.holdMinutes ? ` for ${mins(when.holdMinutes)}` : ''}`;
    case 'rule': {
      const r = when.ruleId ? rules.find((x) => x.id === when.ruleId) : null;
      return `When ${when.ruleId ? `“${r ? r.name : `rule ${when.ruleId}`}”` : 'any rule'} ${when.only === 'all' ? 'runs or fails' : 'fails'}`;
    }
    case 'inverter':
      return when.only === 'failed' ? 'When changing an inverter setting fails' : 'When an inverter setting is changed';
    default:
      return '';
  }
}

/** Who a message goes to: "everyone" or the names. `recipients` are [{ id, name, enabled }]. */
export function toText(action, recipients = []) {
  if (!action.recipients || !action.recipients.length) return 'everyone';
  const list = recipients.filter((r) => action.recipients.includes(r.id)).map((r) => r.name);
  return list.length ? list.join(', ') : 'nobody (the people chosen were removed)';
}

/** "turn Water heater on", "charge the battery from Kadisha to 70%", "message everyone". */
export function actionText(a, kit, names, recipients = []) {
  switch (a.type) {
    case 'switch':
      return `turn ${kit.devName(a.deviceId, a.channel)} ${a.state}${a.revert ? ` (${a.state === 'on' ? 'off' : 'on'} again when it ends)` : ''}`;
    case 'charge':
      return `charge the battery from ${a.source === 'grid' ? names.grid : names.generator} to ${a.target}%${a.power && a.source === 'grid' ? ` at no more than ${Number(a.power).toLocaleString('en-US')} W` : ''}`;
    case 'message':
      return `${a.summary ? 'send the daily summary to' : 'message'} ${toText(a, recipients)}`;
    case 'record':
      return 'mark it in the history';
    default:
      return '';
  }
}

/** One line for a rule: "When Kadisha is on for 2 min: turn Water heater on, message everyone". */
export function ruleLine(rule, kit, names, recipients = [], rules = []) {
  const then = rule.then.map((a) => actionText(a, kit, names, recipients));
  const end = rule.end.map((a) => actionText(a, kit, names, recipients));
  const parts = [whenText(rule.when, kit, rules)];
  if (then.length) parts.push(then.join(', '));
  return `${parts.join(': ')}${end.length ? `${then.length ? '. ' : ': '}When it ends: ${end.join(', ')}` : ''}`;
}

/** What a rule touches, for filtering: devices, battery, messages, history. */
export function touches(rule) {
  const out = new Set();
  for (const a of [...rule.then, ...rule.end]) out.add(a.type === 'switch' ? 'devices' : a.type === 'charge' ? 'battery' : a.type === 'message' ? 'messages' : 'history');
  return out;
}

/** The word shown beside a rule: what it is doing now. `bad` marks a failure. */
export function stateWord(r, paused) {
  if (!r.enabled) return { text: 'Off', quiet: true };
  if (paused) return { text: 'Paused', quiet: true };
  if (/^(Failed|Error)/.test(r.note || '')) return { text: 'Problem', bad: true };
  if (r.charging) return { text: r.atTarget ? 'At target' : 'Charging' };
  if (r.active) return { text: 'Active now' };
  return { text: 'Waiting', quiet: true };
}
