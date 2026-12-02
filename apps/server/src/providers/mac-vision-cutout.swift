import AVFoundation
import CoreImage
import Foundation
import Vision

enum CutoutError: Error, CustomStringConvertible {
    case usage
    case noVideoTrack
    case readerFailed(String)
    case writerFailed(String)

    var description: String {
        switch self {
        case .usage: return "Usage: kora-vision-cutout <input.mp4> <output-matte.mp4>"
        case .noVideoTrack: return "Input video has no video track"
        case .readerFailed(let m): return "AVAssetReader failed: \(m)"
        case .writerFailed(let m): return "AVAssetWriter failed: \(m)"
        }
    }
}

func run() throws {
    let args = CommandLine.arguments
    guard args.count >= 3 else { throw CutoutError.usage }
    let inputURL = URL(fileURLWithPath: args[1])
    let outputURL = URL(fileURLWithPath: args[2])

    let fm = FileManager.default
    if fm.fileExists(atPath: outputURL.path) {
        try fm.removeItem(at: outputURL)
    }

    let asset = AVURLAsset(url: inputURL)
    let tracks = asset.tracks(withMediaType: .video)
    guard let videoTrack = tracks.first else { throw CutoutError.noVideoTrack }

    let naturalSize = videoTrack.naturalSize
    let transform = videoTrack.preferredTransform
    let transformedRect = CGRect(origin: .zero, size: naturalSize).applying(transform)
    let orientedW = abs(transformedRect.width)
    let orientedH = abs(transformedRect.height)

    // Scale matte to max 540px wide (even dimensions for H.264)
    let scaleFactor = min(1.0, 540.0 / max(1.0, orientedW))
    let outW = max(2, Int((orientedW * scaleFactor / 2.0).rounded()) * 2)
    let outH = max(2, Int((orientedH * scaleFactor / 2.0).rounded()) * 2)

    let reader = try AVAssetReader(asset: asset)
    let readerOutputSettings: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ]
    let readerOutput = AVAssetReaderTrackOutput(track: videoTrack, outputSettings: readerOutputSettings)
    readerOutput.alwaysCopiesSampleData = false
    guard reader.canAdd(readerOutput) else { throw CutoutError.readerFailed("Cannot add track output") }
    reader.add(readerOutput)

    let writer = try AVAssetWriter(outputURL: outputURL, fileType: .mp4)
    let writerSettings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264,
        AVVideoWidthKey: outW,
        AVVideoHeightKey: outH,
        AVVideoCompressionPropertiesKey: [
            AVVideoAverageBitRateKey: 1_500_000,
            AVVideoProfileLevelKey: AVVideoProfileLevelH264BaselineAutoLevel,
        ],
    ]
    let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: writerSettings)
    writerInput.expectsMediaDataInRealTime = false

    let adaptorAttrs: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: outW,
        kCVPixelBufferHeightKey as String: outH,
    ]
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: writerInput,
        sourcePixelBufferAttributes: adaptorAttrs
    )
    guard writer.canAdd(writerInput) else { throw CutoutError.writerFailed("Cannot add writer input") }
    writer.add(writerInput)

    guard reader.startReading() else {
        throw CutoutError.readerFailed(reader.error?.localizedDescription ?? "Unknown")
    }
    guard writer.startWriting() else {
        throw CutoutError.writerFailed(writer.error?.localizedDescription ?? "Unknown")
    }
    writer.startSession(atSourceTime: .zero)

    let ciContext = CIContext(options: [.useSoftwareRenderer: false])
    let request = VNGeneratePersonSegmentationRequest()
    request.qualityLevel = .balanced
    request.outputPixelFormat = kCVPixelFormatType_OneComponent8

    // Determine CGImagePropertyOrientation from preferredTransform
    let orientation: CGImagePropertyOrientation = {
        let a = transform.a, b = transform.b, c = transform.c, d = transform.d
        if a == 0 && b == 1 && c == -1 && d == 0 { return .right }
        if a == 0 && b == -1 && c == 1 && d == 0 { return .left }
        if a == -1 && b == 0 && c == 0 && d == -1 { return .down }
        return .up
    }()

    let outputRect = CGRect(x: 0, y: 0, width: outW, height: outH)
    let colorSpace = CGColorSpaceCreateDeviceRGB()

    while let sampleBuffer = readerOutput.copyNextSampleBuffer() {
        autoreleasepool {
            guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
            let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)

            let handler = VNImageRequestHandler(
                cvPixelBuffer: pixelBuffer,
                orientation: orientation,
                options: [:]
            )
            var maskCI: CIImage?
            do {
                try handler.perform([request])
                if let maskPixelBuffer = request.results?.first?.pixelBuffer {
                    let rawMask = CIImage(cvPixelBuffer: maskPixelBuffer)
                    let sx = CGFloat(outW) / max(1.0, rawMask.extent.width)
                    let sy = CGFloat(outH) / max(1.0, rawMask.extent.height)
                    maskCI = rawMask.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
                }
            } catch {
                // Fall back to black frame if Vision fails on a single frame
            }

            while !writerInput.isReadyForMoreMediaData {
                Thread.sleep(forTimeInterval: 0.002)
            }

            guard let pool = adaptor.pixelBufferPool else { return }
            var outPixelBuffer: CVPixelBuffer?
            let status = CVPixelBufferPoolCreatePixelBuffer(nil, pool, &outPixelBuffer)
            guard status == kCVReturnSuccess, let dst = outPixelBuffer else { return }

            let finalImage = maskCI ?? CIImage(color: .black).cropped(to: outputRect)
            ciContext.render(finalImage, to: dst, bounds: outputRect, colorSpace: colorSpace)
            adaptor.append(dst, withPresentationTime: pts)
        }
    }

    writerInput.markAsFinished()
    let semaphore = DispatchSemaphore(value: 0)
    writer.finishWriting {
        semaphore.signal()
    }
    semaphore.wait()

    if writer.status != .completed {
        throw CutoutError.writerFailed(writer.error?.localizedDescription ?? "finishWriting failed")
    }
}

do {
    try run()
} catch {
    fputs("Error: \(error)\n", stderr)
    exit(1)
}
