import AVFoundation
import SwiftUI
import UIKit

private let biosGray = Color(white: 0.72)
private let biosFont = Font.system(size: 13, design: .monospaced)

// MARK: - BIOS / POST

struct BIOSView: View {
    @EnvironmentObject var model: AppModel
    @State private var lines: [Line] = []
    @State private var fast = false

    struct Line: Identifiable {
        let id = UUID()
        var text: String
        var color: Color
    }

    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()

            VStack(alignment: .leading, spacing: 3) {
                ForEach(lines) { line in
                    Text(line.text)
                        .foregroundColor(line.color)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                }
                Cursor()
                Spacer()
                HStack(spacing: 0) {
                    Text("Press ").foregroundColor(biosGray)
                    Button { model.openSetup() } label: {
                        Text("[DEL]").underline().foregroundColor(.white)
                    }
                    Text(" to enter SETUP").foregroundColor(biosGray)
                }
                Text("Tippen zum Überspringen")
                    .foregroundColor(Color(white: 0.4))
                    .padding(.top, 4)
            }
            .font(biosFont)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 8)

            Image("BootLogo")
                .resizable()
                .scaledToFit()
                .frame(width: 54, height: 54)
                .padding(.trailing, 16)
                .padding(.top, 8)
        }
        .contentShape(Rectangle())
        .onTapGesture { fast = true }
        .task { await run() }
    }

    private func add(_ text: String, _ color: Color = biosGray) {
        lines.append(Line(text: text, color: color))
    }

    private func pause(_ seconds: Double) async {
        let factor = (fast ? 0.12 : 1) * max(model.bootMode.speed, 0.1)
        try? await Task.sleep(nanoseconds: UInt64(seconds * factor * 1_000_000_000))
    }

    /// Phase nur wechseln, wenn der Nutzer nicht inzwischen z. B. ins Setup gegangen ist.
    private func go(_ phase: Phase) {
        if !Task.isCancelled && model.phase == .bios { model.phase = phase }
    }

    private func run() async {
        lines = []
        add("MyPC BIOS v1.0", .white)
        add("Copyright (C) 2026 MyPC Systems")
        add("Release 12/01/2026")
        add("")
        Beep.play()
        await pause(0.4)

        let device = UIDevice.current
        add("System  : \(DeviceInfo.machine) (\(device.systemName) \(device.systemVersion))")
        await pause(0.15)
        add("CPU     : \(ProcessInfo.processInfo.processorCount)-Core ARM64 Processor")
        await pause(0.15)

        // Speichertest mit echtem Wert, zaehlt hoch
        let totalKB = ProcessInfo.processInfo.physicalMemory / 1024
        add("Memory  : 0K")
        let mem = lines.count - 1
        for step in 1...24 {
            lines[mem].text = "Memory  : \(totalKB * UInt64(step) / 24)K"
            await pause(0.035)
        }
        lines[mem].text += " OK"
        add("")
        await pause(0.3)

        guard let url = model.validURL else {
            add("CMOS checksum error - Defaults loaded", .yellow)
            add("Keine PC-Adresse eingetragen.", .yellow)
            add("")
            add("Starte SETUP ...", .white)
            await pause(2.4)
            if !Task.isCancelled && model.phase == .bios { model.openSetup() }
            return
        }

        add("Boot Order  : Network (Tailscale)")
        await pause(0.15)
        add("Boot Device : \(url.host ?? url.absoluteString)")
        await pause(0.2)

        // Echte Verbindungspruefung: Punkte laufen, bis der PC antwortet
        add("Connecting ", .white)
        let conn = lines.count - 1
        var dots = 0
        while model.probeResult == nil {
            if Task.isCancelled || model.phase != .bios { return }
            lines[conn].text += "."
            dots += 1
            if dots > 28 {
                lines[conn].text = "Connecting "
                dots = 0
            }
            try? await Task.sleep(nanoseconds: 180_000_000)
        }

        if model.probeResult == true {
            lines[conn].text += " OK"
            lines[conn].color = .green
            add("")
            add("Booting from Network ...", .white)
            await pause(0.7)
            go(.bootLogo)
        } else {
            lines[conn].text += " FAILED"
            lines[conn].color = .red
            await pause(0.9)
            go(.noBoot)
        }
    }
}

// MARK: - Boot-Logo

struct BootLogoView: View {
    @EnvironmentObject var model: AppModel
    @State private var spin = false
    @State private var appear = false

    private let accent = Color(red: 0.30, green: 0.80, blue: 1.0)

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing: 0) {
                Spacer()
                Image("BootLogo")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 150, height: 150)
                    .shadow(color: accent.opacity(0.45), radius: 30)
                    .opacity(appear ? 1 : 0)
                    .scaleEffect(appear ? 1 : 0.94)
                Spacer().frame(height: 110)
                Circle()
                    .trim(from: 0, to: 0.72)
                    .stroke(AngularGradient(gradient: Gradient(colors: [accent.opacity(0), accent]), center: .center),
                            style: StrokeStyle(lineWidth: 3.5, lineCap: .round))
                    .frame(width: 34, height: 34)
                    .rotationEffect(.degrees(spin ? 360 : 0))
                    .animation(.linear(duration: 0.9).repeatForever(autoreverses: false), value: spin)
                Text("MyPC wird gestartet")
                    .font(.footnote)
                    .foregroundColor(Color(white: 0.55))
                    .padding(.top, 18)
                Spacer()
            }
        }
        .onAppear {
            spin = true
            withAnimation(.easeOut(duration: 0.6)) { appear = true }
        }
        .task { await model.runBootLogo() }
    }
}

