// Uma imagem PNG da aba por execução. Entrada e resultado seguem apenas pelos pipes do conector.
import Foundation
import CoreGraphics
import ImageIO
import CoreML
import Vision

struct Label: Encodable {
    let text: String
    let x, y, w, h: Int
    let confidence: Float
}

func readScreenshot() throws -> CGImage {
    let limit = 12 * 1024 * 1024
    var png = Data()
    while let chunk = try FileHandle.standardInput.read(upToCount: min(65536, limit + 1 - png.count)),
          !chunk.isEmpty {
        png.append(chunk)
        guard png.count <= limit else { exit(2) }
    }
    // Verifique o tamanho real do raster antes da descompressão.
    guard png.count >= 45,
          png.starts(with: [137,80,78,71,13,10,26,10, 0,0,0,13,73,72,68,82]),
          png.suffix(12).elementsEqual([0,0,0,0,73,69,78,68,174,66,96,130]) else { exit(2) }
    let width = png[16..<20].reduce(0) { $0 * 256 + Int($1) }
    let height = png[20..<24].reduce(0) { $0 * 256 + Int($1) }
    guard width > 0, height > 0, width <= 20_000_000 / height,
          let source = CGImageSourceCreateWithData(png as CFData, nil),
          CGImageSourceGetCount(source) == 1,
          CGImageSourceGetStatus(source) == .statusComplete,
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
          image.width == width, image.height == height else { exit(2) }
    return image
}

// Em abas de resolução comum, ampliar a fonte pequena melhora a leitura.
// O Vision retorna caixas normalizadas, sempre convertidas nos pixels originais.
func scaled(_ image: CGImage) -> CGImage {
    guard image.width <= 2200, image.height <= 1400,
          let context = CGContext(data: nil, width: image.width * 2, height: image.height * 2,
                                  bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return image }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: context.width, height: context.height))
    return context.makeImage() ?? image
}

func recognize(_ image: CGImage) throws -> [Label] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .fast
    request.recognitionLanguages = ["pt-BR", "en-US"]
    request.usesLanguageCorrection = true
    // O leitor é iniciado por captura. Evite a longa inicialização do modo de precisão.
    if #available(macOS 14, *) {
        for (stage, devices) in try request.supportedComputeStageDevices {
            for case .cpu(let cpu) in devices {
                request.setComputeDevice(.cpu(cpu), for: stage)
                break
            }
        }
    } else {
        request.usesCPUOnly = true
    }
    try VNImageRequestHandler(cgImage: scaled(image), orientation: .up).perform([request])
    let bounds = CGRect(x: 0, y: 0, width: image.width, height: image.height)
    return (request.results ?? []).compactMap { observation in
        guard let best = observation.topCandidates(1).first else { return nil }
        let text = best.string.trimmingCharacters(in: .whitespacesAndNewlines)
        // O Vision usa origem inferior esquerda. A captura usa a superior esquerda.
        let box = VNImageRectForNormalizedRect(observation.boundingBox, image.width, image.height)
            .integral.intersection(bounds)
        guard !text.isEmpty, !box.isEmpty, box.minX.isFinite, box.minY.isFinite else { return nil }
        return Label(text: text, x: Int(box.minX), y: image.height - Int(box.maxY),
                     w: Int(box.width), h: Int(box.height), confidence: best.confidence)
    }
}

do {
    let labels = try recognize(readScreenshot())
    try FileHandle.standardOutput.write(contentsOf: JSONEncoder().encode(labels))
} catch {
    exit(1)
}
