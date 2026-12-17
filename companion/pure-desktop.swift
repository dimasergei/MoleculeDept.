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
// Only non-credential productivity apps, explicitly selected by the local owner.
guard argv.count>=2 else {fail("Name the target app bundle identifier")};let id=argv[1];let config=URL(fileURLWithPath:NSHomeDirectory()).appendingPathComponent(".pure-studio/desktop-apps.json");guard let data=try? Data(contentsOf:config),let approved=try? JSONDecoder().decode([String].self,from:data),approved.contains(id),["com.apple.TextEdit","com.apple.calculator","com.apple.Preview","com.apple.iWork.Pages","com.apple.iWork.Numbers","com.apple.iWork.Keynote","com.microsoft.Word","com.microsoft.Excel","com.microsoft.Powerpoint"].contains(id) else {fail("App not in local desktop allowlist")};guard let url=NSWorkspace.shared.urlForApplication(withBundleIdentifier:id) else {fail("App not installed")}
if op=="launch" {let c=NSWorkspace.OpenConfiguration();c.activates=false;NSWorkspace.shared.openApplication(at:url,configuration:c){app,err in guard let a=app,err==nil else{fail("Launch failed")};emit(["launched":true,"pid":a.processIdentifier]);exit(0)};RunLoop.main.run();exit(1)}
guard let app=NSRunningApplication.runningApplications(withBundleIdentifier:id).first else{fail("Launch the allowed app first")};if op=="switch" {guard app.activate(options:[]) else {fail("Switch not permitted")};emit(["switched":true]);exit(0)}
guard app.isActive, NSWorkspace.shared.frontmostApplication?.processIdentifier==app.processIdentifier else{fail("Target must be frontmost")};let pid=app.processIdentifier, ax=AXUIElementCreateApplication(pid)
func attr(_ e:AXUIElement,_ k:String)->CFTypeRef?{var value:CFTypeRef?;return AXUIElementCopyAttributeValue(e,k as CFString,&value) == .success ? value:nil}
func element(_ e:AXUIElement,_ k:String)->AXUIElement?{guard let v=attr(e,k),CFGetTypeID(v)==AXUIElementGetTypeID() else{return nil};return (v as! AXUIElement)}
guard AXIsProcessTrusted(),!IsSecureEventInputEnabled(),let win=element(ax,kAXFocusedWindowAttribute),attr(win,kAXSubroleAttribute) as? String==kAXStandardWindowSubrole else{fail("Normal app window and Accessibility permission required; secure input is blocked")};if let focus=element(ax,kAXFocusedUIElementAttribute),attr(focus,kAXSubroleAttribute) as? String==kAXSecureTextFieldSubrole{fail("Secure field blocked")}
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
