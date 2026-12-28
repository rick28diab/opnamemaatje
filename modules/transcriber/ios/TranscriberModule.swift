import ExpoModulesCore
import UIKit

public final class TranscriberModule: Module {
  public func definition() -> ModuleDefinition {
    Name("Transcriber")

    AsyncFunction("transcribe") { (uri: URL, locale: String) async throws -> String in
      guard #available(iOS 26.0, *) else {
        throw SpeechTextError("Zelf uitschrijven werkt vanaf iOS 26.")
      }
      // Houd het scherm aan: iOS pauzeert de app zodra het toestel vergrendelt.
      await MainActor.run { UIApplication.shared.isIdleTimerDisabled = true }
      do {
        let text = try await SpeechText.transcribe(uri, locale: Locale(identifier: locale))
        await MainActor.run { UIApplication.shared.isIdleTimerDisabled = false }
        return text
      } catch {
        await MainActor.run { UIApplication.shared.isIdleTimerDisabled = false }
        throw error
      }
    }
  }
}
