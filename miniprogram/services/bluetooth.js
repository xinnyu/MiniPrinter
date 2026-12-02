const protocol = require('../utils/protocol');
const {
  DEVICE_NAME,
  ERROR_INFO,
  PRINT_CANCELLED_CODE,
  BLE_DISCONNECTED_CODE,
  asUint8Array,
  toArrayBuffer,
  parsePrinterInfo,
  createDensityCommand,
  chooseWriteType,
  getPrintRowGapMs,
  estimateDistance,
  estimateSignalLevel,
  getChipProfile,
  getAdvertisedDeviceName,
  planBleWriteChunks,
  createProtocolError,
  formatBluetoothError,
} = protocol;

const DEFAULT_BLE_CHUNK_SIZE = 20;
const IDLE_PRINT_PROGRESS = {
  active: false,
  sentRows: 0,
  totalRows: 0,
  percent: 0,
};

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
    this.connectedDeviceName = '';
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
    this.adapterStateListenerRegistered = false;
    this.adapterAvailable = true;
    this.lastError = '';
    this.maxChunkSize = DEFAULT_BLE_CHUNK_SIZE;
    this.initPromise = null;
    this.printJobId = 0;
    this.isPrinting = false;
    this.printProgress = { ...IDLE_PRINT_PROGRESS };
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
      connectedDeviceId: this.deviceId,
      connectedDeviceName: this.connectedDeviceName,
      adapterAvailable: this.adapterAvailable,
      lastError: this.lastError,
      isPrinting: this.isPrinting,
      printProgress: { ...this.printProgress },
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
    this.connectedDeviceName = '';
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
          this.adapterAvailable = true;
          this.lastError = '';
        } catch (error) {
          const message = String(error && (error.errMsg || error.message || error));
          if (!message.includes('already opened')) {
            this.adapterAvailable = false;
            this.lastError = formatBluetoothError(error);
            throw error;
          }
          this.adapterAvailable = true;
          this.lastError = '';
        }
        wx.onBLEConnectionStateChange((event) => {
          if (event.deviceId === this.deviceId && !event.connected && this.hasPrinterInfo) {
            this.markFailed();
          }
        });
        wx.onBLECharacteristicValueChange((event) => this.handleNotify(event));
        if (!this.adapterStateListenerRegistered && typeof wx.onBluetoothAdapterStateChange === 'function') {
          wx.onBluetoothAdapterStateChange((event) => {
            const available = Boolean(event && event.available);
            this.adapterAvailable = available;
            if (!available) {
              this.lastError = '请先开启手机蓝牙后再试';
              if (this.isDiscovering) {
                this.clearDiscoveryTimers();
                this.isDiscovering = false;
                this.remainingSeconds = 0;
              }
              if (this.deviceId || this.connectionStatus === 'connected' || this.connectionStatus === 'connecting') {
                this.markFailed();
              } else {
                this.emit();
              }
            } else {
              this.lastError = '';
              this.emit();
            }
          });
          this.adapterStateListenerRegistered = true;
        }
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
    if (this.connectionStatus === 'failed' || this.connectionStatus === 'timedOut') {
      this.connectionStatus = 'none';
      this.lastError = '';
    }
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
    const name = getAdvertisedDeviceName(device);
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
      signalLevel: estimateSignalLevel(device.RSSI),
      isTarget: name === DEVICE_NAME,
    };
    this.devices.push(next);
    this.devices.sort((a, b) => {
      if (a.isTarget !== b.isTarget) return a.isTarget ? -1 : 1;
      const distA = Number.isFinite(a.distance) && a.distance >= 0 ? a.distance : Number.MAX_SAFE_INTEGER;
      const distB = Number.isFinite(b.distance) && b.distance >= 0 ? b.distance : Number.MAX_SAFE_INTEGER;
      return distA - distB;
    });
    this.emit();
  }

  async connect(device) {
    const deviceName = getAdvertisedDeviceName(device);
    if (deviceName !== DEVICE_NAME) {
      wx.showToast({ title: `请选择设备名称为 ${DEVICE_NAME} 的设备`, icon: 'none' });
      return;
    }
    if (this.connectionStatus === 'connecting') {
      return;
    }

    this.cancelPrint();
    this.clearWritableState();
    this.lastError = '';
    this.connectionStatus = 'connecting';
    this.emit();
    this.resetDisconnectTimer();

    try {
      await this.initAdapter();
    } catch (error) {
      this.lastError = formatBluetoothError(error);
      this.markFailed();
      throw error;
    }

    try {
      await promisifyWx('createBLEConnection', { deviceId: device.deviceId, timeout: 10000 });
      this.deviceId = device.deviceId;
      this.connectedDeviceName = deviceName;
      this.connectionStatus = 'connected';
      this.emit();
      await this.trySetMtu();
      const didBindCharacteristics = await this.bindCharacteristics();
      if (didBindCharacteristics) {
        this.emit();
      }
    } catch (error) {
      this.lastError = formatBluetoothError(error);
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
      this.info = { ...ERROR_INFO };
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

  cancelPrint() {
    this.printJobId += 1;
    if (this.isPrinting || this.printProgress.active) {
      this.isPrinting = false;
      this.printProgress = { ...IDLE_PRINT_PROGRESS };
      this.emit();
    }
  }

  async disconnect() {
    clearTimeout(this.disconnectTimer);
    this.cancelPrint();
    try {
      if (this.deviceId) {
        await promisifyWx('closeBLEConnection', { deviceId: this.deviceId });
      }
    } catch (error) {
      console.warn('closeBLEConnection failed', error);
    } finally {
      this.connectionStatus = 'none';
      this.lastError = '';
      this.clearWritableState();
      this.info = { ...ERROR_INFO };
      this.emit();
    }
  }

  isWritable() {
    return Boolean(this.deviceId && this.hasPrinterInfo && this.serviceId && this.writeCharacteristicId);
  }

  async writeBytes(bytes, options = {}) {
    if (options.jobId != null && options.jobId !== this.printJobId) {
      throw createProtocolError(PRINT_CANCELLED_CODE, 'Print cancelled');
    }
    if (!this.isWritable()) {
      if (options.startedWritable) {
        throw createProtocolError(BLE_DISCONNECTED_CODE, 'Bluetooth disconnected during transfer');
      }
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
    const configuredRetries = Number(options.retries || 0);
    for (let index = 0; index < chunks.length; index += 1) {
      if (options.jobId != null && options.jobId !== this.printJobId) {
        throw createProtocolError(PRINT_CANCELLED_CODE, 'Print cancelled');
      }
      if (!this.isWritable()) {
        if (options.startedWritable) {
          throw createProtocolError(BLE_DISCONNECTED_CODE, 'Bluetooth disconnected during transfer');
        }
        return;
      }
      const chunk = chunks[index];
      const maxRetries = configuredRetries > 0 ? configuredRetries : (options.retryOnBusy ? 2 : 0);
      let attempt = 0;
      let lastError = null;
      while (attempt <= maxRetries) {
        try {
          await promisifyWx('writeBLECharacteristicValue', {
            deviceId: this.deviceId,
            serviceId: this.serviceId,
            characteristicId: this.writeCharacteristicId,
            value: toArrayBuffer(chunk),
            writeType,
          });
          lastError = null;
          break;
        } catch (error) {
          lastError = error;
          const errCode = Number(error && error.errCode);
          const canRetry = attempt < maxRetries && (configuredRetries > 0 || errCode === 10008);
          if (!canRetry) {
            break;
          }
          attempt += 1;
          await protocol.delay(15);
          if (options.jobId != null && options.jobId !== this.printJobId) {
            throw createProtocolError(PRINT_CANCELLED_CODE, 'Print cancelled');
          }
          if (!this.isWritable()) {
            throw createProtocolError(BLE_DISCONNECTED_CODE, 'Bluetooth disconnected during transfer');
          }
        }
      }
      if (lastError) {
        console.warn('writeBLECharacteristicValue failed', lastError);
        if (options.throwOnWriteError) {
          throw lastError;
        }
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
    if (!this.isWritable()) {
      throw createProtocolError(BLE_DISCONNECTED_CODE, 'Bluetooth is not connected');
    }
    await this.writeBytes(createDensityCommand(density), { startedWritable: true });
  }

  async sendRows(rows, options = {}) {
    const totalRows = Array.isArray(rows) ? rows.length : 0;
    const rowGapMs = getPrintRowGapMs(options, this.deviceType);
    const startedWritable = this.isWritable();
    if (totalRows > 0 && !startedWritable) {
      throw createProtocolError(BLE_DISCONNECTED_CODE, 'Bluetooth is not connected');
    }
    const jobId = ++this.printJobId;

    this.isPrinting = totalRows > 0;
    this.printProgress = {
      active: totalRows > 0,
      sentRows: 0,
      totalRows,
      percent: 0,
    };
    if (totalRows > 0 && typeof options.onProgress === 'function') {
      options.onProgress({ ...this.printProgress });
    }
    this.emit();

    try {
      for (let index = 0; index < totalRows; index += 1) {
        if (this.printJobId !== jobId) {
          throw createProtocolError(PRINT_CANCELLED_CODE, 'Print cancelled');
        }
        if (startedWritable && !this.isWritable()) {
          throw createProtocolError(BLE_DISCONNECTED_CODE, 'Bluetooth disconnected during transfer');
        }
        await this.writeBytes(rows[index], {
          ...options,
          jobId,
          startedWritable,
        });
        const sentRows = index + 1;
        const percent = Math.min(100, Math.round((sentRows / totalRows) * 100));
        this.printProgress = {
          active: true,
          sentRows,
          totalRows,
          percent,
        };
        if (typeof options.onProgress === 'function') {
          options.onProgress({ ...this.printProgress });
        }
        if (sentRows === totalRows || sentRows === 1 || sentRows % 16 === 0) {
          if (this.disconnectTimer) {
            this.resetDisconnectTimer();
          }
          this.emit();
        }
        if (rowGapMs > 0) {
          if (this.printJobId !== jobId) {
            throw createProtocolError(PRINT_CANCELLED_CODE, 'Print cancelled');
          }
          await protocol.delay(rowGapMs);
        }
      }
    } finally {
      if (this.printJobId === jobId) {
        this.isPrinting = false;
        this.printProgress = { ...IDLE_PRINT_PROGRESS };
        this.emit();
      }
    }
  }

  async sendPrintPayload(rows, options = {}) {
    return this.sendRows(rows, options);
  }
}

module.exports = BluetoothPrinterService;
