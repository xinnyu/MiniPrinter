const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const protocol = require('../miniprogram/utils/protocol');
const image = require('../miniprogram/utils/image');

const projectRoot = path.resolve(__dirname, '..');

function buildTestFixtures() {
  // Fixture A: 16x12 mixed gradient + crisp text-like strokes + boundary pixels
  const smallW = 16;
  const smallH = 12;
  const smallPixels = [];
  for (let y = 0; y < smallH; y += 1) {
    for (let x = 0; x < smallW; x += 1) {
      let v = (x * 17 + y * 21) % 256;
      if (y >= 3 && y <= 8 && (x === 4 || x === 5 || x === 11)) v = 12;
      if (y === 5 && x >= 4 && x <= 11) v = 18;
      if (y === 0 && x === 0) v = 0;
      if (y === smallH - 1 && x === smallW - 1) v = 255;
      smallPixels.push(v);
    }
  }

  // Fixture B: 384x24 real thermal print width (48 bytes per row) with smooth ramps,
  // checkerboard, text edge blocks, and boundary values.
  const fullW = 384;
  const fullH = 24;
  const fullPixels = [];
  for (let y = 0; y < fullH; y += 1) {
    for (let x = 0; x < fullW; x += 1) {
      let v;
      if (y < 8) {
        v = Math.floor((x * 255) / (fullW - 1));
      } else if (y < 16) {
        // High contrast text-like bars inside mid-gray background
        const inBar = (x % 24) >= 6 && (x % 24) <= 9 && y >= 10 && y <= 14;
        v = inBar ? 15 : 230;
      } else {
        // Fine halftone pattern
        v = ((x * 37 + y * 53) ^ (x * 11)) & 0xff;
      }
      fullPixels.push(v);
    }
  }

  return [
    { name: 'small_16x12', width: smallW, height: smallH, pixels: smallPixels },
    { name: 'thermal_384x24', width: fullW, height: fullH, pixels: fullPixels },
  ];
}

