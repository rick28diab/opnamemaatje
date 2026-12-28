// Draait in GitHub Actions: bewijst dat de code compileert en dat audio wordt gelezen.
import AVFoundation
import Foundation

let url = URL(fileURLWithPath: CommandLine.arguments[1])
let (file, _) = try await SpeechText.openAudio(url)
let seconds = Double(file.length) / file.fileFormat.sampleRate
print("audio gelezen:", url.pathExtension, seconds)
if seconds < 1 { exit(1) }
// Het spraakmodel is niet op elke buildmachine beschikbaar; dan is dit geen fout.
do { print("tekst:", try await SpeechText.transcribe(url, locale: Locale(identifier: "nl-NL"))) } catch { print("model niet beschikbaar op deze machine:", error.localizedDescription) }
