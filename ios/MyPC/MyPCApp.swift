import SwiftUI

/// Querformat ist nur in der Bildschirmansicht erlaubt (gesteuert von der Web-Oberflaeche).
final class AppDelegate: NSObject, UIApplicationDelegate {
    static var allowLandscape = false

    func application(_ application: UIApplication,
                     supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        AppDelegate.allowLandscape ? .allButUpsideDown : .portrait
    }
}

@main
struct MyPCApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView().environmentObject(model)
        }
    }
}

/// Zeigt je nach Phase BIOS, Boot-Logo, Setup, Fehler oder die MyPC-Oberflaeche.
struct RootView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            // Die Web-Oberflaeche laedt schon unsichtbar im Hintergrund, waehrend das Boot-Logo laeuft.
            if model.webStarted {
                WebViewRep(webView: model.web.webView)
                    .ignoresSafeArea()
                    .opacity(model.phase == .running ? 1 : 0)
                    .allowsHitTesting(model.phase == .running)
            }

            Group {
                switch model.phase {
                case .bios: BIOSView()
                case .bootLogo: BootLogoView()
                case .setup: SetupView()
                case .noBoot: NoBootView()
                case .running: EmptyView()
                }
            }
            .transition(.opacity)
        }
        .statusBarHidden(model.phase != .running)
        .preferredColorScheme(.dark)
        .animation(.easeInOut(duration: 0.35), value: model.phase)
    }
}
