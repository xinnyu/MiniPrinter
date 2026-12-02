const DEVICE_NAME = 'Mini-Printer';
const CHIP_TYPE_OPTIONS = ['STM32', 'ESP32'];

const CHIP_PROFILES = {
  STM32: {
    label: 'STM32',
    serviceUUID: '6E400001-B5A3-F393-E0A9-E50E24DCCA9E',
    writeUUID: '6E400002-B5A3-F393-E0A9-E50E24DCCA9E',
    notifyUUID: '6E400003-B5A3-F393-E0A9-E50E24DCCA9E',
    writeGapMs: 20,
  },
  ESP32: {
    label: 'ESP32',
    serviceUUID: '4fafc201-1fb5-459e-8fcc-c5c9c331914b',
    writeUUID: 'beb5483e-36e1-4688-b7f5-ea07361b26a8',
    notifyUUID: 'beb5483e-36e1-4688-b7f5-ea07361b26a8',
    writeGapMs: 10,
  },
};

const ERROR_INFO = {
  connectionStatus: 'error',
  workingStatus: 'error',
  paperStatus: 'error',
  battery: 100,
  temperature: 100,
};

function asUint8Array(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array(value);
}

function toArrayBuffer(bytes) {
  const view = asUint8Array(bytes);
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
}

function parsePrinterInfo(data) {
  const bytes = asUint8Array(data);
  if (bytes.length < 4) {
    throw new Error('Printer info requires at least 4 bytes');
  }

  const battery = bytes[0];
  if (battery < 0 || battery > 100) {
    throw new Error(`Invalid battery value: ${battery}`);
  }

  return {
    connectionStatus: 'good',
    workingStatus: bytes[3] !== 0 ? 'blinking' : 'good',
    paperStatus: bytes[2] !== 1 ? 'good' : 'error',
    battery,
    temperature: bytes[1],
  };
}

function createDensityCommand(density) {
  const level = density === '高' ? 0x03 : density === '中' ? 0x02 : 0x01;
  return new Uint8Array([0xa5, 0xa5, 0xa5, 0xa5, level]);
}

function createStartPrintCommand() {
  return new Uint8Array([0xa6, 0xa6, 0xa6, 0xa6, 0x01]);
}

function buildPrintPayload(rows) {
  return rows.concat([createStartPrintCommand()]);
}

function planBleWriteChunks(bytes, maxChunkSize) {
  const data = asUint8Array(bytes);
  const chunkSize = Math.max(1, Number(maxChunkSize || 20));
  const chunks = [];

  for (let offset = 0; offset < data.length; offset += chunkSize) {
    chunks.push(data.slice(offset, offset + chunkSize));
  }

  return chunks;
}

function chooseWriteType(properties = {}, options = {}) {
  if (options.withResponse) return properties.write ? 'write' : undefined;
  if (properties.writeWithoutResponse) return 'writeNoResponse';
  return undefined;
}

function getPrintRowGapMs(options = {}, deviceType = 'ESP32') {
  if (options.withResponse) return 0;
  const profile = getChipProfile(deviceType);
  return profile.writeGapMs;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function estimateDistance(rssi, txPower = -59) {
  if (!rssi) return -1;
  const ratio = rssi / txPower;
  if (ratio < 1) return Math.pow(ratio, 10);
  return 0.89976 * Math.pow(ratio, 7.7095) + 0.111;
}

function getChipProfile(type) {
  return CHIP_PROFILES[type] || CHIP_PROFILES.ESP32;
}

module.exports = {
  DEVICE_NAME,
  CHIP_TYPE_OPTIONS,
  CHIP_PROFILES,
  ERROR_INFO,
  asUint8Array,
  toArrayBuffer,
  parsePrinterInfo,
  createDensityCommand,
  createStartPrintCommand,
  buildPrintPayload,
  planBleWriteChunks,
  chooseWriteType,
  getPrintRowGapMs,
  delay,
  estimateDistance,
  getChipProfile,
};
