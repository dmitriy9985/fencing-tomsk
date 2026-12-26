// Optional offline handoff: extracts PDF text only, never infers a name or rank.
// swift tools/extract-protocol-pdf.swift path.pdf [--ocr]
// OCR uses Apple's local Vision and writes to stdout. Review columns manually.
import Foundation
import PDFKit
import Vision
import AppKit
guard CommandLine.arguments.count >= 2,
 let doc = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1])),
 doc.pageCount > 0, doc.pageCount <= 100 else {
 fputs("PDF unreadable or >100 pages\n", stderr); exit(2)
}
let ocr = CommandLine.arguments.contains("--ocr")
for index in 0..<doc.pageCount {
 guard let page = doc.page(at:index) else { exit(2) }
 print("--- PAGE \(index+1) ---")
 if let content = page.string, !content.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
  print(content)
 } else if ocr {
  let image = page.thumbnail(of: NSSize(width:1800,height:2400), for:.mediaBox)
  var rect = NSRect(origin:.zero,size:image.size)
  guard let cg = image.cgImage(forProposedRect:&rect,context:nil,hints:nil) else { exit(2) }
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.usesLanguageCorrection = false
  do {
   try VNImageRequestHandler(cgImage:cg,options:[:]).perform([request])
   guard let observations=request.results, !observations.isEmpty else {fputs("No OCR text on page \(index+1)\n",stderr);exit(3)}
   for obs in observations { if let candidate=obs.topCandidates(1).first {print(candidate.string)} }
  } catch {fputs("Local OCR failed; manual transcription required\n",stderr);exit(3)}
 } else {fputs("Page \(index+1) has no text layer; retry locally with --ocr or transcribe manually\n",stderr);exit(3)}
}
