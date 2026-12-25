import SwiftUI
import WebKit

enum BusinessTab: String, CaseIterable, Identifiable {
    case home = "Home", orders = "Orders", products = "Inventory", menu = "Menu"
    var id: String { rawValue }
    var icon: String { switch self { case .home: return "house"; case .orders: return "tray"; case .products: return "shippingbox"; case .menu: return "line.3.horizontal" } }
    var path: String { switch self { case .home: return "/admin-mobile-home.html"; case .orders: return "/admin-orders.html"; case .products: return "/admin-inventory.html"; case .menu: return "/admin-mobile-menu.html" } }
}

@MainActor final class PureAppModel: ObservableObject {
    @Published var selected: BusinessTab = .home
    @Published var studioPresented = false
    @Published var studioAllowed = false
    @Published var signedIn = false
    let pages: [BusinessTab: StudioWebSession]
    let studio = StudioWebSession(path: "/admin-studio.html")
    private var identity = ""

    init() {
        pages = Dictionary(uniqueKeysWithValues: BusinessTab.allCases.map { ($0, StudioWebSession(path: $0.path)) })
        studio.onCloseStudio = { [weak self] in
            guard let self, self.studioPresented else { return }
            self.studio.background()
            self.studioPresented = false
        }
        for page in Array(pages.values) + [studio] {
            page.onNavigation = { [weak self, weak page] url in
                guard let self, let page else { return false }
                if page === self.studio && !self.studioAllowed { return true }
                let visible = (page === self.pages[self.selected] && !self.studioPresented) || (page === self.studio && self.studioPresented)
                if url.path == "/admin-studio.html", page !== self.studio {
                    guard visible, self.studioAllowed else { return true }
                    self.studio.open(url); self.studioPresented = true; return true
                }
                if let tab = BusinessTab.allCases.first(where: { $0.path == url.path }), self.pages[tab] !== page {
                    guard visible else { return true }
                    if page === self.studio { self.studio.background(); self.studioPresented = false }
                    self.selected = tab; self.pages[tab]?.open(url); return true
                }
                return false
            }
            page.onIdentity = { [weak self, weak page] authenticated, username, role, workspaces in
                guard let self else { return }
                // A valid session on a forbidden page reports page-level denial, not logout.
                let sessionActive = authenticated || (!username.isEmpty && ["ADMIN", "TEAM"].contains(role) && !workspaces.isEmpty)
                let value = "\(sessionActive):\(username):\(role):\(workspaces.sorted().joined(separator: ","))"
                guard self.identity != value else { return }
                self.identity = value; self.signedIn = sessionActive
                self.studioAllowed = sessionActive && workspaces.contains("studio")
                if !self.studioAllowed { self.studioPresented = false; self.studio.background() }
                if !sessionActive { self.selected = .home }
                let permitted = Array(self.pages.values) + (self.studioAllowed ? [self.studio] : [])
                for other in permitted where other !== page {
                    other.refreshIdentity()
                }
            }
        }
        pages[.home]?.foreground()
    }

    func foreground(revalidate: Bool = false) {
        if studioPresented { studio.foreground(revalidate: revalidate) }
        else { pages[selected]?.foreground(revalidate: revalidate) }
    }
    func background() { for page in Array(pages.values) + [studio] { page.background() } }
}

@main @MainActor struct PureApp: App {
    @StateObject private var model = PureAppModel()
    @Environment(\.scenePhase) private var phase
    var body: some Scene {
        WindowGroup {
            PureRootView(model: model).preferredColorScheme(.light)
                .onChange(of: phase) { _, value in
                    if value == .active { model.foreground(revalidate: true) }
                    else if value == .background { model.background() }
                }
        }
    }
}

struct PureRootView: View {
    @ObservedObject var model: PureAppModel
    var body: some View {
        TabView(selection: $model.selected) {
            ForEach(model.signedIn ? BusinessTab.allCases : [.home]) { tab in
                StudioPage(session: model.pages[tab]!, active: model.selected == tab && !model.studioPresented)
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        if model.studioAllowed {
                            Button { model.studioPresented = true } label: {
                                HStack(spacing: 11) {
                                    Image("PureMark").resizable().scaledToFit().frame(width: 24, height: 24).accessibilityHidden(true)
                                    Text("Ask Studio").font(.subheadline.weight(.medium))
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.footnote.weight(.medium))
                                }.foregroundStyle(.primary).padding(.horizontal, 17).frame(minHeight: 48)
                                    .background(.regularMaterial, in: Capsule())
                                    .overlay(Capsule().stroke(Color.primary.opacity(0.08), lineWidth: 1))
                            }.buttonStyle(.plain).accessibilityLabel("Open Studio assistant")
                                .padding(.horizontal, 14).padding(.vertical, 8).background(Color("LaunchBackground"))
                        }
                    }
                    .toolbar(model.signedIn ? .visible : .hidden, for: .tabBar)
                    .tabItem { Label(tab.rawValue, systemImage: tab.icon) }.tag(tab)
            }
        }
        .tint(.black)
        .toolbarBackground(.regularMaterial, for: .tabBar)
        .toolbarBackground(.visible, for: .tabBar)
        .onChange(of: model.selected) { previous, _ in model.pages[previous]?.background(); model.foreground() }
        .fullScreenCover(isPresented: $model.studioPresented, onDismiss: {
            model.studio.background(); model.foreground()
        }) {
            // Studio owns a single toolbar. Keep the WebView inside the system
            // safe area so its composer also follows the keyboard.
            StudioPage(session: model.studio)
                .presentationBackground(Color("LaunchBackground"))
                .accessibilityAction(.escape) { model.studio.onCloseStudio?() }
                .onAppear { model.pages[model.selected]?.background() }
        }
    }
}
