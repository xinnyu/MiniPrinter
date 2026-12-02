const BluetoothPrinterService = require('./services/bluetooth');
const protocol = require('./utils/protocol');

App({
  globalData: {
    bluetooth: null,
    printerInfo: protocol.ERROR_INFO,
    currentImagePath: '',
    editedImagePath: '',
    editorBaseImagePath: '',
    editorDraft: null,
  },

  onLaunch() {
    this.globalData.bluetooth = new BluetoothPrinterService();
  },
});
