// Builds an H.264/AAC mp4 from numbered JPEG frames plus narration clips placed at given times.
// usage: mux <frames_dir> <fps> <width> <height> <audio_plan.json> <out.mp4>
// audio_plan.json: [{ "file": "/abs/line.aiff", "start": 1.25 }, ...]
import AVFoundation
import AppKit

let a = CommandLine.arguments
let framesDir = URL(fileURLWithPath: a[1])
let fps = Int32(a[2])!
let W = Int(a[3])!, H = Int(a[4])!
let plan = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: a[5]))) as! [[String: Any]]
let out = URL(fileURLWithPath: a[6])
let tmpVideo = out.deletingPathExtension().appendingPathExtension("video-only.mov")
try? FileManager.default.removeItem(at: tmpVideo)
try? FileManager.default.removeItem(at: out)

// ---- 1. frames -> video-only movie
let frames = try! FileManager.default.contentsOfDirectory(atPath: framesDir.path).filter { $0.hasSuffix(".jpg") }.sorted()
let writer = try! AVAssetWriter(outputURL: tmpVideo, fileType: .mov)
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: W, AVVideoHeightKey: H,
  AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 2_500_000],
])
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB, kCVPixelBufferWidthKey as String: W, kCVPixelBufferHeightKey as String: H,
])
writer.add(input)
writer.startWriting()
writer.startSession(atSourceTime: .zero)
for (i, f) in frames.enumerated() {
  autoreleasepool {
    let img = NSImage(contentsOf: framesDir.appendingPathComponent(f))!
    var rect = CGRect(x: 0, y: 0, width: W, height: H)
    let cg = img.cgImage(forProposedRect: &rect, context: nil, hints: nil)!
    var pb: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
    CVPixelBufferLockBaseAddress(pb!, [])
    let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pb!), width: W, height: H, bitsPerComponent: 8,
                        bytesPerRow: CVPixelBufferGetBytesPerRow(pb!), space: CGColorSpaceCreateDeviceRGB(),
                        bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue)!
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: W, height: H))
    CVPixelBufferUnlockBaseAddress(pb!, [])
    while !input.isReadyForMoreMediaData { usleep(1000) }
    adaptor.append(pb!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: fps))
  }
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()

// ---- 2. add narration clips at their start times, export mp4
let comp = AVMutableComposition()
let vAsset = AVURLAsset(url: tmpVideo)
let vTrack = vAsset.tracks(withMediaType: .video)[0]
let cv = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
try! cv.insertTimeRange(CMTimeRange(start: .zero, duration: vAsset.duration), of: vTrack, at: .zero)
let ca = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!
for clip in plan {
  let asset = AVURLAsset(url: URL(fileURLWithPath: clip["file"] as! String))
  let tr = asset.tracks(withMediaType: .audio)[0]
  let at = CMTime(seconds: clip["start"] as! Double, preferredTimescale: 48000)
  try! ca.insertTimeRange(CMTimeRange(start: .zero, duration: asset.duration), of: tr, at: at)
}
let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetHighestQuality)!
ex.outputURL = out
ex.outputFileType = .mp4
ex.shouldOptimizeForNetworkUse = true
let done2 = DispatchSemaphore(value: 0)
ex.exportAsynchronously { done2.signal() }
done2.wait()
if ex.status != .completed { print("export failed:", ex.error ?? "unknown"); exit(1) }
try? FileManager.default.removeItem(at: tmpVideo)
print("wrote", out.path, String(format: "%.1f s", CMTimeGetSeconds(comp.duration)))
