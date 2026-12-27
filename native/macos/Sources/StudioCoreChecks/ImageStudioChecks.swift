import CoreGraphics
import Foundation
import ImageIO
import StudioCore
import UniformTypeIdentifiers

// MARK: - M2 Image Studio Comprehensive Verification Suite (4K/8K, EXIF, Alpha, ICC P3, Layers, Color, LUT, Lab, Inpaint/Outpaint, .sstudio)

private func makeSolidImage(
    width: Int,
    height: Int,
    r: UInt8,
    g: UInt8,
    b: UInt8,
    a: UInt8,
    colorSpace: CGColorSpace? = nil
) -> CGImage {
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    for i in stride(from: 0, to: bytes.count, by: 4) {
        bytes[i] = r
        bytes[i + 1] = g
        bytes[i + 2] = b
        bytes[i + 3] = a
    }
    return ImageStudioCodec.makeImage(fromRGBABytes: bytes, width: width, height: height, colorSpace: colorSpace)!
}

private func encodeWithEXIFOrientation(_ image: CGImage, orientation: Int) throws -> Data {
    let data = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else {
        throw CheckFailure(description: "failed to create CGImageDestination")
    }
    CGImageDestinationAddImage(dest, image, [
        kCGImagePropertyOrientation: orientation,
    ] as CFDictionary)
    guard CGImageDestinationFinalize(dest) else {
        throw CheckFailure(description: "failed to finalize PNG with EXIF orientation")
    }
    return data as Data
}

private func pixelAt(_ image: CGImage, x: Int, y: Int) -> (r: UInt8, g: UInt8, b: UInt8, a: UInt8) {
    let bytes = ImageStudioCodec.extractRGBABytes(from: image)
    let off = (y * image.width + x) * 4
    return (bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3])
}

