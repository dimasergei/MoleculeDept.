import Foundation
import SwiftUI
import WebKit
import AuthenticationServices
import SafariServices
import UniformTypeIdentifiers
import AVFoundation
import Speech

struct SharedDownload: Identifiable { let id = UUID(); let url: URL }
struct ExternalLink: Identifiable { let id = UUID(); let url: URL }

@MainActor private final class JavaScriptReply<Value> {
    private var completion: ((Value) -> Void)?
    init(_ completion: @escaping (Value) -> Void) { self.completion = completion }
    func finish(_ value: Value) { let callback = completion; completion = nil; callback?(value) }
}

@MainActor private final class BusinessReportRenderer: UIPrintPageRenderer {
    override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 612, height: 792) }
    override var printableRect: CGRect { paperRect.insetBy(dx: 36, dy: 36) }
}

@MainActor private final class StudioViewportWebView: WKWebView {
    var onViewportChange: (() -> Void)?
    private var lastSize = CGSize.zero
    private var wasAttached = false

    override func layoutSubviews() { super.layoutSubviews(); reportViewport() }
    override func didMoveToWindow() { super.didMoveToWindow(); reportViewport() }
    private func reportViewport() {
        let attached = window != nil
        let changed = bounds.size != lastSize || attached != wasAttached
        lastSize = bounds.size; wasAttached = attached
        guard changed, attached, bounds.width > 1, bounds.height > 1 else { return }
        onViewportChange?()
    }
}

@MainActor final class StudioWebSession: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate, ASWebAuthenticationPresentationContextProviding {
    static let origin = URL(string: "https://www.moleculedept.com")!
    static let brand = "Molecule Dept."
    // The server returns a plugin sign-in started by this app to this address.
    // Only the active authentication session receives it, so it is not
    // registered as an address other apps can open.
    static let signInScheme = "moleculedept-studio"
    private static let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.1.0"
    private static let pool = WKProcessPool()
    private static var webViewsCreated = 0
    @Published private(set) var hasStarted = false
    @Published var loading = true
    @Published var errorMessage: String?
    @Published var download: SharedDownload?
    @Published var externalLink: ExternalLink?
    @Published var notice: String?
    @Published var canGoBack = false
    @Published private(set) var studioHeaderReady = false
    var onCloseStudio: (() -> Void)?
    var onNavigation: ((URL) -> Bool)?
    var onIdentity: ((Bool, String, String, [String]) -> Void)?
    private var createdWebView: WKWebView?
    var webView: WKWebView {
        if let createdWebView { return createdWebView }
        let view = makeWebView(); createdWebView = view; Self.webViewsCreated += 1
        return view
    }
    private let initialURL: URL
    private var loaded = false
    private var requestedURL: URL?
    private var isForeground = false
    private var contentDeadline: DispatchWorkItem?
    private var navigationStartedAt = Date()
    private var navigationStage = "idle"
    private var navigationGeneration = 0
    private var pendingNavigation: WKNavigation?
    private var activeNavigation: WKNavigation?
    private var retiredNavigations: [WKNavigation] = []
    private var pendingRoute: URL?
    private var viewportNotification: DispatchWorkItem?
    private var contentReady = false
    private var contentInspectionGeneration: Int?
    private var contentInspectionRequested = false
    private var contentInspectionCount = 0
    private var responseStatus: Int?
    #if DEBUG
    private var smokeProbe: DispatchWorkItem?
    private var smokeSamples = 0
    private var smokeEvents: [[String: Any]] = []
    private var smokePage: [String: Any] = [:]
    #endif
    private var downloadPaths: [ObjectIdentifier: URL] = [:]
    private var nativeFiles: StudioNativeFiles?
    private var nativeSpeech: StudioSpeechCapture?
    private let selectionFeedback = UISelectionFeedbackGenerator()
    private let lightFeedback = UIImpactFeedbackGenerator(style: .light)
    private var lastHaptic = Date.distantPast
    private var fileIdentity = ""
    private weak var dialogController: UIAlertController?
    private var cancelDialog: (() -> Void)?
    private var signIn: ASWebAuthenticationSession?
    private var signInID: UUID?

    init(path: String) {
        initialURL = URL(string: path, relativeTo: Self.origin)!.absoluteURL
        super.init()
    }

