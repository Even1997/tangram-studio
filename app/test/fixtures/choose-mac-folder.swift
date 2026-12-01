// Select the visible fixture in the native Open panel, independent of its view and screen scale.
import AppKit
import Vision

let screenshot = URL(fileURLWithPath: CommandLine.arguments[1])
let label = CommandLine.arguments[2].lowercased()
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["en-US", "zh-Hans"]
request.usesLanguageCorrection = false
try VNImageRequestHandler(url: screenshot).perform([request])
let matches = (request.results ?? []).filter { observation in
    observation.topCandidates(1).first?.string.lowercased()
        .replacingOccurrences(of: " ", with: "").contains(label) == true
}
guard matches.count == 1 else {
    fputs("Expected one visible fixture label, found \(matches.count)\n", stderr)
    exit(1)
}
let bounds = CGDisplayBounds(CGMainDisplayID())
let box = matches[0].boundingBox
let point = CGPoint(x: bounds.minX + box.midX * bounds.width,
                    y: bounds.minY + (1 - box.midY) * bounds.height)
guard CGPreflightPostEventAccess() else {
    print("AX", Int(point.x), Int(point.y))
    exit(0)
}
for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
    guard let event = CGEvent(mouseEventSource: nil, mouseType: type,
                              mouseCursorPosition: point, mouseButton: .left) else { exit(1) }
    event.setIntegerValueField(.mouseEventClickState, value: 1)
    event.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.08)
}
print("Selected visible folder at", Int(point.x), Int(point.y))