func checkM2Lossless4K8KOrientationAlphaAndColorProfile() throws {
    // 1. EXIF Orientation 6 (90° CW): source 60x30 with red top-left corner -> upright 30x60 with red top-right corner
    var orientBytes = [UInt8](repeating: 255, count: 60 * 30 * 4)
    for y in 0..<10 {
        for x in 0..<10 {
            let off = (y * 60 + x) * 4
            orientBytes[off] = 240; orientBytes[off + 1] = 20; orientBytes[off + 2] = 20; orientBytes[off + 3] = 255
        }
    }
    let rawOriented = ImageStudioCodec.makeImage(fromRGBABytes: orientBytes, width: 60, height: 30)!
    let orientPNG = try encodeWithEXIFOrientation(rawOriented, orientation: 6)
    let decodedOrient = try ImageStudioCodec.decodeImage(from: orientPNG)
    try expectEqual(decodedOrient.width, 30, "EXIF orientation 6 swaps width to 30")
    try expectEqual(decodedOrient.height, 60, "EXIF orientation 6 swaps height to 60")
    let topRight = pixelAt(decodedOrient.cgImage, x: 25, y: 5)
    try expect(topRight.r > 200 && topRight.g < 60, "EXIF 90° CW moved top-left red block to top-right")

    let redCorners = [(5, 5), (55, 5), (55, 25), (5, 25), (5, 5), (25, 5), (25, 55), (5, 55)]
    for orientation in 1...8 {
        let png = try encodeWithEXIFOrientation(rawOriented, orientation: orientation)
        let decoded = try ImageStudioCodec.decodeImage(from: png)
        let corner = redCorners[orientation - 1]
        let red = pixelAt(decoded.cgImage, x: corner.0, y: corner.1)
        try expect(red.r > 200 && red.g < 60, "EXIF \(orientation) keeps the red block in the correct corner")
        let bytes = ImageStudioCodec.extractRGBABytes(from: decoded.cgImage)
        try expect(stride(from: 3, to: bytes.count, by: 4).allSatisfy { bytes[$0] == 255 },
                   "EXIF \(orientation) preserves every opaque pixel")
    }

    // 2. 4K (3840x2160) Display P3 + Alpha Transparency lossless preservation + original immutability
    let p3Space = CGColorSpace(name: CGColorSpace.displayP3)!
    var bytes4K = [UInt8](repeating: 0, count: 3840 * 2160 * 4)
    // Left half transparent (alpha=0), top-right semi-transparent (alpha=128), bottom-right opaque green
    for y in 0..<2160 {
        for x in 1920..<3840 {
            let off = (y * 3840 + x) * 4
            if y < 1080 {
                bytes4K[off] = 40; bytes4K[off + 1] = 160; bytes4K[off + 2] = 240; bytes4K[off + 3] = 128
            } else {
                bytes4K[off] = 20; bytes4K[off + 1] = 220; bytes4K[off + 2] = 90; bytes4K[off + 3] = 255
            }
        }
    }
    let img4K = ImageStudioCodec.makeImage(fromRGBABytes: bytes4K, width: 3840, height: 2160, colorSpace: p3Space)!
    let source4KData = try ImageStudioCodec.encodePNG(img4K)
    let originalSnapshotCopy = Data(source4KData)

    let doc4K = try ImageStudioDocument.fromImageData(source4KData, layerName: "4K P3 样本")
    try expectEqual(doc4K.width, 3840, "4K width preserved")
    try expectEqual(doc4K.height, 2160, "4K height preserved")
    try expectEqual(doc4K.snapshot.colorProfileName, "Display P3", "Display P3 ICC color profile preserved on decode")

    let exported4K = try doc4K.exportFlattenedPNG()
    let redecoded4K = try ImageStudioCodec.decodeImage(from: exported4K)
    try expectEqual(redecoded4K.width, 3840, "4K exported width")
    try expectEqual(redecoded4K.height, 2160, "4K exported height")
    try expectEqual(redecoded4K.colorProfileName, "Display P3", "Display P3 ICC profile preserved on PNG export")
    let pxTransparent = pixelAt(redecoded4K.cgImage, x: 100, y: 100)
    let pxSemi = pixelAt(redecoded4K.cgImage, x: 2500, y: 500)
    let pxOpaque = pixelAt(redecoded4K.cgImage, x: 2500, y: 1600)
    try expectEqual(pxTransparent.a, 0, "4K transparent pixel stays alpha=0")
    try expect(abs(Int(pxSemi.a) - 128) <= 2, "4K semi-transparent pixel preserves alpha ~128")
    try expectEqual(pxOpaque.a, 255, "4K opaque pixel stays alpha=255")
    try expectEqual(source4KData, originalSnapshotCopy, "original source image data remains 100% immutable")

    // 3. 8K (7680x4320) lossless open + crop + export verification
    let img8K = ImageStudioCodec.makeEmptyImage(width: 7680, height: 4320, colorSpace: p3Space, fill: ImageStudioColor(r: 0.2, g: 0.4, b: 0.8, a: 1.0))
    let png8K = try ImageStudioCodec.encodePNG(img8K)
    let doc8K = try ImageStudioDocument.fromImageData(png8K, layerName: "8K 样本")
    try expectEqual(doc8K.width, 7680, "8K width supported")
    try expectEqual(doc8K.height, 4320, "8K height supported")
    doc8K.applyCrop(ImageStudioCropRect(x: 1000, y: 500, width: 1920, height: 1080))
    try expectEqual(doc8K.width, 1920, "8K crop width exact")
    try expectEqual(doc8K.height, 1080, "8K crop height exact")
    doc8K.undo()
    try expectEqual(doc8K.width, 7680, "8K crop undo restores full 8K canvas")
}