    private func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.processPool = Self.pool
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        // Studio recognizes the installed app by this name. It is not shown.
        configuration.applicationNameForUserAgent = "PURE-iOS/" + Self.version
        let script = """
        (() => {
          if (location.origin !== 'https://www.moleculedept.com' || window.top !== window) return;
          if (location.pathname === '/admin-studio.html' && window.webkit?.messageHandlers?.pureApp) {
            const bridge = window.webkit.messageHandlers.pureApp;
            Object.defineProperty(window, 'PureNativeApp', {value:Object.freeze({
              closeStudio: () => bridge.postMessage({type:'close-studio'})
            })});
            // Older documents and sign-in screens have no Studio toolbar.
            // Keep the native escape button until the web control has a target.
            let observer;
            const watchHeader = () => {
              observer?.disconnect();
              const button = document.getElementById('st-close-studio');
              if (!button) return;
              const ready = () => {
                const box = button.getBoundingClientRect();
                if (button.hidden || button.disabled || box.width < 1 || box.height < 1) return;
                observer?.disconnect();
                bridge.postMessage({type:'studio-header-ready'});
              };
              if (window.ResizeObserver) {
                observer = new ResizeObserver(ready);
                observer.observe(button);
              }
              ready();
            };
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchHeader, {once:true});
            else watchHeader();
            window.addEventListener('pageshow', event => { if (event.persisted) watchHeader(); });
            Object.defineProperty(window, 'PureNative', {value:Object.freeze({
              version:2,
              haptic: kind => { if (kind === 'selection' || kind === 'light') bridge.postMessage({type:'haptic',kind}); },
              speech:Object.freeze({
                version:2,continuous:true,playback:true,
                start:(id,language,options) => bridge.postMessage({type:'speech-start',id,language,...(options?.continuous===true?{continuous:true}:{})}),
                stop:id => bridge.postMessage({type:'speech-stop',id}),
                abort:id => bridge.postMessage({type:'speech-abort',id}),
                play:(id,base64) => {
                  if (typeof id!=='string'||!new RegExp('^[A-Za-z0-9-]{1,80}$').test(id)||typeof base64!=='string'||!base64.length||base64.length>3840060||!new RegExp('^[A-Za-z0-9+/]*={0,2}$').test(base64)) throw new TypeError('Invalid voice audio');
                  bridge.postMessage({type:'speech-play',id,base64});
                },
                cancelPlayback:id => bridge.postMessage({type:'speech-cancel-playback',id})
              })
            })});
          }
          if (location.pathname === '/admin-studio.html' && window.webkit?.messageHandlers?.pureFiles) {
            const bridge = window.webkit.messageHandlers.pureFiles;
            Object.defineProperty(window, 'PureNativeFiles', {value:Object.freeze({
              version:1,
              pick: kind => bridge.postMessage({type:'pick',kind}),
              save: file => bridge.postMessage({type:'save',name:file.name,mime:file.mime,base64:file.base64})
            })});
          }
          let foreground = true, refreshing = null, paintQueued = false, viewportQueued = false, contentReported = false;
          const frame = callback => window.requestAnimationFrame ? window.requestAnimationFrame(callback) : setTimeout(callback, 0);
          const checks = {content:0,page:0,styles:0,reports:0};
          const inspectVisibility = () => {
            // Cache only within this inspection; later calls always measure the
            // live DOM, including account changes, hidden ancestors and layout.
            const rectangles = new WeakMap(), styles = new WeakMap();
            const bounds = element => {
              if (!element) return {x:0,y:0,width:0,height:0};
              if (!rectangles.has(element)) {
                const box = element.getBoundingClientRect();
                rectangles.set(element,{x:Math.round(box.x),y:Math.round(box.y),width:Math.round(box.width),height:Math.round(box.height)});
              }
              return rectangles.get(element);
            };
            const visible = element => {
              if (!element || element.hidden) return false;
              for (let node = element; node; node = node.parentElement) {
                if (!styles.has(node)) { styles.set(node,getComputedStyle(node)); checks.styles++; }
                const style = styles.get(node);
                if (node.hidden || style.display === 'none' || ['hidden','collapse'].includes(style.visibility) || style.opacity === '0') return false;
              }
              const box = bounds(element);
              return box.width > 0 && box.height > 0 && box.x < innerWidth && box.y < innerHeight && box.x + box.width > 0 && box.y + box.height > 0;
            };
            return {bounds,visible};
          };
          const hasContent = visible => {
            for (const element of document.querySelectorAll('h1,h2,form,button,input,[role="main"]')) if (visible(element)) return true;
            return false;
          };
          const contentState = () => {
            checks.content++;
            return {path:location.pathname,contentVisible:hasContent(inspectVisibility().visible)};
          };
          const pageState = () => {
            checks.page++;
            const {bounds,visible} = inspectVisibility();
            const login = document.getElementById('pm-login'), form = document.getElementById('pm-login-form');
            const username = form?.querySelector('[data-admin-username]'), password = form?.querySelector('[data-admin-password]'), submit = form?.querySelector('[type="submit"]');
            const loginVisible = visible(login) && visible(username) && visible(password) && visible(submit);
            return {path:location.pathname,readyState:document.readyState,viewport:{width:innerWidth,height:innerHeight},
              contentVisible:hasContent(visible),checks:{...checks},
              loginVisible,loginReady:loginVisible && Boolean(window.PureAdminAuth) && window.PureAdminAuth.authenticated === false && !username.disabled && !password.disabled && !submit.disabled,
              loginBounds:bounds(login),usernameBounds:bounds(username),passwordBounds:bounds(password),submitBounds:bounds(submit)};
          };
          const reportContent = () => {
            if (contentReported) return;
            const state = contentState();
            if (state.contentVisible) {
              window.webkit.messageHandlers.pureApp.postMessage({type:'content-ready',path:state.path});
              contentReported = true; checks.reports++;
            }
          };
          const afterPaint = () => {
            if (paintQueued || contentReported) return;
            paintQueued = true;
            frame(() => frame(() => { paintQueued = false; reportContent(); }));
          };
          const viewportChanged = () => {
            if (viewportQueued) return;
            viewportQueued = true;
            frame(() => frame(() => {
              viewportQueued = false;
              if (!foreground) return;
              window.dispatchEvent(new Event('pure-studio-viewport'));
              afterPaint();
            }));
          };
          window.PureNativeLifecycle = Object.freeze({
            pageState,contentState,viewportChanged,
            navigate(value) {
              let target;
              try { target = new URL(value, location.href); } catch { return false; }
              if (target.origin !== location.origin || target.pathname !== location.pathname || target.search !== location.search || target.username || target.password) return false;
              // A retained workspace needs a route event, not another document
              // load. replaceState also allows the same action to be repeated.
              history.replaceState(history.state, '', target.pathname + target.search + target.hash);
              window.dispatchEvent(new CustomEvent('pure-studio-route', {detail:{hash:target.hash}}));
              viewportChanged();
              return true;
            },
            foreground() {
              foreground = true;
              viewportChanged();
              if (refreshing) return;
              let timer;
              const check = Promise.resolve().then(() => window.PureAdminAuth?.refresh());
              const timeout = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('Session refresh timed out.')), 15000); });
              refreshing = Promise.race([check, timeout]).then(() => {
                if (foreground) window.dispatchEvent(new CustomEvent('pure-studio-foreground', {detail:{authChecked:true}}));
              }).catch(() => {
                if (foreground) window.dispatchEvent(new CustomEvent('pure-studio-foreground', {detail:{authChecked:true,authRefreshFailed:true}}));
              }).finally(() => { clearTimeout(timer); refreshing = null; });
            },
            background() {
              foreground = false;
              window.dispatchEvent(new Event('pure-studio-background'));
              window.speechSynthesis?.cancel();
            }
          });
          window.addEventListener('pure-admin-auth-change', event => {
            const data = event.detail || {};
            if (data.transitioning===true) {
              window.webkit.messageHandlers.pureApp.postMessage({type:'identity-transition'});
              afterPaint(); return;
            }
            window.webkit.messageHandlers.pureApp.postMessage({type:'identity',authenticated:data.authenticated===true,username:data.username||'',role:data.role||'',workspaces:Array.isArray(data.workspaces)?data.workspaces:[]});
            afterPaint();
          });
          if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', afterPaint, {once:true});
          else afterPaint();
          window.addEventListener('load', afterPaint, {once:true});
          window.addEventListener('resize', afterPaint);
          window.visualViewport?.addEventListener('resize', afterPaint);
          window.addEventListener('pageshow', event => { if (event.persisted) { contentReported = false; afterPaint(); } });
          const prepare = () => {
            if (!document.documentElement) return false;
            document.documentElement.dataset.pureNative = 'ios';
            const parent = document.head || document.documentElement;
            // Match the launch background before any remote stylesheet arrives.
            if (!document.getElementById('pure-native-canvas')) {
              const canvas = document.createElement('style'); canvas.id = 'pure-native-canvas';
              canvas.textContent = 'html[data-pure-native="ios"],html[data-pure-native="ios"] body{background:#f6f6f6!important;color:#171717!important;color-scheme:light!important}';
              parent.appendChild(canvas);
            }
            if (!document.getElementById('pure-native-style')) {
              const style = document.createElement('link'); style.id = 'pure-native-style'; style.rel = 'stylesheet'; style.href = '/admin-mobile-app.css';
              parent.appendChild(style);
            }
            return true;
          };
          if (!prepare()) {
            const observer = new MutationObserver(() => { if (prepare()) observer.disconnect(); });
            observer.observe(document, {childList:true});
          }
        })();
        """
        configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        configuration.userContentController.add(self, name: "pureApp")
        let files = StudioNativeFiles()
        files.isActive = { [weak self] in self?.isForeground == true }
        configuration.userContentController.addScriptMessageHandler(files, contentWorld: .page, name: "pureFiles")
        let webView = StudioViewportWebView(frame: .zero, configuration: configuration)
        webView.onViewportChange = { [weak self] in self?.notifyViewport() }
        files.webView = webView; nativeFiles = files
        webView.navigationDelegate = self; webView.uiDelegate = self
        webView.isOpaque = false; webView.backgroundColor = UIColor(named: "LaunchBackground") ?? .systemBackground
        webView.overrideUserInterfaceStyle = .light
        webView.underPageBackgroundColor = webView.backgroundColor
        webView.scrollView.backgroundColor = webView.backgroundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = true
        return webView
    }

    func open(_ url: URL) {
        guard Self.trusted(url) else { return }
        if loaded, errorMessage == nil, let current = webView.url, Self.sameDocument(current, url) {
            pendingRoute = url; foreground(revalidate: true); return
        }
        if loading, errorMessage == nil, let requestedURL, Self.sameDocument(requestedURL, url) {
            pendingRoute = url; foreground(); return
        }
        load(url)
    }
    private static func sameDocument(_ left: URL, _ right: URL) -> Bool {
        guard var lhs = URLComponents(url: left, resolvingAgainstBaseURL: true),
              var rhs = URLComponents(url: right, resolvingAgainstBaseURL: true) else { return false }
        lhs.fragment = nil; rhs.fragment = nil
        return lhs.url == rhs.url
    }
    private func retireNavigation(_ navigation: WKNavigation?) {
        guard let navigation, !retiredNavigations.contains(where: { $0 === navigation }) else { return }
        retiredNavigations.append(navigation)
        if retiredNavigations.count > 8 { retiredNavigations.removeFirst(retiredNavigations.count - 8) }
    }
    private func deliverPendingRoute() {
        guard isForeground, loaded, let url = pendingRoute else { return }
        pendingRoute = nil
        guard let current = webView.url, Self.sameDocument(current, url),
              let data = try? JSONSerialization.data(withJSONObject: [url.absoluteString]),
              let argument = String(data: data, encoding: .utf8) else { return }
        requestedURL = url
        webView.evaluateJavaScript("window.PureNativeLifecycle?.navigate(\(argument)[0])", completionHandler: nil)
    }
    private func notifyViewport() {
        guard isForeground, let webView = createdWebView, webView.window != nil,
              webView.bounds.width > 1, webView.bounds.height > 1 else { return }
        viewportNotification?.cancel()
        let generation = navigationGeneration
        let notification = DispatchWorkItem { [weak self] in
            guard let self, self.isForeground, self.navigationGeneration == generation,
                  let webView = self.createdWebView, webView.window != nil else { return }
            self.viewportNotification = nil
            webView.evaluateJavaScript("window.PureNativeLifecycle?.viewportChanged()", completionHandler: nil)
        }
        viewportNotification = notification
        DispatchQueue.main.async(execute: notification)
    }
    private func load(_ url: URL) {
        retireNavigation(activeNavigation); activeNavigation = nil; pendingNavigation = nil; pendingRoute = nil
        hasStarted = true; requestedURL = url; beginContentLoad()
        pendingNavigation = webView.load(URLRequest(url: url))
        activeNavigation = pendingNavigation
        if pendingNavigation == nil { failed(NSError(domain: "PURE.Navigation", code: 1)) }
    }
    private func beginContentLoad() {
        nativeFiles?.invalidate()
        nativeSpeech?.invalidate()
        viewportNotification?.cancel(); viewportNotification = nil
        navigationGeneration += 1; navigationStartedAt = Date(); navigationStage = "starting"; responseStatus = nil
        contentReady = false; contentInspectionGeneration = nil; contentInspectionRequested = false; contentInspectionCount = 0
        #if DEBUG
        smokePage = [:]
        #endif
        loaded = false; loading = true; errorMessage = nil
        armContentDeadline(); recordSmoke("start"); scheduleSmokeProbe()
    }
    private func armContentDeadline() {
        contentDeadline?.cancel()
        let generation = navigationGeneration
        let deadline = DispatchWorkItem { [weak self] in
            guard let self, self.navigationGeneration == generation, self.loading else { return }
            self.loading = false; self.navigationStage = "timed_out"
            self.errorMessage = "Your workspace is taking longer to load. Check your connection and try again."
            self.recordSmoke("content-timeout")
        }
        contentDeadline = deadline
        DispatchQueue.main.asyncAfter(deadline: .now() + 30, execute: deadline)
    }
    private func inspectContent() {
        guard !contentReady, ["committed", "finished", "timed_out"].contains(navigationStage) else { return }
        if contentInspectionGeneration == navigationGeneration { contentInspectionRequested = true; return }
        let generation = navigationGeneration
        contentInspectionGeneration = generation; contentInspectionCount += 1
        webView.evaluateJavaScript("window.PureNativeLifecycle?.contentState()") { [weak self] result, error in
            guard let self, generation == self.navigationGeneration else { return }
            self.contentInspectionGeneration = nil
            let recheck = self.contentInspectionRequested; self.contentInspectionRequested = false
            let state = result as? [String: Any]
            if state?["contentVisible"] as? Bool == true, state?["path"] as? String == self.requestedURL?.path,
               state?["path"] as? String == self.webView.url?.path {
                self.contentReady = true; self.contentDeadline?.cancel(); self.contentDeadline = nil; self.loading = false; self.errorMessage = nil
            }
            self.recordSmoke("content-inspection", page: state, errorCode: (error as NSError?)?.code)
            // Keep a readiness event that arrived during an earlier inspection;
            // it may be the first event after the document actually painted.
            if recheck && !self.contentReady { self.inspectContent() }
        }
    }
    private func recordSmoke(_ event: String, page: [String: Any]? = nil, errorCode: Int? = nil) {
        #if DEBUG
        guard initialURL.path == "/admin-mobile-home.html", ProcessInfo.processInfo.environment["PURE_NATIVE_SMOKE"] == "1" else { return }
        // Only fixed booleans, geometry and lifecycle metadata leave the app.
        // Never persist page text, form values, account identity or URL queries.
        if let page {
            for key in ["contentVisible", "loginVisible", "loginReady"] { if let value = page[key] as? Bool { smokePage[key] = value } }
            if let value = page["readyState"] as? String, ["loading", "interactive", "complete"].contains(value) { smokePage["readyState"] = value }
            for key in ["viewport", "loginBounds", "usernameBounds", "passwordBounds", "submitBounds"] {
                if let rectangle = page[key] as? [String: Any] {
                    var safe: [String: Double] = [:]
                    for coordinate in ["x", "y", "width", "height"] {
                        if let value = rectangle[coordinate] as? NSNumber, value.doubleValue.isFinite { safe[coordinate] = max(-50000, min(50000, value.doubleValue)) }
                    }
                    smokePage[key] = safe
                }
            }
            if let checks = page["checks"] as? [String: Any] {
                var safe: [String: Int] = [:]
                for key in ["content", "page", "styles", "reports"] {
                    if let count = checks[key] as? NSNumber { safe[key] = max(0, min(100000, count.intValue)) }
                }
                smokePage["checks"] = safe
            }
        }
        let visible = !webView.isHidden && webView.alpha > 0 && webView.bounds.width > 1 && webView.bounds.height > 1 &&
            (webView.window.map { webView.convert(webView.bounds, to: $0).intersects($0.bounds) } ?? false)
        let elapsed = Date().timeIntervalSince(navigationStartedAt)
        smokeEvents.append(["event": event, "stage": navigationStage, "elapsed": elapsed])
        smokeEvents = Array(smokeEvents.suffix(30))
        var payload: [String: Any] = ["stage": navigationStage, "elapsed": elapsed, "navigation": navigationGeneration,
            "webViewsCreated": Self.webViewsCreated, "contentInspections": contentInspectionCount,
            "loading": loading, "hasError": errorMessage != nil, "atHome": webView.url?.path == "/admin-mobile-home.html",
            "windowAttached": webView.window != nil, "nativeVisible": visible,
            "nativeBounds": ["width": Double(webView.bounds.width), "height": Double(webView.bounds.height)],
            "page": smokePage, "events": smokeEvents]
        if let launchID = ProcessInfo.processInfo.environment["PURE_NATIVE_SMOKE_LAUNCH_ID"], launchID.count == 32,
           launchID.allSatisfy({ "0123456789abcdef".contains($0) }) { payload["launchId"] = launchID }
        if let responseStatus { payload["httpStatus"] = responseStatus }
        if let errorCode { payload["errorCode"] = errorCode }
        if let directory = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first,
           let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]) {
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try? data.write(to: directory.appendingPathComponent("pure-native-smoke.json"), options: .atomic)
        }
        #endif
    }
    private func scheduleSmokeProbe() {
        #if DEBUG
        guard initialURL.path == "/admin-mobile-home.html", ProcessInfo.processInfo.environment["PURE_NATIVE_SMOKE"] == "1", smokeProbe == nil, smokeSamples < 90 else { return }
        let probe = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.smokeProbe = nil; self.smokeSamples += 1
            let generation = self.navigationGeneration
            self.recordSmoke("probe")
            // Observation only: Debug must not repair a loader that Release
            // would leave pending. Production readiness uses page events.
            self.webView.evaluateJavaScript("window.PureNativeLifecycle?.pageState()") { [weak self] result, error in
                guard let self, generation == self.navigationGeneration else { return }
                self.recordSmoke("probe-content", page: result as? [String: Any], errorCode: (error as NSError?)?.code)
            }
            self.scheduleSmokeProbe()
        }
        smokeProbe = probe
        DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: probe)
        #endif
    }
    static func trusted(_ url: URL) -> Bool { url.scheme == "https" && url.host == "www.moleculedept.com" && (url.port == nil || url.port == 443) && url.user == nil && url.password == nil }
    func retry() { load(requestedURL ?? webView.url ?? initialURL) }
    func back() { if webView.canGoBack { webView.goBack() } }
    func foreground(revalidate: Bool = false) {
        let entering = !isForeground
        isForeground = true
        // scenePhase and tab activation can arrive before WKWebView.url exists.
        if requestedURL == nil { load(webView.url ?? initialURL); return }
        if loading && contentDeadline == nil { armContentDeadline() }
        inspectContent()
        notifyViewport()
        deliverPendingRoute()
        guard loaded, entering || revalidate else { return }
        webView.setAllMediaPlaybackSuspended(false, completionHandler: nil)
        webView.evaluateJavaScript("window.PureNativeLifecycle?.foreground()", completionHandler: nil)
    }
    func refreshIdentity() { guard loaded else { return }; webView.evaluateJavaScript("window.PureAdminAuth?.refresh().catch(() => {})", completionHandler: nil) }
    func background() {
        isForeground = false
        nativeFiles?.invalidate()
        nativeSpeech?.invalidate()
        contentDeadline?.cancel(); contentDeadline = nil
        viewportNotification?.cancel(); viewportNotification = nil
        dismissDialog()
        // Unopened tabs have no WebView to suspend. Do not allocate one merely
        // because the app or an unrelated page moved into the background.
        guard let webView = createdWebView else { return }
        if loaded { webView.evaluateJavaScript("window.PureNativeLifecycle?.background()", completionHandler: nil) }
        webView.setAllMediaPlaybackSuspended(true, completionHandler: nil)
        webView.setMicrophoneCaptureState(.none, completionHandler: nil)
        webView.setCameraCaptureState(.none, completionHandler: nil)
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == "https", message.frameInfo.securityOrigin.host == "www.moleculedept.com", [0, 443].contains(message.frameInfo.securityOrigin.port), let body = message.body as? [String: Any] else { return }
        if let type = body["type"] as? String, type == "close-studio" || type == "studio-header-ready" {
            guard let onCloseStudio, let view = createdWebView, message.webView === view,
                  let url = view.url, Self.trusted(url), url.path == "/admin-studio.html" else { return }
            if type == "studio-header-ready" { studioHeaderReady = true }
            else if isForeground { view.endEditing(true); onCloseStudio() }
            return
        } else if body["type"] as? String == "identity-transition" {
            nativeFiles?.invalidate(); nativeSpeech?.invalidate(); fileIdentity = ""
            cancelSignIn()
            return
        } else if body["type"] as? String == "identity" {
            let nextIdentity = "\(body["authenticated"] as? Bool == true):\(body["username"] as? String ?? ""):\(body["role"] as? String ?? ""):\((body["workspaces"] as? [String] ?? []).sorted().joined(separator: ","))"
            if nextIdentity != fileIdentity { nativeFiles?.invalidate(); nativeSpeech?.invalidate(); cancelSignIn(); fileIdentity = nextIdentity }
            onIdentity?(body["authenticated"] as? Bool == true, body["username"] as? String ?? "", body["role"] as? String ?? "", body["workspaces"] as? [String] ?? [])
        } else if body["type"] as? String == "haptic", isForeground, webView.url?.path == "/admin-studio.html" {
            guard Date().timeIntervalSince(lastHaptic) >= 0.08 else { return }
            if body["kind"] as? String == "selection" { selectionFeedback.selectionChanged(); selectionFeedback.prepare() }
            else if body["kind"] as? String == "light" { lightFeedback.impactOccurred(); lightFeedback.prepare() }
            else { return }
            lastHaptic = Date()
        } else if let type = body["type"] as? String, ["speech-start", "speech-stop", "speech-abort", "speech-play", "speech-cancel-playback"].contains(type),
                  let id = body["id"] as? String, !id.isEmpty, id.count <= 80,
                  id.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }),
                  webView.url?.path == "/admin-studio.html" {
            if type == "speech-abort" { nativeSpeech?.abort(id: id); return }
            if type == "speech-cancel-playback" { nativeSpeech?.cancelPlayback(id: id); return }
            guard isForeground, fileIdentity.hasPrefix("true:") else { return }
            if type == "speech-stop" { nativeSpeech?.stop(id: id); return }
            if type == "speech-play" {
                guard let base64 = body["base64"] as? String, base64.utf8.count <= 3_840_060 else { return }
                nativeSpeech?.play(id: id, base64: base64); return
            }
            if nativeSpeech == nil {
                let speech = StudioSpeechCapture()
                speech.onEvent = { [weak self] payload in self?.sendSpeechEvent(payload) }
                speech.onPlaybackEvent = { [weak self] payload in self?.sendSpeechEvent(payload, event: "pure-studio-playback") }
                nativeSpeech = speech
            }
            let language = String((body["language"] as? String ?? "en-US").prefix(40))
            nativeSpeech?.start(id: id, language: language, continuous: body["continuous"] as? Bool == true)
        } else if body["type"] as? String == "content-ready", body["path"] as? String == requestedURL?.path {
            // Inspect the current document; an old document's delayed message
            // must never clear a newer navigation's loading state.
            inspectContent()
        } else if body["type"] as? String == "report", let html = body["html"] as? String, !html.isEmpty {
            shareReport(html)
        }
    }
    private func sendSpeechEvent(_ payload: [String: Any], event: String = "pure-studio-speech") {
        guard isForeground, let webView = createdWebView, let url = webView.url,
              Self.trusted(url), url.path == "/admin-studio.html", fileIdentity.hasPrefix("true:"),
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let argument = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('\(event)',{detail:\(argument)}))", completionHandler: nil)
    }
    private func shareReport(_ html: String) {
        do {
            let renderer = BusinessReportRenderer()
            renderer.addPrintFormatter(UIMarkupTextPrintFormatter(markupText: html), startingAtPageAt: 0)
            let count = renderer.numberOfPages
            guard count > 0 else { throw NSError(domain: "PURE.Report", code: 1) }
            renderer.prepare(forDrawingPages: NSRange(location: 0, length: count))
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let url = directory.appendingPathComponent("Molecule-Dept-fulfillment-report.pdf")
            try UIGraphicsPDFRenderer(bounds: renderer.paperRect).writePDF(to: url) { context in
                for page in 0..<count { context.beginPage(); renderer.drawPage(at: page, in: context.pdfContextBounds) }
            }
            download = SharedDownload(url: url)
            webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('pure-native-report', {detail:{ok:true}}))", completionHandler: nil)
        } catch {
            webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('pure-native-report', {detail:{ok:false}}))", completionHandler: nil)
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if navigationAction.shouldPerformDownload { decisionHandler(.download); return }
        if url.scheme == "blob" && Self.trusted(webView.url ?? initialURL) { decisionHandler(.allow); return }
        if Self.trusted(url) {
            if navigationAction.targetFrame?.isMainFrame != false && onNavigation?(url) == true { decisionHandler(.cancel); return }
            if navigationAction.targetFrame?.isMainFrame != false { requestedURL = url }
            decisionHandler(.allow); return
        }
        if navigationAction.targetFrame?.isMainFrame != false, ["https", "http"].contains(url.scheme ?? ""), Self.trusted(webView.url ?? initialURL) { openExternal(url) }
        decisionHandler(.cancel)
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if navigationResponse.isForMainFrame { responseStatus = (navigationResponse.response as? HTTPURLResponse)?.statusCode; recordSmoke("response") }
        if !navigationResponse.canShowMIMEType || (navigationResponse.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().contains("attachment") == true { decisionHandler(.download) }
        else { decisionHandler(.allow) }
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard let navigation, !retiredNavigations.contains(where: { $0 === navigation }) else { return }
        if let pendingNavigation, navigation !== pendingNavigation { retireNavigation(navigation); return }
        dismissDialog()
        // load() already fenced and timed this navigation before dispatching it.
        // Link, back/forward and script navigations start their own fence here.
        if let pendingNavigation, navigation === pendingNavigation { self.pendingNavigation = nil }
        else { retireNavigation(activeNavigation); beginContentLoad() }
        activeNavigation = navigation
    }
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard let navigation, navigation === activeNavigation else { return }
        if studioHeaderReady { studioHeaderReady = false }
        navigationStage = "committed"; inspectContent(); recordSmoke("commit")
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let navigation, navigation === activeNavigation else { return }
        loaded = true; requestedURL = webView.url; navigationStage = "finished"
        // Studio routes and conversations keep their own history. Only show
        // the browser Back control on other documents opened from Studio.
        canGoBack = webView.canGoBack && (onCloseStudio == nil || webView.url?.path != "/admin-studio.html")
        inspectContent(); recordSmoke("finish")
        deliverPendingRoute(); notifyViewport()
        // The page already performs its own first authentication and data load.
        // Re-running foreground here used to duplicate both requests on launch.
        webView.setAllMediaPlaybackSuspended(!isForeground, completionHandler: nil)
        if !isForeground { webView.evaluateJavaScript("window.PureNativeLifecycle?.background()", completionHandler: nil) }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard let navigation, navigation === activeNavigation else { return }; failed(error)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard let navigation, navigation === activeNavigation else { return }; failed(error)
    }
    private func failed(_ error: Error) {
        if (error as NSError).code == NSURLErrorCancelled { return }
        contentDeadline?.cancel(); contentDeadline = nil; loading = false; navigationStage = "failed"
        errorMessage = "Could not connect. Check your internet connection, then try again."
        recordSmoke("navigation-failed", errorCode: (error as NSError).code)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        nativeSpeech?.invalidate()
        let restoreURL = pendingRoute ?? requestedURL ?? webView.url ?? initialURL
        loaded = false; requestedURL = nil
        if isForeground { load(restoreURL) }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        if Self.trusted(url) { if onNavigation?(url) != true { webView.load(navigationAction.request) } }
        else if ["https", "http"].contains(url.scheme ?? "") { openExternal(url) }
        return nil
    }
    private func openExternal(_ url: URL) {
        if let state = signInState(url) { startSignIn(url, state: state) } else { externalLink = ExternalLink(url: url) }
    }
    // A plugin sign-in from Studio that returns to this store.
    private func signInState(_ url: URL) -> String? {
        guard url.scheme == "https", let page = webView.url, Self.trusted(page), page.path == "/admin-studio.html",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: true)?.queryItems,
              items.first(where: { $0.name == "response_type" })?.value == "code",
              let target = items.first(where: { $0.name == "redirect_uri" })?.value.flatMap(URL.init(string:)), Self.trusted(target),
              let state = items.first(where: { $0.name == "state" })?.value, state.count == 43,
              state.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else { return nil }
        return state
    }
    // Services such as Google refuse to sign in inside an app's own web view,
    // and a separate Safari sheet has none of this app's cookies. The system
    // session signs in, then this web view, which holds the cookie that proves
    // it started the request, finishes the connection.
    private func startSignIn(_ url: URL, state: String) {
        cancelSignIn()
        let id = UUID()
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: Self.signInScheme) { [weak self] callback, error in
            let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
            Task { @MainActor in
                // A replaced or cancelled session must not finish a newer one.
                guard let self, self.signInID == id else { return }
                self.signIn = nil
                if let callback { await self.finishSignIn(callback, state: state, id: id); return }
                self.signInID = nil
                if !cancelled { self.notice = "The sign-in page could not open. Please try again." }
            }
        }
        signIn = session; signInID = id
        session.presentationContextProvider = self
        if !session.start() { signIn = nil; signInID = nil; notice = "The sign-in page could not open. Please try again." }
    }
    private func cancelSignIn() { let session = signIn; signIn = nil; signInID = nil; session?.cancel() }
    private func finishSignIn(_ callback: URL, state: String, id: UUID) async {
        defer { if signInID == id { signInID = nil } }
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard callback.scheme == Self.signInScheme, items.first(where: { $0.name == "state" })?.value == state,
              let view = createdWebView, let page = view.url, Self.trusted(page), page.path == "/admin-studio.html" else {
            notice = "The sign-in did not match this request. Start again from Plugins."; return
        }
        var query = ["studio": "oauth_callback", "state": state]
        for name in ["code", "error"] { if let value = items.first(where: { $0.name == name })?.value { query[name] = value } }
        // Finishing in place keeps the open conversation and its draft.
        let finish = """
        const reply = await fetch('/api/customer-config?' + new URLSearchParams(query), {credentials:'same-origin', redirect:'manual', cache:'no-store'});
        if (reply.type === 'opaqueredirect') return '';
        const body = await reply.json().catch(() => null);
        return typeof body?.error === 'string' && body.error ? body.error : 'The plugin could not connect. Please try again.';
        """
        var problem = ""
        do {
            problem = try await view.callAsyncJavaScript(finish, arguments: ["query": query], in: nil, contentWorld: .defaultClient) as? String ?? ""
        } catch { problem = "The connection dropped before the plugin finished connecting. Check Plugins, then try again if needed." }
        // The account may have changed, or another sign-in started, meanwhile.
        guard signInID == id else { return }
        if !problem.isEmpty { notice = String(problem.prefix(300)) }
        guard let plugins = URL(string: "/admin-studio.html#connections", relativeTo: Self.origin)?.absoluteURL else { return }
        // If Studio was closed meanwhile, show Plugins when it next opens.
        if isForeground { open(plugins) } else { pendingRoute = plugins }
    }
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { createdWebView?.window ?? ASPresentationAnchor() }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.protocol == "https" && origin.host == "www.moleculedept.com" && frame.isMainFrame ? .prompt : .deny)
    }
    private func presentDialog(_ alert: UIAlertController, frame: WKFrameInfo, cancel: @escaping () -> Void) -> Bool {
        guard frame.isMainFrame, frame.securityOrigin.protocol == "https", frame.securityOrigin.host == "www.moleculedept.com",
              UIApplication.shared.applicationState == .active, cancelDialog == nil,
              var presenter = webView.window?.rootViewController else { return false }
        while let presented = presenter.presentedViewController { presenter = presented }
        guard !presenter.isBeingDismissed, !(presenter is UIAlertController) else { return false }
        cancelDialog = cancel; dialogController = alert
        presenter.present(alert, animated: true)
        return true
    }
    private func finishDialog() { cancelDialog = nil; dialogController = nil }
    private func dismissDialog() {
        let cancel = cancelDialog; cancelDialog = nil
        dialogController?.dismiss(animated: false); dialogController = nil
        cancel?()
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let reply = JavaScriptReply<Void> { _ in completionHandler() }
        let alert = UIAlertController(title: Self.brand, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self] _ in self?.finishDialog(); reply.finish(()) })
        if !presentDialog(alert, frame: frame, cancel: { reply.finish(()) }) { reply.finish(()) }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let reply = JavaScriptReply(completionHandler)
        let alert = UIAlertController(title: Self.brand, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in self?.finishDialog(); reply.finish(false) })
        alert.addAction(UIAlertAction(title: "Confirm", style: .default) { [weak self] _ in self?.finishDialog(); reply.finish(true) })
        if !presentDialog(alert, frame: frame, cancel: { reply.finish(false) }) { reply.finish(false) }
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let reply = JavaScriptReply(completionHandler)
        let alert = UIAlertController(title: Self.brand, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText; $0.autocapitalizationType = .none }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in self?.finishDialog(); reply.finish(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak self, weak alert] _ in self?.finishDialog(); reply.finish(alert?.textFields?.first?.text ?? "") })
        if !presentDialog(alert, frame: frame, cancel: { reply.finish(nil) }) { reply.finish(nil) }
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        do {
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let safeName = URL(fileURLWithPath: suggestedFilename).lastPathComponent
            let target = directory.appendingPathComponent(safeName.isEmpty ? "Document" : safeName)
            downloadPaths[ObjectIdentifier(download)] = target; completionHandler(target)
        } catch { completionHandler(nil); errorMessage = "The file could not be saved. Please try again." }
    }
    func downloadDidFinish(_ download: WKDownload) { if let url = downloadPaths.removeValue(forKey: ObjectIdentifier(download)) { self.download = SharedDownload(url: url) } }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) { downloadPaths.removeValue(forKey: ObjectIdentifier(download)); errorMessage = "The download did not finish. Please try again." }
}

