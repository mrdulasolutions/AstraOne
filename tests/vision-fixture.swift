// Draw a normal UI label entirely in memory. No app, screen or file access.
import CoreGraphics
import CoreText
import Foundation

let width = 640, height = 300
let flags = CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                              bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                              bitmapInfo: flags) else { exit(1) }
context.setFillColor(gray: 1, alpha: 1)
context.fill(CGRect(x: 0, y: 0, width: width, height: height))
let label = NSAttributedString(string: "ASTRAONE", attributes: [
    NSAttributedString.Key(kCTFontAttributeName as String): CTFontCreateWithName("Helvetica" as CFString, 66, nil),
    NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0, alpha: 1)
])
// Core Graphics measures y from the bottom. Place the baseline 90 px from the top.
context.textPosition = CGPoint(x: 60, y: height - 90)
CTLineDraw(CTLineCreateWithAttributedString(label), context)
guard let bytes = context.data else { exit(1) }
FileHandle.standardOutput.write(Data(bytes: bytes, count: width * height * 4))