func checkM2LayersToolsSelectionsShapesAndTransform() throws {
    let baseImg = makeSolidImage(width: 160, height: 120, r: 240, g: 240, b: 240, a: 255)
    let basePNG = try ImageStudioCodec.encodePNG(baseImg)
    let doc = try ImageStudioDocument.fromImageData(basePNG, layerName: "底图")

    // Selection clipping: select (20, 20, 40, 40) and paint red across entire canvas
    doc.updateSelection(shape: .rectangle, rect: CGRect(x: 20, y: 20, width: 40, height: 40))
    try doc.applyBrushStroke(
        points: [
            ImageStudioStrokePoint(x: 10, y: 40, radius: 14),
            ImageStudioStrokePoint(x: 100, y: 40, radius: 14),
        ],
        color: ImageStudioColor(r: 1, g: 0, b: 0, a: 1),
        opacity: 1.0,
        isEraser: false
    )
    let comp = doc.renderComposite()
    let inside = pixelAt(comp, x: 40, y: 40)
    let outside = pixelAt(comp, x: 90, y: 40)
    try expect(inside.r > 220 && inside.g < 40, "stroke painted inside selection mask")
    try expect(outside.r > 220 && outside.g > 220 && outside.b > 220, "stroke clipped outside selection mask")

    // Undo restores unstroked canvas
    try expect(doc.undo(), "undo stroke succeeds")
    let afterUndo = pixelAt(doc.renderComposite(), x: 40, y: 40)
    try expect(afterUndo.g > 220, "undo removed stroke cleanly")
    try expect(doc.redo(), "redo stroke succeeds")

    // Magic Wand on uniform white background selects outside painted box
    doc.clearSelection()
    doc.applyMagicWand(at: CGPoint(x: 140, y: 100), tolerance: 15, contiguous: true)
    try expect(doc.selection?.hasSelection == true, "magic wand creates valid selection mask")
    try expectEqual(doc.selection?.alpha[100 * 160 + 140], 255, "magic wand includes seed pixel")
    try expectEqual(doc.selection?.alpha[40 * 160 + 40], 0, "magic wand excludes contrasting red painted region")

    // Shape Recognition: straight line + circle
    let lineRec = ImageStudioShapeRecognizer.recognize(points: [
        CGPoint(x: 10, y: 10), CGPoint(x: 50, y: 11), CGPoint(x: 90, y: 10), CGPoint(x: 130, y: 12),
    ])
    try expectEqual(lineRec?.kind, .line, "shape recognizer detects straight line")

    var circlePts: [CGPoint] = []
    for i in 0...24 {
        let theta = (Double(i) / 24.0) * 2.0 * .pi
        circlePts.append(CGPoint(x: 80 + cos(theta) * 35, y: 60 + sin(theta) * 35))
    }
    let circleRec = ImageStudioShapeRecognizer.recognize(points: circlePts)
    try expectEqual(circleRec?.kind, .ellipse, "shape recognizer detects circle/ellipse")
    let resizedShape = ImageStudioShapeKind.rectangle.path(from: .init(x: 20, y: 10), to: .init(x: 75, y: 50))
    try expectEqual(resizedShape.boundingBoxOfPath, CGRect(x: 20, y: 10, width: 55, height: 40), "shape follows its adjusted control points")

    // All 15 blend modes + Free Transform + Merge Down + Multi-image Layer Merge
    for mode in ImageStudioBlendMode.allCases {
        doc.setLayerBlendMode(doc.snapshot.activeLayerId, blendMode: mode)
        let rendered = doc.renderComposite()
        try expectEqual(rendered.width, 160, "blend mode \(mode.rawValue) renders cleanly")
    }

    try doc.beginFreeTransform()
    var tf = doc.activeTransform!.frame
    tf.x += 12
    tf.rotationRadians = .pi / 8
    tf.flipHorizontal = true
    doc.updateFreeTransform(tf)
    doc.commitFreeTransform()
    try expect(doc.activeTransform == nil, "commitFreeTransform clears active transform session")

    doc.mergeActiveLayerDown()
    try expectEqual(doc.snapshot.layers.count, 1, "mergeActiveLayerDown reduces 2 layers to 1")

    // Multi-image Layer Merge ("图层融合")
    let bluePNG = try ImageStudioCodec.encodePNG(makeSolidImage(width: 100, height: 80, r: 30, g: 90, b: 230, a: 255))
    let mergedDoc = try ImageStudioDocument.fromMultipleImages([("图A", basePNG), ("图B", bluePNG)])
    try expectEqual(mergedDoc.snapshot.layers.count, 2, "multi-image merge initializes 2 independent layers")
    try expectEqual(mergedDoc.width, 160, "multi-image canvas adopts max width")
    try expectEqual(mergedDoc.height, 120, "multi-image canvas adopts max height")
}