struct StudioWebView: UIViewRepresentable {
    let session: StudioWebSession
    func makeUIView(context: Context) -> WKWebView { session.webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

struct StudioPage: View {
    @ObservedObject var session: StudioWebSession
    var active = true

    private var closeStudioButton: some View {
        Button { session.onCloseStudio?() } label: {
            Image(systemName: "xmark").font(.system(size: 16, weight: .medium))
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }.accessibilityLabel("Close Studio")
    }

    var body: some View {
        let fallback = session.onCloseStudio != nil && (!session.studioHeaderReady || session.errorMessage != nil)
        let showBar = session.canGoBack || (fallback && !session.loading && session.errorMessage == nil)
        VStack(spacing: 0) {
            if showBar {
                HStack {
                    if session.canGoBack {
                        Button { session.back() } label: { Label("Back", systemImage: "chevron.left").frame(minHeight: 44) }
                    }
                    Spacer()
                    if fallback { closeStudioButton }
                }.font(.system(size: 15)).padding(.leading, 16).padding(.trailing, 8)
            }
            ZStack(alignment: .top) {
                // TabView may evaluate every tab body. Only an activated page
                // mounts a WebView; once opened it remains mounted and retains
                // its document, navigation history, form input and drafts.
                if session.hasStarted { StudioWebView(session: session).frame(maxWidth: .infinity, maxHeight: .infinity) }
                if session.loading && !session.studioHeaderReady {
                    HStack(spacing: 10) { ProgressView().tint(.black); Text("Loading workspace…").font(.system(size: 14)) }
                        .foregroundStyle(.primary).padding(12).background(.ultraThinMaterial, in: Capsule()).padding(.top, 8)
                        .accessibilityElement(children: .combine)
                }
                if let error = session.errorMessage {
                    VStack(spacing: 18) {
                        Image(systemName: "wifi.exclamationmark").font(.system(size: 30))
                        Text(error).font(.system(size: 16)).multilineTextAlignment(.center)
                        Button("Try again") { session.retry() }.buttonStyle(.borderedProminent).tint(.black).foregroundStyle(.white)
                    }.padding(28).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color("LaunchBackground"))
                }
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }.frame(maxWidth: .infinity, maxHeight: .infinity).background(Color("LaunchBackground")).tint(.black)
        // Avoid resizing the conversation when the first paint replaces the loader.
        .overlay(alignment: .topTrailing) {
            if fallback && !showBar { closeStudioButton.padding(.trailing, 8).tint(.black) }
        }
        .onAppear { if active { session.foreground() } }
        .alert(StudioWebSession.brand, isPresented: Binding(get: { session.notice != nil }, set: { if !$0 { session.notice = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(session.notice ?? "") }
        .sheet(item: $session.download) { item in ShareFile(url: item.url) }
        .sheet(item: $session.externalLink, onDismiss: { session.foreground(revalidate: true) }) { item in LinkedPage(url: item.url) }
    }
}

struct ShareFile: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: [url], applicationActivities: nil) }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
struct LinkedPage: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> SFSafariViewController { let controller = SFSafariViewController(url: url); controller.preferredControlTintColor = .black; controller.preferredBarTintColor = UIColor(named: "LaunchBackground"); return controller }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
