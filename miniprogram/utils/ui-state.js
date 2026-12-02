function searchButtonText(isDiscovering, remainingSeconds) {
  if (!searchButtonDisabled(isDiscovering, remainingSeconds)) return '搜索设备';
  const seconds = Math.max(0, Number(remainingSeconds) || 0);
  return `搜索中 ${seconds}秒`;
}

function searchButtonDisabled(isDiscovering, remainingSeconds) {
  return !!isDiscovering && Number(remainingSeconds) > 0;
}

function searchButtonPulseClass(isDiscovering, remainingSeconds) {
  return isDiscovering && Number(remainingSeconds) > 1 ? 'pulse' : '';
}

function deviceDistanceText(distance) {
  const value = Number.isFinite(Number(distance)) ? Number(distance) : -1;
  return `${value.toFixed(2)} m`;
}

function previewButtonClass(isPreview) {
  return isPreview ? 'active' : '';
}

function printerStatusItems(info = {}) {
  const connectionStatus = info.connectionStatus || 'error';
  const disconnected = connectionStatus === 'error';
  return [
    { key: 'connectionStatus', label: '连接', status: connectionStatus },
    { key: 'workingStatus', label: '工作', status: disconnected ? 'muted' : (info.workingStatus || 'error') },
    { key: 'paperStatus', label: '纸张', status: disconnected ? 'muted' : (info.paperStatus || 'error') },
  ];
}

module.exports = {
  deviceDistanceText,
  previewButtonClass,
  printerStatusItems,
  searchButtonDisabled,
  searchButtonPulseClass,
  searchButtonText,
};