function runSwiftGoldenGenerator(fixtures) {
  // Mirrors MiniPrinter/Tools/ImageTools/ImageHelper.swift, PrinterModel.swift,
  // BTSearchManager.swift, PrintToolBarView.swift, PrinterViewModel.swift verbatim.
  const swiftSource = `
import Foundation

struct Fixture: Decodable {
    let name: String
    let width: Int
    let height: Int
    let pixels: [UInt8]
}

func detectEdges(_ pixels: [UInt8], width: Int, height: Int) -> [Bool] {
    var isTextPixel = Array(repeating: false, count: width * height)
    let edgeThreshold = 10
    if height > 2 && width > 2 {
        for y in 1..<(height - 1) {
            for x in 1..<(width - 1) {
                let index = y * width + x
                let pixelValue = Int(pixels[index])
                let leftValue = Int(pixels[index - 1])
                let rightValue = Int(pixels[index + 1])
                let topValue = Int(pixels[index - width])
                let bottomValue = Int(pixels[index + width])
                if abs(pixelValue - leftValue) > edgeThreshold ||
                   abs(pixelValue - rightValue) > edgeThreshold ||
                   abs(pixelValue - topValue) > edgeThreshold ||
                   abs(pixelValue - bottomValue) > edgeThreshold {
                    isTextPixel[index] = true
                }
            }
        }
    }
    return isTextPixel
}

func floydSteinberg(_ input: [UInt8], width: Int, height: Int, threshold: Int, isTextModel: Bool) -> [UInt8] {
    var pixels = input
    let isTextPixel = isTextModel ? detectEdges(pixels, width: width, height: height) : Array(repeating: false, count: width * height)
    for y in 0..<height {
        for x in 0..<width {
            let index = y * width + x
            if isTextModel && isTextPixel[index] {
                pixels[index] = pixels[index] > threshold ? 255 : 0
                continue
            }
            let oldPixel = Int(pixels[index])
            let newPixel = oldPixel > threshold ? 255 : 0
            pixels[index] = UInt8(newPixel)
            let quantError = oldPixel - newPixel
            if x < width - 1 {
                pixels[index + 1] = UInt8(clamping: Int(pixels[index + 1]) + quantError * 7 / 16)
            }
            if y < height - 1 {
                if x > 0 {
                    pixels[index + width - 1] = UInt8(clamping: Int(pixels[index + width - 1]) + quantError * 3 / 16)
                }
                pixels[index + width] = UInt8(clamping: Int(pixels[index + width]) + quantError * 5 / 16)
                if x < width - 1 {
                    pixels[index + width + 1] = UInt8(clamping: Int(pixels[index + width + 1]) + quantError * 1 / 16)
                }
            }
        }
    }
    return pixels
}

func stucki(_ input: [UInt8], width: Int, height: Int, threshold: Int, isTextModel: Bool) -> [UInt8] {
    var pixels = input
    let isTextPixel = isTextModel ? detectEdges(pixels, width: width, height: height) : Array(repeating: false, count: width * height)
    let offsets: [(Int, Int, Int)] = [
        (1, 0, 8), (2, 0, 4),
        (-2, 1, 2), (-1, 1, 4), (0, 1, 8), (1, 1, 4), (2, 1, 2),
        (-2, 2, 1), (-1, 2, 2), (0, 2, 4), (1, 2, 2), (2, 2, 1)
    ]
    for y in 0..<height {
        for x in 0..<width {
            let index = y * width + x
            if isTextModel && isTextPixel[index] {
                pixels[index] = pixels[index] > threshold ? 255 : 0
                continue
            }
            let oldPixel = Int(pixels[index])
            let newPixel = oldPixel > threshold ? 255 : 0
            pixels[index] = UInt8(newPixel)
            let quantError = oldPixel - newPixel
            for (dx, dy, factor) in offsets {
                let destX = x + dx
                let destY = y + dy
                if destX >= 0 && destX < width && destY >= 0 && destY < height {
                    let destIndex = destY * width + destX
                    let adjustedValue = Int(pixels[destIndex]) + quantError * factor / 42
                    pixels[destIndex] = UInt8(clamping: adjustedValue)
                }
            }
        }
    }
    return pixels
}

func jjn(_ input: [UInt8], width: Int, height: Int, threshold: Int) -> [UInt8] {
    var pixels = input
    let offsets: [(Int, Int, Int)] = [
        (1, 0, 7), (2, 0, 5),
        (-2, 1, 3), (-1, 1, 5), (0, 1, 7), (1, 1, 5), (2, 1, 3),
        (-2, 2, 1), (-1, 2, 3), (0, 2, 5), (1, 2, 3), (2, 2, 1)
    ]
    for y in 0..<height {
        for x in 0..<width {
            let index = y * width + x
            let oldPixel = Int(pixels[index])
            let newPixel = oldPixel > threshold ? 255 : 0
            pixels[index] = UInt8(newPixel)
            let quantError = oldPixel - newPixel
            for (dx, dy, factor) in offsets {
                let destX = x + dx
                let destY = y + dy
                if destX >= 0 && destX < width && destY >= 0 && destY < height {
                    let destIndex = destY * width + destX
                    let adjustedValue = Int(pixels[destIndex]) + quantError * factor / 48
                    pixels[destIndex] = UInt8(clamping: adjustedValue)
                }
            }
        }
    }
    return pixels
}

func convertToDataRows(_ pixels: [UInt8], width: Int, height: Int) -> [[UInt8]] {
    var rows: [[UInt8]] = []
    for y in 0..<height {
        var rowData = [UInt8](repeating: 0, count: width / 8)
        for x in 0..<(width / 8 * 8) {
            let byteIndex = x / 8
            let bitIndex = 7 - (x % 8)
            if pixels[y * width + x] == 0 {
                rowData[byteIndex] |= UInt8(1 << bitIndex)
            }
        }
        rows.append(rowData)
    }
    return rows
}

func estimateDistance(rssi: Double, txPower: Int = -59) -> Double {
    if rssi == 0 { return -1.0 }
    let ratio = rssi / Double(txPower)
    if ratio < 1.0 { return pow(ratio, 10) }
    return 0.89976 * pow(ratio, 7.7095) + 0.111
}

let inputData = FileHandle.standardInput.readDataToEndOfFile()
let fixtures = try JSONDecoder().decode([Fixture].self, from: inputData)

var cases: [[String: Any]] = []
let thresholds = [0, 127, 200, 240]

for fx in fixtures {
    for threshold in thresholds {
        for isText in [false, true] {
            let fsPixels = floydSteinberg(fx.pixels, width: fx.width, height: fx.height, threshold: threshold, isTextModel: isText)
            let fsRows = convertToDataRows(fsPixels, width: fx.width, height: fx.height)
            cases.append([
                "fixture": fx.name,
                "algo": "floyd",
                "threshold": threshold,
                "isTextMode": isText,
                "pixels": fsPixels.map { Int($0) },
                "rows": fsRows.map { $0.map { Int($0) } }
            ])

            let stPixels = stucki(fx.pixels, width: fx.width, height: fx.height, threshold: threshold, isTextModel: isText)
            let stRows = convertToDataRows(stPixels, width: fx.width, height: fx.height)
            cases.append([
                "fixture": fx.name,
                "algo": "stucki",
                "threshold": threshold,
                "isTextMode": isText,
                "pixels": stPixels.map { Int($0) },
                "rows": stRows.map { $0.map { Int($0) } }
            ])
        }
    }

    for threshold in [127, 200] {
        let jjnPixels = jjn(fx.pixels, width: fx.width, height: fx.height, threshold: threshold)
        let jjnRows = convertToDataRows(jjnPixels, width: fx.width, height: fx.height)
        cases.append([
            "fixture": fx.name,
            "algo": "jjn",
            "threshold": threshold,
            "isTextMode": false,
            "pixels": jjnPixels.map { Int($0) },
            "rows": jjnRows.map { $0.map { Int($0) } }
        ])
    }
}

let rssis: [Double] = [0, -40, -59, -70, -85, -100]
let distances = rssis.map { ["rssi": $0, "distance": estimateDistance(rssi: $0)] }

let output: [String: Any] = [
    "cases": cases,
    "distances": distances,
    "densityHigh": [0xA5, 0xA5, 0xA5, 0xA5, 0x03],
    "densityMid": [0xA5, 0xA5, 0xA5, 0xA5, 0x02],
    "densityLow": [0xA5, 0xA5, 0xA5, 0xA5, 0x01],
    "startPrint": [0xA6, 0xA6, 0xA6, 0xA6, 0x01],
]
let json = try JSONSerialization.data(withJSONObject: output, options: [])
FileHandle.standardOutput.write(json)
`;

  const result = spawnSync('swift', ['-e', swiftSource], {
    input: JSON.stringify(fixtures),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.status !== 0) {
    throw new Error(`Swift golden generator failed (status ${result.status}):\n${result.stderr || result.stdout}`);
  }

  return JSON.parse(result.stdout);
}

function testIOSSourceConstantsMatchMiniProgramProtocol() {
  const btSwift = fs.readFileSync(path.join(projectRoot, 'MiniPrinter/Bluetooth/BTSearchManager.swift'), 'utf8');
  const toolbarSwift = fs.readFileSync(path.join(projectRoot, 'MiniPrinter/Printer/View/PrintToolBarView.swift'), 'utf8');
  const vmSwift = fs.readFileSync(path.join(projectRoot, 'MiniPrinter/Printer/ViewModel/PrinterViewModel.swift'), 'utf8');

  assert.ok(btSwift.includes(`"${protocol.DEVICE_NAME}"`), 'iOS deviceName must match protocol.DEVICE_NAME');
  assert.ok(btSwift.includes(protocol.CHIP_PROFILES.STM32.serviceUUID), 'STM32 serviceUUID must match iOS');
  assert.ok(btSwift.includes(protocol.CHIP_PROFILES.STM32.writeUUID), 'STM32 writeUUID must match iOS');
  assert.ok(btSwift.includes(protocol.CHIP_PROFILES.STM32.notifyUUID), 'STM32 notifyUUID must match iOS');
  assert.ok(btSwift.includes(protocol.CHIP_PROFILES.ESP32.serviceUUID), 'ESP32 serviceUUID must match iOS');
  assert.ok(btSwift.includes(protocol.CHIP_PROFILES.ESP32.writeUUID), 'ESP32 writeUUID must match iOS');
  assert.ok(btSwift.includes(protocol.CHIP_PROFILES.ESP32.notifyUUID), 'ESP32 notifyUUID must match iOS');
  assert.ok(toolbarSwift.includes('0xA5, 0xA5, 0xA5, 0xA5'), 'Density command header must match iOS');
  assert.ok(vmSwift.includes('0xA6, 0xA6, 0xA6, 0xA6, 0x01'), 'Start print command bytes must match iOS');
}

function testSwiftGoldenVectorsMatchMiniProgramByteForByte() {
  const fixtures = buildTestFixtures();
  const fixtureMap = new Map(fixtures.map((f) => [f.name, f]));
  const golden = runSwiftGoldenGenerator(fixtures);

  assert.deepStrictEqual(Array.from(protocol.createDensityCommand('高')), golden.densityHigh);
  assert.deepStrictEqual(Array.from(protocol.createDensityCommand('中')), golden.densityMid);
  assert.deepStrictEqual(Array.from(protocol.createDensityCommand('低')), golden.densityLow);
  assert.deepStrictEqual(Array.from(protocol.createDensityCommand('未知')), golden.densityLow);
  assert.deepStrictEqual(Array.from(protocol.createStartPrintCommand()), golden.startPrint);

  golden.distances.forEach(({ rssi, distance }) => {
    const jsDistance = protocol.estimateDistance(rssi);
    assert.ok(
      Math.abs(jsDistance - distance) < 1e-12,
      `Distance mismatch for RSSI=${rssi}: swift=${distance}, js=${jsDistance}`
    );
  });

  let verifiedCases = 0;
  for (const item of golden.cases) {
    const fx = fixtureMap.get(item.fixture);
    const source = {
      width: fx.width,
      height: fx.height,
      pixels: new Uint8ClampedArray(fx.pixels),
    };

    let binary;
    if (item.algo === 'floyd') {
      binary = image.floydSteinbergDither(source, item.threshold, item.isTextMode);
    } else if (item.algo === 'stucki') {
      binary = image.stuckiDither(source, item.threshold, item.isTextMode);
    } else if (item.algo === 'jjn') {
      binary = image.jarvisJudiceNinkeDither(source, item.threshold);
    } else {
      throw new Error(`Unknown golden algo: ${item.algo}`);
    }

    assert.deepStrictEqual(
      Array.from(binary.pixels),
      item.pixels,
      `Pixel mismatch for ${item.fixture}/${item.algo}/t=${item.threshold}/text=${item.isTextMode}`
    );

    const packedRows = image.packBinaryRows(binary).map((row) => Array.from(row));
    assert.deepStrictEqual(
      packedRows,
      item.rows,
      `Packed bit-row mismatch for ${item.fixture}/${item.algo}/t=${item.threshold}/text=${item.isTextMode}`
    );

    // Verify full print payload ends with exact start command
    const payload = protocol.buildPrintPayload(image.packBinaryRows(binary));
    assert.strictEqual(payload.length, item.rows.length + 1);
    assert.deepStrictEqual(Array.from(payload[payload.length - 1]), golden.startPrint);

    verifiedCases += 1;
  }

  assert.strictEqual(verifiedCases, 36, 'Expected 36 Swift-vs-JS dithering & bit-packing golden vectors');
  return verifiedCases;
}

function testStatusFrameGoldenParityWithIOSPrinterModel() {
  // Mirrors MiniPrinter/Printer/Model/PrinterModel.swift init?(data:)
  assert.deepStrictEqual(protocol.parsePrinterInfo(new Uint8Array([0, 20, 0, 0])), {
    connectionStatus: 'good',
    workingStatus: 'good',
    paperStatus: 'good',
    battery: 0,
    temperature: 20,
  });

  assert.deepStrictEqual(protocol.parsePrinterInfo(new Uint8Array([100, 48, 1, 1])), {
    connectionStatus: 'good',
    workingStatus: 'blinking',
    paperStatus: 'error',
    battery: 100,
    temperature: 48,
  });

  // paperWarnValue != 1 is good (even if 2), workStatusValue != 0 is blinking (even if 2)
  assert.deepStrictEqual(protocol.parsePrinterInfo(new Uint8Array([64, 33, 2, 2, 0xff])), {
    connectionStatus: 'good',
    workingStatus: 'blinking',
    paperStatus: 'good',
    battery: 64,
    temperature: 33,
  });

  assert.throws(() => protocol.parsePrinterInfo(new Uint8Array([50, 30, 0])));
  assert.throws(() => protocol.parsePrinterInfo(new Uint8Array([101, 30, 0, 0])));
}

function testAlphaCompositingToWhiteInGrayscale() {
  const rgba = {
    width: 2,
    height: 1,
    data: new Uint8ClampedArray([
      0, 0, 0, 0,       // fully transparent black -> white (255) on thermal paper
      0, 0, 0, 255,     // opaque black -> 0
    ]),
  };
  const gray = image.imageDataToGray(rgba);
  assert.deepStrictEqual(Array.from(gray.pixels), [255, 0]);
}

function main() {
  testIOSSourceConstantsMatchMiniProgramProtocol();
  const vectorCount = testSwiftGoldenVectorsMatchMiniProgramByteForByte();
  testStatusFrameGoldenParityWithIOSPrinterModel();
  testAlphaCompositingToWhiteInGrayscale();
  console.log(`iOS Swift golden parity OK: ${vectorCount} dithering/bit-row vectors + protocol/distance/status/alpha checks passed`);
}

main();
