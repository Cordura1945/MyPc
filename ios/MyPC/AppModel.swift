import SwiftUI
import UIKit

enum Phase {
    case bios, bootLogo, setup, noBoot, running
}

enum BootMode: String, CaseIterable {
    case full, short, off

    var label: String {
        switch self {
        case .full: return "Voll"
        case .short: return "Kurz"
        case .off: return "Aus"
        }
    }

    /// Zeitfaktor fuer die Animationen
    var speed: Double {
        switch self {
        case .full: return 1
        case .short: return 0.35
        case .off: return 0
        }
    }
}

@MainActor
final class AppModel: ObservableObject {
    @Published var phase: Phase = .bios
    @Published var probeResult: Bool?
    @Published var webStarted = false
    @Published var webReady = false
    @Published var webError = false
    @Published var pcURL: String {
        didSet { UserDefaults.standard.set(pcURL, forKey: "pcURL") }
    }
    @Published var bootMode: BootMode {
        didSet { UserDefaults.standard.set(bootMode.rawValue, forKey: "bootMode") }
    }

    /// Setup wurde aus der laufenden App geoeffnet: Abbrechen fuehrt dorthin zurueck.
    var setupReturnsToRunning = false
    let web: WebController
    private var probeTask: Task<Void, Never>?

    init() {
        // "-pcURL <adresse>" als Startargument ueberschreibt den gespeicherten Wert (fuer Tests).
        pcURL = UserDefaults.standard.string(forKey: "pcURL") ?? ""
        bootMode = BootMode(rawValue: UserDefaults.standard.string(forKey: "bootMode") ?? "") ?? .full
        web = WebController()
        web.model = self
        boot()
    }

    var validURL: URL? { Self.normalize(pcURL) }

    static func normalize(_ raw: String) -> URL? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        let lower = s.lowercased()
        if !lower.hasPrefix("http://") && !lower.hasPrefix("https://") { s = "https://" + s }
        while s.hasSuffix("/") { s.removeLast() }
        guard let url = URL(string: s), let host = url.host, !host.isEmpty else { return nil }
        return url
    }

    /// Kaltstart: BIOS -> Boot-Logo -> MyPC. Die Erreichbarkeit wird parallel echt geprueft.
    func boot() {
        probeTask?.cancel()
        probeResult = nil
        webReady = false
        webError = false
        setupReturnsToRunning = false
        setLandscape(false)
        guard let url = validURL else {
            phase = bootMode == .off ? .setup : .bios
            return
        }
        phase = bootMode == .off ? .bootLogo : .bios
        probeTask = Task { [weak self] in
            let ok = await AppModel.probe(url)
            guard let self, !Task.isCancelled else { return }
            self.probeResult = ok
            if ok {
                self.webStarted = true
                self.web.load(url)
            }
        }
    }

    nonisolated static func probe(_ url: URL) async -> Bool {
        let req = URLRequest(url: url.appendingPathComponent("manifest.webmanifest"),
                             cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            return (resp as? HTTPURLResponse)?.statusCode == 200
        } catch {
            return false
        }
    }

    /// Boot-Logo zeigen, bis die Oberflaeche bereit ist (mindestens kurz, hoechstens 12 s).
    func runBootLogo() async {
        let start = Date()
        while probeResult == nil {
            if Task.isCancelled { return }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        if probeResult == false {
            if !Task.isCancelled && phase == .bootLogo { phase = .noBoot }
            return
        }
        let minimum = 2.2 * bootMode.speed
        while !webReady || Date().timeIntervalSince(start) < minimum {
            if Task.isCancelled { return }
            if webError {
                if phase == .bootLogo { phase = .noBoot }
                return
            }
            if Date().timeIntervalSince(start) > 12 { break }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        if !Task.isCancelled && phase == .bootLogo { phase = .running }
    }

    func openSetup() {
        setupReturnsToRunning = (phase == .running)
        probeTask?.cancel()
        phase = .setup
    }

    /// Nachrichten aus der Web-Oberflaeche (window.webkit.messageHandlers.mypc)
    func handleWebMessage(_ message: String) {
        switch message {
        case "ready": webReady = true
        case "setup": openSetup()
        case "reboot": boot()
        case "orient:all": setLandscape(true)
        case "orient:portrait": setLandscape(false)
        default: break
        }
    }

    /// Bildschirmansicht darf ins Querformat; sonst immer Hochformat.
    func setLandscape(_ allowed: Bool) {
        guard AppDelegate.allowLandscape != allowed else { return }
        AppDelegate.allowLandscape = allowed
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        scene.windows.first?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        if !allowed {
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) { _ in }
        }
    }

    func webFailed() {
        webError = true
        if phase == .running {
            setLandscape(false)
            phase = .noBoot
        }
    }
}