// MARK: - Kein Boot-Geraet

struct NoBootView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 4) {
                Text("No bootable device found.").foregroundColor(.white)
                Text("Boot Device : \(model.validURL?.host ?? "-")")
                Text("")
                Text("PC nicht erreichbar. Prüfe:")
                Text(" - Tailscale auf dem iPhone verbunden?")
                Text(" - PC eingeschaltet und online?")
                Text(" - Mullvad an? iOS erlaubt nur ein VPN.")
                Text(" - Läuft MyPC-Agent auf dem PC?")
                Cursor().padding(.top, 6)
                Spacer()
                HStack(spacing: 24) {
                    Button("[ Neu starten ]") { model.boot() }
                    Button("[ Setup ]") { model.openSetup() }
                }
                .foregroundColor(.white)
                .padding(.bottom, 8)
            }
            .font(biosFont)
            .foregroundColor(biosGray)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
        }
    }
}

// MARK: - Setup im klassischen BIOS-Look

struct SetupView: View {
    @EnvironmentObject var model: AppModel
    @State private var url = ""
    @State private var mode: BootMode = .full
    @State private var message: String?

    private let blue = Color(red: 0, green: 0, blue: 0.66)
    private let light = Color(white: 0.78)
    private let cyan = Color(red: 0, green: 0.66, blue: 0.66)

    var body: some View {
        VStack(spacing: 0) {
            Text("MyPC Setup Utility")
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
                .background(cyan)
                .foregroundColor(.white)

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("Boot Device").foregroundColor(.yellow)
                    Text("PC-Adresse")
                    TextField("https://mini-pc.tailxxxx.ts.net", text: $url)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(8)
                        .background(Color.black.opacity(0.3))
                        .foregroundColor(.yellow)
                    Text("Die Adresse zeigt dir „tailscale serve“ auf dem PC.")
                        .foregroundColor(light)
                        .font(.system(size: 12, design: .monospaced))

                    Text("Boot Options").foregroundColor(.yellow).padding(.top, 10)
                    Text("Boot-Animation")
                    HStack(spacing: 8) {
                        ForEach(BootMode.allCases, id: \.self) { m in
                            Button { mode = m } label: {
                                Text("[\(m.label)]")
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 5)
                                    .background(mode == m ? light : Color.clear)
                                    .foregroundColor(mode == m ? blue : .white)
                            }
                        }
                    }

                    if let message {
                        Text(message).foregroundColor(.yellow).padding(.top, 8)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
            }

            HStack {
                Button("F10 Speichern") { save() }
                Spacer()
                Button("ESC Abbrechen") { cancel() }
            }
            .padding(12)
            .background(light)
            .foregroundColor(blue)
        }
        .font(.system(size: 14, design: .monospaced))
        .foregroundColor(.white)
        .background(blue.ignoresSafeArea())
        .onAppear {
            url = model.pcURL
            mode = model.bootMode
        }
    }

    private func save() {
        guard let normalized = AppModel.normalize(url) else {
            message = "Ungültige Adresse."
            return
        }
        model.pcURL = normalized.absoluteString
        model.bootMode = mode
        model.boot()
    }

    private func cancel() {
        if model.setupReturnsToRunning {
            model.phase = .running
        } else if model.validURL != nil {
            model.boot()
        } else {
            message = "Ohne PC-Adresse kann MyPC nicht booten."
        }
    }
}

// MARK: - Helfer

struct Cursor: View {
    var body: some View {
        TimelineView(.periodic(from: .now, by: 0.5)) { ctx in
            Text("_")
                .font(biosFont)
                .foregroundColor(biosGray)
                .opacity(Int(ctx.date.timeIntervalSinceReferenceDate * 2) % 2 == 0 ? 1 : 0)
        }
    }
}

enum DeviceInfo {
    /// z. B. "iPhone15,3"
    static var machine: String {
        if let sim = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { return sim }
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { raw in
            String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self)
        }
    }
}

/// Kurzer POST-Piep (1 kHz), respektiert den Stumm-Schalter.
@MainActor
enum Beep {
    private static var player: AVAudioPlayer?

    static func play() {
        try? AVAudioSession.sharedInstance().setCategory(.ambient, options: [.mixWithOthers])
        player = try? AVAudioPlayer(data: wav)
        player?.volume = 0.5
        player?.play()
    }

    private static let wav: Data = {
        let rate = 44_100, samples = 44_100 * 12 / 100
        var pcm = Data()
        for i in 0..<samples {
            let fade = min(1.0, Double(samples - i) / 400.0)
            let value = Int16(sin(2 * Double.pi * 1000 * Double(i) / Double(rate)) * 9000 * fade)
            withUnsafeBytes(of: value.littleEndian) { pcm.append(contentsOf: $0) }
        }
        var d = Data()
        func str(_ s: String) { d.append(contentsOf: Array(s.utf8)) }
        func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        str("RIFF"); u32(UInt32(36 + pcm.count)); str("WAVE")
        str("fmt "); u32(16); u16(1); u16(1); u32(UInt32(rate)); u32(UInt32(rate * 2)); u16(2); u16(16)
        str("data"); u32(UInt32(pcm.count))
        d.append(pcm)
        return d
    }()
}
