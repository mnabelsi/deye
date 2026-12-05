'use strict';

// Modbus RTU frames for the one inverter setting DeyeCloud has no command of its own for: the
// generator charge current. They go through DeyeCloud's /order/customControl, the same route as
// the Deye app's "Customized Command".
//
// Registers, from Deye's "Modbus RTU Protocol" V118 for these inverters and checked against a read
// of the owner's inverter (which answered 50, 30, 49.00 V, 80, 48, matching the Deye app):
//   226  Generator charging starting capacity point   %
//   227  Generator charges the battery current        A   read and write, [0, 185]
//   228  Grid charging start voltage point            0.01 V
//   229  Grid charging start capacity point           %
//   230  Grid charge the battery current              A
// The protocol has two functions: 0x03 reads registers, 0x10 writes them. This module only ever
// writes register 227.

const ADDRESS = 0x01;
const READ_START = 226;
const READ_COUNT = 5;
const GEN_CHARGE_AMPERE = 227;
const MAX_AMPS = 185;

function crc16(bytes) {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc;
}

const hex = (bytes) => Buffer.from(bytes).toString('hex').toUpperCase();
const word = (n) => [(n >> 8) & 0xff, n & 0xff];

/** The bytes with their checksum, as the hex text DeyeCloud takes. */
function frame(bytes) {
  const crc = crc16(bytes);
  return hex([...bytes, crc & 0xff, crc >> 8]);
}

/** Reads registers 226 to 230. */
const readFrame = () => frame([ADDRESS, 0x03, ...word(READ_START), ...word(READ_COUNT)]);

/** Sets the generator charge current, in amps. */
function writeFrame(amps) {
  if (!Number.isInteger(amps) || amps < 0 || amps > MAX_AMPS) throw new Error(`Generator charge current must be a whole number from 0 to ${MAX_AMPS} A`);
  return frame([ADDRESS, 0x10, ...word(GEN_CHARGE_AMPERE), ...word(1), 2, ...word(amps)]);
}

/** Everything a finished order says, as one upper-case string without spaces. */
function resultText(order) {
  return [order && order.orderResult, order && order.analysisResult]
    .filter((x) => x !== undefined && x !== null)
    .map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
    .join(' ')
    .toUpperCase()
    .replace(/\s+/g, '');
}

const shown = (text) => (text ? `"${text.slice(0, 120)}"` : 'nothing');

/** Finds a frame that starts with `head` and is `length` bytes long with a correct checksum. */
function findFrame(text, head, length) {
  for (let at = text.indexOf(head); at !== -1; at = text.indexOf(head, at + 1)) {
    const part = text.slice(at, at + length * 2);
    if (part.length !== length * 2 || !/^[0-9A-F]+$/.test(part)) continue;
    const bytes = [...Buffer.from(part, 'hex')];
    const crc = crc16(bytes.slice(0, -2));
    if (bytes[length - 2] === (crc & 0xff) && bytes[length - 1] === crc >> 8) return bytes;
  }
  return null;
}

function refusal(text, fn) {
  const bytes = findFrame(text, hex([ADDRESS, fn | 0x80]), 5);
  return bytes ? `The inverter refused the command (Modbus exception ${bytes[2]})` : null;
}

/** The five registers of a read, from the order DeyeCloud returned; throws when there is no valid answer. */
function parseRead(order) {
  const text = resultText(order);
  const bytes = findFrame(text, hex([ADDRESS, 0x03, READ_COUNT * 2]), 3 + READ_COUNT * 2 + 2);
  if (!bytes) throw new Error(refusal(text, 0x03) || `No Modbus answer in what DeyeCloud returned: ${shown(text)}`);
  const v = Array.from({ length: READ_COUNT }, (_, i) => (bytes[3 + i * 2] << 8) | bytes[4 + i * 2]);
  return {
    genChargeStart: v[0],
    genChargeAmpere: v[1],
    gridChargeStartVolts: v[2] / 100,
    gridChargeStart: v[3],
    gridChargeAmpere: v[4],
    reply: hex(bytes),
  };
}

/** Throws unless the order holds the inverter's confirmation of a write to the generator charge current. */
function checkWrite(order) {
  const text = resultText(order);
  if (findFrame(text, hex([ADDRESS, 0x10, ...word(GEN_CHARGE_AMPERE), ...word(1)]), 8)) return;
  throw new Error(refusal(text, 0x10) || `The inverter did not confirm the change. DeyeCloud returned: ${shown(text)}`);
}

module.exports = { MAX_AMPS, readFrame, writeFrame, parseRead, checkWrite, crc16 };
