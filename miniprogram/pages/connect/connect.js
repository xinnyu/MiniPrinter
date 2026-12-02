const app = getApp();
const { CHIP_TYPE_OPTIONS } = require('../../utils/protocol');
const {
  deviceDistanceText,
  searchButtonDisabled,
  searchButtonPulseClass,
  searchButtonText,
} = require('../../utils/ui-state');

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
  },

  scheduleSearch() {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }
    this.searchTimer = setTimeout(() => this.startAutoSearch(), 500);
  },

  onLoad() {
    this.bluetooth = app.globalData.bluetooth;
    this.unsubscribe = this.bluetooth.subscribe((snapshot) => {
      const deviceTypeIndex = this.data.deviceTypes.indexOf(snapshot.deviceType);
      this.setData({
        deviceType: snapshot.deviceType,
        deviceTypeIndex: deviceTypeIndex >= 0 ? deviceTypeIndex : 0,
        devices: snapshot.devices.map((device) => ({
          ...device,
          distanceText: deviceDistanceText(device.distance),
        })),
        isDiscovering: snapshot.isDiscovering,
        remainingSeconds: snapshot.remainingSeconds,
        searchButtonDisabled: searchButtonDisabled(snapshot.isDiscovering, snapshot.remainingSeconds),
        searchButtonPulseClass: searchButtonPulseClass(snapshot.isDiscovering, snapshot.remainingSeconds),
        searchButtonText: searchButtonText(snapshot.isDiscovering, snapshot.remainingSeconds),
        connectionStatus: snapshot.connectionStatus,
      });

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
        wx.showToast({ title: '连接失败', icon: 'error' });
      } else if (snapshot.connectionStatus === 'timedOut') {
        this.didRedirectToPrinter = false;
        wx.hideLoading();
        wx.showToast({ title: '连接超时', icon: 'error' });
      } else if (snapshot.connectionStatus === 'none') {
        this.didRedirectToPrinter = false;
        wx.hideLoading();
      }
    });
    this.scheduleSearch();
  },

  onShow() {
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

  async searchDevices() {
    if (searchButtonDisabled(this.data.isDiscovering, this.data.remainingSeconds)) return;
    await this.startSearch();
  },

  async startAutoSearch() {
    await this.startSearch();
  },

  async startSearch() {
    try {
      await this.bluetooth.search(5);
    } catch (error) {
      console.error(error);
    }
  },

  async connectDevice(event) {
    const device = this.data.devices[event.currentTarget.dataset.index];
    try {
      await this.bluetooth.connect(device);
    } catch (error) {
      console.error(error);
    }
  },
});