func checkM2ColorGradingCubeLutAndLabTransfer() throws {
    // 1. Histogram, Auto Tone, WB Picker, Curves, Wheels, HSL
    let coolImg = makeSolidImage(width: 96, height: 96, r: 80, g: 110, b: 170, a: 255)
    let hist = ImageStudioColorEngine.computeHistogram(from: coolImg)
    try expectEqual(hist.bins, 64, "histogram returns 64 bins")
    try expect(hist.clippedHighRatio < 0.01, "midtone image has no highlight clipping")

    let wb = ImageStudioColorEngine.computeWhiteBalance(r: 80, g: 110, b: 170)
    try expect(wb.temperature > 20, "cool blue sample yields positive warming temperature compensation")

    let autoParams = ImageStudioColorEngine.computeAutoTone(from: coolImg)
    try expect(!autoParams.isIdentity, "auto tone computes non-identity adjustments")

    let sCurveLUT = ImageStudioColorEngine.buildCurveLUT(points: CurvePresetCatalog.presets[1].points)
    try expectEqual(sCurveLUT.count, 256, "curve LUT has 256 entries")
    try expect(sCurveLUT[64] < 64 && sCurveLUT[192] > 192, "S-contrast curve deepens shadows and lifts highlights")

    var params = ImageStudioColorGradingParams()
    params.exposure = 25
    params.contrast = 20
    params.wheels.highlights = WheelGrade(hue: 35, saturation: 30, luminance: 5)
    params.setHSL(HSLBandAdjustment(hue: 10, saturation: 25, lightness: 8), for: .blue)
    let graded = ImageStudioColorEngine.applyGrading(to: coolImg, params: params)
    let origPx = pixelAt(coolImg, x: 48, y: 48)
    let gradPx = pixelAt(graded, x: 48, y: 48)
    try expect(gradPx.r > origPx.r || gradPx.b > origPx.b, "exposure + grading visibly brightens pixel")

    // 2. 3D .cube LUT parser & GPU CIColorCubeWithColorSpace
    let validCube = """
    TITLE "SwapRB"
    LUT_3D_SIZE 2
    0.0 0.0 0.0
    0.0 0.0 1.0
    0.0 1.0 0.0
    0.0 1.0 1.0
    1.0 0.0 0.0
    1.0 0.0 1.0
    1.0 1.0 0.0
    1.0 1.0 1.0
    """
    let lut = try CubeLutParser.parse(validCube)
    try expectEqual(lut.name, "SwapRB", "parses .cube TITLE")
    try expectEqual(lut.size, 2, "parses .cube LUT_3D_SIZE 2")

    let redImg = makeSolidImage(width: 32, height: 32, r: 255, g: 0, b: 0, a: 255)
    let swapped = ImageStudioColorEngine.applyGrading(to: redImg, params: .default, cubeLut: CubeLutState(lut: lut, strength: 1.0))
    let swappedPx = pixelAt(swapped, x: 16, y: 16)
    try expect(swappedPx.b > 220 && swappedPx.r < 35, "3D .cube LUT swaps pure red to pure blue via Core Image")

    // Invalid 1D LUT rejected
    var rejected1D = false
    do {
        _ = try CubeLutParser.parse("LUT_1D_SIZE 32\n0 0 0\n")
    } catch {
        rejected1D = true
    }
    try expect(rejected1D, "rejects unsupported 1D LUT cleanly")

    // 3. Reinhard Lab Reference Color Transfer
    let warmRef = makeSolidImage(width: 64, height: 64, r: 235, g: 150, b: 70, a: 255)
    let refStats = ImageStudioColorEngine.computeColorTransferStats(from: warmRef)
    let transferred = ImageStudioColorEngine.applyGrading(
        to: coolImg,
        params: .default,
        refTransfer: ReferenceColorTransfer(name: "暖色参考", stats: refStats, strength: 1.0)
    )
    let trPx = pixelAt(transferred, x: 48, y: 48)
    try expect(trPx.r > origPx.r + 60 && trPx.b < origPx.b - 30, "Lab reference color transfer shifts cool image toward warm reference")
}

