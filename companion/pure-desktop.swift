// PURE macOS desktop helper. Called by the paired shell only; no networking.
import ScreenCaptureKit
import AppKit
import ApplicationServices
import Carbon
import Foundation
func fail(_ msg:String)->Never { FileHandle.standardError.write(Data((msg+"\n").utf8));exit(1) }
func emit(_ obj:[String:Any]) {guard let bytes=try? JSONSerialization.data(withJSONObject:obj) else {fail("Invalid response")};FileHandle.standardOutput.write(bytes);print("")}
let argv=Array(CommandLine.arguments.dropFirst());guard let op=argv.first else {fail("Use permissions, authorize, launch, switch, inspect, click, type, key or screenshot")}
if op=="permissions" || op=="authorize" {let ask=op=="authorize";let ax=ask ? AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String:true] as CFDictionary) : AXIsProcessTrusted();let screen=ask ? CGRequestScreenCaptureAccess() : CGPreflightScreenCaptureAccess();emit(["accessibility":ax,"screen_recording":screen]);exit(0)}
let config = URL(fileURLWithPath:NSHomeDirectory()).appendingPathComponent(".pure-studio/desktop-apps.json")
guard let data = try? Data(contentsOf:config),
      let approved = try? JSONDecoder().decode([String].self,from:data) else { fail("Run desktop setup on this Mac") }
let desktop = approved.contains("*")
if op == "apps" {
    let apps = NSWorkspace.shared.runningApplications.compactMap { app -> [String:Any]? in
        guard let bundle = app.bundleIdentifier, app.activationPolicy == .regular,
              desktop || approved.contains(bundle) else { return nil }
        return ["bundle":bundle, "active":app.isActive, "name":app.localizedName ?? bundle]
    }
    emit(["apps":apps]);exit(0)
}
guard argv.count >= 2 else { fail("Name the app or use front") }
let id = argv[1] == "front" ? (NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "") : argv[1]
guard !id.isEmpty, desktop || approved.contains(id) else { fail("App outside local permissions") }
guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier:id) else { fail("App not installed") }
if op=="launch" {let c=NSWorkspace.OpenConfiguration();c.activates=false;NSWorkspace.shared.openApplication(at:url,configuration:c){app,err in guard let a=app,err==nil else{fail("Launch failed")};emit(["launched":true,"pid":a.processIdentifier]);exit(0)};RunLoop.main.run();exit(1)}
guard let app=NSRunningApplication.runningApplications(withBundleIdentifier:id).first else{fail("Launch the allowed app first")};if op=="switch" {guard app.activate(options:[]) else {fail("Switch not permitted")};emit(["switched":true]);exit(0)}
guard app.isActive, NSWorkspace.shared.frontmostApplication?.processIdentifier==app.processIdentifier else{fail("Target must be frontmost")};let pid=app.processIdentifier, ax=AXUIElementCreateApplication(pid)
func attr(_ e:AXUIElement,_ k:String)->CFTypeRef?{var value:CFTypeRef?;return AXUIElementCopyAttributeValue(e,k as CFString,&value) == .success ? value:nil}
func element(_ e:AXUIElement,_ k:String)->AXUIElement?{guard let v=attr(e,k),CFGetTypeID(v)==AXUIElementGetTypeID() else{return nil};return (v as! AXUIElement)}
guard AXIsProcessTrusted(), !IsSecureEventInputEnabled() else {fail("Accessibility required or secure input active")}
if let focus = element(ax,kAXFocusedUIElementAttribute), attr(focus,kAXSubroleAttribute) as? String == kAXSecureTextFieldSubrole {fail("Secure field blocked")}
if desktop && op == "desktop-click" {
    guard argv.count == 4, let x = Double(argv[2]),let y = Double(argv[3]),x.isFinite,y.isFinite else {fail("Expected global x and y")}
    let point = CGPoint(x:x,y:y)
    guard NSScreen.screens.contains(where: { screen in
        guard let n = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else {return false}
        return CGDisplayBounds(n.uint32Value).contains(point)
    }) else {fail("Outside displays")}
    for kind in [CGEventType.leftMouseDown,.leftMouseUp] {
        CGEvent(mouseEventSource:nil,mouseType:kind,mouseCursorPosition:point,mouseButton:.left)?.post(tap:.cghidEventTap)
    }
    emit(["clicked":true]);exit(0)
}
if desktop && op == "shortcut" {
    guard argv.count == 3 else { fail("Expected shortcut") }
    var parts = argv[2].lowercased().components(separatedBy:"+")
    let codes:[String:CGKeyCode] = ["a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,"b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,"o":31,"u":32,"i":34,"p":35,"return":36,"l":37,"j":38,"k":40,"n":45,"m":46,"tab":48,"space":49,"delete":51,"escape":53,"left":123,"right":124,"down":125,"up":126]
    guard let key = parts.popLast(), let code = codes[key] else { fail("Unknown key") }
    var flags = CGEventFlags()
    for part in parts {
        switch part {
        case "cmd": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "ctrl": flags.insert(.maskControl)
        case "opt": flags.insert(.maskAlternate)
        default: fail("Unknown modifier")
        }
    }
    for down in [true,false] {
        guard let ev = CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:down) else {fail("Cannot send key")}
        ev.flags = flags
        ev.post(tap:.cghidEventTap)
    }
    emit(["key_sent":true]);exit(0)
}
guard let win=element(ax,kAXFocusedWindowAttribute),attr(win,kAXSubroleAttribute) as? String==kAXStandardWindowSubrole else{fail("Normal app window and Accessibility permission required; secure input is blocked")};if let focus=element(ax,kAXFocusedUIElementAttribute),attr(focus,kAXSubroleAttribute) as? String==kAXSecureTextFieldSubrole{fail("Secure field blocked")}
let windows=(CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements],kCGNullWindowID) as? [[String:Any]]) ?? [];guard let w=windows.first(where:{($0[kCGWindowOwnerPID as String] as? Int32)==pid && ($0[kCGWindowLayer as String] as? Int)==0}),let wid=w[kCGWindowNumber as String] as? UInt32,let b=w[kCGWindowBounds as String] as? [String:Double],let x=b["X"],let y=b["Y"],let width=b["Width"],let height=b["Height"] else{fail("No target window")}
switch op {
case "inspect":emit(["app":id,"window_id":wid,"width":width,"height":height,"role":(attr(win,kAXRoleAttribute) as? String) ?? "window"])
case "screenshot":guard CGPreflightScreenCaptureAccess(),argv.count==3,argv[2].range(of:"^[A-Za-z0-9_-]{1,80}\\.jpg$",options:.regularExpression) != nil else {fail("Screen Recording permission and new JPEG basename required")};if #available(macOS 14.0,*) {Task { do {let content=try await SCShareableContent.excludingDesktopWindows(true,onScreenWindowsOnly:true);guard let target=content.windows.first(where:{$0.windowID==wid && $0.owningApplication?.processID==pid}) else{fail("Window changed")};let filter=SCContentFilter(desktopIndependentWindow:target);let conf=SCStreamConfiguration();conf.width=Int(width);conf.height=Int(height);let image=try await SCScreenshotManager.captureImage(contentFilter:filter,configuration:conf);guard let bytes=NSBitmapImageRep(cgImage:image).representation(using:.jpeg,properties:[.compressionFactor:0.5]) else{fail("Capture unavailable")};try bytes.write(to:URL(fileURLWithPath:FileManager.default.currentDirectoryPath).appendingPathComponent(argv[2]),options:.withoutOverwriting);emit(["saved":argv[2]]);exit(0)}catch{fail("Window capture failed")}};RunLoop.main.run()}else{fail("Window capture requires macOS 14+")}
case "scroll":
    guard argv.count == 3, let distance = Int32(argv[2]), distance >= -1200, distance <= 1200,
          let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: distance, wheel2: 0, wheel3: 0)
    else { fail("Use a signed pixel distance between -1200 and 1200") }
    event.location = CGPoint(x: x + width / 2, y: y + height / 2)
    event.postToPid(pid)
    emit(["scrolled": true])
