import AVFoundation
import Foundation
import Speech

struct SpeechTextError: LocalizedError {
  let text: String
  init(_ text: String) { self.text = text }
  var errorDescription: String? { text }
}

/// Audio naar tekst met Apple's SpeechAnalyzer. De audio verlaat het toestel niet.
@available(iOS 26.0, macOS 26.0, *)
enum SpeechText {
  private struct Piece: Sendable {
    let start: Double
    let end: Double
    let text: String
  }

  static func transcribe(_ url: URL, locale: Locale) async throws -> String {
    let (file, temporary) = try await openAudio(url)
    defer { if let temporary { try? FileManager.default.removeItem(at: temporary) } }

    // SpeechTranscriber is het nauwkeurigst; DictationTranscriber kent meer talen.
    if SpeechTranscriber.isAvailable, let supported = await SpeechTranscriber.supportedLocale(equivalentTo: locale) {
      let module = SpeechTranscriber(locale: supported, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
      return try await run(module, file) {
        var pieces: [Piece] = []
        for try await result in module.results where result.isFinal {
          pieces.append(piece(result.range, result.text))
        }
        return pieces
      }
    }
    if let supported = await DictationTranscriber.supportedLocale(equivalentTo: locale) {
      let module = DictationTranscriber(
        locale: supported, contentHints: [], transcriptionOptions: [.punctuation], reportingOptions: [], attributeOptions: [])
      return try await run(module, file) {
        var pieces: [Piece] = []
        for try await result in module.results where result.isFinal {
          pieces.append(piece(result.range, result.text))
        }
        return pieces
      }
    }
    throw SpeechTextError("Deze iPhone ondersteunt geen spraakherkenning voor deze taal.")
  }

  private static func piece(_ range: CMTimeRange, _ text: AttributedString) -> Piece {
    Piece(start: range.start.seconds, end: range.end.seconds, text: String(text.characters).trimmingCharacters(in: .whitespacesAndNewlines))
  }

  private static func run(
    _ module: any SpeechModule, _ file: AVAudioFile, collect: @escaping @Sendable () async throws -> [Piece]
  ) async throws -> String {
    // Eenmalig: het taalmodel van Apple downloaden.
    if let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
      try await request.downloadAndInstall()
    }
    let analyzer = SpeechAnalyzer(modules: [module])
    let collector = Task { try await collect() }
    do {
      if let last = try await analyzer.analyzeSequence(from: file) {
        try await analyzer.finalizeAndFinish(through: last)
      } else {
        await analyzer.cancelAndFinishNow()
      }
    } catch {
      collector.cancel()
      await analyzer.cancelAndFinishNow()
      throw error
    }
    return join(try await collector.value)
  }

  /// Een stilte van meer dan anderhalve seconde wordt een nieuwe regel.
  private static func join(_ pieces: [Piece]) -> String {
    var text = ""
    var end: Double?
    for piece in pieces where !piece.text.isEmpty {
      if let end { text += piece.start - end > 1.5 ? "\n" : " " }
      text += piece.text
      end = piece.end
    }
    return text
  }

  /// Opent de audio. Lukt dat niet rechtstreeks, dan eerst omzetten met dezelfde decoder als de speler.
  static func openAudio(_ url: URL) async throws -> (AVAudioFile, URL?) {
    if let file = try? AVAudioFile(forReading: url), file.length > 0 { return (file, nil) }

    let asset = AVURLAsset(url: url)
    guard let track = try await asset.loadTracks(withMediaType: .audio).first else {
      throw SpeechTextError("Dit audiobestand kan niet worden gelezen.")
    }
    let rate = 16_000.0
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
    ])
    reader.add(output)
    guard reader.startReading() else { throw reader.error ?? SpeechTextError("Dit audiobestand kan niet worden gelezen.") }

    let target = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".caf")
    let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: rate, channels: 1, interleaved: true)!
    do {
      // De schrijver moet dicht zijn voordat we het bestand weer openen.
      let writer = try AVAudioFile(forWriting: target, settings: format.settings, commonFormat: .pcmFormatInt16, interleaved: true)
      while let sample = output.copyNextSampleBuffer() {
        let frames = AVAudioFrameCount(CMSampleBufferGetNumSamples(sample))
        guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { continue }
        buffer.frameLength = frames
        CMSampleBufferCopyPCMDataIntoAudioBufferList(sample, at: 0, frameCount: Int32(frames), into: buffer.mutableAudioBufferList)
        try writer.write(from: buffer)
      }
    }
    guard reader.status == .completed else { throw reader.error ?? SpeechTextError("Dit audiobestand kan niet worden gelezen.") }
    return (try AVAudioFile(forReading: target), target)
  }
}
