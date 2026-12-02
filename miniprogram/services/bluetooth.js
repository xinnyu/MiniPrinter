const protocol = require('../utils/protocol');
const {
  DEVICE_NAME,
  ERROR_INFO,
  asUint8Array,
  toArrayBuffer,
  parsePrinterInfo,
  createDensityCommand,
  chooseWriteType,
  getPrintRowGapMs,
  estimateDistance,
  getChipProfile,
  planBleWriteChunks,
} = protocol;

const DEFAULT_BLE_CHUNK_SIZE = 20;

function promisifyWx(name, options = {}) {
  return new Promise((resolve, reject) => {
    wx[name]({
      ...options,
      success: resolve,
      fail: reject,
    });
  });
}

class BluetoothPrinterService {
  constructor() {
    this.deviceType = wx.getStorageSync('selectedDeviceTypeKey') || 'ESP32';
    this.connectionStatus = 'none';
    this.devices = [];
    this.deviceId = '';
    this.writeCharacteristicId = '';
    this.writeType = undefined;
    this.writeProperties = {};
    this.notifyCharacteristicId = '';
    this.serviceId = '';
    this.hasPrinterInfo = false;
    this.info = { ...ERROR_INFO };
    this.listeners = new Set();
    this.discoveryTimer = null;
    this.discoveryInterval = null;
    this.disconnectTimer = null;
    this.initialized = false;
    this.isDiscovering = false;
    this.remainingSeconds = 0;
    this.discoveryListenerRegistered = false;
    this.maxChunkSize = DEFAULT_BLE_CHUNK_SIZE;
    this.initPromise = null;
  }

  get profile() {
    return getChipProfile(this.deviceType);
  }

  subscribe(listener) {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => this.listeners.delete(listener);
  }

  snapshot() {
    return {
      deviceType: this.deviceType,
      connectionStatus: this.connectionStatus,
      devices: this.devices,
      info: this.info,
      isDiscovering: this.isDiscovering,
      remainingSeconds: this.remainingSeconds,
    };
  }

  emit() {
    const snapshot = this.snapshot();
    this.listeners.forEach((listener) => listener(snapshot));
  }

  setDeviceType(type) {
    this.deviceType = type;
    wx.setStorageSync('selectedDeviceTypeKey', type);
    this.emit();
  }

  clearWritableState() {
    this.deviceId = '';
    this.serviceId = '';
    this.writeCharacteristicId = '';
    this.writeType = undefined;
    this.writeProperties = {};
    this.notifyCharacteristicId = '';
    this.hasPrinterInfo = false;
    this.maxChunkSize = DEFAULT_BLE_CHUNK_SIZE;
  }

