// contesora-lift <picture> <mask.png>: the picture's subject as a mask (white where the subject is),
// at the picture's own size, from macOS's own subject lifting (Vision, the engine behind "Lift subject
// from background" in Photos), on this Mac: nothing is sent anywhere. For Inspiration's "Give it depth"
// (server/pictureLayers.js), built into Desk by desk/scripts/stage-server.mjs.
//
// Exits 0 with the mask written, 3 when no subject is found, 2 on a wrong call, 1 or 4 when it fails.
import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

func fail(_ code: Int32, _ said: String) -> Never {
  FileHandle.standardError.write("\(said)\n".data(using: .utf8)!)
  exit(code)
}
let arguments = CommandLine.arguments
guard arguments.count == 3 else { fail(2, "usage: contesora-lift <picture> <mask.png>") }
let handler = VNImageRequestHandler(url: URL(fileURLWithPath: arguments[1]))
let request = VNGenerateForegroundInstanceMaskRequest()
do {
  try handler.perform([request])
  guard let found = request.results?.first, !found.allInstances.isEmpty else { fail(3, "no subject found") }
  let buffer = try found.generateScaledMaskForImage(forInstances: found.allInstances, from: handler)
  let mask = CIImage(cvPixelBuffer: buffer)
  guard let image = CIContext().createCGImage(mask, from: mask.extent, format: .L8, colorSpace: CGColorSpaceCreateDeviceGray()),
        let out = CGImageDestinationCreateWithURL(URL(fileURLWithPath: arguments[2]) as CFURL, UTType.png.identifier as CFString, 1, nil)
  else { fail(4, "the mask could not be written") }
  CGImageDestinationAddImage(out, image, nil)
  guard CGImageDestinationFinalize(out) else { fail(4, "the mask could not be written") }
} catch {
  fail(1, "\(error.localizedDescription)")
}
