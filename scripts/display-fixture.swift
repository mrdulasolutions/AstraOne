// Only test controls. This executable is built inside a temporary .app per display.
import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let args = CommandLine.arguments
guard args.count == 3, let id = UInt32(args[1]),
      let screen = NSScreen.screens.first(where: {
        ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == id
      }) else { exit(2) }
let frame = screen.visibleFrame
let window = NSWindow(contentRect: NSRect(x:frame.midX-200,y:frame.midY-90,width:400,height:180),
    styleMask:[.titled,.closable],backing:.buffered,defer:false)
window.title = "AstraOne · Temporary control test"
final class Actions: NSObject {
    @objc func press(_ sender:NSButton) {
        let title = sender.title
        if title == "Save Changes" {sender.title = "Changes saved"}
        if title == "Copy Link" {sender.title = "Link copied"}
        if title == "Show More" {sender.title = "Show Less"}
        FileHandle.standardOutput.write(Data((title+"\n").utf8))
    }
}
let actions = Actions()
for (i,title) in [args[2],"Show More","Begin Review"].enumerated() {
    let button = NSButton(title:title,target:actions,action:#selector(Actions.press(_:)))
    button.frame = NSRect(x:60,y:122-i*50,width:280,height:36)
    window.contentView?.addSubview(button)
}
window.makeKeyAndOrderFront(nil)
window.setFrameOrigin(NSPoint(x:frame.midX-200,y:frame.midY-90))
app.activate(ignoringOtherApps:true)
DispatchQueue.main.asyncAfter(deadline:.now()+45){ app.terminate(nil) }
app.run()