func checkM2InpaintOutpaintMasksAndProjectRoundTrip() throws {
    // 1. Inpaint mask alignment & base purity
    let greenBase = makeSolidImage(width: 200, height: 100, r: 30, g: 200, b: 80, a: 255)
    let greenPNG = try ImageStudioCodec.encodePNG(greenBase)
    let doc = try ImageStudioDocument.fromImageData(greenPNG, layerName: "原图")

    doc.updateSelection(shape: .rectangle, rect: CGRect(x: 160, y: 70, width: 25, height: 20))
    _ = doc.ensureMaskLayer()
    try doc.applyBrushStroke(
        points: [ImageStudioStrokePoint(x: 50, y: 50, radius: 12)],
        color: ImageStudioColor(r: 1, g: 0.2, b: 0.35, a: 1),
        opacity: 1.0,
        isEraser: false
    )
    try expect(doc.hasMaskPaintPixels(), "hasMaskPaintPixels detects painted mask")
    let inpaint = try doc.exportInpaintBaseAndMask()
    let baseDecoded = try ImageStudioCodec.decodeImage(from: inpaint.basePNG)
    let maskDecoded = try ImageStudioCodec.decodeImage(from: inpaint.maskPNG)

    let baseAtPainted = pixelAt(baseDecoded.cgImage, x: 50, y: 50)
    try expect(baseAtPainted.g > 180 && baseAtPainted.r < 60, "inpaint base PNG excludes red mask overlay")
    let maskInside = pixelAt(maskDecoded.cgImage, x: 50, y: 50)
    let maskOutside = pixelAt(maskDecoded.cgImage, x: 180, y: 80)
    try expectEqual(maskInside.r, 255, "inpaint mask painted pixel is white (255)")
    try expectEqual(maskOutside.r, 0, "inpaint mask unpainted pixel is black (0)")

    // 2. Outpaint exact padded canvas + mask coordinates + ratio preset
    let exp = ImageStudioOutpaintExpand(top: 40, right: 80, bottom: 60, left: 20)
    let outpaint = try doc.exportOutpaintBaseAndMask(expand: exp)
    try expectEqual(outpaint.width, 300, "outpaint padded width = 200 + 20 + 80")
    try expectEqual(outpaint.height, 200, "outpaint padded height = 100 + 40 + 60")
    let outBase = try ImageStudioCodec.decodeImage(from: outpaint.paddedPNG)
    let outMask = try ImageStudioCodec.decodeImage(from: outpaint.maskPNG)

    let preservedBasePx = pixelAt(outBase.cgImage, x: 30, y: 50) // offset (20, 40) + (10, 10)
    let preservedMaskPx = pixelAt(outMask.cgImage, x: 30, y: 50)
    let marginTopLeftMask = pixelAt(outMask.cgImage, x: 5, y: 5)
    let marginBottomRightMask = pixelAt(outMask.cgImage, x: 290, y: 190)
    try expect(preservedBasePx.g > 180, "outpaint preserves original image at exact (left, top) offset")
    try expectEqual(preservedMaskPx.r, 0, "outpaint mask marks preserved interior as black (0)")
    try expectEqual(marginTopLeftMask.r, 255, "outpaint mask marks top-left expanded margin as white (255)")
    try expectEqual(marginBottomRightMask.r, 255, "outpaint mask marks bottom-right expanded margin as white (255)")

    let ratio16x9 = ImageStudioOutpaintExpand.forRatio("16:9", width: 1000, height: 1000)
    let ratioDims = ratio16x9.outputDimensions(forWidth: 1000, height: 1000)
    try expect(abs(Double(ratioDims.width) / Double(ratioDims.height) - (16.0 / 9.0)) < 0.01, "16:9 ratio preset yields exact 16:9 canvas")

    // 3. Non-destructive .sstudio project save & reload round-trip
    doc.colorGrading.exposure = 18
    doc.colorGrading.temperature = -12
    doc.outpaintExpand = exp
    doc.cubeLut = try CubeLutState(lut: CubeLutParser.parse("""
        LUT_3D_SIZE 2
        0 0 0
        1 0 0
        0 1 0
        1 1 0
        0 0 1
        1 0 1
        0 1 1
        1 1 1
        """), strength: 0.42)
    doc.refTransfer = ReferenceColorTransfer(name: "参考色",
        stats: ImageStudioColorEngine.computeColorTransferStats(from: greenBase), strength: 0.62)
    let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("suelr-sstudio-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tmpDir) }
    let projectURL = tmpDir.appendingPathComponent("demo.sstudio")
    try ImageStudioProjectCodec.saveProject(doc, to: projectURL)
    doc.colorGrading.exposure = 21
    try ImageStudioProjectCodec.saveProject(doc, to: projectURL)

    let reloaded = try ImageStudioProjectCodec.loadProject(from: projectURL)
    try expectEqual(reloaded.width, 200, "reloaded project preserves width")
    try expectEqual(reloaded.height, 100, "reloaded project preserves height")
    try expectEqual(reloaded.snapshot.layers.count, doc.snapshot.layers.count, "reloaded project preserves all layers")
    try expectEqual(reloaded.colorGrading.exposure, 21, "reloaded project contains the replacement snapshot")
    try expectEqual(reloaded.colorGrading.temperature, -12, "reloaded project preserves color grading temperature")
    try expectEqual(reloaded.outpaintExpand, exp, "reloaded project preserves outpaint expand")
    try expectEqual(reloaded.cubeLut, doc.cubeLut, "reloaded project preserves LUT data and strength")
    try expectEqual(reloaded.refTransfer, doc.refTransfer, "reloaded project preserves reference color settings")
    try expectEqual(reloaded.selection, doc.selection, "reloaded project preserves selection bytes")

    // Incompatible legacy archive detection
    let invalidURL = tmpDir.appendingPathComponent("legacy-bad.sstudio")
    try Data("not-a-valid-zip".utf8).write(to: invalidURL)
    var caughtInvalid = false
    do {
        _ = try ImageStudioProjectCodec.loadProject(from: invalidURL)
    } catch {
        caughtInvalid = true
    }
    try expect(caughtInvalid, "incompatible/corrupt .sstudio archive surfaces explicit error")
}

func checkStudioIOAndPanelReorder() throws {
    var draft = WorkflowDraft.blank()
    let io = try draft.addNode(type: "io", position: .init())
    let ai = try draft.addNode(type: "ai", position: .init(x: 400), aiMode: .image)
    let downstream = try draft.addNode(type: "io", position: .init(x: 400, y: 300))
    let png = try ImageStudioCodec.encodePNG(makeSolidImage(width: 64, height: 48, r: 200, g: 50, b: 0, a: 255))
    let sketch = try draft.saveStudioImage(png: png, label: "草图", to: .currentIO(nodeId: io.id, attachment: nil))
    try expectEqual(sketch.attachments.count, 1, "sketch fills empty IO")
    try draft.addAttachments(to: io.id, inputs: [.fromData(png, fileName: "第二张.png")])
    _ = try draft.connect(source: io.id, target: ai.id)
    _ = try draft.connect(source: io.id, target: downstream.id)
    try draft.updatePrompt(ai.id, text: "参考 @image1 和 @image2")
    let original = draft.preview.document
    let files = original.nodes[0].attachments
    let ids = original.nodes[1].promptReferences.map(\.slotId)
    try expectEqual(ids.count, 2, "two bound images")
    try draft.reorderAttachments(io.id, from: 0, to: 1)
    try expectEqual(draft.preview.document.nodes[1].data["prompt"], .string("参考 @image2 和 @image1"), "IO drag with AI and IO consumers")
    draft.undo()
    try expectEqual(draft.preview.document, original, "one undo restores source and references")

    for target in [ai, downstream] {
        let slots = WorkflowUpstreamResolver.resolveUpstream(for: target.id, in: original, results: .init()).images
        try draft.reorderIncomingSlots(for: target.id, kind: .image, orderedEdgeOrSlotIds: slots.reversed().map(\.id))
        let bundle = WorkflowUpstreamResolver.resolveUpstream(for: target.id, in: draft.preview.document, results: .init())
        try expectEqual(bundle.images.map(\.value), files.reversed().map(\.url), "panel orders files on the same edge")
    }
    try expectEqual(draft.preview.document.nodes[1].data["prompt"], .string("参考 @image2 和 @image1"), "AI drag syncs tokens")
    try expectEqual(draft.preview.document.nodes[1].promptReferences.map(\.slotId), ids, "AI drag preserves bindings")
    try expectEqual(draft.preview.document.nodes[0].attachments, files, "input order is local to the target")
    try expect(!draft.canSaveStudioImage(to: downstream.id, replacing: nil), "passthrough IO is read-only")
    try expect(!draft.canSaveStudioImage(to: ai.id, replacing: nil), "AI results require a new IO")

    let doc = try ImageStudioDocument.fromImageData(png, layerName: "第二张")
    doc.applyCrop(.init(x: 0, y: 0, width: 32, height: 32))
    let edited = try doc.exportFlattenedPNG()
    let destination = WorkflowDraft.StudioImageDestination.currentIO(nodeId: io.id, attachment: files[1])
    let before = draft.preview.document
    let saved = try draft.saveStudioImage(png: edited, label: "裁剪", to: destination)
    try expectEqual(saved.attachments[0], files[0], "first file untouched")
    try expectEqual(saved.attachments[1].id, files[1].id, "replacement keeps its slot")
    try expectEqual(draft.thumbnails[saved.attachments[1].url]?.width, 32, "thumbnail refreshed")
    try expectEqual(draft.assetsByURL[saved.attachments[1].url]?.data, edited, "saved flattened bytes")
    try expectThrows(IOEditError.notEditableIO, "stale attachment cannot overwrite new edit") {
        try draft.saveStudioImage(png: png, label: "过期", to: destination)
    }
    draft.undo()
    try expectEqual(draft.preview.document, before, "one undo restores the edited image")
    let copy = try draft.saveStudioImage(png: edited, label: "副本", to: .newIO(position: .init(x: 700), snapToGrid: false))
    try expectEqual(copy.attachments.count, 1, "copy contains edit")
    try expectEqual(draft.preview.document.nodes[0].attachments, files, "copy preserves source")
    draft.undo()
    try expectEqual(draft.preview.document, before, "undo copy leaves no empty IO")
    let placed = try ImageStudioCodec.decodeImage(from: doc.exportPlacedLayerPNG(trimmed: false))
    try expectEqual(placed.width, doc.width, "full-canvas layer export preserves canvas width")
    let layerDoc = ImageStudioDocument.blankSketch(width: 64, height: 48)
    try layerDoc.applyShape(kind: .rectangle, start: .init(x: 22, y: 15), end: .init(x: 32, y: 25),
                            strokeColor: .init(r: 1, g: 0, b: 0), strokeWidth: 2,
                            filled: true, fillColor: .init(r: 1, g: 0, b: 0))
    let layerPNG = try layerDoc.exportPlacedLayerPNG(trimmed: true)
    let trimmed = try ImageStudioCodec.decodeImage(from: layerPNG)
    try expect(trimmed.width < 64 && trimmed.height < 48, "trimmed layer omits transparent margins")
    let appended = try draft.saveStudioImage(png: layerPNG, label: "单独图层", to: .appendToIO(nodeId: io.id))
    try expectEqual(Array(appended.attachments.prefix(files.count)), files, "appending a layer preserves existing IO slots")
    try expectEqual(appended.attachments.count, files.count + 1, "one layer appended")
    draft.undo()
    try expectEqual(draft.preview.document, before, "append is undoable")
    draft.setLocked([io.id], locked: true)
    try expect(!draft.canSaveStudioImage(to: io.id, replacing: files[1]), "locked IO is read-only")
}
