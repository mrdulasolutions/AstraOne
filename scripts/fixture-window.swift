// Chromium's bounds setter may clamp the test window to the primary screen.
// Only move a focused test fixture with its own unique window title.
import AppKit
import ApplicationServices

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}
let args = CommandLine.arguments
guard args.count == 5, let x = Double(args[2]), let y = Double(args[3]),
      let browser = NSWorkspace.shared.frontmostApplication,
      browser.bundleIdentifier == args[1], AXIsProcessTrusted() else {
    fail("Test browser needs focus and Accessibility.")
}
let application = AXUIElementCreateApplication(browser.processIdentifier)
var value: CFTypeRef?
guard AXUIElementCopyAttributeValue(application, kAXFocusedWindowAttribute as CFString, &value) == .success,
      let focused = value else { fail("No focused test window.") }
let window = focused as! AXUIElement
guard AXUIElementCopyAttributeValue(window, kAXTitleAttribute as CFString, &value) == .success,
      let title = value as? String, title.contains("Astra button lab " + args[4]) else {
    fail("Test window changed. No window moved.")
}
var origin = CGPoint(x:x, y:y)
guard let position = AXValueCreate(.cgPoint, &origin) else { fail("Invalid test point.") }
let result = AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, position)
if result != .success {
    var settable: DarwinBoolean = false
    AXUIElementIsAttributeSettable(window,kAXPositionAttribute as CFString,&settable)
    fail("Could not position test window (\(result.rawValue), writable \(settable.boolValue)).")
}