  async initAdapter() {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        try {
          await promisifyWx('openBluetoothAdapter');
        } catch (error) {
          const message = String(error && (error.errMsg || error.message || error));
          if (!message.includes('already opened')) {
            throw error;
          }
        }
        wx.onBLEConnectionStateChange((event) => {
          if (event.deviceId === this.deviceId && !event.connected && this.hasPrinterInfo) {
            this.markFailed();
          }
        });
        wx.onBLECharacteristicValueChange((event) => this.handleNotify(event));
        this.initialized = true;
      })().finally(() => {
        this.initPromise = null;
      });
    }
    await this.initPromise;
  }

  async search(seconds = 5) {
    await this.initAdapter();
    const discoverySeconds = Math.max(0, Number(seconds) || 0);
    const wasDiscovering = this.isDiscovering;
    this.devices = [];
    if (!wasDiscovering) {
      this.isDiscovering = true;
      this.remainingSeconds = discoverySeconds;
    }
    this.emit();

    if (!this.discoveryListenerRegistered) {
      wx.onBluetoothDeviceFound((result) => {
        const found = result.devices || [];
        found.forEach((device) => this.addDevice(device));
      });
      this.discoveryListenerRegistered = true;
    }

    try {
      await promisifyWx('startBluetoothDevicesDiscovery', {
        allowDuplicatesKey: false,
      });
    } catch (error) {
      this.clearDiscoveryTimers();
      this.isDiscovering = false;
      this.remainingSeconds = 0;
      this.emit();
      throw error;
    }

    if (!wasDiscovering) {
      this.discoveryInterval = setInterval(() => {
        if (!this.isDiscovering) {
          this.clearDiscoveryTimers();
          return;
        }
        if (this.remainingSeconds > 0) {
          this.remainingSeconds = Math.max(0, this.remainingSeconds - 1);
          this.emit();
        } else {
          this.stopDiscovery();
        }
      }, 1000);

      this.discoveryTimer = setTimeout(() => {
        this.stopDiscovery();
      }, discoverySeconds > 0 ? (discoverySeconds + 1) * 1000 : 0);
    }
  }

  async stopDiscovery() {
    this.clearDiscoveryTimers();
    if (!this.isDiscovering && this.remainingSeconds === 0) return;
    this.isDiscovering = false;
    this.remainingSeconds = 0;
    try {
      await promisifyWx('stopBluetoothDevicesDiscovery');
    } catch (error) {
      console.warn('stopBluetoothDevicesDiscovery failed', error);
    }
    this.emit();
  }

  clearDiscoveryTimers() {
    clearTimeout(this.discoveryTimer);
    clearInterval(this.discoveryInterval);
    this.discoveryTimer = null;
    this.discoveryInterval = null;
  }

  addDevice(device) {
    const name = device.name || device.localName;
    if (!name) return;

    const existingIndex = this.devices.findIndex((item) => item.deviceId === device.deviceId);
    if (existingIndex >= 0) {
      return;
    }
    const distance = estimateDistance(device.RSSI);
    const next = {
      ...device,
      name,
      distance,
    };
    if (name === DEVICE_NAME) {
      this.devices.unshift(next);
    } else {
      const insertIndex = this.devices.findIndex((item) => item.distance > distance);
      if (insertIndex >= 0) this.devices.splice(insertIndex, 0, next);
      else this.devices.push(next);
    }
    this.emit();
  }

  async connect(device) {
    if ((device.name || device.localName) !== DEVICE_NAME) {
      wx.showToast({ title: `请选择设备名称为 ${DEVICE_NAME} 的设备`, icon: 'none' });
      return;
    }

    this.clearWritableState();
    this.connectionStatus = 'connecting';
    this.emit();
    this.resetDisconnectTimer();

    try {
      await this.initAdapter();
    } catch (error) {
      this.markFailed();
      throw error;
    }

    try {
      await promisifyWx('createBLEConnection', { deviceId: device.deviceId, timeout: 10000 });
      this.deviceId = device.deviceId;
      this.connectionStatus = 'connected';
      this.emit();
      await this.trySetMtu();
      const didBindCharacteristics = await this.bindCharacteristics();
      if (didBindCharacteristics) {
        this.emit();
      }
    } catch (error) {
      this.markFailed();
      throw error;
    }
  }

  async bindCharacteristics() {
    const servicesResult = await promisifyWx('getBLEDeviceServices', { deviceId: this.deviceId });
    const service = servicesResult.services.find(
      (item) => item.uuid.toUpperCase() === this.profile.serviceUUID.toUpperCase()
    );
    if (!service) return false;
    this.serviceId = service.uuid;

    const characteristicsResult = await promisifyWx('getBLEDeviceCharacteristics', {
      deviceId: this.deviceId,
      serviceId: this.serviceId,
    });

    const notify = characteristicsResult.characteristics.find(
      (item) => item.uuid.toUpperCase() === this.profile.notifyUUID.toUpperCase()
    );
    const write = characteristicsResult.characteristics.find(
      (item) => item.uuid.toUpperCase() === this.profile.writeUUID.toUpperCase()
    );

    if (!notify && !write) return false;

    if (write) {
      this.writeCharacteristicId = write.uuid;
      this.writeProperties = write.properties || {};
      this.writeType = chooseWriteType(write.properties || {});
    }

    if (notify) {
      const notifyProperties = notify.properties || {};
      this.notifyCharacteristicId = notify.uuid;

      if (notifyProperties.notify) {
        await promisifyWx('notifyBLECharacteristicValueChange', {
          deviceId: this.deviceId,
          serviceId: this.serviceId,
          characteristicId: this.notifyCharacteristicId,
          state: true,
        });
      }

      if (notifyProperties.read) {
        try {
          await promisifyWx('readBLECharacteristicValue', {
            deviceId: this.deviceId,
            serviceId: this.serviceId,
            characteristicId: this.notifyCharacteristicId,
          });
        } catch (error) {
          console.warn('readBLECharacteristicValue failed', error);
        }
      }
    }
    return true;
  }

  async trySetMtu() {
    if (typeof wx.setBLEMTU !== 'function') return;
    try {
      const result = await promisifyWx('setBLEMTU', {
        deviceId: this.deviceId,
        mtu: 185,
      });
      const mtu = result.mtu || 185;
      this.maxChunkSize = Math.max(DEFAULT_BLE_CHUNK_SIZE, mtu - 3);
    } catch (error) {
      this.maxChunkSize = DEFAULT_BLE_CHUNK_SIZE;
      console.warn('setBLEMTU failed, using 20-byte chunks', error);
    }
  }

  handleNotify(event) {
    if (event.deviceId !== this.deviceId) return;
    if (this.notifyCharacteristicId) {
      if (!event.characteristicId) return;
      if (event.characteristicId.toUpperCase() !== this.notifyCharacteristicId.toUpperCase()) {
        return;
      }
    }
    this.hasPrinterInfo = true;
    this.connectionStatus = 'connected';
    this.resetDisconnectTimer();
    try {
      this.info = parsePrinterInfo(event.value);
    } catch (error) {
      console.warn('Invalid printer notify payload', error, asUint8Array(event.value));
    }
    this.emit();
  }

  resetDisconnectTimer() {
    clearTimeout(this.disconnectTimer);
    this.disconnectTimer = setTimeout(() => {
      this.connectionStatus = 'timedOut';
      this.hasPrinterInfo = false;
      this.emit();
    }, 15000);
  }

  markFailed() {
    clearTimeout(this.disconnectTimer);
    this.connectionStatus = 'failed';
    this.clearWritableState();
    this.info = { ...ERROR_INFO };
    this.emit();
  }

  async disconnect() {
    clearTimeout(this.disconnectTimer);
    try {
      if (this.deviceId) {
        await promisifyWx('closeBLEConnection', { deviceId: this.deviceId });
      }
    } catch (error) {
      console.warn('closeBLEConnection failed', error);
    } finally {
      this.connectionStatus = 'none';
      this.clearWritableState();
      this.info = { ...ERROR_INFO };
      this.emit();
    }
  }

  async writeBytes(bytes, options = {}) {
    if (!this.deviceId || !this.hasPrinterInfo || !this.serviceId || !this.writeCharacteristicId) {
      return;
    }
    const data = asUint8Array(bytes);
    const chunks = planBleWriteChunks(data, this.maxChunkSize);
    const writeType = chooseWriteType(this.writeProperties, {
      withResponse: options.withResponse,
    });
    if (!writeType) {
      return;
    }
    for (let index = 0; index < chunks.length; index += 1) {
      const chunk = chunks[index];
      try {
        await promisifyWx('writeBLECharacteristicValue', {
          deviceId: this.deviceId,
          serviceId: this.serviceId,
          characteristicId: this.writeCharacteristicId,
          value: toArrayBuffer(chunk),
          writeType,
        });
      } catch (error) {
        console.warn('writeBLECharacteristicValue failed', error);
        if (options.withResponse) {
          await protocol.delay(1000);
        }
      }
      if (index < chunks.length - 1) {
        await protocol.delay(2);
      }
    }
  }

  async sendDensity(density) {
    await this.writeBytes(createDensityCommand(density));
  }

  async sendRows(rows, options = {}) {
    const rowGapMs = getPrintRowGapMs(options, this.deviceType);
    for (let index = 0; index < rows.length; index += 1) {
      await this.writeBytes(rows[index], options);
      if (rowGapMs > 0) {
        await protocol.delay(rowGapMs);
      }
    }
  }

  async sendPrintPayload(rows, options = {}) {
    return this.sendRows(rows, options);
  }
}

module.exports = BluetoothPrinterService;
