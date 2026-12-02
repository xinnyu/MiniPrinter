const DEVICE_NAME = 'Mini-Printer';
const CHIP_TYPE_OPTIONS = ['STM32', 'ESP32'];
const PRINT_CANCELLED_CODE = 'PRINT_CANCELLED';
const BLE_DISCONNECTED_CODE = 'BLE_DISCONNECTED';

const BLE_ERROR_MESSAGES = {
  10000: '蓝牙适配器尚未初始化',
  10001: '请先开启手机蓝牙后再试',
  10002: '未找到指定打印机设备',
  10003: '蓝牙连接失败，请靠近打印机后重试',
  10004: '未找到打印机蓝牙服务，请确认芯片类型',
  10005: '未找到打印机蓝牙特征通道',
  10006: '打印机蓝牙连接已断开',
  10007: '当前蓝牙特征不支持该操作',
  10008: '蓝牙传输通道繁忙，请稍后重试',
  10009: '当前系统版本不支持低功耗蓝牙',
  10012: '蓝牙连接超时，请确认打印机已开机',
  10013: '设备标识无效，请重新扫描',
};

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

function decodeUtf8Bytes(bytes) {
  const input = asUint8Array(bytes);
  let result = '';
  let index = 0;

  while (index < input.length) {
    const byte1 = input[index];
    if (byte1 === 0) break;
    if (byte1 < 0x80) {
      result += String.fromCharCode(byte1);
      index += 1;
    } else if ((byte1 & 0xe0) === 0xc0 && index + 1 < input.length) {
      const byte2 = input[index + 1];
      result += String.fromCharCode(((byte1 & 0x1f) << 6) | (byte2 & 0x3f));
      index += 2;
    } else if ((byte1 & 0xf0) === 0xe0 && index + 2 < input.length) {
      const byte2 = input[index + 1];
      const byte3 = input[index + 2];
      result += String.fromCharCode(
        ((byte1 & 0x0f) << 12) | ((byte2 & 0x3f) << 6) | (byte3 & 0x3f)
      );
      index += 3;
    } else {
      index += 1;
    }
  }

  return result;
}

function parseAdvertisedName(advertisData) {
  if (!advertisData) return '';
  const bytes = asUint8Array(advertisData);
  let offset = 0;
  let shortName = '';

  while (offset < bytes.length) {
    const length = bytes[offset];
    if (length === 0 || offset + length >= bytes.length) break;
    const adType = bytes[offset + 1];
    const payload = bytes.slice(offset + 2, offset + 1 + length);
    if (adType === 0x09) {
      const name = decodeUtf8Bytes(payload).trim();
      if (name) return name;
    } else if (adType === 0x08 && !shortName) {
      shortName = decodeUtf8Bytes(payload).trim();
    }
    offset += length + 1;
  }

  return shortName;
}

function getAdvertisedDeviceName(device = {}) {
  const direct = String(device.name || device.localName || '').trim();
  if (direct) return direct;
  return parseAdvertisedName(device.advertisData);
}

function estimateSignalLevel(rssi) {
  const value = Number(rssi);
  if (!Number.isFinite(value) || value === 0 || value > 0) return 1;
  if (value >= -58) return 4;
  if (value >= -70) return 3;
  if (value >= -82) return 2;
  return 1;
}

function createProtocolError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function formatBluetoothError(error) {
  if (!error) return '蓝牙操作失败，请稍后重试';
  if (error.code === PRINT_CANCELLED_CODE) return '已取消打印';
  if (error.code === BLE_DISCONNECTED_CODE) return '蓝牙已断开，打印已中止';

  const errCode = Number(error.errCode != null ? error.errCode : error.errno);
  if (Number.isFinite(errCode) && BLE_ERROR_MESSAGES[errCode]) {
    return BLE_ERROR_MESSAGES[errCode];
  }

  const rawMessage = String(error.errMsg || error.message || error);
  const lower = rawMessage.toLowerCase();
  if (lower.includes('auth deny') || lower.includes('authorize') || lower.includes('permission')) {
    return '未授予蓝牙权限，请在微信设置中开启蓝牙权限';
  }
  if (lower.includes('location')) {
    return '请开启手机定位服务以搜索蓝牙打印机';
  }
  if (lower.includes('not available') || lower.includes('powered off')) {
    return '请先开启手机蓝牙后再试';
  }
  if (lower.includes('timeout')) {
    return '蓝牙连接超时，请确认打印机已开机';
  }
  if (lower.includes('disconnect')) {
    return '打印机蓝牙连接已断开';
  }
  return '蓝牙操作失败，请检查打印机电源后重试';
}

module.exports = {
  DEVICE_NAME,
  CHIP_TYPE_OPTIONS,
  CHIP_PROFILES,
  ERROR_INFO,
  PRINT_CANCELLED_CODE,
  BLE_DISCONNECTED_CODE,
  BLE_ERROR_MESSAGES,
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
  estimateSignalLevel,
  getChipProfile,
  parseAdvertisedName,
  getAdvertisedDeviceName,
  createProtocolError,
  formatBluetoothError,
};
