# MiniPrinter

## 小智&阿奇 联合出品 迷你打印机项目 iOS APP

## 微信小程序版

小程序实现位于 `miniprogram/`，根目录保留 `app.json`、`app.js`、`app.wxss`、`sitemap.json` 兼容微信开发者工具入口。

本地验证：

```bash
npm test
npm run verify:local
npm run devtools:islogin
npm run devtools:open
```

当前 `project.config.json` 使用占位 AppID `touristappid`。微信开发者工具可以打开项目，但预览/上传需要真实有效的小程序 AppID。

拿到 AppID 后用环境变量临时注入，脚本会在预览/上传结束后恢复 `project.config.json` 和 `project.private.config.json`，避免把本地配置污染成某个测试 AppID：

```bash
MINIPROGRAM_APPID=wx1234567890abcdef npm run verify
MINIPROGRAM_APPID=wx1234567890abcdef npm run devtools:preview
MINIPROGRAM_APPID=wx1234567890abcdef UPLOAD_VERSION=0.1.0 UPLOAD_DESC="MiniPrinter mini program" npm run devtools:upload
```

如果要在统一验收命令里同时上传版本，显式打开上传：

```bash
MINIPROGRAM_APPID=wx1234567890abcdef VERIFY_UPLOAD=1 UPLOAD_VERSION=0.1.0 UPLOAD_DESC="MiniPrinter mini program" npm run verify
```

真机打印还需要实际蓝牙打印机验证。建议按下面顺序过一遍：

1. 扫描并连接名为 `Mini-Printer` 的设备，分别验证 ESP32 / STM32 芯片类型。
2. 确认连接后状态栏能刷新连接、工作、纸张、电量和温度。
3. 从相机、相册、空白图片三种入口进入图片编辑器。
4. 验证编辑器的裁剪、旋转、涂鸦、马赛克、滤镜、亮度/对比度/饱和度、文字和 18 个贴纸。
5. 回到打印页后验证普通预览、文本模式、阈值滑动、高质量/高效模式切换。
6. 切换高/中/低打印密度，确认设备响应。
7. 实际打印一张图，确认下发过程、缺纸提示、断连/超时提示和打印结果。