case "click":guard argv.count==4,let dx=Double(argv[2]),let dy=Double(argv[3]),dx>=0,dy>=0,dx<width,dy<height else{fail("Point outside target window")};let pt=CGPoint(x:x+dx,y:y+dy);for kind in [CGEventType.leftMouseDown,.leftMouseUp]{CGEvent(mouseEventSource:nil,mouseType:kind,mouseCursorPosition:pt,mouseButton:.left)?.postToPid(pid)};emit(["clicked":true])
case "type":guard let e=element(ax,kAXFocusedUIElementAttribute),[kAXTextAreaRole,kAXTextFieldRole].contains(attr(e,kAXRoleAttribute) as? String ?? ""),let text=readLine(),text.utf8.count<=16000 else{fail("Editable field and one line of text on stdin required")};guard AXUIElementSetAttributeValue(e,kAXSelectedTextAttribute as CFString,text as CFString) == .success else{fail("Target rejected insertion")};emit(["inserted":true])
case "key":let keys:[String:CGKeyCode]=["Tab":48,"Return":36,"Escape":53,"Left":123,"Right":124,"Down":125,"Up":126];guard argv.count==3,let k=keys[argv[2]] else{fail("Unsupported key")};for down in [true,false]{CGEvent(keyboardEventSource:nil,virtualKey:k,keyDown:down)?.postToPid(pid)};emit(["key_sent":true])
default:fail("Unsupported operation")}
