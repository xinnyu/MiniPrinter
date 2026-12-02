const app = getApp();
const {
  CHIP_TYPE_OPTIONS,
  DEVICE_NAME,
  estimateSignalLevel,
  formatBluetoothError,
} = require('../../utils/protocol');
const {
  deviceDistanceText,
  searchButtonDisabled,
  searchButtonPulseClass,
  searchButtonText,
} = require('../../utils/ui-state');

function isBluetoothAuthDenied(error) {
  if (!error) return false;
  const raw = String(error.errMsg || error.message || error).toLowerCase();
  return raw.includes('auth deny') || raw.includes('authorize') || raw.includes('permission');
}

Page({
  data: {
    deviceTypes: CHIP_TYPE_OPTIONS,
    deviceType: 'ESP32',
    deviceTypeIndex: 0,
    devices: [],
    isDiscovering: false,
    remainingSeconds: 0,
    searchButtonDisabled: false,
    searchButtonPulseClass: '',
    searchButtonText: searchButtonText(false, 0),
    connectionStatus: 'none',
    adapterAvailable: true,
    errorMessage: '',
    showOpenSetting: false,
    targetDeviceName: DEVICE_NAME,
    connectingDeviceId: '',
  },

  scheduleSearch() {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }
    this.searchTimer = setTimeout(() => {
      this.searchTimer = null;
      this.startAutoSearch();
    }, 500);
  },

  onLoad() {
    this.bluetooth = app.globalData.bluetooth;
    this.prevConnectionStatus = null;
    this.unsubscribe = this.bluetooth.subscribe((snapshot) => {
      const prevStatus = this.prevConnectionStatus;
      this.prevConnectionStatus = snapshot.connectionStatus;
      const deviceTypeIndex = this.data.deviceTypes.indexOf(snapshot.deviceType);
      const devices = (snapshot.devices || []).map((device) => ({
        ...device,
        distanceText: deviceDistanceText(device.distance),
        signalLevel: device.signalLevel || estimateSignalLevel(device.RSSI),
        isTarget: typeof device.isTarget === 'boolean' ? device.isTarget : (device.name === DEVICE_NAME),
      }));
      this.setData({
        deviceType: snapshot.deviceType,
        deviceTypeIndex: deviceTypeIndex >= 0 ? deviceTypeIndex : 0,
        devices,
        isDiscovering: snapshot.isDiscovering,
        remainingSeconds: snapshot.remainingSeconds,
        searchButtonDisabled: searchButtonDisabled(snapshot.isDiscovering, snapshot.remainingSeconds),
        searchButtonPulseClass: searchButtonPulseClass(snapshot.isDiscovering, snapshot.remainingSeconds),
        searchButtonText: searchButtonText(snapshot.isDiscovering, snapshot.remainingSeconds),
        connectionStatus: snapshot.connectionStatus,
        adapterAvailable: snapshot.adapterAvailable !== false,
        errorMessage: snapshot.lastError || (snapshot.adapterAvailable === false ? '请先开启手机蓝牙后再试' : this.data.errorMessage),
        connectingDeviceId: snapshot.connectionStatus === 'connecting' ? this.data.connectingDeviceId : '',
      });

      if (snapshot.connectionStatus === prevStatus) {
        return;
      }

      if (snapshot.connectionStatus === 'connected') {
        if (this.didRedirectToPrinter) return;
        this.didRedirectToPrinter = true;
        wx.hideLoading();
        wx.redirectTo({ url: '/pages/printer/printer' });
      } else if (snapshot.connectionStatus === 'connecting') {
        this.didRedirectToPrinter = false;
        wx.showLoading({ title: '正在连接' });
      } else if (snapshot.connectionStatus === 'failed') {
        this.didRedirectToPrinter = false;
        wx.hideLoading();
        if (prevStatus !== null) {
          wx.showToast({ title: '连接失败', icon: 'error' });
        }
      } else if (snapshot.connectionStatus === 'timedOut') {
        this.didRedirectToPrinter = false;
        wx.hideLoading();
        if (prevStatus !== null) {
          wx.showToast({ title: '连接超时', icon: 'error' });
        }
      } else if (snapshot.connectionStatus === 'none') {
        this.didRedirectToPrinter = false;
        wx.hideLoading();
      }
    });
    this.scheduleSearch();
  },

  onShow() {
    if (
      this.data.connectionStatus === 'connecting' ||
      this.data.isDiscovering ||
      this.searchTimer ||
      (this.data.devices && this.data.devices.length > 0)
    ) {
      return;
    }
    this.scheduleSearch();
  },

  onUnload() {
    wx.hideLoading();
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    if (this.unsubscribe) this.unsubscribe();
  },

  changeDeviceType(event) {
    const deviceType = this.data.deviceTypes[Number(event.detail.value)];
    this.bluetooth.setDeviceType(deviceType);
  },

  chooseChipType() {
    this.showDeviceTypeMenu();
  },

  showDeviceTypeMenu() {
    wx.showActionSheet({
      itemList: this.data.deviceTypes,
      success: (result) => {
        const deviceType = this.data.deviceTypes[result.tapIndex];
        if (deviceType) {
          this.bluetooth.setDeviceType(deviceType);
        }
      },
    });
  },

  openBluetoothSettings() {
    if (typeof wx.openSetting !== 'function') return;
    wx.openSetting({
      success: (result) => {
        if (result && result.authSetting && result.authSetting['scope.bluetooth']) {
          this.setData({ errorMessage: '', showOpenSetting: false });
          this.startSearch();
        }
      },
    });
  },

  async searchDevices() {
    if (searchButtonDisabled(this.data.isDiscovering, this.data.remainingSeconds)) return;
    await this.startSearch();
  },

  async startAutoSearch() {
    await this.startSearch();
  },

  async startSearch() {
    this.setData({ errorMessage: '', showOpenSetting: false });
    try {
      await this.bluetooth.search(5);
    } catch (error) {
      const errorMessage = formatBluetoothError(error);
      this.setData({
        errorMessage,
        showOpenSetting: isBluetoothAuthDenied(error),
      });
      console.error(error);
    }
  },

  async connectDevice(event) {
    if (this.data.connectionStatus === 'connecting') return;
    const device = this.data.devices[event.currentTarget.dataset.index];
    if (!device) return;
    this.setData({
      errorMessage: '',
      showOpenSetting: false,
      connectingDeviceId: device.deviceId || '',
    });
    try {
      await this.bluetooth.connect(device);
    } catch (error) {
      const errorMessage = formatBluetoothError(error);
      this.setData({
        errorMessage,
        showOpenSetting: isBluetoothAuthDenied(error),
        connectingDeviceId: '',
      });
      console.error(error);
    }
  },
});
